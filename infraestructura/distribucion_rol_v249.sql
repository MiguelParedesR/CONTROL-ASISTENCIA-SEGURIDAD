-- V24.9: distribución mensual, no modifica las jornadas ni el local habitual.
CREATE OR REPLACE FUNCTION privado_cctv.validar_distribucion_rol_v249(p_layout jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $function$
declare m text; groups jsonb; site text; vals jsonb; v jsonb; id text; seen text[];
begin
 if jsonb_typeof(p_layout) is distinct from 'object' then raise exception 'Distribución de filas inválida'; end if;
 if (select count(*) from jsonb_object_keys(p_layout))>240 then raise exception 'Demasiados periodos de distribución';end if;
 for m,groups in select key,value from jsonb_each(p_layout) loop
  if m !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or jsonb_typeof(groups) is distinct from 'object' then raise exception 'Periodo de distribución inválido';end if;
  seen:=array[]::text[];
  for site,vals in select key,value from jsonb_each(groups) loop
   if site not in ('TPP1','TPP2','TPP3','TPP4') or jsonb_typeof(vals) is distinct from 'array' then raise exception 'Local de distribución inválido';end if;
   if jsonb_array_length(vals)>100 then raise exception 'Demasiadas filas';end if;
   for v in select value from jsonb_array_elements(vals) loop
    if jsonb_typeof(v) is distinct from 'string' then raise exception 'Identificador de fila inválido';end if;
    id:=v#>>'{}';
    if id !~ '^[-a-zA-Z0-9_]+$' or id=any(seen) then raise exception 'Fila inválida o duplicada';end if;
    seen:=array_append(seen,id);
    if cardinality(seen)>100 then raise exception 'Demasiadas filas en el mes';end if;
   end loop;
  end loop;
 end loop;
end $function$;
revoke execute on function privado_cctv.validar_distribucion_rol_v249(jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION privado_cctv.guardar_libro_v247(p_clave text, p_estado jsonb, p_revision bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actual bigint; politica jsonb; nueva bigint; disposicion jsonb;
begin
 perform privado_cctv.validar_acceso_libro(p_clave);
 if p_estado is null or p_estado->>'version' is distinct from '1' or jsonb_typeof(p_estado->'people') is distinct from 'array' or jsonb_array_length(p_estado->'people') not between 1 and 100 or pg_column_size(p_estado)>10000000 then raise exception 'Formato de respaldo inválido';end if;
 if exists(select 1 from unnest(array['roster','holidays','rules','salaries','hr']) k where jsonb_typeof(p_estado->k) is distinct from 'object') then raise exception 'Faltan secciones del respaldo';end if;
 select revision into actual from public.control_sincronizacion where identificador=1 for update;
 if p_revision is distinct from actual then raise exception 'Conflicto de revisión; descarga la versión del servidor primero' using errcode='40001';end if;
 select configuracion->'descansoCorrelativo' into politica from privado_cctv.planificacion_cctv where identificador=1;
 perform privado_cctv.validar_descansos_v247(p_estado,politica);
 if politica->>'desde' is not null and p_estado->'planificacion' ? 'restricciones' then
 p_estado:=jsonb_set(p_estado,'{planificacion,restricciones,reglas}',coalesce((select configuracion->'restricciones'->'reglas' from privado_cctv.planificacion_cctv where identificador=1),'{}'::jsonb)||coalesce(p_estado->'planificacion'->'restricciones'->'reglas','{}'::jsonb)||'{"jornadas":7,"finSemana":false}'::jsonb,true);
 end if;
 if p_estado->'planificacion' ? 'distribucionRol' then
  disposicion:=p_estado->'planificacion'->'distribucionRol';
  perform privado_cctv.validar_distribucion_rol_v249(disposicion);
 end if;
 nueva:=privado_cctv.guardar_libro(p_clave,p_estado,p_revision);
 if disposicion is not null then
  update privado_cctv.planificacion_cctv set configuracion=jsonb_set(configuracion,'{distribucionRol}',disposicion,true) where identificador=1;
 end if;
 return nueva;
end $function$
;

