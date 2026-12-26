-- V24.6: bajas efectivas, catálogo de condiciones y barrera de escritura.
insert into public.turnos_y_condiciones(codigo,nombre,jornada_horas,color_cobertura) values
 ('P','P (significado pendiente de confirmar)',0,'#ED7D31'),
 ('CESE','Cese',0,'#F1CD60'),
 ('INHABILITADO','Deshabilitado',0,'#9CA3AF')
on conflict(codigo) do update set nombre=excluded.nombre,jornada_horas=excluded.jornada_horas,color_cobertura=excluded.color_cobertura;

create or replace function privado_cctv.baja_codigo_v246(bajas jsonb, persona text, fecha date)
returns text language sql immutable set search_path='' as $$
 select v->>'codigo' from jsonb_array_elements(coalesce(bajas->persona,'[]'::jsonb)) x(v)
 where (v->>'desde')::date<=fecha and (not(v?'hasta') or (v->>'hasta')::date>fecha)
 order by v->>'desde' desc limit 1
$$;
revoke all on function privado_cctv.baja_codigo_v246(jsonb,text,date) from public,anon,authenticated;

create or replace function privado_cctv.validar_bajas_v246(estado jsonb, anterior jsonb, nuevo jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare id text; lista jsonb; oldlist jsonb; v jsonb; oldv jsonb; idx int; fecha date; fin date; prevfin date; k text; motivo text;
begin
 if jsonb_typeof(nuevo) is distinct from 'object' then raise exception 'Registro de bajas inválido';end if;
 -- No se elimina físicamente un colaborador al registrar una baja o restaurar un respaldo.
 if exists(select 1 from public.colaboradores c where not exists(select 1 from jsonb_array_elements(estado->'people') p where p->>'id'=c.codigo)) then raise exception 'No se permite borrar colaboradores con historial. Usa Personal para registrar la baja.';end if;
 if exists(select 1 from jsonb_object_keys(anterior) x where not(nuevo ? x)) then raise exception 'No se puede eliminar el historial de bajas';end if;
 for id,lista in select key,value from jsonb_each(nuevo) loop
  if jsonb_typeof(lista) is distinct from 'array' or not exists(select 1 from jsonb_array_elements(estado->'people') p where p->>'id'=id) then raise exception 'Colaborador de baja inválido';end if;
  if jsonb_array_length(lista) not between 1 and 120 then raise exception 'Historial de baja inválido';end if;
  oldlist:=coalesce(anterior->id,'[]'::jsonb);
  if jsonb_array_length(lista)<jsonb_array_length(oldlist) then raise exception 'No se puede eliminar una baja existente';end if;
  prevfin:=null;idx:=0;
  for v in select value from jsonb_array_elements(lista) loop
   if jsonb_typeof(v) is distinct from 'object' or exists(select 1 from jsonb_object_keys(v) x where x not in ('codigo','desde','hasta')) or coalesce(v->>'codigo','') not in ('RENUNCIA','CESE','INHABILITADO') or coalesce(v->>'desde','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Baja inválida';end if;
   fecha:=(v->>'desde')::date;fin:=null;
   if fecha<'2000-01-01' or fecha>'2100-12-31' then raise exception 'Fecha de baja fuera del rango permitido';end if;
   if v?'hasta' then
    if v->>'codigo'<>'INHABILITADO' or coalesce(v->>'hasta','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Solo una deshabilitación puede reactivarse';end if;
    fin:=(v->>'hasta')::date;if fin<=fecha or fin>'2100-12-31' then raise exception 'Fecha de reactivación inválida';end if;
   end if;
   if idx>0 and (prevfin is null or fecha<prevfin) then raise exception 'Intervalos de baja superpuestos';end if;
   oldv:=oldlist->idx;
   if oldv is not null and oldv is distinct from v then
    if not (oldv->>'codigo'='INHABILITADO' and not(oldv?'hasta') and v?'hasta' and v-'hasta'=oldv) then raise exception 'No se puede modificar una baja histórica';end if;
   elsif oldv is null and v?'hasta' then raise exception 'Registra la baja antes de reactivar';end if;
   prevfin:=fin;idx:=idx+1;
  end loop;
 end loop;
 -- Las celdas de baja no admiten turnos, ausencias distintas ni borrado individual.
 if exists(select 1 from jsonb_each(estado->'roster') x(k,v)
  cross join lateral (select privado_cctv.baja_codigo_v246(nuevo,split_part(x.k,'|',1),split_part(x.k,'|',2)::date) b) b
  where b.b is not null and x.v->>'code' is distinct from b.b) then raise exception 'Hay una asignación incompatible con una baja registrada';end if;
 -- Toda hoja existente o nueva debe materializar la condición a partir de la fecha efectiva.
 if exists(select 1 from jsonb_array_elements_text(coalesce(estado->'hojas','[]'::jsonb)) m(mes)
  cross join lateral generate_series((m.mes||'-01')::date,((m.mes||'-01')::date+interval '1 month - 1 day')::date,'1 day') g(d)
  cross join jsonb_object_keys(nuevo) z(id)
  cross join lateral (select privado_cctv.baja_codigo_v246(nuevo,z.id,g.d::date) b) b
  where b.b is not null and estado->'roster'->(z.id||'|'||g.d::date::text)->>'code' is distinct from b.b)
 then raise exception 'Faltan celdas protegidas de baja en una hoja del rol';end if;
end $$;
revoke all on function privado_cctv.validar_bajas_v246(jsonb,jsonb,jsonb) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION privado_cctv.guardar_libro(p_clave text, p_estado jsonb, p_revision bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare nueva bigint; actual bigint; bajas_prev jsonb; bajas_next jsonb;
begin
 perform privado_cctv.validar_acceso_libro(p_clave);
 if p_estado is null or p_estado->>'version' is distinct from '1' or jsonb_typeof(p_estado->'people') is distinct from 'array' or jsonb_array_length(p_estado->'people') not between 1 and 100 or pg_column_size(p_estado)>10000000 then raise exception 'Formato de respaldo inválido'; end if;
 if exists(select 1 from unnest(array['roster','holidays','rules','salaries','hr']) k where jsonb_typeof(p_estado->k) is distinct from 'object') then raise exception 'Faltan secciones del respaldo'; end if;
 if p_estado ? 'hrImports' and jsonb_typeof(p_estado->'hrImports') is distinct from 'object' then raise exception 'Importaciones inválidas'; end if;
 select revision into actual from public.control_sincronizacion where identificador=1 for update;
 if p_revision is distinct from actual then raise exception 'Conflicto de revisión; descarga la versión del servidor primero' using errcode='40001'; end if;
 if p_estado ? 'hojas' and (jsonb_typeof(p_estado->'hojas') is distinct from 'array' or jsonb_array_length(p_estado->'hojas')>240) then raise exception 'Hojas inválidas'; end if;

 select coalesce(configuracion->'bajas','{}'::jsonb) into bajas_prev from privado_cctv.planificacion_cctv where identificador=1;
 bajas_prev:=coalesce(bajas_prev,'{}'::jsonb);
 bajas_next:=coalesce(p_estado->'planificacion'->'bajas',bajas_prev);
 perform privado_cctv.validar_bajas_v246(p_estado,bajas_prev,bajas_next);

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
 update privado_cctv.planificacion_cctv set configuracion=jsonb_set(configuracion,'{bajas}',bajas_next,true) where identificador=1;
 perform privado_cctv.completar_remuneraciones_predeterminadas();
 update public.control_sincronizacion set revision=revision+1,actualizado_en=now(),actualizado_por=auth.uid() where identificador=1 returning revision into nueva;
 insert into public.historial_sincronizacion(revision,usuario_id,colaboradores,jornadas,marcaciones) values(nueva,auth.uid(),(select count(*) from public.colaboradores),(select count(*) from public.rol_servicios),(select count(*) from public.marcaciones_rrhh));
 begin perform realtime.send(jsonb_build_object('revision',nueva),'revision',privado_cctv.canal_libro(p_clave),false); exception when others then null; end;
 return nueva;
end $function$;

CREATE OR REPLACE FUNCTION privado_cctv.motor_contexto_v21(p_mes date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cfg jsonb; restr jsonb; reg jsonb; roster jsonb; ref jsonb; vac jsonb; onom jsonb; cal jsonb:='{}'; hist jsonb:='{}'; ctx jsonb; proof jsonb:='[]'; daily jsonb:='[]'; per jsonb; p record; d date; first_day date; last_day date; k text; v jsonb; c text; prev text; last_work text; prev_cycle text; streak int; anchor boolean; seen_rest boolean; reset_vac boolean; active boolean; cycle_no int; mode text; night_domain text; item jsonb; wd int; n int; cap int; min_night int; forced_night int; ids jsonb; revision_no bigint; baja date; bajas jsonb; baja_legacy text; baja_actual text; baja_previa text;
begin
 if p_mes is null or p_mes<>date_trunc('month',p_mes)::date or p_mes<'2000-01-01' or p_mes>'2100-12-01' then raise exception 'Periodo inválido'; end if;
 first_day:=p_mes;last_day:=(p_mes+interval '1 month - 1 day')::date;
 select revision into revision_no from public.control_sincronizacion where identificador=1;
 select coalesce(configuracion,'{}'::jsonb) into cfg from privado_cctv.planificacion_cctv where identificador=1;
 bajas:=coalesce(cfg->'bajas','{}'::jsonb);restr:=coalesce(cfg->'restricciones','{}');reg:=coalesce(restr->'reglas','{}');ref:=coalesce(cfg->'referencia','{}');vac:=coalesce(cfg->'vacaciones','{}');onom:=coalesce(cfg->'onomasticos','{}');
 select coalesce(jsonb_object_agg(colaborador_codigo||'|'||fecha::text,jsonb_build_object('code',turno_codigo,'site',local_servicio)),'{}') into roster from privado_cctv.historial_colaborador_unificado where fecha>=first_day-62 and fecha<=last_day and (fecha<first_day or naturaleza='rol_guardado');
 roster:=coalesce((select jsonb_object_agg(key,value) from jsonb_each(ref) where split_part(key,'|',2) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and split_part(key,'|',2)>= (first_day-62)::text and split_part(key,'|',2)<first_day::text),'{}'::jsonb)||roster;
 for p in select codigo,nombre_completo,local_habitual from public.colaboradores order by orden loop
  baja:=null;baja_legacy:=null;
  if not(bajas ? p.codigo) then
   select fecha,turno_codigo into baja,baja_legacy from public.rol_servicios where colaborador_codigo=p.codigo and turno_codigo in ('RENUNCIA','CESE') and fecha<=last_day order by fecha limit 1;
  end if;
  streak:=0; anchor:=false;seen_rest:=false;reset_vac:=false;last_work:=null;prev_cycle:=null;prev:=null;
  for i in 1..62 loop
   k:=p.codigo||'|'||(first_day-i)::text;
   v:=coalesce(roster->k,ref->k,vac->k);c:=v->>'code';
   if i=1 then prev:=c;end if;
   if c is null or c='OTRO' then exit;end if;
   if c in ('VAC','RENUNCIA','CESE','INHABILITADO') then anchor:=true;reset_vac:=true;exit;end if;
   if c='D' then anchor:=true;if seen_rest and prev_cycle is not null then exit;end if;seen_rest:=true;continue;end if;
   if c in ('A8','A12','B8','C8','C12','REM') then
    if seen_rest then if prev_cycle is null then prev_cycle:=c;end if;
    else streak:=streak+1;if last_work is null then last_work:=c;end if;end if;
   end if;
  end loop;
  baja_previa:=coalesce(privado_cctv.baja_codigo_v246(bajas,p.codigo,first_day-1),case when baja<first_day then baja_legacy end);
  baja_actual:=coalesce(privado_cctv.baja_codigo_v246(bajas,p.codigo,first_day),case when baja<=first_day then baja_legacy end);
  if baja_previa is not null or baja_actual is not null then anchor:=true;streak:=0;prev:=baja_previa;last_work:=null;reset_vac:=true;end if;
  hist:=hist||jsonb_build_object(p.codigo,jsonb_build_object('anchor',anchor,'streak',streak,'last',last_work,'prior',prev_cycle,'vac_reset',reset_vac,'previous',prev));
  cycle_no:=0;active:=streak>0;
  if active then night_domain:=case when last_work in ('C8','C12') then 'night' else 'day' end;
  elsif not reset_vac and prev_cycle in ('C8','C12') then night_domain:='day';else night_domain:='either';end if;
  mode:='either';
  for d in select x::date from generate_series(first_day::timestamp,last_day::timestamp,'1 day') x loop
   k:=p.codigo||'|'||d::text;v:=roster->k;c:=v->>'code';wd:=extract(dow from d)::int;
   baja_actual:=coalesce(privado_cctv.baja_codigo_v246(bajas,p.codigo,d),case when baja<=d then baja_legacy end);
   if baja_actual is not null then c:=baja_actual;v:=jsonb_build_object('site',p.local_habitual);
   elsif c in ('P','CESE','RENUNCIA','INHABILITADO') then null;
   elsif vac ? k or c='VAC' then c:='VAC';
   elsif c is not null and c not in ('A8','A12','B8','C8','C12','REM','D','OTRO') then null;
   elsif streak>=coalesce((reg->>'jornadas')::int,7) or (coalesce((reg->>'finSemana')::boolean,true) and prev='D' and wd=0) then c:='D';
   elsif onom->>p.codigo=to_char(d,'MM-DD') then c:='CUMP';
   else c:='WORK';end if;
   if c='WORK' then
    if not active then active:=true;end if;
    item:=jsonb_build_object('code','WORK','site',p.local_habitual,'cycle',cycle_no,'domain',mode);
    streak:=streak+1;
   else
    item:=jsonb_build_object('code',c,'site',coalesce(v->>'site',p.local_habitual),'cycle',cycle_no);
    if c in ('D','VAC','RENUNCIA','CESE','INHABILITADO') then
     if active then cycle_no:=cycle_no+1;mode:='either';active:=false;end if;
     if c in ('VAC','RENUNCIA','CESE','INHABILITADO') then mode:='either';end if;
     streak:=0;
    end if;
   end if;
   cal:=cal||jsonb_build_object(k,item);prev:=c;
  end loop;
 end loop;
 -- A daytime fixed assignment or total night prohibition constrains the whole cycle.
 for p in select codigo from public.colaboradores loop
  for per in select value from jsonb_each(cal) where split_part(key,'|',1)=p.codigo and value->>'code'='WORK' loop
   cycle_no:=(per->>'cycle')::int;
   if coalesce(restr->'sinNoche','[]') ? p.codigo or (coalesce(restr->'turnosProhibidos'->p.codigo,'[]') ? 'C8' and coalesce(restr->'turnosProhibidos'->p.codigo,'[]') ? 'C12') or exists(
     select 1 from jsonb_each(cal) x where split_part(x.key,'|',1)=p.codigo and x.value->>'code'='WORK' and (x.value->>'cycle')::int=cycle_no and coalesce(restr->'diaFijo'->p.codigo->'dias','[]') @> to_jsonb(array[extract(dow from split_part(x.key,'|',2)::date)::int]) and restr->'diaFijo'->p.codigo->>'codigo' in ('A8','A12','B8')
   ) then
    for k in select key from jsonb_each(cal) x where split_part(x.key,'|',1)=p.codigo and x.value->>'code'='WORK' and (x.value->>'cycle')::int=cycle_no loop
     if cal->k->>'domain' in ('night','none') then cal:=jsonb_set(cal,array[k,'domain'],'"none"');
     else cal:=jsonb_set(cal,array[k,'domain'],'"day"');end if;
    end loop;
   end if;
  end loop;
 end loop;
 for d in select x::date from generate_series(first_day::timestamp,last_day::timestamp,'1 day') x loop
  select count(*),count(*) filter(where value->>'domain' in ('night','either')),count(*) filter(where value->>'domain'='night'),coalesce(jsonb_agg(split_part(key,'|',1) order by key) filter(where value->>'domain' in ('night','either')),'[]')
   into n,cap,forced_night,ids from jsonb_each(cal) where split_part(key,'|',2)=d::text and value->>'code'='WORK';
  min_night:=greatest(3,n-8);
  item:=jsonb_build_object('fecha',d,'disponibles',n,'nocturnos_posibles',cap,'nocturnos_obligatorios',forced_night,'minimo_nocturnos',min_night,'habilitados_noche',ids);
  daily:=daily||jsonb_build_array(item);
  if n<7 or n>12 or cap<min_night or forced_night>4 or exists(select 1 from jsonb_each(cal) where split_part(key,'|',2)=d::text and value->>'domain'='none') then
   proof:=proof||jsonb_build_array(item||jsonb_build_object('motivo',case when cap<min_night then 'CAPACIDAD_NOCTURNA' when forced_night>4 then 'EXCESO_NOCTURNO' when n<7 or n>12 then 'CAPACIDAD_TOTAL' else 'RESTRICCION_CICLO' end));
  end if;
 end loop;
 return jsonb_build_object('version','21.0','revision',revision_no,'mes',to_char(first_day,'YYYY-MM'),'people',(select coalesce(jsonb_agg(jsonb_build_object('id',codigo,'name',nombre_completo,'home',local_habitual) order by orden),'[]') from public.colaboradores),'roster',roster,'calendar',cal,'history',hist,'restricciones',restr,'vacaciones',vac,'onomasticos',onom,'rules',(select coalesce(jsonb_object_agg(to_char(periodo,'YYYY-MM'),valores),'{}') from public.parametros_liquidacion where periodo<=first_day),'holidays',(select coalesce(jsonb_object_agg(fecha::text,descripcion),'{}') from public.feriados where fecha>=first_day-62 and fecha<=last_day),'aprendizaje',coalesce(cfg->'preferenciasMotor',(select criterio from privado_cctv.motor_aprendizaje where version='21.0')),'ejemplo',(select coalesce(jsonb_object_agg(colaborador_codigo||'|'||fecha::text,jsonb_build_object('code',turno_codigo,'site',local_servicio)),'{}') from privado_cctv.historial_colaborador where naturaleza='ejemplo_manual' and fecha between first_day and last_day),'daily',daily,'proof',proof,'status',case when exists(select 1 from jsonb_each(hist) where not (value->>'anchor')::boolean) then 'HISTORY_INCOMPLETE' when jsonb_array_length(proof)>0 then 'INFEASIBLE_CAPACITY' else 'SEARCH_REQUIRED' end);
end $function$;

CREATE OR REPLACE FUNCTION privado_cctv.motor_auditar_v21(p_mes date, p_revision bigint, p_propuesta jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare ctx jsonb; r jsonb; reg jsonb; cal jsonb; hist jsonb; errs jsonb:='[]'; gaps jsonb:='[]'; p jsonb; site text; k text; d date; v jsonb; w jsonb; c text; prev text; f text; anchor_f text; prior_night boolean; current_night boolean; in_cycle boolean; b8 int; p_id text; startm int; endm int; before_start int; before_end int; restm int; param jsonb; pp jsonb; arr text[]; n int; dup int:=0; overlap_m int:=0; missing_m int:=0; coverage_m int; night_cap int; pcode text; work_codes text[]:=array['A8','A12','B8','C8','C12']; hcode text; first_day date:=p_mes; last_day date:=(p_mes+interval '1 month -1 day')::date; starts jsonb:='{"A8":420,"A12":420,"B8":900,"C8":1380,"C12":1140,"REM":420}'; ends jsonb:='{"A8":900,"A12":1140,"B8":1380,"C8":420,"C12":420,"REM":1140}'; outstatus text; minrest int; keycode text;
begin
 ctx:=privado_cctv.motor_contexto_v21(p_mes);r:=ctx->'restricciones';reg:=coalesce(r->'reglas','{}');cal:=ctx->'calendar';hist:=ctx->'history';
 if p_revision is distinct from (ctx->>'revision')::bigint then raise exception 'La revisión cambió; regenera desde el servidor' using errcode='40001';end if;
 if jsonb_typeof(p_propuesta) is distinct from 'object' or pg_column_size(p_propuesta)>1000000 then raise exception 'Propuesta inválida';end if;
 if exists(select 1 from jsonb_object_keys(p_propuesta) x where not cal ? x) then errs:=errs||jsonb_build_array('La propuesta contiene celdas ajenas al mes o colaborador.');end if;
 for p in select value from jsonb_array_elements(ctx->'people') loop
  p_id:=p->>'id';w:=hist->p_id;in_cycle:=coalesce((w->>'streak')::int,0)>0;current_night:=coalesce(w->>'last' in ('C8','C12'),false);prior_night:=not coalesce((w->>'vac_reset')::boolean,false) and coalesce(w->>'prior' in ('C8','C12'),false);prev:=w->>'previous';b8:=0;
  if in_cycle then
   for i in 1..62 loop
    c:=ctx->'roster'->(p_id||'|'||(first_day-i)::text)->>'code';
    if c is null or c in ('D','VAC','RENUNCIA','CESE','INHABILITADO') then exit;end if;if c='B8' then b8:=b8+1;end if;
   end loop;
  end if;
  for d in select x::date from generate_series(first_day::timestamp,last_day::timestamp,'1 day') x loop
   k:=p_id||'|'||d::text;v:=p_propuesta->k;c:=v->>'code';site:=v->>'site';w:=cal->k;
   if c is null or site is null or site not in ('TPP1','TPP2','TPP3','TPP4') then errs:=errs||jsonb_build_array(k||': celda ausente o inválida');continue;end if;
   if w->>'code'<>'WORK' then
    if c is distinct from w->>'code' or site is distinct from w->>'site' then errs:=errs||jsonb_build_array(k||': condición protegida o descanso alterado');end if;
    if c in ('D','VAC','RENUNCIA','CESE','INHABILITADO') then if in_cycle then prior_night:=current_night;end if;if c in ('VAC','RENUNCIA','CESE','INHABILITADO') then prior_night:=false;end if;in_cycle:=false;b8:=0;end if;
    prev:=c;continue;
   end if;
   if not c=any(work_codes) then errs:=errs||jsonb_build_array(k||': jornada sin turno físico');prev:=c;continue;end if;
   if coalesce(r->'localesProhibidos'->p_id,'[]') ? site or coalesce(r->'turnosProhibidos'->p_id,'[]') ? c or (c in ('C8','C12') and coalesce(r->'sinNoche','[]') ? p_id) then errs:=errs||jsonb_build_array(k||': prohibición individual');end if;
   if coalesce(r->'diaFijo'->p_id->'dias','[]') @> to_jsonb(array[extract(dow from d)::int]) and (r->'diaFijo'->p_id->>'codigo' is distinct from c or r->'diaFijo'->p_id->>'local' is distinct from site) then errs:=errs||jsonb_build_array(k||': horario fijo');end if;
   if (w->>'domain'='night' and c not in ('C8','C12')) or (w->>'domain'='day' and c in ('C8','C12')) or w->>'domain'='none' then errs:=errs||jsonb_build_array(k||': familia histórica incompatible');end if;
   -- Rotación de familia por necesidad de servicio: se audita la transición física.
   -- Ciclo nocturno consecutivo: preferencia operativa, no prohibición.
   if not in_cycle then current_night:=c in ('C8','C12');in_cycle:=true;end if;
   if c='B8' then b8:=b8+1;if b8>coalesce((reg->>'maxB8')::int,3) then errs:=errs||jsonb_build_array(k||': exceso B8 acumulado');end if;end if;
   if prev=any(work_codes||array['REM']) then
    pp:=coalesce(ctx->'rules'->to_char(d-1,'YYYY-MM'),'{}');param:=coalesce(ctx->'rules'->to_char(d,'YYYY-MM'),'{}');pcode:=case when prev='REM' then 'A12' else prev end;
    before_start:=coalesce((pp->>('start'||pcode))::int,(starts->>pcode)::int);before_end:=coalesce((pp->>('end'||pcode))::int,(ends->>pcode)::int);
    startm:=coalesce((param->>('start'||c))::int,(starts->>c)::int);restm:=1440+startm-before_start-mod(before_end-before_start+1440,1440);
    keycode:=pcode||'>'||c;minrest:=case when coalesce(r->'transicionesPermitidas'->p_id,'[]') ? keycode then 480 else 720 end;
    if restm<minrest or ((pcode in ('C8','C12') and c not in ('C8','C12')) or (pcode='B8' and c in ('A8','A12'))) and not(coalesce(r->'transicionesPermitidas'->p_id,'[]') ? keycode) then errs:=errs||jsonb_build_array(k||': transición no autorizada');end if;
   end if;
   prev:=c;
  end loop;
 end loop;
 param:=coalesce(ctx->'rules'->to_char(first_day,'YYYY-MM'),'{}');
 for d in select x::date from generate_series(first_day::timestamp,last_day::timestamp,'1 day') x loop
  foreach site in array array['TPP1','TPP2','TPP3','TPP4'] loop
   select coalesce(array_agg(value->>'code' order by value->>'code'),array[]::text[]), count(*)-count(distinct value->>'code') into arr,n from jsonb_each(p_propuesta) where split_part(key,'|',2)=d::text and value->>'site'=site and value->>'code'=any(work_codes);
   dup:=dup+n;
   -- Count physical occupancy per minute with the configured hours.
   select coalesce(sum(greatest(0,occ-1)),0)::int,coalesce(sum(case when occ=0 then 1 else 0 end),0)::int into n,coverage_m
   from (select minute,(select count(*) from unnest(arr) x where mod(minute-coalesce((param->>('start'||x))::int,(starts->>x)::int)+1440,1440)<mod(coalesce((param->>('end'||x))::int,(ends->>x)::int)-coalesce((param->>('start'||x))::int,(starts->>x)::int)+1440,1440)) occ from generate_series(0,1439) minute) z;
   overlap_m:=overlap_m+n;missing_m:=missing_m+coverage_m;
   if n>0 then errs:=errs||jsonb_build_array(d::text||' · '||site||': turnos superpuestos');end if;
   if arr=ARRAY['A12','C12'] or arr=ARRAY['A8','B8','C8'] then
    if coverage_m>0 then errs:=errs||jsonb_build_array(d::text||' · '||site||': parámetros no cubren las 24 horas');end if;
   elsif site='TPP4' and (arr=ARRAY['A12'] or arr=ARRAY['A8','B8']) then
    select (value->>'nocturnos_posibles')::int into night_cap from jsonb_array_elements(ctx->'daily') where value->>'fecha'=d::text;
    if night_cap>=4 and (select (value->>'disponibles')::int from jsonb_array_elements(ctx->'daily') where value->>'fecha'=d::text)>=8 and privado_cctv.motor_cobertura_diaria_posible_v244(ctx,p_propuesta,d) then errs:=errs||jsonb_build_array(d::text||' · TPP4: falta prueba independiente de imposibilidad nocturna');end if;
    gaps:=gaps||jsonb_build_array(jsonb_build_object('fecha',d,'local',site,'horas',coverage_m/60.0,'motivo',case when night_cap<4 or (select (value->>'disponibles')::int from jsonb_array_elements(ctx->'daily') where value->>'fecha'=d::text)<8 then 'CAPACIDAD_NOCTURNA' else 'RESTRICCIONES_TRANSICION' end));
   else errs:=errs||jsonb_build_array(d::text||' · '||site||': esquema inválido o cobertura incompleta fuera de la excepción permitida');end if;
  end loop;
 end loop;
 return jsonb_build_object('status',case when jsonb_array_length(errs)=0 then 'PASS' else 'FAIL' end,'revision',p_revision,'errors',errs,'duplicidades_exactas',dup,'horas_superpuestas',overlap_m/60.0,'horas_sin_cobertura',missing_m/60.0,'excepciones',gaps);
end $function$;

CREATE OR REPLACE FUNCTION privado_cctv.guardar_estado(p_estado jsonb, p_revision bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare nueva bigint; actual bigint; bajas_prev jsonb;
begin
 if not exists(select 1 from public.administradores where usuario_id=(select auth.uid()) and activo) then raise exception 'Usuario no autorizado' using errcode='42501'; end if;
 if p_estado is null or p_estado->>'version' is distinct from '1' or jsonb_typeof(p_estado->'people') is distinct from 'array' or jsonb_array_length(p_estado->'people') not between 1 and 100 or pg_column_size(p_estado)>10000000 then raise exception 'Formato de respaldo inválido'; end if;
 if exists(select 1 from unnest(array['roster','holidays','rules','salaries','hr']) k where jsonb_typeof(p_estado->k) is distinct from 'object') then raise exception 'Faltan secciones del respaldo'; end if;
 if p_estado ? 'hrImports' and jsonb_typeof(p_estado->'hrImports') is distinct from 'object' then raise exception 'Importaciones inválidas'; end if;
 select revision into actual from public.control_sincronizacion where identificador=1 for update;
 if p_revision is distinct from actual then raise exception 'Conflicto de revisión; descarga la versión del servidor primero' using errcode='40001'; end if;
 select coalesce(configuracion->'bajas','{}'::jsonb) into bajas_prev from privado_cctv.planificacion_cctv where identificador=1;
 bajas_prev:=coalesce(bajas_prev,'{}'::jsonb);
 perform privado_cctv.validar_bajas_v246(jsonb_set(p_estado,'{hojas}',coalesce((select jsonb_agg(to_char(periodo,'YYYY-MM')) from public.hojas_rol),'[]'::jsonb)),bajas_prev,bajas_prev);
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
 return nueva;
end $function$;
