begin;
create table privado_cctv.acceso_libro (identificador integer primary key check(identificador=1), huella bytea not null check(octet_length(huella)=32), creado_en timestamptz not null default now());
alter table privado_cctv.acceso_libro enable row level security;
revoke all on privado_cctv.acceso_libro from public,anon,authenticated;
create function privado_cctv.validar_acceso_libro(p_clave text) returns void language plpgsql stable security invoker set search_path='' as $$
begin
 if p_clave is null or p_clave !~ '^[0-9a-f]{64}$' then raise exception 'Enlace de trabajo inválido' using errcode='42501'; end if;
 if not exists(select 1 from privado_cctv.acceso_libro where identificador=1 and huella=extensions.digest(p_clave,'sha256')) then raise exception 'Enlace de trabajo inválido' using errcode='42501'; end if;
end $$;
create function privado_cctv.canal_libro(p_clave text) returns text language sql immutable security invoker set search_path='' as $$ select 'cctv-'||encode(extensions.digest('realtime:'||p_clave,'sha256'),'hex') $$;
revoke all on function privado_cctv.validar_acceso_libro(text),privado_cctv.canal_libro(text) from public,anon,authenticated;
create or replace function privado_cctv.guardar_libro(p_clave text,p_estado jsonb,p_revision bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare nueva bigint; actual bigint;
begin
 perform privado_cctv.validar_acceso_libro(p_clave);
 if p_estado is null or p_estado->>'version' is distinct from '1' or jsonb_typeof(p_estado->'people') is distinct from 'array' or jsonb_array_length(p_estado->'people') not between 1 and 100 or pg_column_size(p_estado)>10000000 then raise exception 'Formato de respaldo inválido'; end if;
 if exists(select 1 from unnest(array['roster','holidays','rules','salaries','hr']) k where jsonb_typeof(p_estado->k) is distinct from 'object') then raise exception 'Faltan secciones del respaldo'; end if;
 if p_estado ? 'hrImports' and jsonb_typeof(p_estado->'hrImports') is distinct from 'object' then raise exception 'Importaciones inválidas'; end if;
 select revision into actual from public.control_sincronizacion where identificador=1 for update;
 if p_revision is distinct from actual then raise exception 'Conflicto de revisión; descarga la versión del servidor primero' using errcode='40001'; end if;
 delete from public.rol_servicios; delete from public.marcaciones_rrhh; delete from public.remuneraciones;
 delete from public.colaboradores; delete from public.feriados; delete from public.parametros_liquidacion; delete from public.importaciones_rrhh;
 insert into public.colaboradores(codigo,nombre_completo,local_habitual,orden)
 select v->>'id',v->>'name',v->>'home',o-1 from jsonb_array_elements(p_estado->'people') with ordinality x(v,o);
 insert into public.rol_servicios select split_part(k,'|',1),split_part(k,'|',2)::date,v->>'code',v->>'site' from jsonb_each(p_estado->'roster') x(k,v) where coalesce(v->>'code','')<>'';
 insert into public.feriados select k::date,v from jsonb_each_text(p_estado->'holidays') x(k,v);
 insert into public.parametros_liquidacion select (k||'-01')::date,v from jsonb_each(p_estado->'rules') x(k,v);
 insert into public.remuneraciones select split_part(k,'|',1),(split_part(k,'|',2)||'-01')::date,(v->>'basic')::numeric,(v->>'family')::boolean,coalesce((v->>'other')::numeric,0),v->>'status' from jsonb_each(p_estado->'salaries') x(k,v);
 insert into public.marcaciones_rrhh select split_part(k,'|',1),split_part(k,'|',2)::date,v->>'schedule',v->>'entry',v->>'exit',(v->'h'->>0)::numeric,(v->'h'->>1)::numeric,(v->'h'->>2)::numeric,v-array['schedule','entry','exit','h'] from jsonb_each(p_estado->'hr') x(k,v);
 insert into public.importaciones_rrhh select (k||'-01')::date,v from jsonb_each(coalesce(p_estado->'hrImports','{}'::jsonb)) x(k,v);
 update public.control_sincronizacion set revision=revision+1,actualizado_en=now(),actualizado_por=auth.uid() where identificador=1 returning revision into nueva;
 insert into public.historial_sincronizacion(revision,usuario_id,colaboradores,jornadas,marcaciones) values(nueva,auth.uid(),(select count(*) from public.colaboradores),(select count(*) from public.rol_servicios),(select count(*) from public.marcaciones_rrhh));
 begin perform realtime.send(jsonb_build_object('revision',nueva),'revision',privado_cctv.canal_libro(p_clave),false); exception when others then null; end;
 return nueva;
end $$;

create or replace function privado_cctv.leer_libro(p_clave text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r bigint;
begin
 perform privado_cctv.validar_acceso_libro(p_clave);
 select revision into r from public.control_sincronizacion where identificador=1;
 return jsonb_build_object('revision',r,'canal',privado_cctv.canal_libro(p_clave),'estado',case when r=0 then null else jsonb_build_object(
 'version',1,
 'people',coalesce((select jsonb_agg(jsonb_build_object('id',codigo,'name',nombre_completo,'home',local_habitual) order by orden) from public.colaboradores),'[]'::jsonb),
 'roster',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||fecha::text,jsonb_build_object('code',turno_codigo,'site',local_servicio)) from public.rol_servicios),'{}'::jsonb),
 'holidays',coalesce((select jsonb_object_agg(fecha::text,descripcion) from public.feriados),'{}'::jsonb),
 'rules',coalesce((select jsonb_object_agg(to_char(periodo,'YYYY-MM'),valores) from public.parametros_liquidacion),'{}'::jsonb),
 'salaries',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||to_char(periodo,'YYYY-MM'),jsonb_build_object('basic',sueldo_basico,'family',asignacion_familiar,'other',otros_conceptos,'status',estado_verificacion)) from public.remuneraciones),'{}'::jsonb),
 'hr',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||fecha::text,datos_origen||jsonb_build_object('schedule',horario,'entry',entrada,'exit',salida,'h',jsonb_build_array(horas_25,horas_35,horas_100))) from public.marcaciones_rrhh),'{}'::jsonb),
 'hrImports',coalesce((select jsonb_object_agg(to_char(periodo,'YYYY-MM'),datos_importacion) from public.importaciones_rrhh),'{}'::jsonb)
 ) end);
end $$;

revoke all on function privado_cctv.guardar_libro(text,jsonb,bigint),privado_cctv.leer_libro(text) from public,anon,authenticated;
grant usage on schema privado_cctv to anon;
grant execute on function privado_cctv.guardar_libro(text,jsonb,bigint),privado_cctv.leer_libro(text) to anon,authenticated;
create function public.guardar_libro_cctv(p_clave text,p_estado jsonb,p_revision bigint) returns bigint language sql security invoker set search_path='' as $$ select privado_cctv.guardar_libro(p_clave,p_estado,p_revision) $$;
create function public.leer_libro_cctv(p_clave text) returns jsonb language sql stable security invoker set search_path='' as $$ select privado_cctv.leer_libro(p_clave) $$;
revoke all on function public.guardar_libro_cctv(text,jsonb,bigint),public.leer_libro_cctv(text) from public,anon,authenticated;
grant execute on function public.guardar_libro_cctv(text,jsonb,bigint),public.leer_libro_cctv(text) to anon,authenticated;
commit;