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
type FcmDevice = { id: string; fcm_token: string; app_id: string };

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

  let payload: { notification_id?: string; record?: { id?: string } };
  try {
    payload = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  // Supabase Database Webhooks envelopent la ligne dans `record`.
  const notificationId = payload.notification_id ?? payload.record?.id;
  if (!notificationId) return json({ error: "notification_id_required" }, 400);

  const supabase = serviceClient();
  const { data: notification, error: notificationError } = await supabase
    .from("notifications")
    .select(
      "id,user_id,title,message,type,reference_type,reference_id,target_surface",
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
  const targetSurface =
    (isKycNotification ? "professional" : notification.target_surface) as
      | NotificationSurface
      | null;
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
      const { data: legacyCase, error: legacyCaseError } = await supabase
        .from("kyc_documents")
        .select("requested_role")
        .eq("id", notification.reference_id)
        .eq("user_id", notification.user_id)
        .maybeSingle();
      if (legacyCaseError) console.error("legacy_kyc_target_lookup_failed");
      if (
        legacyCase?.requested_role === "seller" ||
        legacyCase?.requested_role === "courier"
      ) kycTarget = legacyCase.requested_role;
    }
  }
  const safeTitle = isKycNotification
    ? "Mise à jour de votre dossier partenaire"
    : notification.title;
  const safeMessage = isKycNotification
    ? "Connectez-vous à Alliance Colis Partners pour consulter le statut de votre dossier."
    : notification.message;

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
    .select("id,fcm_token,app_id")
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
                notification: { title: safeTitle, body: safeMessage },
                data: {
                  type: "app_notification",
                  notificationId: notification.id,
                  notificationType: notification.type ?? "",
                  referenceType: notification.reference_type ?? "",
                  referenceId: notification.reference_id ?? "",
                  kycTarget: kycTarget ?? "",
                  appId: device.app_id,
                },
                android: {
                  priority: "HIGH",
                  ttl: "86400s",
                  notification: { channel_id: "alliance-business" },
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
