-- Appareils FCM Android. Aucun accès direct client : les écritures passent par des RPC authentifiées.
CREATE TABLE IF NOT EXISTS public.mobile_update_push_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  app_id text NOT NULL CHECK (app_id IN ('com.alliancecolis.client', 'com.alliancecolis.pro')),
  fcm_token text NOT NULL UNIQUE CHECK (length(btrim(fcm_token)) BETWEEN 1 AND 4096),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mobile_update_push_devices_app_updated_idx
  ON public.mobile_update_push_devices (app_id, updated_at DESC);

ALTER TABLE public.mobile_update_push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_update_push_devices FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mobile_update_push_devices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mobile_update_push_devices TO service_role;

CREATE OR REPLACE FUNCTION public.register_mobile_update_device(
  p_fcm_token text,
  p_app_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;
  IF p_app_id NOT IN ('com.alliancecolis.client', 'com.alliancecolis.pro') THEN
    RAISE EXCEPTION 'invalid_app_id' USING ERRCODE = '22023';
  END IF;
  IF p_fcm_token IS NULL OR length(btrim(p_fcm_token)) NOT BETWEEN 1 AND 4096 THEN
    RAISE EXCEPTION 'invalid_fcm_token' USING ERRCODE = '22023';
  END IF;

  -- Un token appartient à un seul compte/appareil actif; une reconnexion le rattache au compte courant.
  INSERT INTO public.mobile_update_push_devices (user_id, app_id, fcm_token)
  VALUES (v_user_id, p_app_id, btrim(p_fcm_token))
  ON CONFLICT (fcm_token)
  DO UPDATE SET user_id = EXCLUDED.user_id, app_id = EXCLUDED.app_id, updated_at = now();
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.unregister_mobile_update_device(p_fcm_token text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;
  IF p_fcm_token IS NULL OR length(btrim(p_fcm_token)) NOT BETWEEN 1 AND 4096 THEN
    RAISE EXCEPTION 'invalid_fcm_token' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.mobile_update_push_devices
  WHERE user_id = v_user_id AND fcm_token = btrim(p_fcm_token);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.register_mobile_update_device(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.unregister_mobile_update_device(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_mobile_update_device(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unregister_mobile_update_device(text) TO authenticated;
