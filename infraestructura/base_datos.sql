-- Proyecto exclusivo: erscikvdyhxolnkygoga.
-- Ejecutar solo en una base nueva, tras comprobar el identificador.
-- No contiene información personal ni credenciales. Alta de administrador: manual, por UUID de Auth.
begin;
create table public.administradores (
  usuario_id uuid primary key references auth.users(id) on delete cascade,
  activo boolean not null default true,
  creado_en timestamptz not null default now()
);
create table public.locales (
  codigo text primary key check (codigo in ('TPP1','TPP2','TPP3','TPP4')),
  nombre text not null
);
insert into public.locales values ('TPP1','TPP1'),('TPP2','TPP2'),('TPP3','TPP3'),('TPP4','TPP4');
create table public.turnos_y_condiciones (
  codigo text primary key,
  nombre text not null,
  jornada_horas integer not null check (jornada_horas in (0,8,12)),
  color_cobertura text not null check (color_cobertura ~ '^#[0-9A-Fa-f]{6}$')
);
insert into public.turnos_y_condiciones values
('A8','Día 8 horas',8,'#D6C400'),('B8','Tarde 8 horas',8,'#FFC000'),('C8','Noche 8 horas',8,'#44546A'),('A12','Día 12 horas',12,'#00B050'),('C12','Noche 12 horas',12,'#8EA9DB'),('REM','Trabajo remoto',12,'#FFFF00'),
('D','Descanso',0,'#FFFF00'),('VAC','Vacaciones',0,'#92D050'),('PSG','Permiso sin goce',0,'#00B0F0'),('FALTO','Falta',0,'#FF0000'),('CUMP','Onomástico',0,'#70AD47'),('D-ELEC','Descanso electoral',0,'#FFC000'),('D-VOT','Descanso por votación',0,'#FFC000'),('DM','Descanso médico',0,'#00B0F0'),('F','Feriado no trabajado',0,'#E7E6E6'),('OTRO','Condición por validar',0,'#D9C2E9');
create table public.colaboradores (
  codigo text primary key check (codigo ~ '^[a-zA-Z0-9_-]{1,64}$'),
  nombre_completo text not null check (length(trim(nombre_completo)) between 1 and 200),
  local_habitual text not null references public.locales(codigo),
  orden integer not null check (orden>=0)
);
create table public.rol_servicios (
  colaborador_codigo text not null references public.colaboradores(codigo) on delete cascade,
  fecha date not null,
  turno_codigo text not null references public.turnos_y_condiciones(codigo),
  local_servicio text not null references public.locales(codigo),
  primary key(colaborador_codigo,fecha)
);
create table public.feriados (
  fecha date primary key,
  descripcion text not null
);
create table public.parametros_liquidacion (
  periodo date primary key check (extract(day from periodo)=1),
  valores jsonb not null check (jsonb_typeof(valores)='object')
);
create table public.remuneraciones (
  colaborador_codigo text not null references public.colaboradores(codigo) on delete cascade,
  periodo date not null check (extract(day from periodo)=1),
  sueldo_basico numeric(14,2) check (sueldo_basico>=0),
  asignacion_familiar boolean,
  otros_conceptos numeric(14,2) not null default 0 check (otros_conceptos>=0),
  estado_verificacion text not null,
  primary key(colaborador_codigo,periodo)
);
create table public.marcaciones_rrhh (
  colaborador_codigo text not null references public.colaboradores(codigo) on delete cascade,
  fecha date not null,
  horario text,
  entrada text,
  salida text,
  horas_25 numeric not null check(horas_25 between 0 and 24),
  horas_35 numeric not null check(horas_35 between 0 and 24),
  horas_100 numeric not null check(horas_100 between 0 and 24),
  datos_origen jsonb not null default '{}'::jsonb check(jsonb_typeof(datos_origen)='object'),
  primary key(colaborador_codigo,fecha)
);
create table public.importaciones_rrhh (
  periodo date primary key check(extract(day from periodo)=1),
  datos_importacion jsonb not null check(jsonb_typeof(datos_importacion)='object')
);
create table public.control_sincronizacion (
  identificador integer primary key check(identificador=1),
  revision bigint not null default 0 check(revision>=0),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid references auth.users(id)
);
insert into public.control_sincronizacion(identificador) values (1);
create table public.historial_sincronizacion (
  revision bigint primary key,
  fecha timestamptz not null default now(),
  usuario_id uuid references auth.users(id),
  colaboradores integer not null,
  jornadas integer not null,
  marcaciones integer not null
);
create index rol_servicios_fecha_idx on public.rol_servicios(fecha);
create index marcaciones_rrhh_fecha_idx on public.marcaciones_rrhh(fecha);
create index remuneraciones_periodo_idx on public.remuneraciones(periodo);
-- No se conceden permisos al visitante anónimo. El usuario autenticado debe estar habilitado.
alter table public.administradores enable row level security;
revoke all on public.administradores from public,anon,authenticated;
grant select on public.administradores to authenticated;
create policy consultar_propia_autorizacion on public.administradores for select to authenticated using(usuario_id=(select auth.uid()) and activo);
do $$
declare t text;
begin
  foreach t in array array['locales','turnos_y_condiciones','colaboradores','rol_servicios','feriados','parametros_liquidacion','remuneraciones','marcaciones_rrhh','importaciones_rrhh','control_sincronizacion','historial_sincronizacion']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy lectura_administrador on public.%I for select to authenticated using (exists(select 1 from public.administradores a where a.usuario_id=(select auth.uid()) and a.activo))',t);
  end loop;
