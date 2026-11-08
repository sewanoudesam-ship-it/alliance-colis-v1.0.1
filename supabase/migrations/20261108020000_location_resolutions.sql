BEGIN;

-- Lot 9.4 : preuve serveur temporaire d'une position utilisée par un devis.
-- Aucun historique métier existant n'est réécrit.
CREATE TABLE IF NOT EXISTS public.location_resolutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  purpose text NOT NULL,
  source text NOT NULL,
  provider text NOT NULL,
  provider_result_id text,
  query text,
  address_label text,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  accuracy_m double precision,
  confidence text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz NOT NULL,
  confirmed_latitude double precision,
  confirmed_longitude double precision,
  confirmation_method text,
  confirmed_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT location_resolutions_purpose_check CHECK (
    purpose IN ('customer_delivery', 'pickup', 'dropoff', 'courier_navigation')
  ),
  CONSTRAINT location_resolutions_source_check CHECK (
    source IN ('gps', 'geocoded_address', 'manual_pin')
  ),
  CONSTRAINT location_resolutions_provider_check CHECK (
    length(provider) BETWEEN 1 AND 80
  ),
  CONSTRAINT location_resolutions_latitude_check CHECK (
    latitude BETWEEN -90 AND 90
  ),
  CONSTRAINT location_resolutions_longitude_check CHECK (
    longitude BETWEEN -180 AND 180
  ),
  CONSTRAINT location_resolutions_not_zero_pair_check CHECK (
    NOT (latitude = 0 AND longitude = 0)
  ),
  CONSTRAINT location_resolutions_accuracy_check CHECK (
    accuracy_m IS NULL OR (accuracy_m >= 0 AND accuracy_m <= 1000)
  ),
  CONSTRAINT location_resolutions_confidence_check CHECK (
    confidence IS NULL OR confidence IN ('high', 'medium', 'low')
  ),
  CONSTRAINT location_resolutions_metadata_object_check CHECK (
    jsonb_typeof(metadata) = 'object'
  ),
  CONSTRAINT location_resolutions_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT location_resolutions_confirmed_pair_check CHECK (
    (confirmed_latitude IS NULL AND confirmed_longitude IS NULL)
    OR (confirmed_latitude BETWEEN -90 AND 90 AND confirmed_longitude BETWEEN -180 AND 180
      AND NOT (confirmed_latitude = 0 AND confirmed_longitude = 0))
  ),
  CONSTRAINT location_resolutions_confirmation_method_check CHECK (
    confirmation_method IS NULL OR confirmation_method IN ('exact_match', 'manual_pin')
  ),
  CONSTRAINT location_resolutions_confirmation_state_check CHECK (
    (confirmed_at IS NULL AND confirmation_method IS NULL
      AND confirmed_latitude IS NULL AND confirmed_longitude IS NULL)
    OR (confirmed_at IS NOT NULL AND confirmation_method IS NOT NULL
      AND confirmed_latitude IS NOT NULL AND confirmed_longitude IS NOT NULL)
  )
);

COMMENT ON TABLE public.location_resolutions IS
  'Résolutions de localisation créées par le backend, à durée courte et consommables une seule fois.';
COMMENT ON COLUMN public.location_resolutions.metadata IS
  'Métadonnées non secrètes produites ou validées côté serveur; jamais une autorité client.';

CREATE INDEX IF NOT EXISTS location_resolutions_user_active_idx
  ON public.location_resolutions (user_id, expires_at DESC)
  WHERE consumed_at IS NULL;

CREATE INDEX IF NOT EXISTS location_resolutions_expiry_idx
  ON public.location_resolutions (expires_at)
  WHERE consumed_at IS NULL;

ALTER TABLE public.location_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_resolutions FORCE ROW LEVEL SECURITY;

-- Les clients ne lisent ni n'écrivent directement les résolutions.
-- Les Edge Functions utilisent service_role, qui contourne RLS selon le contrat Supabase.
REVOKE ALL ON TABLE public.location_resolutions FROM PUBLIC, anon, authenticated;

COMMIT;
