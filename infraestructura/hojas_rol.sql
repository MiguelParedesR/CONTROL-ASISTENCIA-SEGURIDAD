begin;
create table public.hojas_rol(periodo date primary key check(extract(day from periodo)=1), creado_en timestamptz not null default now());
alter table public.hojas_rol enable row level security;
revoke all on public.hojas_rol from public,anon,authenticated;
grant select on public.hojas_rol to authenticated;
create policy lectura_administrador on public.hojas_rol for select to authenticated using(exists(select 1 from public.administradores a where a.usuario_id=(select auth.uid()) and a.activo));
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
 if p_estado ? 'hojas' and (jsonb_typeof(p_estado->'hojas') is distinct from 'array' or jsonb_array_length(p_estado->'hojas')>240) then raise exception 'Hojas inválidas'; end if;
 delete from public.hojas_rol; delete from public.rol_servicios; delete from public.marcaciones_rrhh; delete from public.remuneraciones;
 delete from public.colaboradores; delete from public.feriados; delete from public.parametros_liquidacion; delete from public.importaciones_rrhh;
 insert into public.colaboradores(codigo,nombre_completo,local_habitual,orden)
 select v->>'id',v->>'name',v->>'home',o-1 from jsonb_array_elements(p_estado->'people') with ordinality x(v,o);
 insert into public.rol_servicios select split_part(k,'|',1),split_part(k,'|',2)::date,v->>'code',v->>'site' from jsonb_each(p_estado->'roster') x(k,v) where coalesce(v->>'code','')<>'';
 insert into public.hojas_rol(periodo) select distinct (v||'-01')::date from jsonb_array_elements_text(coalesce(p_estado->'hojas','[]'::jsonb)) x(v);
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
 'hojas',coalesce((select jsonb_agg(to_char(periodo,'YYYY-MM') order by periodo) from public.hojas_rol),'[]'::jsonb),
 'people',coalesce((select jsonb_agg(jsonb_build_object('id',codigo,'name',nombre_completo,'home',local_habitual) order by orden) from public.colaboradores),'[]'::jsonb),
 'roster',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||fecha::text,jsonb_build_object('code',turno_codigo,'site',local_servicio)) from public.rol_servicios),'{}'::jsonb),
 'holidays',coalesce((select jsonb_object_agg(fecha::text,descripcion) from public.feriados),'{}'::jsonb),
 'rules',coalesce((select jsonb_object_agg(to_char(periodo,'YYYY-MM'),valores) from public.parametros_liquidacion),'{}'::jsonb),
 'salaries',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||to_char(periodo,'YYYY-MM'),jsonb_build_object('basic',sueldo_basico,'family',asignacion_familiar,'other',otros_conceptos,'status',estado_verificacion)) from public.remuneraciones),'{}'::jsonb),
 'hr',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||fecha::text,datos_origen||jsonb_build_object('schedule',horario,'entry',entrada,'exit',salida,'h',jsonb_build_array(horas_25,horas_35,horas_100))) from public.marcaciones_rrhh),'{}'::jsonb),
 'hrImports',coalesce((select jsonb_object_agg(to_char(periodo,'YYYY-MM'),datos_importacion) from public.importaciones_rrhh),'{}'::jsonb)
 ) end);
end $$;


commit;