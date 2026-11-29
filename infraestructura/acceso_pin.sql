begin;
create table privado_cctv.configuracion_pin(
 identificador integer primary key check(identificador=1),
 huella text not null,
 fallos integer not null default 0 check(fallos between 0 and 5),
 bloqueado_hasta timestamptz
);
create table privado_cctv.sesiones_libro(
 huella bytea primary key check(octet_length(huella)=32),
 creado_en timestamptz not null default now(),
 vence_en timestamptz not null
);
alter table privado_cctv.configuracion_pin enable row level security;
alter table privado_cctv.sesiones_libro enable row level security;
revoke all on privado_cctv.configuracion_pin,privado_cctv.sesiones_libro from public,anon,authenticated;
create function privado_cctv.iniciar_sesion_pin(p_pin text) returns jsonb language plpgsql security definer set search_path='' as $$
declare c privado_cctv.configuracion_pin%rowtype; t text; f integer; v timestamptz;
begin
 select * into c from privado_cctv.configuracion_pin where identificador=1 for update;
 if not found then return jsonb_build_object('ok',false,'mensaje','Acceso no configurado'); end if;
 if c.bloqueado_hasta>clock_timestamp() then return jsonb_build_object('ok',false,'mensaje','Demasiados intentos. Espera 10 minutos.'); end if;
 if c.bloqueado_hasta is not null then c.fallos:=0; end if;
 if p_pin is null or p_pin !~ '^[0-9]{3,12}$' or extensions.crypt(p_pin,c.huella) is distinct from c.huella then
   f:=least(5,c.fallos+1);
   update privado_cctv.configuracion_pin set fallos=f,bloqueado_hasta=case when f=5 then clock_timestamp()+interval '10 minutes' else null end where identificador=1;
   return jsonb_build_object('ok',false,'mensaje',case when f=5 then 'Demasiados intentos. Espera 10 minutos.' else 'PIN incorrecto.' end);
 end if;
 update privado_cctv.configuracion_pin set fallos=0,bloqueado_hasta=null where identificador=1;
 delete from privado_cctv.sesiones_libro where vence_en<=clock_timestamp();
 t:=encode(extensions.gen_random_bytes(32),'hex');v:=clock_timestamp()+interval '12 hours';
 insert into privado_cctv.sesiones_libro(huella,vence_en) values(extensions.digest(t,'sha256'),v);
 return jsonb_build_object('ok',true,'token',t,'vence_en',v);
end $$;
create function privado_cctv.cerrar_sesion_pin(p_clave text) returns void language plpgsql security definer set search_path='' as $$
begin
 if p_clave is not null and p_clave ~ '^[0-9a-f]{64}$' then delete from privado_cctv.sesiones_libro where huella=extensions.digest(p_clave,'sha256'); end if;
end $$;
revoke all on function privado_cctv.iniciar_sesion_pin(text),privado_cctv.cerrar_sesion_pin(text) from public,anon,authenticated;
grant execute on function privado_cctv.iniciar_sesion_pin(text),privado_cctv.cerrar_sesion_pin(text) to anon,authenticated;
create function public.iniciar_sesion_cctv(p_pin text) returns jsonb language sql security invoker set search_path='' as $$ select privado_cctv.iniciar_sesion_pin(p_pin) $$;
create function public.cerrar_sesion_cctv(p_clave text) returns void language sql security invoker set search_path='' as $$ select privado_cctv.cerrar_sesion_pin(p_clave) $$;
revoke all on function public.iniciar_sesion_cctv(text),public.cerrar_sesion_cctv(text) from public,anon,authenticated;
grant execute on function public.iniciar_sesion_cctv(text),public.cerrar_sesion_cctv(text) to anon,authenticated;
commit;
