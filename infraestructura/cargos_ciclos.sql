begin;
create or replace function privado_cctv.validar_restricciones(r jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare k text; v jsonb; campo text; permitido text[]; dias jsonb; f jsonb;
begin
 if jsonb_typeof(r) is distinct from 'object' or exists(select 1 from jsonb_object_keys(r) x where x not in ('sinNoche','diaFijo','localesProhibidos','turnosProhibidos','transicionesPermitidas','cargos','reglas')) then raise exception 'Restricciones inválidas'; end if;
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
 if jsonb_typeof(coalesce(r->'transicionesPermitidas','{}'::jsonb)) is distinct from 'object' then raise exception 'Rotaciones inválidas'; end if;
 for k,v in select * from jsonb_each(coalesce(r->'transicionesPermitidas','{}'::jsonb)) loop
  if not exists(select 1 from public.colaboradores where codigo=k) or jsonb_typeof(v) is distinct from 'array' then raise exception 'Rotación individual inválida'; end if;
  if jsonb_array_length(v)>4 or exists(select 1 from jsonb_array_elements(v) x where jsonb_typeof(x)<>'string' or x#>>'{}' not in ('B8>A8','B8>A12','C8>B8','C12>B8')) then raise exception 'Rotación no reconocida'; end if;
 end loop;
 if jsonb_typeof(coalesce(r->'cargos','{}'::jsonb)) is distinct from 'object' then raise exception 'Cargos inválidos'; end if;
 for k,v in select * from jsonb_each(coalesce(r->'cargos','{}'::jsonb)) loop
  if not exists(select 1 from public.colaboradores where codigo=k) or jsonb_typeof(v) is distinct from 'string' or v#>>'{}' not in ('operador','asistente','asistente_prioritario') then raise exception 'Cargo inválido'; end if;
 end loop;
 if (select count(*) from jsonb_each_text(coalesce(r->'cargos','{}'::jsonb)) x where x.value='asistente_prioritario')>1 then raise exception 'Solo un asistente prioritario'; end if;
 if r ? 'reglas' then
  v:=r->'reglas';
  if jsonb_typeof(v) is distinct from 'object' or coalesce(v->>'jornadas','') !~ '^[1-7]$' or coalesce(v->>'maxB8','') !~ '^[0-7]$' or jsonb_typeof(v->'finSemana') is distinct from 'boolean' or jsonb_typeof(v->'prioridadPersonas') is distinct from 'boolean' or (v ? 'continuidadCiclo' and jsonb_typeof(v->'continuidadCiclo') is distinct from 'boolean') or (v ? 'prioridadCargo' and jsonb_typeof(v->'prioridadCargo') is distinct from 'boolean') then raise exception 'Reglas generales inválidas'; end if;
 end if;
end $$;
revoke all on function privado_cctv.validar_restricciones(jsonb) from public,anon,authenticated;

commit;