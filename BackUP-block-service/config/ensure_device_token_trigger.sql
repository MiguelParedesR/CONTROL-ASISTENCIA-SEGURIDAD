-- ?? Archivo original del sistema de bloqueo de dispositivos. Actualmente no usado en el proyecto principal.\n-- ensure_device_token_trigger.sql
-- 2025-10-12
-- Crear/asegurar trigger que genera un device_token cuando un dispositivo es autorizado
-- Diseñado para Supabase / Postgres
-- Instrucciones: ejecutar este script en Supabase SQL editor o en psql conectado a la BD.

-- 1) Habilitar extensión para generar UUID (pgcrypto). Si no está permitida, ver notas abajo.
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2) Asegurar tabla device_tokens (si no existe)
CREATE TABLE IF NOT EXISTS public.device_tokens (
  device_token text PRIMARY KEY,
  device_id_last text,
  created_at timestamptz DEFAULT now(),
  last_seen timestamptz,
  active boolean DEFAULT true
);

-- 3) Índice único por device_id_last para soportar ON CONFLICT / evitar duplicados
CREATE UNIQUE INDEX IF NOT EXISTS ux_device_tokens_device_id_last ON public.device_tokens (device_id_last);

-- 4) Función que crea token al autorizar (idempotente)
CREATE OR REPLACE FUNCTION public.fn_ensure_device_token_for_authorized()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_token text;
BEGIN
  -- Solo interesa cuando la fila es insertada o actualizada y queda activa
  IF (TG_OP = 'INSERT' OR TG_OP = 'UPDATE') THEN
    IF (NEW.activo IS TRUE) THEN
      -- Ver si ya existe token para este device_id
      SELECT device_token INTO v_token FROM public.device_tokens WHERE device_id_last = NEW.device_id LIMIT 1;
      IF v_token IS NULL THEN
        v_token := gen_random_uuid()::text; -- requiere pgcrypto
        BEGIN
          INSERT INTO public.device_tokens (device_token, device_id_last, created_at, active)
          VALUES (v_token, NEW.device_id::text, now(), true);
        EXCEPTION WHEN unique_violation THEN
          -- En caso de carrera, otra transacción ya insertó; ignoramos
          NULL;
        END;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 5) Trigger que llama la función tras INSERT/UPDATE cuando activo = true
DROP TRIGGER IF EXISTS trg_create_device_token_after_allow ON public.dispositivos_autorizados;
CREATE TRIGGER trg_create_device_token_after_allow
AFTER INSERT OR UPDATE ON public.dispositivos_autorizados
FOR EACH ROW
WHEN (NEW.activo IS TRUE)
EXECUTE FUNCTION public.fn_ensure_device_token_for_authorized();

-- 6) (Opcional) Tabla de auditoría para registrar quien autorizó (si la app puede pasar admin_id mediante columna o session)
-- CREATE TABLE IF NOT EXISTS public.device_tokens_audit (
--   id bigserial PRIMARY KEY,
--   device_id text,
--   device_token text,
--   action text,
--   performed_by text,
--   created_at timestamptz DEFAULT now()
-- );

-- NOTAS / ALTERNATIVAS:
-- * Si tu proyecto no permite la extensión pgcrypto, sustituye gen_random_uuid() por uuid_generate_v4() (requiere uuid-ossp)
-- * Si ninguna extensión está disponible, puedes usar un fallback simple:
--   (md5(random()::text || clock_timestamp()::text))
-- * Si deseas reemplazar el token existente en cada autorización en lugar de mantener el primero, cambia el INSERT ... ON CONFLICT
--   a: ON CONFLICT (device_id_last) DO UPDATE SET device_token = excluded.device_token, created_at = now(), active = true;

-- PRUEBAS RÁPIDAS (ejecutar tras aplicar):
-- INSERT INTO public.dispositivos_autorizados (device_id, activo, device_name) VALUES ('TEST-FP-TRG-01', true, 'PC-TRG');
-- SELECT * FROM public.device_tokens WHERE device_id_last = 'TEST-FP-TRG-01';

-- Si usas Supabase: pega esto en SQL editor y ejecútalo. Luego prueba INSERT o activa un registro existente y verifica device_tokens.
