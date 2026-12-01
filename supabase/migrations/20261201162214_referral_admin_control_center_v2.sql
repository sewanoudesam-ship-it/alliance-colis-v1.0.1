-- Alliance Colis — Centre de contrôle administrateur Parrainage
-- Migration additive : aucun backfill, aucune relation permanente modifiée,
-- aucun crédit wallet exécuté à l’application de cette migration.

BEGIN;

CREATE TABLE IF NOT EXISTS public.referral_rate_rule_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL REFERENCES public.referral_rate_rules(category),
  old_direct_rate numeric,
  old_indirect_rate numeric,
  old_calculation_basis text,
  old_funding_source text,
  new_direct_rate numeric NOT NULL,
  new_indirect_rate numeric NOT NULL,
  new_calculation_basis text NOT NULL,
  new_funding_source text NOT NULL,
  changed_by uuid NOT NULL REFERENCES public.profiles(id),
  reason text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_rate_rule_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.referral_rate_rule_history FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_referral_control_snapshot()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN jsonb_build_object(
    'members', (SELECT count(*) FROM public.referral_member_codes),
    'network_relations', (SELECT count(*) FROM public.referral_network),
    'direct_relations', (SELECT count(*) FROM public.referral_network),
    'indirect_relations', (SELECT count(*) FROM public.referral_calculation_ledger WHERE referral_level = 2),
    'ledger_entries', (SELECT count(*) FROM public.referral_calculation_ledger),
    'calculated_amount', (SELECT coalesce(sum(calculated_amount),0) FROM public.referral_calculation_ledger WHERE calculation_status='calculated'),
    'released_amount', (SELECT coalesce(sum(amount),0) FROM public.referral_wallet_transactions WHERE transaction_type='credit'),
    'wallet_balance', (SELECT coalesce(sum(available_balance),0) FROM public.referral_wallets),
    'pending_releases', (SELECT count(*) FROM public.referral_release_queue WHERE status='pending'),
    'blocked_releases', (SELECT count(*) FROM public.referral_release_queue WHERE status='held'),
    'anomalies', (SELECT count(*) FROM public.referral_anomalies WHERE status IN ('open','under_review')),
    'rules', (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.category),'[]'::jsonb) FROM public.referral_rate_rules r WHERE r.active IS TRUE)
  );
END; $$;

