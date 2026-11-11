-- Alliance Colis V1 — comptabilisation canonique des Payin FeexPay.
--
-- Un Payin payé est d'abord une recette du compte général Alliance Colis.
-- Il ne crédite jamais directement un wallet vendeur ou coursier.
-- Les wallets bénéficiaires sont alimentés uniquement par le règlement interne
-- différé, après confirmation de livraison et échéance métier.

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS financial_transactions_payment_reference_uq
  ON public.financial_transactions (reference_type, reference_id)
  WHERE reference_type = 'payment' AND reference_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.record_paid_payin_general_accounting()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $function$
DECLARE
  v_general_user_id uuid;
  v_general_wallet_id uuid;
BEGIN
  IF NEW.status <> 'paid'::public.payment_status
     OR (TG_OP = 'UPDATE' AND OLD.status = 'paid'::public.payment_status)
     OR NEW.amount IS NULL
     OR NEW.amount <= 0
     OR NEW.provider IS DISTINCT FROM 'feexpay' THEN
    RETURN NEW;
  END IF;

  -- Le compte général est le wallet système rattaché au profil admin
  -- Alliance Colis. La recherche par rôle/profil évite de figer un UUID généré.
  SELECT p.id, w.id
    INTO v_general_user_id, v_general_wallet_id
  FROM public.profiles p
  JOIN public.wallets w ON w.user_id = p.id AND w.wallet_type = 'system'
  WHERE 'admin'::public.user_role = ANY(p.roles)
  ORDER BY
    CASE WHEN lower(COALESCE(p.email, '')) = 'contact@alliancecolis.com' THEN 0 ELSE 1 END,
    p.created_at
  LIMIT 1;

  INSERT INTO public.financial_transactions
    (user_id, wallet_id, type, amount, reference_type, reference_id, description)
  VALUES
    (
      v_general_user_id,
      v_general_wallet_id,
      'payment',
      round(NEW.amount, 2),
      'payment',
      NEW.id,
      format('Payin FeexPay comptabilisé — référence %s', COALESCE(NEW.transaction_reference, NEW.id::text))
    )
  ON CONFLICT (reference_type, reference_id) WHERE reference_type = 'payment' AND reference_id IS NOT NULL
  DO NOTHING;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS record_paid_payin_general_accounting ON public.payments;
CREATE TRIGGER record_paid_payin_general_accounting
AFTER INSERT OR UPDATE OF status ON public.payments
FOR EACH ROW
EXECUTE FUNCTION public.record_paid_payin_general_accounting();

REVOKE ALL ON FUNCTION public.record_paid_payin_general_accounting() FROM PUBLIC, anon, authenticated;

-- Backfill des Payin déjà confirmés. Aucun wallet bénéficiaire n'est modifié.
INSERT INTO public.financial_transactions
  (user_id, wallet_id, type, amount, reference_type, reference_id, description)
SELECT
  p.id_admin,
  p.general_wallet_id,
  'payment',
  round(p.amount, 2),
  'payment',
  p.payment_id,
  format('Payin FeexPay comptabilisé — référence %s', COALESCE(p.transaction_reference, p.payment_id::text))
FROM (
  SELECT
    pay.id AS payment_id,
    pay.amount,
    pay.transaction_reference,
    pay.id AS payment_ref,
    admin.id AS id_admin,
    general_wallet.id AS general_wallet_id
  FROM public.payments pay
  LEFT JOIN LATERAL (
    SELECT p.id
    FROM public.profiles p
    WHERE 'admin'::public.user_role = ANY(p.roles)
    ORDER BY
      CASE WHEN lower(COALESCE(p.email, '')) = 'contact@alliancecolis.com' THEN 0 ELSE 1 END,
      p.created_at
    LIMIT 1
  ) admin ON true
  LEFT JOIN LATERAL (
    SELECT w.id
    FROM public.wallets w
    JOIN public.profiles p ON p.id = w.user_id
    WHERE w.wallet_type = 'system'
      AND 'admin'::public.user_role = ANY(p.roles)
    ORDER BY
      CASE WHEN lower(COALESCE(p.email, '')) = 'contact@alliancecolis.com' THEN 0 ELSE 1 END,
      p.created_at
    LIMIT 1
  ) general_wallet ON true
  WHERE pay.status = 'paid'::public.payment_status
    AND pay.provider = 'feexpay'
    AND pay.amount > 0
) p
ON CONFLICT (reference_type, reference_id) WHERE reference_type = 'payment' AND reference_id IS NOT NULL
DO NOTHING;

COMMENT ON TABLE public.financial_transactions IS
  'Grand livre financier Alliance Colis. Les Payin FeexPay y sont comptabilisés sur le compte général ; les crédits vendeur/coursier restent différés et séparés.';

COMMIT;
