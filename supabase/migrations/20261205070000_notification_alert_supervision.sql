BEGIN;

CREATE OR REPLACE FUNCTION public.admin_list_notification_alerts(p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS TABLE (
  notification_id uuid, recipient_id uuid, recipient_name text, target_surface text,
  notification_type text, reference_type text, reference_id uuid, is_read boolean,
  created_at timestamptz, delivery_status text, device_count integer,
  failure_count integer, last_error text, last_event_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NOT public.is_admin_user() THEN RAISE EXCEPTION 'admin_required'; END IF;
  RETURN QUERY
  SELECT n.id, n.user_id, p.full_name, n.target_surface, n.type::text,
    n.reference_type, n.reference_id, n.is_read, n.created_at,
    CASE
      WHEN o.id IS NOT NULL THEN o.delivery_status
      WHEN n.is_read IS TRUE THEN 'read'
      WHEN coalesce(logs.attempts, 0) = 0 THEN 'queued'
      WHEN logs.failures > 0 AND logs.sent = 0 THEN 'failed'
      WHEN logs.sent > 0 THEN 'sent'
      ELSE 'pending'
    END,
    greatest(coalesce(nullif(o.device_count, 0), logs.attempts, 0), 0)::integer,
    greatest(coalesce(nullif(o.failure_count, 0), logs.failures, 0), 0)::integer,
    o.last_error,
    coalesce(o.sent_at, o.created_at, logs.last_event_at)
  FROM public.notifications n
  LEFT JOIN public.profiles p ON p.id = n.user_id
  LEFT JOIN public.mobile_alert_stop_outbox o ON o.notification_id = n.id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE nl.channel = 'push')::integer AS attempts,
      count(*) FILTER (WHERE nl.channel = 'push' AND nl.status = 'sent')::integer AS sent,
      count(*) FILTER (WHERE nl.channel = 'push' AND nl.status = 'failed')::integer AS failures,
      max(coalesce(nl.sent_at, nl.created_at)) FILTER (WHERE nl.channel = 'push') AS last_event_at
    FROM public.notification_logs nl
    WHERE nl.notification_id = n.id
  ) logs ON true
  WHERE (n.type::text = 'delivery' AND n.reference_type = 'dispatch_offer')
     OR (n.type::text = 'order' AND n.reference_type = 'order')
  ORDER BY n.created_at DESC, n.id DESC
  LIMIT greatest(1, least(coalesce(p_limit, 100), 500))
  OFFSET greatest(coalesce(p_offset, 0), 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_notification_alerts(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_notification_alerts(integer, integer) TO authenticated;
COMMIT;
