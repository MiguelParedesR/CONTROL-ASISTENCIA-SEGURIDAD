-- Esquema de memoria de planificación. Los datos históricos y las semillas
-- se importan y verifican en Supabase; nunca se incluyen en el repositorio público.
create table if not exists privado_cctv.historial_colaborador (
 colaborador_codigo text not null references public.colaboradores(codigo), fecha date not null,
 turno_codigo text not null, local_servicio text not null check(local_servicio in ('TPP1','TPP2','TPP3','TPP4')),
 naturaleza text not null check(naturaleza in ('historico_excel','ejemplo_manual')),
 fuente text not null, importado_en timestamptz not null default now(),
 primary key(colaborador_codigo,fecha,naturaleza)
);
alter table privado_cctv.historial_colaborador enable row level security;
revoke all on privado_cctv.historial_colaborador from public,anon,authenticated;
create or replace view privado_cctv.historial_colaborador_unificado with(security_invoker=true) as
 select distinct on(colaborador_codigo,fecha) colaborador_codigo,fecha,turno_codigo,local_servicio,naturaleza,fuente from (
 select colaborador_codigo,fecha,turno_codigo,local_servicio,'rol_guardado'::text naturaleza,'Supabase'::text fuente,1 prioridad from public.rol_servicios
 union all select colaborador_codigo,fecha,turno_codigo,local_servicio,naturaleza,fuente,2 from privado_cctv.historial_colaborador where naturaleza='historico_excel'
 ) h order by colaborador_codigo,fecha,prioridad;
revoke all on privado_cctv.historial_colaborador_unificado from public,anon,authenticated;
create table if not exists privado_cctv.motor_aprendizaje (
 version text primary key, registrado_en timestamptz not null default now(), restricciones_antes jsonb not null, restricciones_despues jsonb not null, criterio jsonb not null
);
alter table privado_cctv.motor_aprendizaje enable row level security;
revoke all on privado_cctv.motor_aprendizaje from public,anon,authenticated;
create table if not exists privado_cctv.motor_semillas_verificadas(
 periodo date not null, huella text not null, propuesta jsonb not null, auditoria jsonb not null,
 algoritmo text not null, creado_en timestamptz not null default now(), primary key(periodo,huella),
 check(auditoria->>'status'='PASS')
);
alter table privado_cctv.motor_semillas_verificadas enable row level security;
revoke all on privado_cctv.motor_semillas_verificadas from public,anon,authenticated;

