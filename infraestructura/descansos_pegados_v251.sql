-- V25.1: el rol pegado es fuente explícita para su propio mes; el mes siguiente
-- continúa desde la última D real. Se conserva la autorización del libro y la revisión.
create or replace function privado_cctv.descanso_correlativo_estado_v251(politica jsonb, estado jsonb, persona text, dia date)
returns boolean language sql immutable set search_path to '' as $function$
 select case when politica->>'desde' is null or dia<(politica->>'desde')::date then null
  when jsonb_typeof(politica->'manuales'->(persona||'|'||dia::text))='boolean' then (politica->'manuales'->>(persona||'|'||dia::text))::boolean
  when a is null or dia<a then null else mod(dia-a,8)=0 end
 from (select greatest(nullif(politica->'anclas'->>persona,'')::date,
  (select max(split_part(x.key,'|',2)::date) from jsonb_each(coalesce(estado->'roster','{}'::jsonb)) x where split_part(x.key,'|',1)=persona and x.value->>'code'='D' and split_part(x.key,'|',2)<to_char(date_trunc('month',dia),'YYYY-MM-DD'))) a) q
$function$;

create or replace function privado_cctv.manuales_descanso_v251(estado jsonb, politica jsonb)
returns jsonb language plpgsql immutable set search_path to '' as $function$
declare markers jsonb:=coalesce(politica->'manuales','{}'::jsonb); k text; v jsonb; c text; expected jsonb;
begin
 for k,v in select key,value from jsonb_each(markers) loop
  c:=estado->'roster'->k->>'code';
  expected:=case when c='D' then 'true'::jsonb when c is null or c in ('OTRO','A8','B8','C8','A12','C12','REM') then 'false'::jsonb else null end;
  if v is distinct from expected or (jsonb_typeof(estado->'hojas')='array' and not(estado->'hojas' ? left(split_part(k,'|',2),7))) then markers:=markers-k;end if;
 end loop;
 for k,v in select key,value from jsonb_each(coalesce(estado->'_descansosPegados','{}'::jsonb)) loop
  c:=v#>>'{}';
  expected:=case when c='D' then 'true'::jsonb when c is null or c in ('OTRO','A8','B8','C8','A12','C12','REM') then 'false'::jsonb else null end;
  if expected is null then markers:=markers-k;else markers:=jsonb_set(markers,array[k],expected,true);end if;
 end loop;
 return markers;
