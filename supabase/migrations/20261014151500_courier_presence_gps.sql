-- Alliance Colis — présence GPS coursier
-- Migration additive : ne modifie pas le paiement ni le workflow de commande.
-- Pré-requis : profiles.roles contient le rôle courier et profiles.is_active existe.

BEGIN;

CREATE TABLE IF NOT EXISTS public.courier_presence (
  courier_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_online boolean NOT NULL DEFAULT false,
  is_available boolean NOT NULL DEFAULT false,
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  last_seen_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT courier_presence_latitude_check
    CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  CONSTRAINT courier_presence_longitude_check
    CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  CONSTRAINT courier_presence_coordinate_pair_check
    CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT courier_presence_accuracy_check
    CHECK (accuracy_m IS NULL OR accuracy_m >= 0)
);

ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS courier_position_updated_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_courier_presence_online_available
  ON public.courier_presence (is_online, is_available, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_courier_presence_last_seen
  ON public.courier_presence (last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_deliveries_courier_position_updated_at
  ON public.deliveries (courier_position_updated_at DESC);

ALTER TABLE public.courier_presence ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.courier_presence FROM anon;
REVOKE ALL ON TABLE public.courier_presence FROM authenticated;
GRANT SELECT ON TABLE public.courier_presence TO authenticated;

DROP POLICY IF EXISTS courier_presence_select_self_or_admin ON public.courier_presence;
CREATE POLICY courier_presence_select_self_or_admin
  ON public.courier_presence
  FOR SELECT
  TO authenticated
  USING (
    courier_id = (SELECT auth.uid())
    OR public.is_admin_user()
  );

-- Le navigateur ne peut jamais écrire directement la présence.
-- Toutes les écritures passent par courier_update_presence().
DROP POLICY IF EXISTS courier_presence_no_direct_insert ON public.courier_presence;
DROP POLICY IF EXISTS courier_presence_no_direct_update ON public.courier_presence;
DROP POLICY IF EXISTS courier_presence_no_direct_delete ON public.courier_presence;

CREATE OR REPLACE FUNCTION public.courier_update_presence(
  p_is_online boolean,
  p_is_available boolean DEFAULT false,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_accuracy_m double precision DEFAULT NULL,
  p_delivery_id uuid DEFAULT NULL
)
RETURNS public.courier_presence
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_presence public.courier_presence;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.is_active = true
      AND 'courier'::public.user_role = ANY (p.roles)
  ) THEN
    RAISE EXCEPTION 'active courier role required';
  END IF;

  IF p_is_online THEN
    IF p_latitude IS NULL OR p_longitude IS NULL THEN
      RAISE EXCEPTION 'coordinates are required while online';
    END IF;

    IF p_latitude NOT BETWEEN -90 AND 90
       OR p_longitude NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'invalid GPS coordinates';
    END IF;

    IF p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
      RAISE EXCEPTION 'valid GPS accuracy is required';
    END IF;
  END IF;

  IF p_delivery_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.deliveries d
      WHERE d.id = p_delivery_id
        AND d.courier_id = v_user_id
        AND d.status::text IN ('accepted', 'picked_up', 'in_progress')
    ) THEN
      RAISE EXCEPTION 'delivery is not assigned to the active courier';
    END IF;
  END IF;

  INSERT INTO public.courier_presence (
    courier_id,
    is_online,
    is_available,
    latitude,
    longitude,
    accuracy_m,
    last_seen_at,
    updated_at
  )
  VALUES (
    v_user_id,
    p_is_online,
    CASE WHEN p_is_online THEN p_is_available ELSE false END,
    CASE WHEN p_is_online THEN p_latitude ELSE NULL END,
    CASE WHEN p_is_online THEN p_longitude ELSE NULL END,
    CASE WHEN p_is_online THEN p_accuracy_m ELSE NULL END,
    now(),
    now()
  )
  ON CONFLICT (courier_id) DO UPDATE
  SET is_online = EXCLUDED.is_online,
      is_available = EXCLUDED.is_available,
      latitude = EXCLUDED.latitude,
      longitude = EXCLUDED.longitude,
      accuracy_m = EXCLUDED.accuracy_m,
      last_seen_at = EXCLUDED.last_seen_at,
      updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_presence;

  IF p_delivery_id IS NOT NULL AND p_is_online THEN
    UPDATE public.deliveries
    SET courier_lat = p_latitude,
        courier_lng = p_longitude,
        courier_position_updated_at = now()
    WHERE id = p_delivery_id
      AND courier_id = v_user_id
      AND status::text IN ('accepted', 'picked_up', 'in_progress');
  END IF;

  RETURN v_presence;
END;
$$;

REVOKE ALL ON FUNCTION public.courier_update_presence(
  boolean, boolean, double precision, double precision, double precision, uuid
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.courier_update_presence(
  boolean, boolean, double precision, double precision, double precision, uuid
) TO authenticated;

COMMIT;
