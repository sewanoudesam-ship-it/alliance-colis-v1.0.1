import webpush from "npm:web-push@3.6.7";
import { corsHeaders, serviceClient } from "./_shared/supabaseAdmin.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});

function isAuthorized(request: Request): boolean {
  const expected = Deno.env.get("ALLIANCE_WEB_PUSH_TRIGGER_TOKEN")?.trim();
  const supplied = request.headers.get("x-trigger-token")?.trim() ?? "";
  return Boolean(expected && supplied && supplied === expected);
}

function safePath(value: unknown): string {
  return typeof value === "string" && value.startsWith("/") ? value : "/";
}

const CANONICAL_APP_ORIGIN = "https://alliancecolis.com";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!isAuthorized(request)) return json({ error: "unauthorized" }, 401);

  const vapidSubject = Deno.env.get("WEB_PUSH_VAPID_SUBJECT");
  const vapidPublicKey = Deno.env.get("WEB_PUSH_VAPID_PUBLIC_KEY");
  const vapidPrivateKey = Deno.env.get("WEB_PUSH_VAPID_PRIVATE_KEY");
  if (!vapidSubject || !vapidPublicKey || !vapidPrivateKey) return json({ error: "web_push_not_configured" }, 503);

  let payload: { notification_id?: string; record?: { id?: string } };
  try {
    payload = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  // Supabase Database Webhooks envelopent la ligne dans `record`.
  const notificationId = payload.notification_id ?? payload.record?.id;
  if (!notificationId) return json({ error: "notification_id_required" }, 400);

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  const supabase = serviceClient();
  const { data: notification, error: notificationError } = await supabase
    .from("notifications")
    .select("id,user_id,title,message,type,reference_type,reference_id")
    .eq("id", notificationId)
    .maybeSingle();
  if (notificationError) {
    console.error("web_push_notification_lookup_failed", notificationError);
    return json({ error: "notification_lookup_failed" }, 500);
  }
  if (!notification) return json({ error: "notification_not_found" }, 404);

  const { data: subscriptions, error: subscriptionError } = await supabase
    .from("push_subscriptions")
    .select("id,endpoint,p256dh,auth")
    .eq("user_id", notification.user_id);
  if (subscriptionError) {
    console.error("web_push_subscription_lookup_failed", subscriptionError);
    return json({ error: "subscription_lookup_failed" }, 500);
  }

  const pushPayload = JSON.stringify({
    title: notification.title,
    body: notification.message,
    reference_type: notification.reference_type,
    reference_id: notification.reference_id,
    url: `${CANONICAL_APP_ORIGIN}${safePath(notification.reference_type === "order" && notification.reference_id ? `/orders/${notification.reference_id}` : "/")}`,
  });

  let sent = 0;
  let failed = 0;
  for (const subscription of subscriptions ?? []) {
    try {
      await webpush.sendNotification({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, pushPayload);
      sent += 1;
      await supabase.from("notification_logs").insert({ user_id: notification.user_id, notification_id: notification.id, channel: "push", status: "sent", provider_reference: subscription.endpoint, sent_at: new Date().toISOString() });
    } catch (error) {
      failed += 1;
      const statusCode = error && typeof error === "object" && "statusCode" in error ? Number(error.statusCode) : 0;
      await supabase.from("notification_logs").insert({ user_id: notification.user_id, notification_id: notification.id, channel: "push", status: "failed", provider_reference: subscription.endpoint, error_message: `web_push_status_${statusCode || "unknown"}` });
      if (statusCode === 404 || statusCode === 410) await supabase.from("push_subscriptions").delete().eq("id", subscription.id);
    }
  }

  return json({ notification_id: notification.id, subscriptions: subscriptions?.length ?? 0, sent, failed });
});
