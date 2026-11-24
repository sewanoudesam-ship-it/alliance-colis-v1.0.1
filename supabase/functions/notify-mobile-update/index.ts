// deno-lint-ignore no-import-prefix
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const APK_BY_APP = {
  "com.alliancecolis.client": "Alliance-Colis-release.apk",
  "com.alliancecolis.pro": "Alliance-Colis-Partners-release.apk",
} as const;
type AppId = keyof typeof APK_BY_APP;
type UpdatePayload = {
  appId?: unknown;
  versionName?: unknown;
  versionCode?: unknown;
  downloadUrl?: unknown;
  sha256?: unknown;
  releaseNotes?: unknown;
};
type Device = { id: string; fcm_token: string };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });

function constantTimeEqual(left: string, right: string): boolean {
  if (!left || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
function authorized(request: Request): boolean {
  const expected = Deno.env.get("MOBILE_UPDATE_PUSH_TOKEN") ?? "";
  const value = request.headers.get("authorization") ?? "";
  return value.startsWith("Bearer ") &&
    constantTimeEqual(value.slice(7), expected);
}
function isAppId(value: unknown): value is AppId {
  return typeof value === "string" && Object.hasOwn(APK_BY_APP, value);
}
function validate(payload: UpdatePayload): string | null {
  if (!isAppId(payload.appId)) return "invalid_app_id";
  if (
    typeof payload.versionName !== "string" ||
    !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(payload.versionName)
  ) return "invalid_version_name";
  if (
    typeof payload.versionCode !== "number" ||
    !Number.isSafeInteger(payload.versionCode) || payload.versionCode < 1
  ) return "invalid_version_code";
  const expectedUrl = `https://alliance-colis-mobile-downloads.pages.dev/${
    APK_BY_APP[payload.appId]
  }`;
  if (payload.downloadUrl !== expectedUrl) return "invalid_download_url";
  if (
    typeof payload.sha256 !== "string" ||
    !/^[a-fA-F0-9]{64}$/.test(payload.sha256)
  ) return "invalid_sha256";
  if (
    payload.releaseNotes !== undefined &&
    (typeof payload.releaseNotes !== "string" ||
      payload.releaseNotes.length > 2000)
  ) return "invalid_release_notes";
  return null;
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
type ServiceAccount = { email: string; privateKey: string; projectId: string };
function serviceAccount(): ServiceAccount {
  const secret = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
  if (!secret) throw new Error("service_account_missing");
  const parsed = JSON.parse(secret);
  if (
    parsed.type !== "service_account" ||
    typeof parsed.client_email !== "string" ||
    typeof parsed.private_key !== "string" ||
    typeof parsed.project_id !== "string"
  ) {
    throw new Error("service_account_invalid");
  }
  return {
    email: parsed.client_email,
    privateKey: parsed.private_key,
    projectId: parsed.project_id,
  };
}
async function oauthAccessToken(account: ServiceAccount): Promise<string> {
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
  if (!response.ok) throw new Error("oauth_token_request_failed");
  const result = await response.json();
  if (typeof result.access_token !== "string" || !result.access_token) {
    throw new Error("oauth_token_missing");
  }
  return result.access_token;
}
function isUnregistered(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const error = (data as { error?: { details?: unknown[] } }).error;
  return Array.isArray(error?.details) &&
    error.details.some((detail) =>
      Boolean(
        detail && typeof detail === "object" &&
          (detail as { errorCode?: unknown }).errorCode === "UNREGISTERED",
      )
    );
}

Deno.serve(async (request) => {
  if (!authorized(request)) return json({ error: "unauthorized" }, 401);
  if (request.method === "GET") {
    try {
      if (
        !Deno.env.get("SUPABASE_URL") ||
        !Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
      ) return json({ error: "backend_not_configured" }, 503);
      await oauthAccessToken(serviceAccount());
      return json({ ready: true });
    } catch {
      return json({ error: "push_not_ready" }, 503);
    }
  }
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  let payload: UpdatePayload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const validationError = validate(payload);
  if (validationError) return json({ error: validationError }, 422);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "backend_not_configured" }, 503);
  }

  let account: ServiceAccount;
  let accessToken: string;
  try {
    account = serviceAccount();
    accessToken = await oauthAccessToken(account);
  } catch {
    return json({ error: "push_not_ready" }, 503);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const devices: Device[] = [];
  for (let offset = 0;; offset += 500) {
    const { data, error } = await supabase.from("mobile_update_push_devices")
      .select("id,fcm_token")
      .eq("app_id", payload.appId as AppId)
      .range(offset, offset + 499);
    if (error) return json({ error: "device_lookup_failed" }, 500);
    devices.push(...(data ?? []) as Device[]);
    if (!data || data.length < 500) break;
  }

  const appId = payload.appId as AppId;
  const versionName = payload.versionName as string;
  const messageData = {
    type: "mobile_update",
    appId,
    versionName,
    versionCode: String(payload.versionCode),
    downloadUrl: payload.downloadUrl as string,
    sha256: (payload.sha256 as string).toLowerCase(),
    releaseNotes: typeof payload.releaseNotes === "string"
      ? payload.releaseNotes
      : "",
  };
  let sent = 0;
  let failed = 0;
  let removed = 0;
  for (let offset = 0; offset < devices.length; offset += 20) {
    const batch = devices.slice(offset, offset + 20);
    const results = await Promise.all(batch.map(async (device) => {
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
                notification: {
                  title:
                    "Une mise à jour est disponible. Téléchargez-la pour bénéficier des dernières corrections",
                  body: "",
                },
                data: messageData,
                android: { priority: "HIGH", ttl: "86400s" },
              },
            }),
          },
        );
        if (response.ok) return { status: "sent" as const };
        let providerData: unknown = null;
        try {
          providerData = await response.json();
        } catch { /* Ne jamais journaliser le corps du fournisseur. */ }
        if (isUnregistered(providerData)) {
          const { error: deleteError } = await supabase.from(
            "mobile_update_push_devices",
          ).delete().eq("id", device.id);
          return {
            status: "removed" as const,
            deleteFailed: Boolean(deleteError),
          };
        }
        return { status: "failed" as const };
      } catch {
        return { status: "failed" as const };
      }
    }));
    for (const result of results) {
      if (result.status === "sent") sent += 1;
      else if (result.status === "removed") {
        removed += 1;
        if (result.deleteFailed) failed += 1;
      } else failed += 1;
    }
  }

  console.info(
    "mobile_update_push_result",
    JSON.stringify({
      appId,
      versionName,
      targeted: devices.length,
      sent,
      failed,
      removed,
    }),
  );
  return json({ targeted: devices.length, sent, failed, removed });
});
