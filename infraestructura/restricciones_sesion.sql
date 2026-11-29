begin;
create function privado_cctv.validar_restricciones(r jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare k text; v jsonb; campo text; permitido text[]; dias jsonb; f jsonb;
begin
 if jsonb_typeof(r) is distinct from 'object' or exists(select 1 from jsonb_object_keys(r) x where x not in ('sinNoche','diaFijo','localesProhibidos','turnosProhibidos','reglas')) then raise exception 'Restricciones inválidas'; end if;
 if jsonb_typeof(coalesce(r->'sinNoche','[]'::jsonb)) is distinct from 'array' then raise exception 'Sin noche inválido'; end if;
 if exists(select 1 from jsonb_array_elements_text(coalesce(r->'sinNoche','[]'::jsonb)) x where not exists(select 1 from public.colaboradores where codigo=x)) then raise exception 'Colaborador no registrado'; end if;
 foreach campo in array array['localesProhibidos','turnosProhibidos'] loop
  permitido:=case when campo='localesProhibidos' then array['TPP1','TPP2','TPP3','TPP4'] else array['A8','B8','C8','A12','C12','REM'] end;
  if jsonb_typeof(coalesce(r->campo,'{}'::jsonb)) is distinct from 'object' then raise exception 'Matriz inválida'; end if;
  for k,v in select * from jsonb_each(coalesce(r->campo,'{}'::jsonb)) loop
   if not exists(select 1 from public.colaboradores where codigo=k) or jsonb_typeof(v) is distinct from 'array' then raise exception 'Restricción individual inválida'; end if;
   if exists(select 1 from jsonb_array_elements_text(v) x where not(x=any(permitido))) or (select count(distinct x) from jsonb_array_elements_text(v) x)>=cardinality(permitido) then raise exception 'Restricción sin asignación posible'; end if;
  end loop;
 end loop;
 if jsonb_typeof(coalesce(r->'diaFijo','{}'::jsonb)) is distinct from 'object' then raise exception 'Día fijo inválido'; end if;
 for k,f in select * from jsonb_each(coalesce(r->'diaFijo','{}'::jsonb)) loop
  if not exists(select 1 from public.colaboradores where codigo=k) or jsonb_typeof(f) is distinct from 'object' or coalesce(f->>'codigo','') not in ('A8','B8','C8','A12','C12') or coalesce(f->>'local','') not in ('TPP1','TPP2','TPP3','TPP4') or jsonb_typeof(f->'dias') is distinct from 'array' then raise exception 'Turno fijo inválido'; end if;
  dias:=f->'dias';
  if jsonb_array_length(dias)=0 or exists(select 1 from jsonb_array_elements(dias) x where x::text not in ('0','1','2','3','4','5','6')) or coalesce(r->'localesProhibidos'->k,'[]'::jsonb) ? (f->>'local') or coalesce(r->'turnosProhibidos'->k,'[]'::jsonb) ? (f->>'codigo') or (coalesce(r->'sinNoche','[]'::jsonb) ? k and f->>'codigo' in ('C8','C12')) then raise exception 'Conflicto con turno fijo'; end if;
 end loop;
 if r ? 'reglas' then
  v:=r->'reglas';
  if jsonb_typeof(v) is distinct from 'object' or coalesce(v->>'jornadas','') !~ '^[1-7]$' or coalesce(v->>'maxB8','') !~ '^[0-7]$' or jsonb_typeof(v->'finSemana') is distinct from 'boolean' or jsonb_typeof(v->'prioridadPersonas') is distinct from 'boolean' then raise exception 'Reglas generales inválidas'; end if;
 end if;
end $$;
revoke all on function privado_cctv.validar_restricciones(jsonb) from public,anon,authenticated;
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

 -- Bajas delimitadas por claves ausentes de la nueva revisión.
 delete from public.rol_servicios t where not exists(select 1 from jsonb_each(p_estado->'roster') x(k,v) where k=t.colaborador_codigo||'|'||t.fecha::text and coalesce(v->>'code','')<>'');
 delete from public.marcaciones_rrhh t where not exists(select 1 from jsonb_each(p_estado->'hr') x(k,v) where k=t.colaborador_codigo||'|'||t.fecha::text);
 delete from public.remuneraciones t where not exists(select 1 from jsonb_each(p_estado->'salaries') x(k,v) where k=t.colaborador_codigo||'|'||to_char(t.periodo,'YYYY-MM'));
 delete from public.colaboradores t where not exists(select 1 from jsonb_array_elements(p_estado->'people') x(v) where v->>'id'=t.codigo);
 delete from public.hojas_rol t where not exists(select 1 from jsonb_array_elements_text(coalesce(p_estado->'hojas','[]'::jsonb)) x(v) where (v||'-01')::date=t.periodo);
 delete from public.feriados t where not (p_estado->'holidays' ? t.fecha::text);
 delete from public.parametros_liquidacion t where not (p_estado->'rules' ? to_char(t.periodo,'YYYY-MM'));
 delete from public.importaciones_rrhh t where not (coalesce(p_estado->'hrImports','{}'::jsonb) ? to_char(t.periodo,'YYYY-MM'));
 insert into public.colaboradores(codigo,nombre_completo,local_habitual,orden)
 select v->>'id',v->>'name',v->>'home',o-1 from jsonb_array_elements(p_estado->'people') with ordinality x(v,o)
 on conflict(codigo) do update set nombre_completo=excluded.nombre_completo,local_habitual=excluded.local_habitual,orden=excluded.orden;
 insert into public.rol_servicios select split_part(k,'|',1),split_part(k,'|',2)::date,v->>'code',v->>'site' from jsonb_each(p_estado->'roster') x(k,v) where coalesce(v->>'code','')<>''
 on conflict(colaborador_codigo,fecha) do update set turno_codigo=excluded.turno_codigo,local_servicio=excluded.local_servicio;
 insert into public.hojas_rol(periodo) select distinct (v||'-01')::date from jsonb_array_elements_text(coalesce(p_estado->'hojas','[]'::jsonb)) x(v) on conflict(periodo) do nothing;
 insert into public.feriados select k::date,v from jsonb_each_text(p_estado->'holidays') x(k,v) on conflict(fecha) do update set descripcion=excluded.descripcion;
 insert into public.parametros_liquidacion select (k||'-01')::date,v from jsonb_each(p_estado->'rules') x(k,v) on conflict(periodo) do update set valores=excluded.valores;
 insert into public.remuneraciones select split_part(k,'|',1),(split_part(k,'|',2)||'-01')::date,(v->>'basic')::numeric,(v->>'family')::boolean,coalesce((v->>'other')::numeric,0),v->>'status' from jsonb_each(p_estado->'salaries') x(k,v)
 on conflict(colaborador_codigo,periodo) do update set sueldo_basico=excluded.sueldo_basico,asignacion_familiar=excluded.asignacion_familiar,otros_conceptos=excluded.otros_conceptos,estado_verificacion=excluded.estado_verificacion;
 insert into public.marcaciones_rrhh select split_part(k,'|',1),split_part(k,'|',2)::date,v->>'schedule',v->>'entry',v->>'exit',(v->'h'->>0)::numeric,(v->'h'->>1)::numeric,(v->'h'->>2)::numeric,v-array['schedule','entry','exit','h'] from jsonb_each(p_estado->'hr') x(k,v)
 on conflict(colaborador_codigo,fecha) do update set horario=excluded.horario,entrada=excluded.entrada,salida=excluded.salida,horas_25=excluded.horas_25,horas_35=excluded.horas_35,horas_100=excluded.horas_100,datos_origen=excluded.datos_origen;
 insert into public.importaciones_rrhh select (k||'-01')::date,v from jsonb_each(coalesce(p_estado->'hrImports','{}'::jsonb)) x(k,v) on conflict(periodo) do update set datos_importacion=excluded.datos_importacion;
 if p_estado ? 'planificacion' then
 if jsonb_typeof(p_estado->'planificacion'->'onomasticos') is distinct from 'object' or exists(select 1 from jsonb_each_text(p_estado->'planificacion'->'onomasticos') x(k,v) where v !~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' or not exists(select 1 from public.colaboradores where codigo=k)) then raise exception 'Onomásticos inválidos'; end if;
 if p_estado->'planificacion' ? 'restricciones' then
 perform privado_cctv.validar_restricciones(p_estado->'planificacion'->'restricciones');
 update privado_cctv.planificacion_cctv set configuracion=jsonb_set(configuracion,'{restricciones}',p_estado->'planificacion'->'restricciones',true) where identificador=1;
 end if;
 update privado_cctv.planificacion_cctv set configuracion=jsonb_set(configuracion,'{onomasticos}',p_estado->'planificacion'->'onomasticos',true) where identificador=1;
 end if;
 update public.control_sincronizacion set revision=revision+1,actualizado_en=now(),actualizado_por=auth.uid() where identificador=1 returning revision into nueva;
 insert into public.historial_sincronizacion(revision,usuario_id,colaboradores,jornadas,marcaciones) values(nueva,auth.uid(),(select count(*) from public.colaboradores),(select count(*) from public.rol_servicios),(select count(*) from public.marcaciones_rrhh));
 begin perform realtime.send(jsonb_build_object('revision',nueva),'revision',privado_cctv.canal_libro(p_clave),false); exception when others then null; end;
 return nueva;
end $$;
create or replace function privado_cctv.iniciar_sesion_pin(p_pin text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c privado_cctv.configuracion_pin%rowtype; t text; f integer; v timestamptz;
begin
 select * into c from privado_cctv.configuracion_pin where identificador=1 for update;
 if not found then return jsonb_build_object('ok',false,'mensaje','Acceso no configurado'); end if;
 if c.bloqueado_hasta>clock_timestamp() then return jsonb_build_object('ok',false,'mensaje','Demasiados intentos. Espera 10 minutos.'); end if;
 if c.bloqueado_hasta is not null then c.fallos:=0; end if;
 if p_pin is null or p_pin !~ '^[0-9]{3,12}$' or extensions.crypt(p_pin,c.huella) is distinct from c.huella then
   f:=least(5,c.fallos+1);
   update privado_cctv.configuracion_pin set fallos=f,bloqueado_hasta=case when f=5 then clock_timestamp()+interval '10 minutes' else null end where identificador=1;
   return jsonb_build_object('ok',false,'mensaje',case when f=5 then 'Demasiados intentos. Espera 10 minutos.' else 'PIN incorrecto.' end);
 end if;
 update privado_cctv.configuracion_pin set fallos=0,bloqueado_hasta=null where identificador=1;
 delete from privado_cctv.sesiones_libro where vence_en<=clock_timestamp();
 t:=encode(extensions.gen_random_bytes(32),'hex');v:='infinity'::timestamptz;
 insert into privado_cctv.sesiones_libro(huella,vence_en) values(extensions.digest(t,'sha256'),v);
 return jsonb_build_object('ok',true,'token',t,'vence_en',v);
end $$;

commit;