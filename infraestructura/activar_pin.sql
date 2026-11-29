begin;
create or replace function privado_cctv.validar_acceso_libro(p_clave text) returns void language plpgsql stable security invoker set search_path='' as $$
begin
 if p_clave is null or p_clave !~ '^[0-9a-f]{64}$' then raise exception 'Sesión no válida' using errcode='42501'; end if;
 if not exists(select 1 from privado_cctv.sesiones_libro where huella=extensions.digest(p_clave,'sha256') and vence_en>now()) then raise exception 'Sesión vencida o no válida' using errcode='42501'; end if;
end $$;
create or replace function privado_cctv.canal_libro(p_clave text) returns text language sql stable security invoker set search_path='' as $$ select 'cctv-'||encode(extensions.digest(huella,'sha256'),'hex') from privado_cctv.acceso_libro where identificador=1 $$;
update privado_cctv.acceso_libro set huella=extensions.gen_random_bytes(32) where identificador=1;
commit;