BEGIN;

-- Lot 9.3 : repères locaux vérifiés pour améliorer la recherche d'adresse à Abidjan.
-- Les POI servent uniquement à proposer un lieu ; la résolution et la confirmation GPS
-- restent obligatoires avant devis ou commande.
CREATE TABLE IF NOT EXISTS public.points_of_interest (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  locality text NOT NULL DEFAULT 'Abidjan',
  neighborhood text,
  category text NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  source_provider text NOT NULL,
  source_id text NOT NULL,
  source_url text,
  verified_at timestamptz NOT NULL DEFAULT now(),
  verified_by text NOT NULL DEFAULT 'alliance_colis_data_review',
  active boolean NOT NULL DEFAULT true,
  search_document text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT points_of_interest_name_check CHECK (length(btrim(name)) BETWEEN 2 AND 180),
  CONSTRAINT points_of_interest_category_check CHECK (length(btrim(category)) BETWEEN 2 AND 80),
  CONSTRAINT points_of_interest_coordinates_check CHECK (
    latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180
    AND NOT (latitude = 0 AND longitude = 0)
  ),
  CONSTRAINT points_of_interest_source_check CHECK (length(btrim(source_provider)) BETWEEN 2 AND 80),
  CONSTRAINT points_of_interest_source_id_check CHECK (length(btrim(source_id)) BETWEEN 2 AND 160),
  CONSTRAINT points_of_interest_search_document_check CHECK (length(btrim(search_document)) BETWEEN 2 AND 600),
  CONSTRAINT points_of_interest_source_unique UNIQUE (source_provider, source_id)
);

COMMENT ON TABLE public.points_of_interest IS
  'Repères locaux vérifiés servant à améliorer la recherche ; jamais une preuve suffisante pour le devis ou la commande.';
COMMENT ON COLUMN public.points_of_interest.source_id IS
  'Identifiant stable chez la source de vérification, conservé pour la traçabilité et la mise à jour.';

CREATE INDEX IF NOT EXISTS points_of_interest_search_idx
  ON public.points_of_interest USING gin (to_tsvector('simple', search_document));
CREATE INDEX IF NOT EXISTS points_of_interest_active_zone_idx
  ON public.points_of_interest (active, locality, category);

ALTER TABLE public.points_of_interest ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.points_of_interest FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.points_of_interest FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.search_local_points_of_interest(
  p_query text,
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL,
  p_limit integer DEFAULT 5
)
RETURNS TABLE(
  id uuid,
  name text,
  aliases text[],
  locality text,
  neighborhood text,
  category text,
  latitude double precision,
  longitude double precision,
  source_provider text,
  source_id text,
  source_url text,
  distance_meters double precision,
  relevance real
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  WITH input AS (
    SELECT
      NULLIF(btrim(p_query), '') AS query,
      CASE WHEN p_latitude BETWEEN -90 AND 90 AND p_longitude BETWEEN -180 AND 180
        AND NOT (p_latitude = 0 AND p_longitude = 0)
        THEN p_latitude END AS latitude,
      CASE WHEN p_latitude BETWEEN -90 AND 90 AND p_longitude BETWEEN -180 AND 180
        AND NOT (p_latitude = 0 AND p_longitude = 0)
        THEN p_longitude END AS longitude,
      GREATEST(1, LEAST(COALESCE(p_limit, 5), 10)) AS result_limit
  ),
  candidates AS (
    SELECT
      poi.*,
      ts_rank_cd(to_tsvector('simple', poi.search_document), plainto_tsquery('simple', input.query)) AS text_relevance,
      CASE WHEN input.latitude IS NULL THEN NULL::double precision ELSE
        6371000 * 2 * asin(sqrt(
          power(sin(radians(poi.latitude - input.latitude) / 2), 2)
          + cos(radians(input.latitude)) * cos(radians(poi.latitude))
          * power(sin(radians(poi.longitude - input.longitude) / 2), 2)
        ))
      END AS gps_distance
    FROM public.points_of_interest AS poi
    CROSS JOIN input
    WHERE poi.active
      AND input.query IS NOT NULL
      AND to_tsvector('simple', poi.search_document) @@ plainto_tsquery('simple', input.query)
  )
  SELECT
    candidates.id,
    candidates.name,
    candidates.aliases,
    candidates.locality,
    candidates.neighborhood,
    candidates.category,
    candidates.latitude,
    candidates.longitude,
    candidates.source_provider,
    candidates.source_id,
    candidates.source_url,
    candidates.gps_distance AS distance_meters,
    candidates.text_relevance AS relevance
  FROM candidates
  ORDER BY candidates.text_relevance DESC,
    candidates.gps_distance NULLS LAST,
    candidates.name ASC
  LIMIT (SELECT result_limit FROM input);
$function$;

REVOKE ALL ON FUNCTION public.search_local_points_of_interest(text, double precision, double precision, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_local_points_of_interest(text, double precision, double precision, integer) TO service_role;

INSERT INTO public.points_of_interest (
  name, aliases, locality, neighborhood, category, latitude, longitude,
  source_provider, source_id, source_url, search_document
) VALUES
(
  'Marché de Bracodi',
  ARRAY['marche bracodi', 'bracodi', 'marche yopougon'],
  'Yopougon', 'Niangon nord', 'marketplace',
  5.3292423, -4.1052574,
  'openstreetmap', 'way/262167210',
  'https://www.openstreetmap.org/way/262167210',
  'Marché de Bracodi marche bracodi bracodi marche yopougon Yopougon Niangon nord Abidjan'
),
(
  'CHU de Yopougon',
  ARRAY['chu yopougon', 'centre hospitalier universitaire yopougon'],
  'Yopougon', 'Attié', 'hospital',
  5.3570551, -4.0851445,
  'openstreetmap', 'node/6968911556',
  'https://www.openstreetmap.org/node/6968911556',
  'CHU de Yopougon chu yopougon centre hospitalier universitaire yopougon Yopougon Attié Abidjan'
),
(
  'Université Félix Houphouët-Boigny',
  ARRAY['ufhb', 'universite de cocody', 'université de cocody'],
  'Cocody', 'Riviera 2', 'university',
  5.3427422, -3.9871308,
  'openstreetmap', 'way/327345646',
  'https://www.openstreetmap.org/way/327345646',
  'Université Félix Houphouët-Boigny ufhb universite de cocody université de cocody Cocody Riviera 2 Abidjan'
),
(
  'Gare d’Abobo',
  ARRAY['gare abobo', 'gare de abobo'],
  'Abobo', 'Sagbé', 'transport_hub',
  5.4194739, -4.0153480,
  'openstreetmap', 'node/10300373053',
  'https://www.openstreetmap.org/node/10300373053',
  'Gare d’Abobo gare abobo gare de abobo Abobo Sagbé Abidjan'
)
ON CONFLICT (source_provider, source_id) DO UPDATE SET
  name = EXCLUDED.name,
  aliases = EXCLUDED.aliases,
  locality = EXCLUDED.locality,
  neighborhood = EXCLUDED.neighborhood,
  category = EXCLUDED.category,
  latitude = EXCLUDED.latitude,
  longitude = EXCLUDED.longitude,
  source_url = EXCLUDED.source_url,
  search_document = EXCLUDED.search_document,
  verified_at = now(),
  verified_by = EXCLUDED.verified_by,
  active = true,
  updated_at = now();

COMMIT;
