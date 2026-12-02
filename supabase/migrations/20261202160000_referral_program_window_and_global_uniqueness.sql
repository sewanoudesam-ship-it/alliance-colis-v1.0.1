-- Alliance Colis — fenêtre d’exposition du programme et unicité historique du filleul
-- Une campagne n’est active qu’entre ses dates réelles. Hors fenêtre, le programme est masqué.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_referral_program_status()
RETURNS TABLE (
  is_active boolean,
  campaign_id uuid,
  starts_at timestamptz,
  closes_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH active_campaign AS (
    SELECT c.id, c.starts_at, c.closes_at
    FROM public.referral_campaigns AS c
    WHERE c.status = 'active'
      AND c.starts_at IS NOT NULL
      AND c.starts_at <= now()
      AND c.closes_at IS NOT NULL
      AND c.closes_at > now()
    ORDER BY c.starts_at DESC, c.created_at DESC
    LIMIT 1
  )
  SELECT true, id, starts_at, closes_at FROM active_campaign
  UNION ALL
  SELECT false, NULL::uuid, NULL::timestamptz, NULL::timestamptz
  WHERE NOT EXISTS (SELECT 1 FROM active_campaign);
$$;

REVOKE ALL ON FUNCTION public.get_referral_program_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_referral_program_status() TO anon, authenticated;

-- Aucun filleul ne peut être rattaché à une autre campagne, même après clôture.
CREATE UNIQUE INDEX IF NOT EXISTS referral_relationships_one_campaign_per_referred_idx
  ON public.referral_relationships (referred_user_id);

COMMIT;
