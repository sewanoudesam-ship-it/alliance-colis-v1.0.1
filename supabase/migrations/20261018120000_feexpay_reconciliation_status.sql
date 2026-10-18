-- Lot 4 — statut explicite pour toute acceptation FeexPay inconnue.
-- Le schéma opérationnel est fourni par les migrations historiques/réconciliation;
-- cette migration refuse de continuer si l’enum de paiement attendu est absent.
DO $$
BEGIN
  IF pg_catalog.to_regtype('public.payment_status') IS NULL THEN
    RAISE EXCEPTION 'PAYMENT_BASE_SCHEMA_REQUIRED: public.payment_status is missing';
  END IF;
END;
$$;

ALTER TYPE public.payment_status
  ADD VALUE IF NOT EXISTS 'reconciliation_pending' AFTER 'processing';