end $function$;
revoke execute on function privado_cctv.descanso_correlativo_estado_v251(jsonb,jsonb,text,date) from public,anon,authenticated;
revoke execute on function privado_cctv.manuales_descanso_v251(jsonb,jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION privado_cctv.descanso_correlativo_v250(politica jsonb, persona text, dia date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select case when politica->>'desde' is null or dia<(politica->>'desde')::date then null when jsonb_typeof(politica->'manuales'->(persona||'|'||dia::text))='boolean' then (politica->'manuales'->>(persona||'|'||dia::text))::boolean when a is null or dia<a then null else mod(dia-a,8)=0 end
 from (select privado_cctv.descanso_referencia_v250(politica,persona,dia) a) q
$function$
;
CREATE OR REPLACE FUNCTION privado_cctv.validar_descansos_v247(estado jsonb, politica jsonb)
RETURNS void LANGUAGE plpgsql SET search_path TO '' AS $function$
declare inicio date; k text; c text; due boolean; manual jsonb:=coalesce(estado->'_descansosPegados','{}'::jsonb); mk text; mv jsonb;
begin
 if jsonb_typeof(manual) is distinct from 'object' then raise exception 'Metadatos de pegado inválidos';end if;
 if (select count(*) from jsonb_object_keys(manual))>10000 then raise exception 'Demasiadas celdas manuales';end if;
 for mk,mv in select key,value from jsonb_each(manual) loop
  if mk !~ '^[a-zA-Z0-9_-]+[|][0-9]{4}-[0-9]{2}-[0-9]{2}$' or jsonb_typeof(mv) not in ('string','null') then raise exception 'Celda manual inválida';end if;
  if not exists(select 1 from jsonb_array_elements(coalesce(estado->'people','[]'::jsonb)) p where p->>'id'=split_part(mk,'|',1)) or not(coalesce(estado->'hojas','[]'::jsonb) ? left(split_part(mk,'|',2),7)) then raise exception 'Celda manual ajena a una hoja del libro';end if;
  if mv is distinct from coalesce(to_jsonb(estado->'roster'->mk->>'code'),'null'::jsonb) then raise exception 'El valor de la celda manual cambió';end if;
 end loop;
 if politica->>'desde' is null then return;end if;
 inicio:=(politica->>'desde')::date;
 for k,c,due in
  select x.k,x.v->>'code',privado_cctv.descanso_correlativo_estado_v251(politica,estado,split_part(x.k,'|',1),split_part(x.k,'|',2)::date)
  from jsonb_each(estado->'roster') x(k,v)
  left join public.rol_servicios r on r.colaborador_codigo=split_part(x.k,'|',1) and r.fecha=split_part(x.k,'|',2)::date
  where split_part(x.k,'|',2)::date>=inicio and r.turno_codigo is distinct from x.v->>'code' and not(manual ? x.k)
 loop
  if due is null and c in ('D','A8','A12','B8','C8','C12','REM') then raise exception 'Falta ancla de descanso correlativo: %',k;end if;
  if c='D' and due is false then raise exception 'Descanso fuera de la secuencia correlativa: %',k;end if;
  if due is true and (c is null or c in ('','OTRO','A8','A12','B8','C8','C12','REM')) then raise exception 'Fecha protegida por descanso correlativo: %',k;end if;
 end loop;
 if exists(select 1 from public.rol_servicios r
   where r.fecha>=inicio and r.turno_codigo='D'
   and privado_cctv.descanso_correlativo_estado_v251(politica,estado,r.colaborador_codigo,r.fecha)
   and coalesce(estado->'hojas','[]')?to_char(r.fecha,'YYYY-MM')
   and not(coalesce(estado->'roster','{}')?(r.colaborador_codigo||'|'||r.fecha::text)) and not(manual?(r.colaborador_codigo||'|'||r.fecha::text)))
 then raise exception 'No se puede borrar un descanso correlativo de una hoja existente';end if;
end $function$;
CREATE OR REPLACE FUNCTION privado_cctv.guardar_libro_v247(p_clave text, p_estado jsonb, p_revision bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actual bigint; politica jsonb; nueva bigint; disposicion jsonb; manuales_next jsonb;
begin
 perform privado_cctv.validar_acceso_libro(p_clave);
 if p_estado is null or p_estado->>'version' is distinct from '1' or jsonb_typeof(p_estado->'people') is distinct from 'array' or jsonb_array_length(p_estado->'people') not between 1 and 100 or pg_column_size(p_estado)>10000000 then raise exception 'Formato de respaldo inválido';end if;
 if exists(select 1 from unnest(array['roster','holidays','rules','salaries','hr']) k where jsonb_typeof(p_estado->k) is distinct from 'object') then raise exception 'Faltan secciones del respaldo';end if;
 select revision into actual from public.control_sincronizacion where identificador=1 for update;
 if p_revision is distinct from actual then raise exception 'Conflicto de revisión; descarga la versión del servidor primero' using errcode='40001';end if;
 select configuracion->'descansoCorrelativo' into politica from privado_cctv.planificacion_cctv where identificador=1;
 perform privado_cctv.validar_descansos_v247(p_estado,politica);
 if politica->>'desde' is not null then manuales_next:=privado_cctv.manuales_descanso_v251(p_estado,politica);end if;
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
 if manuales_next is not null and manuales_next is distinct from coalesce(politica->'manuales','{}'::jsonb) then
  update privado_cctv.planificacion_cctv set configuracion=jsonb_set(configuracion,'{descansoCorrelativo,manuales}',manuales_next,true) where identificador=1;
 end if;
 return nueva;
end $function$
;

