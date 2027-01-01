// Supabase Edge Functions resolve the pinned package through Deno's npm: specifier.
// deno-lint-ignore no-import-prefix
import webpush from "npm:web-push@3.6.7";
import { corsHeaders, serviceClient } from "./_shared/supabaseAdmin.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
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

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemBytes(pem: string): ArrayBuffer {
  const encoded = pem.replace(
    /-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,
    "",
  );
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0))
    .buffer as ArrayBuffer;
}

type FcmServiceAccount = {
  email: string;
  privateKey: string;
  projectId: string;
};
type NotificationSurface = "customer" | "professional";
type FcmDevice = {
  id: string;
  fcm_token: string;
  app_id: string;
  native_alerts_version?: number;
};

function fcmServiceAccount(): FcmServiceAccount | null {
  const secret = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
  if (!secret) return null;
  try {
    const parsed = JSON.parse(secret);
    if (
      parsed.type !== "service_account" ||
      typeof parsed.client_email !== "string" ||
      typeof parsed.private_key !== "string" ||
      typeof parsed.project_id !== "string"
    ) return null;
    return {
      email: parsed.client_email,
      privateKey: parsed.private_key,
      projectId: parsed.project_id,
    };
  } catch {
    return null;
  }
}

async function fcmAccessToken(account: FcmServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(
    new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
  );
  const claims = base64url(new TextEncoder().encode(JSON.stringify({
    iss: account.email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })));
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemBytes(account.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      new TextEncoder().encode(unsigned),
    ),
  );
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${base64url(signature)}`,
    }),
  });
  if (!response.ok) throw new Error("fcm_oauth_failed");
  const result = await response.json();
  if (typeof result.access_token !== "string" || !result.access_token) {
    throw new Error("fcm_access_token_missing");
  }
  return result.access_token;
}

function fcmTokenUnregistered(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const details = (data as { error?: { details?: unknown[] } }).error?.details;
  return Array.isArray(details) &&
    details.some((detail) =>
      detail && typeof detail === "object" &&
      (detail as { errorCode?: unknown }).errorCode === "UNREGISTERED"
    );
}

function notificationUrl(
  targetSurface: NotificationSurface,
  referenceType: string | null,
  referenceId: string | null,
  kycTarget: string | null,
): string {
  if (
    targetSurface === "professional" && referenceType === "dispatch_offer" &&
    referenceId
  ) {
    return `${CANONICAL_APP_ORIGIN}/?workspace=professional&section=active&dispatch_offer_id=${
      encodeURIComponent(referenceId)
    }`;
  }
  if (referenceType === "kyc_case" || referenceType === "kyc") {
    const targetParam = kycTarget === "seller" || kycTarget === "courier"
      ? `&kyc_target=${kycTarget}`
      : "";
    return `${CANONICAL_APP_ORIGIN}/?workspace=professional&section=kyc${targetParam}`;
  }
  if (referenceType === "order" && referenceId) {
    if (targetSurface === "professional") {
      return `${CANONICAL_APP_ORIGIN}/?workspace=professional&section=orders&order_id=${
        encodeURIComponent(referenceId)
      }`;
    }
    return `${CANONICAL_APP_ORIGIN}/?tab=tracking&order_id=${
      encodeURIComponent(referenceId)
    }`;
  }
  if (
    (referenceType === "delivery_request" || referenceType === "delivery") &&
    referenceId
  ) {
    return `${CANONICAL_APP_ORIGIN}/?tab=tracking&order_id=${
      encodeURIComponent(referenceId)
    }`;
  }
  return `${CANONICAL_APP_ORIGIN}${safePath("/")}`;
}

const CANONICAL_APP_ORIGIN = "https://alliancecolis.com";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  if (!isAuthorized(request)) return json({ error: "unauthorized" }, 401);

  const vapidSubject = Deno.env.get("WEB_PUSH_VAPID_SUBJECT");
  const vapidPublicKey = Deno.env.get("WEB_PUSH_VAPID_PUBLIC_KEY");
  const vapidPrivateKey = Deno.env.get("WEB_PUSH_VAPID_PRIVATE_KEY");

  let payload: {
    notification_id?: string;
    table?: string;
    record?: { id?: string };
  };
  try {
    payload = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const supabase = serviceClient();

  if (payload.table === "mobile_alert_stop_outbox") {
    const stopId = payload.record?.id;
    if (!stopId) return json({ error: "stop_event_id_required" }, 400);
    const { data: stopEvent, error: stopLookupError } = await supabase
      .from("mobile_alert_stop_outbox")
      .select(
        "id,notification_id,user_id,target_surface,reference_type,reference_id,reason,delivery_status",
      )
      .eq("id", stopId)
      .maybeSingle();
    if (stopLookupError || !stopEvent) {
      return json({ error: "stop_event_not_found" }, 404);
    }
    if (stopEvent.delivery_status === "sent") {
      return json({ stop_event_id: stopId, deduplicated: true });
    }

    const stopAppId = stopEvent.target_surface === "professional"
      ? "com.alliancecolis.pro"
      : "com.alliancecolis.client";
    const { data: stopDevices, error: stopDevicesError } = await supabase
      .from("mobile_update_push_devices")
      .select("id,fcm_token,app_id,native_alerts_version")
      .eq("user_id", stopEvent.user_id)
      .eq("app_id", stopAppId)
      .eq("native_alerts_version", 2);
    if (stopDevicesError) {
      return json({ error: "stop_device_lookup_failed" }, 500);
    }

    const account = fcmServiceAccount();
    let accessToken: string | null = null;
    if (account && (stopDevices?.length ?? 0) > 0) {
      try {
        accessToken = await fcmAccessToken(account);
      } catch { /* recorded below */ }
    }
    let stopSent = 0;
    let stopFailed = 0;
    for (const device of (stopDevices ?? []) as FcmDevice[]) {
      if (!account || !accessToken) {
        stopFailed += 1;
        continue;
      }
      const referenceType = stopEvent.reference_type ?? "";
      const referenceId = stopEvent.reference_id ?? "";
      const alertTag = `ac-alert:${referenceType}:${referenceId}`;
      try {
        const response = await fetch(
          `https://fcm.googleapis.com/v1/projects/${
            encodeURIComponent(account.projectId)
          }/messages:send`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              message: {
                token: device.fcm_token,
                data: {
                  type: "alert_stop",
                  appId: device.app_id,
                  notificationId: stopEvent.notification_id,
                  referenceType,
                  referenceId,
                  alertTag,
                  reason: stopEvent.reason,
                },
                android: { priority: "HIGH", ttl: "40s" },
              },
            }),
          },
        );
        if (response.ok) stopSent += 1;
        else {
          stopFailed += 1;
          let providerData: unknown = null;
          try {
            providerData = await response.json();
          } catch { /* Never retain provider payloads. */ }
          if (fcmTokenUnregistered(providerData)) {
            await supabase.from("mobile_update_push_devices").delete().eq(
              "id",
              device.id,
            );
          }
        }
      } catch {
        stopFailed += 1;
      }
    }
    await supabase.from("mobile_alert_stop_outbox").update({
      delivery_status: stopFailed > 0 ? "failed" : "sent",
      device_count: stopSent,
      failure_count: stopFailed,
      last_error: stopFailed > 0 ? "fcm_stop_delivery_failed" : null,
      sent_at: stopFailed === 0 ? new Date().toISOString() : null,
    }).eq("id", stopId);
    return json({ stop_event_id: stopId, sent: stopSent, failed: stopFailed });
  }

  // Supabase Database Webhooks envelopent la ligne dans `record`.
  const notificationId = payload.notification_id ?? payload.record?.id;
  if (!notificationId) return json({ error: "notification_id_required" }, 400);

  const { data: notification, error: notificationError } = await supabase
    .from("notifications")
    .select(
      "id,user_id,title,message,type,reference_type,reference_id,target_surface,is_read,created_at",
    )
    .eq("id", notificationId)
    .maybeSingle();
  if (notificationError) {
    console.error("web_push_notification_lookup_failed", notificationError);
    return json({ error: "notification_lookup_failed" }, 500);
  }
  if (!notification) return json({ error: "notification_not_found" }, 404);
  const isKycNotification = notification.type === "kyc" ||
    notification.reference_type === "kyc_case" ||
    notification.reference_type === "kyc";
  let targetSurface =
    (isKycNotification ? "professional" : notification.target_surface) as
      | NotificationSurface
      | null;
  let sellerShopIds: string[] = [];
  if (
    notification.type === "order" && notification.reference_type === "order" &&
    notification.reference_id
  ) {
    const { data: orderItems } = await supabase.from("order_items")
      .select("shop_id")
      .eq("order_id", notification.reference_id)
      .not("shop_id", "is", null)
      .limit(200);
    const shopIds = [
      ...new Set(
        (orderItems ?? []).map((item) => item.shop_id).filter((
          id,
        ): id is string => typeof id === "string"),
      ),
    ];
    if (shopIds.length > 0) {
      const { data: ownedShops } = await supabase.from("shops")
        .select("id")
        .eq("owner_id", notification.user_id)
        .in("id", shopIds)
        .limit(100);
      sellerShopIds = (ownedShops ?? []).map((shop) => shop.id);
      if (sellerShopIds.length > 0) targetSurface = "professional";
    }
  }
  if (!targetSurface) {
    return json({ error: "notification_surface_unclassified" }, 409);
  }
  const targetAppId = targetSurface === "professional"
    ? "com.alliancecolis.pro"
    : "com.alliancecolis.client";

  let kycTarget: string | null = null;
  if (isKycNotification && notification.reference_id) {
    if (notification.reference_type === "kyc_case") {
      const { data: kycCase, error: kycCaseError } = await supabase
        .from("kyc_cases")
        .select("requested_role")
        .eq("id", notification.reference_id)
        .eq("user_id", notification.user_id)
        .maybeSingle();
      if (kycCaseError) console.error("kyc_case_target_lookup_failed");
      if (
        kycCase?.requested_role === "seller" ||
        kycCase?.requested_role === "courier"
      ) kycTarget = kycCase.requested_role;
    } else if (notification.reference_type === "kyc") {
      // Older notification rows used `kyc` as reference_type, but the
      // document table is no longer a source of truth. Resolve the legacy
      // notification identifier against the canonical case table only.
      const { data: kycCase, error: kycCaseError } = await supabase
        .from("kyc_cases")
        .select("requested_role")
        .eq("id", notification.reference_id)
        .eq("user_id", notification.user_id)
        .maybeSingle();
      if (kycCaseError) console.error("kyc_case_legacy_reference_lookup_failed");
      if (
        kycCase?.requested_role === "seller" ||
        kycCase?.requested_role === "courier"
      ) kycTarget = kycCase.requested_role;
    }
  }
  const safeTitle = isKycNotification
    ? "Mise à jour de votre dossier partenaire"
    : notification.title;
  const safeMessage = isKycNotification
    ? "Connectez-vous à Alliance Colis Partners pour consulter le statut de votre dossier."
    : notification.message;

  const isCourierOffer = targetSurface === "professional" &&
    ((notification.type === "delivery" &&
      notification.reference_type === "dispatch_offer") ||
      (notification.type === "system" &&
        notification.reference_type === "delivery_transfer")) &&
    Boolean(notification.reference_id);
  const isSellerOrder = targetSurface === "professional" &&
    sellerShopIds.length > 0 &&
    notification.type === "order" && notification.reference_type === "order" &&
    Boolean(notification.reference_id);
  const alertKind = isCourierOffer
    ? "courier_offer"
    : isSellerOrder
    ? "shop_order"
    : "ordinary";
  const nowMs = Date.now();
  let alertUntilMs = nowMs + 40000;
  let pushTtlMs = 86400000;
  if (isCourierOffer || isSellerOrder) {
    const createdAtMs = Date.parse(notification.created_at);
    if (
      notification.is_read || !Number.isFinite(createdAtMs) ||
      nowMs - createdAtMs > 40000
    ) {
      return json({
        notification_id: notification.id,
        stale: true,
        sent: 0,
        failed: 0,
      });
    }
    if (isCourierOffer && notification.reference_type === "dispatch_offer") {
      const { data: offer } = await supabase.from("delivery_dispatch_offers")
        .select("id,delivery_id,courier_id,status,expires_at")
        .eq("id", notification.reference_id)
        .eq("courier_id", notification.user_id)
        .eq("status", "pending")
        .maybeSingle();
      if (!offer || Date.parse(offer.expires_at) <= nowMs) {
        return json({
          notification_id: notification.id,
          stale: true,
          sent: 0,
          failed: 0,
        });
      }
      const { data: delivery } = await supabase.from("deliveries").select(
        "status",
      )
        .eq("id", offer.delivery_id).maybeSingle();
      if (!delivery || delivery.status !== "waiting") {
        return json({
          notification_id: notification.id,
          stale: true,
          sent: 0,
          failed: 0,
        });
      }
      alertUntilMs = Math.min(alertUntilMs, Date.parse(offer.expires_at));
    } else if (
      isCourierOffer && notification.reference_type === "delivery_transfer"
    ) {
      const { data: transfer } = await supabase.from(
        "delivery_transfer_requests",
      )
        .select("id,status,replacement_courier_id,acceptance_expires_at")
        .eq("id", notification.reference_id)
        .eq("replacement_courier_id", notification.user_id)
        .eq("status", "awaiting_acceptance")
        .maybeSingle();
      if (
        !transfer || !transfer.acceptance_expires_at ||
        Date.parse(transfer.acceptance_expires_at) <= nowMs
      ) {
        return json({
          notification_id: notification.id,
          stale: true,
          sent: 0,
          failed: 0,
        });
      }
      alertUntilMs = Math.min(
        alertUntilMs,
        Date.parse(transfer.acceptance_expires_at),
      );
    } else {
      const { data: order } = await supabase.from("orders").select("status")
        .eq("id", notification.reference_id).maybeSingle();
      if (
        !order ||
        ["cancelled", "refunded", "delivered", "completed"].includes(
          String(order.status),
        )
      ) {
        return json({
          notification_id: notification.id,
          stale: true,
          sent: 0,
          failed: 0,
        });
      }
      const { data: preparingItems } = await supabase.from(
        "order_item_fulfillment",
      ).select("id")
        .eq("order_id", notification.reference_id)
        .in("shop_id", sellerShopIds)
        .eq("status", "preparing")
        .limit(1);
      if (!preparingItems?.length) {
        return json({
          notification_id: notification.id,
          stale: true,
          sent: 0,
          failed: 0,
        });
      }
    }
    pushTtlMs = Math.max(0, alertUntilMs - nowMs);
    if (pushTtlMs <= 0) {
      return json({
        notification_id: notification.id,
        stale: true,
        sent: 0,
        failed: 0,
      });
    }
  }

  const pushPayload = JSON.stringify({
    title: safeTitle,
    body: safeMessage,
    reference_type: notification.reference_type,
    reference_id: notification.reference_id,
    url: notificationUrl(
      targetSurface,
      notification.reference_type,
      notification.reference_id,
      kycTarget,
    ),
  });

  let sent = 0;
  let failed = 0;
  let webSubscriptions = 0;
  if (vapidSubject && vapidPublicKey && vapidPrivateKey) {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const { data: subscriptions, error: subscriptionError } = await supabase
      .from("push_subscriptions")
      .select("id,endpoint,p256dh,auth")
      .eq("user_id", notification.user_id)
      .eq("target_surface", targetSurface);
    if (subscriptionError) {
      console.error("web_push_subscription_lookup_failed", subscriptionError);
    } else {
      webSubscriptions = subscriptions?.length ?? 0;
      for (const subscription of subscriptions ?? []) {
        try {
          await webpush.sendNotification({
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          }, pushPayload);
          sent += 1;
          await supabase.from("notification_logs").insert({
            user_id: notification.user_id,
            notification_id: notification.id,
            channel: "push",
            status: "sent",
            provider_reference: subscription.endpoint,
            sent_at: new Date().toISOString(),
          });
        } catch (error) {
          failed += 1;
          const statusCode =
            error && typeof error === "object" && "statusCode" in error
              ? Number(error.statusCode)
              : 0;
          await supabase.from("notification_logs").insert({
            user_id: notification.user_id,
            notification_id: notification.id,
            channel: "push",
            status: "failed",
            provider_reference: subscription.endpoint,
            error_message: `web_push_status_${statusCode || "unknown"}`,
          });
          if (statusCode === 404 || statusCode === 410) {
            await supabase.from("push_subscriptions").delete().eq(
              "id",
              subscription.id,
            );
          }
        }
      }
    }
  }

  const account = fcmServiceAccount();
  let nativeDevices = 0;
  let deduplicated = 0;
  const { data: devices, error: deviceError } = await supabase
    .from("mobile_update_push_devices")
    .select("id,fcm_token,app_id,native_alerts_version")
    .eq("user_id", notification.user_id)
    .eq("app_id", targetAppId);
  if (deviceError) {
    console.error("fcm_device_lookup_failed");
    failed += 1;
  } else {
    nativeDevices = devices?.length ?? 0;
    let accessToken: string | null = null;
    if (account && nativeDevices > 0) {
      try {
        accessToken = await fcmAccessToken(account);
      } catch {
        console.error("fcm_oauth_failed");
      }
    }
    for (const device of (devices ?? []) as FcmDevice[]) {
      const { data: logId, error: claimError } = await supabase.rpc(
        "claim_fcm_notification_delivery",
        {
          p_notification_id: notification.id,
          p_user_id: notification.user_id,
          p_device_id: device.id,
          p_stale_after_seconds: 180,
        },
      );
      if (claimError) {
        console.error("fcm_delivery_claim_failed");
        failed += 1;
        continue;
      }
      if (!logId) {
        deduplicated += 1;
        continue;
      }

      const finishLog = async (
        status: "sent" | "failed",
        errorMessage?: string,
      ) => {
        const { error } = await supabase.from("notification_logs").update({
          status,
          error_message: errorMessage ?? null,
          sent_at: status === "sent" ? new Date().toISOString() : null,
          locked_at: null,
          next_attempt_at: new Date().toISOString(),
        }).eq("id", logId);
        return !error;
      };

      if (!account || !accessToken) {
        failed += 1;
        if (
          !await finishLog(
            "failed",
            account ? "fcm_oauth_failed" : "fcm_service_account_missing",
          )
        ) {
          console.error("fcm_delivery_log_update_failed");
        }
        continue;
      }

      try {
        const response = await fetch(
          `https://fcm.googleapis.com/v1/projects/${
            encodeURIComponent(account.projectId)
          }/messages:send`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              message: {
                token: device.fcm_token,
                ...(device.native_alerts_version === 2
                  ? {}
                  : { notification: { title: safeTitle, body: safeMessage } }),
                data: {
                  type: "app_notification",
                  notificationId: notification.id,
                  notificationType: notification.type ?? "",
                  referenceType: notification.reference_type ?? "",
                  referenceId: notification.reference_id ?? "",
                  kycTarget: kycTarget ?? "",
                  appId: device.app_id,
                  title: safeTitle,
                  body: safeMessage,
                  alertKind,
                  alertUntilMs: isCourierOffer || isSellerOrder
                    ? String(alertUntilMs)
                    : "",
                },
                android: {
                  priority: "HIGH",
                  ttl: `${Math.max(0, Math.floor(pushTtlMs / 1000))}s`,
                  ...(device.native_alerts_version === 2
                    ? {}
                    : { notification: { channel_id: "alliance-business" } }),
                },
              },
            }),
          },
        );
        if (response.ok) {
          sent += 1;
          if (!await finishLog("sent")) {
            failed += 1;
            console.error("fcm_delivery_log_update_failed");
          }
        } else {
          failed += 1;
          let providerData: unknown = null;
          try {
            providerData = await response.json();
          } catch { /* Never retain the provider body. */ }
          if (fcmTokenUnregistered(providerData)) {
            await supabase.from("mobile_update_push_devices").delete().eq(
              "id",
              device.id,
            );
          }
          if (!await finishLog("failed", "fcm_send_failed")) {
            console.error("fcm_delivery_log_update_failed");
          }
        }
      } catch {
        failed += 1;
        if (!await finishLog("failed", "fcm_transport_failed")) {
          console.error("fcm_delivery_log_update_failed");
        }
      }
    }
  }

  return json({
    notification_id: notification.id,
    subscriptions: webSubscriptions,
    native_devices: nativeDevices,
    deduplicated,
    sent,
    failed,
  });
});
