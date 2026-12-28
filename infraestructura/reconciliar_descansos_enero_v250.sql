-- Reconciliación segura del próximo rol. Sólo mueve D provisionales de una hoja futura
-- sin turnos asignados para esa persona; nunca modifica historial, ausencias ni turnos reales.
do $function$
declare target date:='2027-01-01'; fin date:=(target+interval '1 month')::date; pol jsonb; p record; wrong date[]; missing date[]; moved int:=0; n int; rev bigint;
begin
 if target<=timezone('America/Lima',now())::date then raise exception 'El periodo ya no es futuro; no se corrige automáticamente';end if;
 select revision into rev from public.control_sincronizacion where identificador=1 for update;
 select configuracion->'descansoCorrelativo' into pol from privado_cctv.planificacion_cctv where identificador=1;
 for p in select codigo from public.colaboradores loop
  if exists(select 1 from public.rol_servicios r where r.colaborador_codigo=p.codigo and r.fecha>=target and r.fecha<fin and r.turno_codigo in ('A8','B8','C8','A12','C12','REM')) then continue;end if;
  select array_agg(r.fecha order by r.fecha) into wrong from public.rol_servicios r where r.colaborador_codigo=p.codigo and r.fecha>=target and r.fecha<fin and r.turno_codigo='D' and privado_cctv.descanso_correlativo_v250(pol,p.codigo,r.fecha) is false;
  if coalesce(cardinality(wrong),0)=0 then continue;end if;
  select array_agg(x.d::date order by x.d) into missing from generate_series(target::timestamp,(fin-1)::timestamp,'1 day') x(d) where privado_cctv.descanso_correlativo_v250(pol,p.codigo,x.d::date) is true and not exists(select 1 from public.rol_servicios r where r.colaborador_codigo=p.codigo and r.fecha=x.d::date);
  if cardinality(wrong) is distinct from cardinality(missing) then continue;end if;
  update public.rol_servicios r set fecha=m.new_date from unnest(wrong,missing) m(old_date,new_date) where r.colaborador_codigo=p.codigo and r.fecha=m.old_date and r.turno_codigo='D';
  get diagnostics n=row_count;
  if n<>cardinality(wrong) then raise exception 'Cambió la hoja; se revierte la corrección';end if;
  moved:=moved+n;
 end loop;
 if moved>0 then
  update public.control_sincronizacion set revision=revision+1,actualizado_en=now(),actualizado_por=null where identificador=1 returning revision into rev;
  insert into public.historial_sincronizacion(revision,usuario_id,colaboradores,jornadas,marcaciones) values(rev,null,(select count(*) from public.colaboradores),(select count(*) from public.rol_servicios),(select count(*) from public.marcaciones_rrhh));
 end if;
 raise notice 'Descansos provisionales movidos: %, revisión: %',moved,rev;
end $function$;