CREATE OR REPLACE FUNCTION privado_cctv.motor_contexto_v21(p_mes date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cfg jsonb; restr jsonb; reg jsonb; roster jsonb; ref jsonb; vac jsonb; onom jsonb; cal jsonb:='{}'; hist jsonb:='{}'; ctx jsonb; proof jsonb:='[]'; daily jsonb:='[]'; per jsonb; p record; d date; first_day date; last_day date; k text; v jsonb; c text; prev text; last_work text; prev_cycle text; streak int; anchor boolean; seen_rest boolean; reset_vac boolean; active boolean; cycle_no int; mode text; night_domain text; item jsonb; wd int; n int; cap int; min_night int; forced_night int; ids jsonb; revision_no bigint;
begin
 if p_mes is null or p_mes<>date_trunc('month',p_mes)::date or p_mes<'2000-01-01' or p_mes>'2100-12-01' then raise exception 'Periodo inválido'; end if;
 first_day:=p_mes;last_day:=(p_mes+interval '1 month - 1 day')::date;
 select revision into revision_no from public.control_sincronizacion where identificador=1;
 select coalesce(configuracion,'{}'::jsonb) into cfg from privado_cctv.planificacion_cctv where identificador=1;
 restr:=coalesce(cfg->'restricciones','{}');reg:=coalesce(restr->'reglas','{}');ref:=coalesce(cfg->'referencia','{}');vac:=coalesce(cfg->'vacaciones','{}');onom:=coalesce(cfg->'onomasticos','{}');
 select coalesce(jsonb_object_agg(colaborador_codigo||'|'||fecha::text,jsonb_build_object('code',turno_codigo,'site',local_servicio)),'{}') into roster from privado_cctv.historial_colaborador_unificado where fecha>=first_day-62 and fecha<=last_day and (fecha<first_day or naturaleza='rol_guardado');
 roster:=coalesce((select jsonb_object_agg(key,value) from jsonb_each(ref) where split_part(key,'|',2) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and split_part(key,'|',2)>= (first_day-62)::text and split_part(key,'|',2)<first_day::text),'{}'::jsonb)||roster;
 for p in select codigo,nombre_completo,local_habitual from public.colaboradores order by orden loop
  streak:=0; anchor:=false;seen_rest:=false;reset_vac:=false;last_work:=null;prev_cycle:=null;prev:=null;
  for i in 1..62 loop
   k:=p.codigo||'|'||(first_day-i)::text;
   v:=coalesce(roster->k,ref->k,vac->k);c:=v->>'code';
   if i=1 then prev:=c;end if;
   if c is null or c='OTRO' then exit;end if;
   if c='VAC' then anchor:=true;reset_vac:=true;exit;end if;
   if c='D' then anchor:=true;if seen_rest and prev_cycle is not null then exit;end if;seen_rest:=true;continue;end if;
   if c in ('A8','A12','B8','C8','C12','REM') then
    if seen_rest then if prev_cycle is null then prev_cycle:=c;end if;
    else streak:=streak+1;if last_work is null then last_work:=c;end if;end if;
   end if;
  end loop;
  hist:=hist||jsonb_build_object(p.codigo,jsonb_build_object('anchor',anchor,'streak',streak,'last',last_work,'prior',prev_cycle,'vac_reset',reset_vac,'previous',prev));
  cycle_no:=0;active:=streak>0;
  if active then night_domain:=case when last_work in ('C8','C12') then 'night' else 'day' end;
  elsif not reset_vac and prev_cycle in ('C8','C12') then night_domain:='day';else night_domain:='either';end if;
  mode:='either';
  for d in select x::date from generate_series(first_day::timestamp,last_day::timestamp,'1 day') x loop
   k:=p.codigo||'|'||d::text;v:=roster->k;c:=v->>'code';wd:=extract(dow from d)::int;
   if vac ? k or c='VAC' then c:='VAC';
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
    if c='D' or c='VAC' then
     if active then cycle_no:=cycle_no+1;mode:='either';active:=false;end if;
     if c='VAC' then mode:='either';end if;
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
    if c is null or c in ('D','VAC') then exit;end if;if c='B8' then b8:=b8+1;end if;
   end loop;
  end if;
  for d in select x::date from generate_series(first_day::timestamp,last_day::timestamp,'1 day') x loop
   k:=p_id||'|'||d::text;v:=p_propuesta->k;c:=v->>'code';site:=v->>'site';w:=cal->k;
   if c is null or site is null or site not in ('TPP1','TPP2','TPP3','TPP4') then errs:=errs||jsonb_build_array(k||': celda ausente o inválida');continue;end if;
   if w->>'code'<>'WORK' then
    if c is distinct from w->>'code' or site is distinct from w->>'site' then errs:=errs||jsonb_build_array(k||': condición protegida o descanso alterado');end if;
    if c in ('D','VAC') then if in_cycle then prior_night:=current_night;end if;if c='VAC' then prior_night:=false;end if;in_cycle:=false;b8:=0;end if;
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
    if night_cap>=4 and (select (value->>'disponibles')::int from jsonb_array_elements(ctx->'daily') where value->>'fecha'=d::text)>=8 then errs:=errs||jsonb_build_array(d::text||' · TPP4: falta prueba independiente de imposibilidad nocturna');end if;
    gaps:=gaps||jsonb_build_array(jsonb_build_object('fecha',d,'local',site,'horas',coverage_m/60.0,'motivo','CAPACIDAD_NOCTURNA'));
   else errs:=errs||jsonb_build_array(d::text||' · '||site||': esquema inválido o cobertura incompleta fuera de la excepción permitida');end if;
  end loop;
 end loop;
 return jsonb_build_object('status',case when jsonb_array_length(errs)=0 then 'PASS' else 'FAIL' end,'revision',p_revision,'errors',errs,'duplicidades_exactas',dup,'horas_superpuestas',overlap_m/60.0,'horas_sin_cobertura',missing_m/60.0,'excepciones',gaps);
end $function$;

CREATE OR REPLACE FUNCTION privado_cctv.motor_huella_v21(c jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select encode(extensions.digest(jsonb_build_object(
 'mes',c->'mes','people',c->'people','calendar',c->'calendar',
 'history',c->'history','restricciones',c->'restricciones','aprendizaje',c->'aprendizaje',
 'rules',c->'rules','holidays',c->'holidays','ejemplo',c->'ejemplo',
 'prev',coalesce((select jsonb_object_agg(key,value) from jsonb_each(c->'roster') where split_part(key,'|',2)<(c->>'mes')||'-01'),'{}'::jsonb)
 )::text,'sha256'),'hex') $function$;

CREATE OR REPLACE FUNCTION privado_cctv.motor_perfil_v21(p_mes date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 with h as materialized(
 select colaborador_codigo,fecha,turno_codigo,local_servicio
 from privado_cctv.historial_colaborador_unificado where fecha<p_mes
 ), slots as (
 select colaborador_codigo,local_servicio||'|'||turno_codigo slot,count(*) n
 from h where turno_codigo in ('A8','A12','B8','C8','C12')
 group by 1,2
 ), sp as (select colaborador_codigo,jsonb_object_agg(slot,n) j from slots group by 1),
 tr as (select colaborador_codigo,fecha,turno_codigo,lag(turno_codigo) over(partition by colaborador_codigo order by fecha) previo,lag(fecha) over(partition by colaborador_codigo order by fecha) fecha_previa from h),
 ts as (select colaborador_codigo,previo||'>'||turno_codigo salto,count(*) n from tr where fecha=fecha_previa+1 and previo in ('A8','A12','B8','C8','C12') and turno_codigo in ('A8','A12','B8','C8','C12') group by 1,2),
 tp as (select colaborador_codigo,jsonb_object_agg(salto,n) j from ts group by 1),
 hp as (select colaborador_codigo,count(*) n,min(fecha) inicio,max(fecha) fin from h group by 1)
 select coalesce(jsonb_object_agg(p.codigo,jsonb_build_object('jornadas',coalesce(hp.n,0),'desde',hp.inicio,'hasta',hp.fin,'puestos',coalesce(sp.j,'{}'),'transiciones',coalesce(tp.j,'{}'))),'{}') from public.colaboradores p left join sp on sp.colaborador_codigo=p.codigo left join tp on tp.colaborador_codigo=p.codigo left join hp on hp.colaborador_codigo=p.codigo
$function$;

CREATE OR REPLACE FUNCTION privado_cctv.motor_contexto_api_v20(p_clave text, p_mes date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c jsonb; h text; sem jsonb;
begin
 perform privado_cctv.validar_acceso_libro(p_clave);
 c:=privado_cctv.motor_contexto_v21(p_mes);
 h:=privado_cctv.motor_huella_v21(c);
 select propuesta into sem from privado_cctv.motor_semillas_verificadas where periodo=p_mes and huella=h;
 return c||jsonb_build_object('huella',h,'semilla',sem,'perfil',privado_cctv.motor_perfil_v21(p_mes));
end $function$;

CREATE OR REPLACE FUNCTION privado_cctv.motor_auditar_api_v20(p_clave text, p_mes date, p_revision bigint, p_propuesta jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ begin perform privado_cctv.validar_acceso_libro(p_clave);return privado_cctv.motor_auditar_v21(p_mes,p_revision,p_propuesta);end $function$;
revoke all on function privado_cctv.motor_contexto_v21(date) from public,anon,authenticated;
revoke all on function privado_cctv.motor_auditar_v21(date,bigint,jsonb) from public,anon,authenticated;
revoke all on function privado_cctv.motor_huella_v21(jsonb) from public,anon,authenticated;
revoke all on function privado_cctv.motor_perfil_v21(date) from public,anon,authenticated;
revoke all on function privado_cctv.motor_contexto_api_v20(text,date) from public,anon,authenticated;
grant execute on function privado_cctv.motor_contexto_api_v20(text,date) to anon,authenticated;
revoke all on function privado_cctv.motor_auditar_api_v20(text,date,bigint,jsonb) from public,anon,authenticated;
grant execute on function privado_cctv.motor_auditar_api_v20(text,date,bigint,jsonb) to anon,authenticated;
