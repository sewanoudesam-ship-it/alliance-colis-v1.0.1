-- Alliance Colis — Lot R4 : notification de lancement aux vendeurs et coursiers.
-- Les notifications réutilisent le canal in-app/realtime/push déjà présent.

CREATE UNIQUE INDEX IF NOT EXISTS notifications_referral_campaign_uidx
  ON public.notifications(user_id, reference_type, reference_id, type)
  WHERE reference_type = 'referral_campaign'
    AND reference_id IS NOT NULL
    AND type = 'system'::public.notification_type;

CREATE OR REPLACE FUNCTION public.notify_referral_campaign_launch(p_campaign_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_campaign public.referral_campaigns%rowtype;
  v_user_id uuid;
  v_period text;
BEGIN
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = p_campaign_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'campaign_not_found'; END IF;

  v_period := to_char(v_campaign.starts_at AT TIME ZONE 'Africa/Abidjan', 'DD/MM/YYYY HH24:MI')
    || CASE
      WHEN v_campaign.closes_at IS NULL THEN ' · sans date de fin'
      ELSE ' → ' || to_char(v_campaign.closes_at AT TIME ZONE 'Africa/Abidjan', 'DD/MM/YYYY HH24:MI')
    END;

  FOR v_user_id IN
    SELECT p.id
    FROM public.profiles p
    WHERE p.is_active IS TRUE
      AND ('seller'::public.user_role = ANY(p.roles) OR 'courier'::public.user_role = ANY(p.roles))
  LOOP
    PERFORM public.create_notification(
      v_user_id,
      'Nouvelle campagne Alliance Colis',
      format('Une campagne de parrainage vient d’être activée par l’administration. Période : %s. Consultez la notification pour connaître les informations générales.', v_period),
      'system'::public.notification_type,
      'referral_campaign',
      p_campaign_id
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_activate_referral_campaign(p_campaign_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth
AS $$
DECLARE
  v_campaign public.referral_campaigns%rowtype;
  v_id uuid;
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  SELECT * INTO v_campaign FROM public.referral_campaigns WHERE id = p_campaign_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'campaign_not_found'; END IF;
  IF v_campaign.status <> 'draft' THEN RAISE EXCEPTION 'campaign_not_draft'; END IF;
  IF v_campaign.starts_at IS NULL OR v_campaign.starts_at <= now() THEN RAISE EXCEPTION 'campaign_start_time_passed'; END IF;
  IF v_campaign.closes_at IS NOT NULL AND v_campaign.closes_at <= v_campaign.starts_at THEN RAISE EXCEPTION 'campaign_dates_invalid'; END IF;

  UPDATE public.referral_campaigns
  SET status = 'active', updated_at = now()
  WHERE id = p_campaign_id
  RETURNING id INTO v_id;

  PERFORM public.notify_referral_campaign_launch(v_id);
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'only_one_open_referral_campaign_allowed';
END;
$$;

REVOKE ALL ON FUNCTION public.notify_referral_campaign_launch(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_activate_referral_campaign(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activate_referral_campaign(uuid) TO authenticated;