end $$;
-- Solo funciones autorizadas pueden escribir; no hay GRANT de escritura en tablas al cliente.
-- Función privilegiada en esquema privado, con comprobación de administrador y bloqueo de revisión.
create schema if not exists privado_cctv;
revoke all on schema privado_cctv from public,anon,authenticated;
create or replace function privado_cctv.guardar_estado(p_estado jsonb,p_revision bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare nueva bigint; actual bigint;
begin
 if not exists(select 1 from public.administradores where usuario_id=(select auth.uid()) and activo) then raise exception 'Usuario no autorizado' using errcode='42501'; end if;
 if p_estado is null or p_estado->>'version' is distinct from '1' or jsonb_typeof(p_estado->'people') is distinct from 'array' or jsonb_array_length(p_estado->'people') not between 1 and 100 or pg_column_size(p_estado)>10000000 then raise exception 'Formato de respaldo inválido'; end if;
 if exists(select 1 from unnest(array['roster','holidays','rules','salaries','hr']) k where jsonb_typeof(p_estado->k) is distinct from 'object') then raise exception 'Faltan secciones del respaldo'; end if;
 if p_estado ? 'hrImports' and jsonb_typeof(p_estado->'hrImports') is distinct from 'object' then raise exception 'Importaciones inválidas'; end if;
 select revision into actual from public.control_sincronizacion where identificador=1 for update;
 if p_revision is distinct from actual then raise exception 'Conflicto de revisión; descarga la versión del servidor primero' using errcode='40001'; end if;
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
end $$;
revoke all on function privado_cctv.guardar_estado(jsonb,bigint) from public,anon,authenticated;
grant usage on schema privado_cctv to authenticated;
grant execute on function privado_cctv.guardar_estado(jsonb,bigint) to authenticated;
-- Envoltorio invoker: el esquema privado no se debe exponer en Data API.
create or replace function public.guardar_estado_cctv(p_estado jsonb,p_revision bigint) returns bigint language sql security invoker set search_path='' as $$ select privado_cctv.guardar_estado(p_estado,p_revision); $$;
revoke all on function public.guardar_estado_cctv(jsonb,bigint) from public,anon,authenticated;
grant execute on function public.guardar_estado_cctv(jsonb,bigint) to authenticated;
create or replace function public.leer_estado_cctv() returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r bigint;
begin
 if not exists(select 1 from public.administradores where usuario_id=(select auth.uid()) and activo) then raise exception 'Usuario no autorizado' using errcode='42501'; end if;
 select revision into r from public.control_sincronizacion where identificador=1;
 return jsonb_build_object('revision',r,'estado',case when r=0 then null else jsonb_build_object(
 'version',1,
 'people',coalesce((select jsonb_agg(jsonb_build_object('id',codigo,'name',nombre_completo,'home',local_habitual) order by orden) from public.colaboradores),'[]'::jsonb),
 'roster',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||fecha::text,jsonb_build_object('code',turno_codigo,'site',local_servicio)) from public.rol_servicios),'{}'::jsonb),
 'holidays',coalesce((select jsonb_object_agg(fecha::text,descripcion) from public.feriados),'{}'::jsonb),
 'rules',coalesce((select jsonb_object_agg(to_char(periodo,'YYYY-MM'),valores) from public.parametros_liquidacion),'{}'::jsonb),
 'salaries',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||to_char(periodo,'YYYY-MM'),jsonb_build_object('basic',sueldo_basico,'family',asignacion_familiar,'other',otros_conceptos,'status',estado_verificacion)) from public.remuneraciones),'{}'::jsonb),
 'hr',coalesce((select jsonb_object_agg(colaborador_codigo||'|'||fecha::text,datos_origen||jsonb_build_object('schedule',horario,'entry',entrada,'exit',salida,'h',jsonb_build_array(horas_25,horas_35,horas_100))) from public.marcaciones_rrhh),'{}'::jsonb),
 'hrImports',coalesce((select jsonb_object_agg(to_char(periodo,'YYYY-MM'),datos_importacion) from public.importaciones_rrhh),'{}'::jsonb)
 ) end);
end $$;
revoke all on function public.leer_estado_cctv() from public,anon,authenticated;
grant execute on function public.leer_estado_cctv() to authenticated;
commit;