CREATE OR REPLACE FUNCTION public.admin_list_referral_members(p_search text DEFAULT NULL, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
RETURNS TABLE(total_count bigint,user_id uuid,full_name text,email text,roles public.user_role[],referral_code text,direct_referrals bigint,indirect_referrals bigint,wallet_balance numeric,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  p_limit := least(greatest(coalesce(p_limit,25),1),100); p_offset := greatest(coalesce(p_offset,0),0);
  RETURN QUERY
  SELECT count(*) OVER(), p.id, p.full_name, p.email, p.roles, mc.code,
    (SELECT count(*) FROM public.referral_network n WHERE n.referrer_id=p.id),
    (SELECT count(*) FROM public.referral_calculation_ledger l WHERE l.beneficiary_user_id=p.id AND l.referral_level=2),
    coalesce((SELECT w.available_balance FROM public.referral_wallets w WHERE w.user_id=p.id),0), p.created_at
  FROM public.profiles p
  LEFT JOIN public.referral_member_codes mc ON mc.user_id=p.id
  WHERE nullif(trim(coalesce(p_search,'')),'') IS NULL
     OR p.full_name ILIKE '%'||trim(p_search)||'%' OR p.email ILIKE '%'||trim(p_search)||'%' OR mc.code ILIKE '%'||trim(p_search)||'%'
  ORDER BY p.created_at DESC LIMIT p_limit OFFSET p_offset;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_list_referral_network(p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE(total_count bigint,relation_id uuid,referrer_id uuid,referrer_name text,referred_user_id uuid,referred_name text,source_code_id uuid,attributed_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  p_limit := least(greatest(coalesce(p_limit,50),1),100); p_offset := greatest(coalesce(p_offset,0),0);
  RETURN QUERY
  SELECT count(*) OVER(), n.id, n.referrer_id, rp.full_name, n.referred_user_id, dp.full_name, n.source_code_id, n.attributed_at
  FROM public.referral_network n
  JOIN public.profiles rp ON rp.id=n.referrer_id
  JOIN public.profiles dp ON dp.id=n.referred_user_id
  WHERE nullif(trim(coalesce(p_search,'')),'') IS NULL OR rp.full_name ILIKE '%'||trim(p_search)||'%' OR dp.full_name ILIKE '%'||trim(p_search)||'%'
  ORDER BY n.attributed_at DESC LIMIT p_limit OFFSET p_offset;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_list_referral_ledger(p_status text DEFAULT NULL, p_category text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE(total_count bigint,id uuid,source_type text,source_id uuid,referred_user_id uuid,beneficiary_user_id uuid,referral_level smallint,category text,base_amount numeric,rate_applied numeric,calculated_amount numeric,funding_source text,calculation_status text,source_event_at timestamptz,calculated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  p_limit := least(greatest(coalesce(p_limit,50),1),100); p_offset := greatest(coalesce(p_offset,0),0);
  RETURN QUERY SELECT count(*) OVER(), l.id,l.source_type,l.source_id,l.referred_user_id,l.beneficiary_user_id,l.referral_level,l.category,l.base_amount,l.rate_applied,l.calculated_amount,l.funding_source,l.calculation_status,l.source_event_at,l.calculated_at
  FROM public.referral_calculation_ledger l
  WHERE (p_status IS NULL OR l.calculation_status=p_status) AND (p_category IS NULL OR l.category=p_category)
  ORDER BY l.calculated_at DESC LIMIT p_limit OFFSET p_offset;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_list_referral_wallets(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE(total_count bigint,wallet_id uuid,user_id uuid,full_name text,available_balance numeric,lifetime_credited numeric,lifetime_reversed numeric,recovery_balance numeric,updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  p_limit := least(greatest(coalesce(p_limit,50),1),100); p_offset := greatest(coalesce(p_offset,0),0);
  RETURN QUERY SELECT count(*) OVER(),w.id,w.user_id,p.full_name,w.available_balance,w.lifetime_credited,w.lifetime_reversed,w.recovery_balance,w.updated_at
  FROM public.referral_wallets w JOIN public.profiles p ON p.id=w.user_id ORDER BY w.updated_at DESC LIMIT p_limit OFFSET p_offset;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_list_referral_releases(p_status text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE(total_count bigint,id uuid,ledger_id uuid,eligible_at timestamptz,status text,released_at timestamptz,hold_reason text,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  p_limit := least(greatest(coalesce(p_limit,50),1),100); p_offset := greatest(coalesce(p_offset,0),0);
  RETURN QUERY SELECT count(*) OVER(),q.id,q.ledger_id,q.eligible_at,q.status,q.released_at,q.hold_reason,q.created_at FROM public.referral_release_queue q
  WHERE p_status IS NULL OR q.status=p_status ORDER BY q.eligible_at ASC LIMIT p_limit OFFSET p_offset;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_list_referral_anomalies(p_status text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
RETURNS TABLE(total_count bigint,id uuid,campaign_id uuid,bonus_id uuid,anomaly_type text,severity text,status text,details jsonb,reviewed_by uuid,reviewed_at timestamptz,resolution_note text,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  p_limit := least(greatest(coalesce(p_limit,50),1),100); p_offset := greatest(coalesce(p_offset,0),0);
  RETURN QUERY SELECT count(*) OVER(),a.id,a.campaign_id,a.bonus_id,a.anomaly_type,a.severity,a.status,a.details,a.reviewed_by,a.reviewed_at,a.resolution_note,a.created_at FROM public.referral_anomalies a
  WHERE p_status IS NULL OR a.status=p_status ORDER BY a.created_at DESC LIMIT p_limit OFFSET p_offset;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_list_referral_audit(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS TABLE(total_count bigint,id uuid,actor_id uuid,action text,entity_type text,entity_id uuid,old_data jsonb,new_data jsonb,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  p_limit := least(greatest(coalesce(p_limit,100),1),200); p_offset := greatest(coalesce(p_offset,0),0);
  RETURN QUERY SELECT count(*) OVER(),a.id,a.actor_id,a.action,a.entity_type,a.entity_id,a.old_data,a.new_data,a.created_at FROM public.audit_logs a WHERE a.entity_type LIKE 'referral%' ORDER BY a.created_at DESC LIMIT p_limit OFFSET p_offset;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_resolve_referral_anomaly(p_anomaly_id uuid,p_status text,p_resolution_note text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE v_old jsonb; v_new jsonb;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_status NOT IN ('under_review','resolved','rejected') OR length(trim(coalesce(p_resolution_note,''))) < 5 THEN RAISE EXCEPTION 'anomaly_resolution_invalid'; END IF;
  SELECT to_jsonb(a) INTO v_old FROM public.referral_anomalies a WHERE a.id=p_anomaly_id FOR UPDATE;
  IF v_old IS NULL THEN RAISE EXCEPTION 'anomaly_not_found'; END IF;
  UPDATE public.referral_anomalies SET status=p_status,reviewed_by=auth.uid(),reviewed_at=now(),resolution_note=trim(p_resolution_note) WHERE id=p_anomaly_id;
  SELECT to_jsonb(a) INTO v_new FROM public.referral_anomalies a WHERE a.id=p_anomaly_id;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,old_data,new_data) VALUES(auth.uid(),'referral_anomaly_review','referral_anomaly',p_anomaly_id,v_old,v_new);
  RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION public.admin_update_referral_rate_rule(p_category text,p_direct_rate numeric,p_indirect_rate numeric,p_calculation_basis text,p_funding_source text,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE r public.referral_rate_rules%rowtype;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  IF p_direct_rate < 0 OR p_indirect_rate < 0 OR p_direct_rate+p_indirect_rate > 100 OR length(trim(coalesce(p_reason,''))) < 5 THEN RAISE EXCEPTION 'rate_rule_update_invalid'; END IF;
  SELECT * INTO r FROM public.referral_rate_rules WHERE category=p_category FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'rate_rule_not_found'; END IF;
  INSERT INTO public.referral_rate_rule_history(category,old_direct_rate,old_indirect_rate,old_calculation_basis,old_funding_source,new_direct_rate,new_indirect_rate,new_calculation_basis,new_funding_source,changed_by,reason)
  VALUES(r.category,r.direct_rate,r.indirect_rate,r.calculation_basis,r.funding_source,p_direct_rate,p_indirect_rate,p_calculation_basis,p_funding_source,auth.uid(),trim(p_reason));
  UPDATE public.referral_rate_rules SET direct_rate=p_direct_rate,indirect_rate=p_indirect_rate,calculation_basis=p_calculation_basis,funding_source=p_funding_source,updated_at=now() WHERE category=p_category;
  INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,old_data,new_data) VALUES(auth.uid(),'referral_rate_rule_update','referral_rate_rule',NULL,to_jsonb(r),jsonb_build_object('category',p_category,'direct_rate',p_direct_rate,'indirect_rate',p_indirect_rate,'reason',p_reason));
  RETURN true;
END; $$;

REVOKE ALL ON FUNCTION public.admin_referral_control_snapshot() FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_members(text,integer,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_network(text,integer,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_ledger(text,text,integer,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_wallets(integer,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_releases(text,integer,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_anomalies(text,integer,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_list_referral_audit(integer,integer) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_resolve_referral_anomaly(uuid,text,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.admin_update_referral_rate_rule(text,numeric,numeric,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_referral_control_snapshot() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_members(text,integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_network(text,integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_ledger(text,text,integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_wallets(integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_releases(text,integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_anomalies(text,integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_referral_audit(integer,integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_resolve_referral_anomaly(uuid,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_referral_rate_rule(text,numeric,numeric,text,text,text) TO authenticated;

COMMIT;
