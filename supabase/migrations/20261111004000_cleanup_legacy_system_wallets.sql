-- Alliance Colis V1 — nettoyage transactionnel des wallets system historiques.
--
-- Garde-fous :
--   * les deux wallets positifs audités doivent représenter exactement 12 600 FCFA ;
--   * leurs écritures wallet sont transférées au compte général avant suppression ;
--   * les wallets vendeur/coursier vides sont convertis, jamais supprimés ;
--   * seuls les wallets customer vides et sans dépendance sont supprimés ;
--   * toute divergence provoque un rollback complet.

BEGIN;

DO $function$
DECLARE
  v_general_user_id uuid;
  v_general_wallet_id uuid;
  v_positive_count integer;
  v_positive_total numeric;
  v_customer_empty_count integer;
  v_role_wallet_count integer;
  v_wallet_id uuid;
  v_has_dependency boolean;
BEGIN
  SELECT p.id, w.id
    INTO v_general_user_id, v_general_wallet_id
  FROM public.profiles p
  JOIN public.wallets w ON w.user_id = p.id AND w.wallet_type = 'system'
  WHERE 'admin'::public.user_role = ANY(p.roles)
  ORDER BY
    CASE WHEN lower(COALESCE(p.email, '')) = 'contact@alliancecolis.com' THEN 0 ELSE 1 END,
    p.created_at
  LIMIT 1;

  IF v_general_wallet_id IS NULL THEN
    RAISE EXCEPTION 'legacy_wallet_cleanup_general_wallet_missing';
  END IF;

  SELECT COUNT(*), COALESCE(SUM(w.balance), 0)
    INTO v_positive_count, v_positive_total
  FROM public.wallets w
  JOIN public.profiles p ON p.id = w.user_id
  WHERE w.wallet_type = 'system'
    AND NOT ('admin'::public.user_role = ANY(p.roles))
    AND w.balance > 0;

  IF v_positive_count <> 2 OR v_positive_total <> 12600 THEN
    RAISE EXCEPTION 'legacy_wallet_cleanup_positive_snapshot_changed: count %, total %', v_positive_count, v_positive_total;
  END IF;

  -- Aucune demande ou réserve ne peut être perdue lors du transfert.
  FOR v_wallet_id IN
    SELECT w.id
    FROM public.wallets w
    JOIN public.profiles p ON p.id = w.user_id
    WHERE w.wallet_type = 'system'
      AND NOT ('admin'::public.user_role = ANY(p.roles))
      AND w.balance > 0
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM public.scheduled_wallet_payouts x WHERE x.wallet_id = v_wallet_id
      UNION ALL SELECT 1 FROM public.wallet_withdrawal_accounts x WHERE x.wallet_id = v_wallet_id
      UNION ALL SELECT 1 FROM public.wallet_withdrawal_requests x WHERE x.wallet_id = v_wallet_id
      UNION ALL SELECT 1 FROM public.withdrawals x WHERE x.wallet_id = v_wallet_id
    ) INTO v_has_dependency;

    IF v_has_dependency THEN
      RAISE EXCEPTION 'legacy_wallet_cleanup_positive_wallet_has_open_dependency: %', v_wallet_id;
    END IF;

    UPDATE public.wallet_transactions
    SET wallet_id = v_general_wallet_id
    WHERE wallet_id = v_wallet_id;

    UPDATE public.financial_transactions
    SET wallet_id = v_general_wallet_id,
        user_id = v_general_user_id
    WHERE wallet_id = v_wallet_id;
  END LOOP;

  UPDATE public.wallets
  SET balance = balance + v_positive_total,
      updated_at = pg_catalog.now()
  WHERE id = v_general_wallet_id;

  -- Les soldes positifs ont été transférés avec leur historique ; ils peuvent
  -- maintenant être supprimés sans perte financière.
  DELETE FROM public.wallets w
  USING public.profiles p
  WHERE w.user_id = p.id
    AND w.wallet_type = 'system'
    AND NOT ('admin'::public.user_role = ANY(p.roles))
    AND w.balance > 0;

  SELECT COUNT(*) INTO v_role_wallet_count
  FROM public.wallets w
  JOIN public.profiles p ON p.id = w.user_id
  WHERE w.wallet_type = 'system'
    AND NOT ('admin'::public.user_role = ANY(p.roles))
    AND w.balance = 0
    AND ('seller'::public.user_role = ANY(p.roles) OR 'courier'::public.user_role = ANY(p.roles));

  IF v_role_wallet_count <> 3 THEN
    RAISE EXCEPTION 'legacy_wallet_cleanup_role_snapshot_changed: count %', v_role_wallet_count;
  END IF;

  UPDATE public.wallets w
  SET wallet_type = CASE
      WHEN 'seller'::public.user_role = ANY(p.roles) THEN 'seller'
      WHEN 'courier'::public.user_role = ANY(p.roles) THEN 'courier'
      ELSE w.wallet_type
    END,
    updated_at = pg_catalog.now()
  FROM public.profiles p
  WHERE p.id = w.user_id
    AND w.wallet_type = 'system'
    AND w.balance = 0
    AND NOT ('admin'::public.user_role = ANY(p.roles))
    AND ('seller'::public.user_role = ANY(p.roles) OR 'courier'::public.user_role = ANY(p.roles));

  SELECT COUNT(*) INTO v_customer_empty_count
  FROM public.wallets w
  JOIN public.profiles p ON p.id = w.user_id
  WHERE w.wallet_type = 'system'
    AND w.balance = 0
    AND NOT ('admin'::public.user_role = ANY(p.roles))
    AND NOT ('seller'::public.user_role = ANY(p.roles))
    AND NOT ('courier'::public.user_role = ANY(p.roles));

  -- Le snapshot audité comportait 14 wallets customer-only vides : les 17
  -- wallets vides incluaient les 3 wallets de rôle convertis ci-dessus.
  IF v_customer_empty_count <> 14 THEN
    RAISE EXCEPTION 'legacy_wallet_cleanup_customer_snapshot_changed: count %', v_customer_empty_count;
  END IF;

  DELETE FROM public.wallets w
  USING public.profiles p
  WHERE w.user_id = p.id
    AND w.wallet_type = 'system'
    AND w.balance = 0
    AND NOT ('admin'::public.user_role = ANY(p.roles))
    AND NOT ('seller'::public.user_role = ANY(p.roles))
    AND NOT ('courier'::public.user_role = ANY(p.roles))
    AND NOT EXISTS (SELECT 1 FROM public.wallet_transactions x WHERE x.wallet_id = w.id)
    AND NOT EXISTS (SELECT 1 FROM public.financial_transactions x WHERE x.wallet_id = w.id)
    AND NOT EXISTS (SELECT 1 FROM public.scheduled_wallet_payouts x WHERE x.wallet_id = w.id)
    AND NOT EXISTS (SELECT 1 FROM public.wallet_withdrawal_accounts x WHERE x.wallet_id = w.id)
    AND NOT EXISTS (SELECT 1 FROM public.wallet_withdrawal_requests x WHERE x.wallet_id = w.id)
    AND NOT EXISTS (SELECT 1 FROM public.withdrawals x WHERE x.wallet_id = w.id);
END;
$function$;

COMMIT;
