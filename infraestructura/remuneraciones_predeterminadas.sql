begin;
create or replace function privado_cctv.completar_remuneraciones_predeterminadas() returns void language sql security invoker set search_path='' as $$
 insert into public.remuneraciones(colaborador_codigo,periodo,sueldo_basico,asignacion_familiar,otros_conceptos,estado_verificacion)
 select c.codigo,h.periodo,case when cfg.configuracion->'restricciones'->'cargos'->>c.codigo in ('asistente','asistente_prioritario') then (cfg.configuracion->'salariosPredeterminados'->>'basicoAsistente')::numeric else (cfg.configuracion->'salariosPredeterminados'->>'basicoOperador')::numeric end,(cfg.configuracion->'salariosPredeterminados'->'familiarPorColaborador'->>c.codigo)::boolean,0,'Inferido'
 from public.colaboradores c cross join public.hojas_rol h cross join privado_cctv.planificacion_cctv cfg
 where cfg.identificador=1 and cfg.configuracion->'salariosPredeterminados'->'familiarPorColaborador' ? c.codigo and cfg.configuracion->'restricciones'->'cargos' ? c.codigo
 on conflict(colaborador_codigo,periodo) do nothing;
$$;
revoke all on function privado_cctv.completar_remuneraciones_predeterminadas() from public,anon,authenticated;
CREATE OR REPLACE FUNCTION privado_cctv.guardar_libro(p_clave text, p_estado jsonb, p_revision bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 -- Keep V14 fields when a pre-V14 browser saves the legacy restriction matrix.
 if not (p_estado->'planificacion'->'restricciones' ? 'cargos') then
  p_estado:=jsonb_set(p_estado,'{planificacion,restricciones,cargos}',coalesce((select configuracion->'restricciones'->'cargos' from privado_cctv.planificacion_cctv where identificador=1),'{}'::jsonb),true);
 end if;
 p_estado:=jsonb_set(p_estado,'{planificacion,restricciones,reglas}',coalesce((select configuracion->'restricciones'->'reglas' from privado_cctv.planificacion_cctv where identificador=1),'{}'::jsonb)||coalesce(p_estado->'planificacion'->'restricciones'->'reglas','{}'::jsonb),true);
  perform privado_cctv.validar_restricciones(p_estado->'planificacion'->'restricciones');
 update privado_cctv.planificacion_cctv set configuracion=jsonb_set(configuracion,'{restricciones}',p_estado->'planificacion'->'restricciones',true) where identificador=1;
 end if;
 update privado_cctv.planificacion_cctv set configuracion=jsonb_set(configuracion,'{onomasticos}',p_estado->'planificacion'->'onomasticos',true) where identificador=1;
 end if;
 perform privado_cctv.completar_remuneraciones_predeterminadas();
 update public.control_sincronizacion set revision=revision+1,actualizado_en=now(),actualizado_por=auth.uid() where identificador=1 returning revision into nueva;
 insert into public.historial_sincronizacion(revision,usuario_id,colaboradores,jornadas,marcaciones) values(nueva,auth.uid(),(select count(*) from public.colaboradores),(select count(*) from public.rol_servicios),(select count(*) from public.marcaciones_rrhh));
 begin perform realtime.send(jsonb_build_object('revision',nueva),'revision',privado_cctv.canal_libro(p_clave),false); exception when others then null; end;
 return nueva;
end $function$;
commit;