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
    if c is null or c in ('D','VAC','RENUNCIA','CESE','INHABILITADO') or privado_cctv.descanso_correlativo_v247(ctx->'descansoCorrelativo',p_id,first_day-i) is true then exit;end if;if c='B8' then b8:=b8+1;end if;
   end loop;
  end if;
  for d in select x::date from generate_series(first_day::timestamp,last_day::timestamp,'1 day') x loop
   k:=p_id||'|'||d::text;v:=p_propuesta->k;c:=v->>'code';site:=v->>'site';w:=cal->k;
   if c is null or site is null or site not in ('TPP1','TPP2','TPP3','TPP4') then errs:=errs||jsonb_build_array(k||': celda ausente o inválida');continue;end if;
   if coalesce(d >= (ctx->'descansoCorrelativo'->>'desde')::date,false) then
    if c='D' and privado_cctv.descanso_correlativo_v247(ctx->'descansoCorrelativo',p_id,d) is distinct from true then errs:=errs||jsonb_build_array(k||': descanso fuera de la secuencia correlativa');end if;
    if c=any(work_codes||array['REM']) and privado_cctv.descanso_correlativo_v247(ctx->'descansoCorrelativo',p_id,d) is distinct from false then errs:=errs||jsonb_build_array(k||': trabajo prohibido en descanso correlativo o sin ancla');end if;
   end if;
   if w->>'code'<>'WORK' then
    if c is distinct from w->>'code' or site is distinct from w->>'site' then errs:=errs||jsonb_build_array(k||': condición protegida o descanso alterado');end if;
    if c in ('D','VAC','RENUNCIA','CESE','INHABILITADO') or coalesce((w->>'descansoProgramado')::boolean,false) then if in_cycle then prior_night:=current_night;end if;if c in ('VAC','RENUNCIA','CESE','INHABILITADO') then prior_night:=false;end if;in_cycle:=false;b8:=0;end if;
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
   -- La falta de dotación no invalida una propuesta exclusiva. Se mide y declara cada hueco.
   if coverage_m>0 then
    gaps:=gaps||jsonb_build_array(jsonb_build_object('fecha',d,'local',site,'horas',coverage_m/60.0,'motivo','COBERTURA_PARCIAL_RESTRICCIONES'));
   end if;
  end loop;
 end loop;
 return jsonb_build_object('status',case when jsonb_array_length(errs)=0 then 'PASS' else 'FAIL' end,'revision',p_revision,'errors',errs,'duplicidades_exactas',dup,'horas_superpuestas',overlap_m/60.0,'horas_sin_cobertura',missing_m/60.0,'excepciones',gaps);
end $function$
;
