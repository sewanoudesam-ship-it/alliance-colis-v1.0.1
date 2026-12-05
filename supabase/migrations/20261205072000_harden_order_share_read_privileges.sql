BEGIN;

-- Les écrans propriétaire et admin utilisent des RPC contrôlées. Aucun client
-- n’a besoin de lire les tables brutes contenant le hash du jeton ou le journal.
REVOKE SELECT ON TABLE public.order_share_links FROM authenticated;
REVOKE SELECT ON TABLE public.order_share_access_logs FROM authenticated;

-- Seule la projection minimale destinée au destinataire reste lisible pour
-- permettre à Supabase Realtime d’appliquer la policy RLS dédiée.
GRANT SELECT ON TABLE public.order_share_tracking TO authenticated;

COMMIT;
