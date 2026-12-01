-- Alliance Colis — Parrainage : source de taux PDF et retraite du calcul legacy
-- Source métier : Programme de Parrainage, version révisée du 13 novembre 2026.
-- Additif sans backfill : aucun ledger, wallet ou historique n'est modifié.
-- Les anciennes migrations restent immuables ; ce fichier neutralise leurs fonctions
-- lorsqu'elles existent encore dans une base déjà migrée.

BEGIN;

-- Le programme est universel pour les comptes actifs participant comme client,
-- coursier, boutique ou vendeur numérique. Les validations professionnelles
-- restent gérées par les contrôles d'activation propres à chaque activité.
CREATE OR REPLACE FUNCTION public.is_referral_program_participant()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active IS TRUE
      AND p.roles && ARRAY[
        'customer'::public.user_role,
        'seller'::public.user_role,
        'courier'::public.user_role
      ]
  );
$$;

REVOKE ALL ON FUNCTION public.is_referral_program_participant() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_referral_program_participant() TO authenticated;

-- Le moteur permanent privé est l'unique chemin de calcul. Les fonctions
-- historiques sont conservées sans calcul ni écriture afin de ne pas casser une
-- dépendance de trigger résiduelle et de ne plus produire un taux obsolète.
CREATE OR REPLACE FUNCTION public._record_referral_acquired_commission(p_commission_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public._record_referral_acquired_courier_payout(p_payout_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_referral_courier_payout_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public._record_referral_acquired_commission(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._record_referral_acquired_courier_payout(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.handle_referral_courier_payout_insert()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
