// deno-lint-ignore-file no-import-prefix no-explicit-any -- Supabase Edge runtime uses a pinned client URL and runtime schema.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  fetchVerifiedPayoutStatus,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
  providerBaseUrl,
  validateFeexPayApiKey,
} from "./_shared/feexpay.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROVIDER_FIELDS = [
  "env",
  "reference",
  "status",
  "amount",
  "callback_info",
  "date",
  "code",
  "message",
  "reason",
  "statusCode",
] as const;

type ProviderPayload = Record<string, unknown>;

type PayoutAttempt = {
  id: string;
  withdrawal_request_id: string;
  amount: number | string;
  network: string;
  phone: string;
  provider_reference: string | null;
  status: string;
};

function safeWebhookPayload(payload: ProviderPayload): ProviderPayload {
  const safe: ProviderPayload = {};
  for (const field of PROVIDER_FIELDS) {
    const candidate = payload[field];
    if (typeof candidate === "string" || typeof candidate === "number") {
      safe[field] = candidate;
    }
  }
  return safe;
}

function constantTimeEqual(expected: Uint8Array, actual: Uint8Array): boolean {
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected[index] ^ actual[index];
  }
  return difference === 0;
}

function hexToBytes(value: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function verifyFeexPayHmac(
  request: Request,
  rawBody: string,
): Promise<boolean> {
  const timestamp = request.headers.get("x-feexpay-timestamp")?.trim() ?? "";
  const deliveryId = request.headers.get("x-feexpay-delivery-id")?.trim() ?? "";
  const signatureHeader = request.headers.get("x-feexpay-signature")?.trim() ??
    "";
  const secret = Deno.env.get("FEEXPAY_PAYOUT_WEBHOOK_SECRET")?.trim() ?? "";
  if (!/^\d+$/.test(timestamp) || !deliveryId || !signatureHeader || !secret) {
    return false;
  }
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isSafeInteger(age) || age > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${timestamp}.${deliveryId}.${rawBody}`),
    ),
  );
  return signatureHeader.split(",").some((part) => {
    const [version, value] = part.trim().split("=", 2);
    const candidate = value ? hexToBytes(value) : null;
    return version === "v1" && candidate !== null &&
      constantTimeEqual(digest, candidate);
  });
}

async function findAttemptById(
  service: ReturnType<typeof createClient<any>>,
  attemptId: string,
) {
  const { data, error } = await service.from("feexpay_payout_attempts")
    .select(
      "id,withdrawal_request_id,amount,network,phone,provider_reference,status",
    )
    .eq("id", attemptId)
    .maybeSingle();
  return { data: data as PayoutAttempt | null, error };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const rawBody = await request.text();
  if (!await verifyFeexPayHmac(request, rawBody)) {
    return json({ error: "unauthorized" }, 401);
  }
  let payload: ProviderPayload;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json({ error: "invalid_payload" }, 400);
    }
    payload = parsed as ProviderPayload;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const configuredEnvironment = Deno.env.get("FEEXPAY_ENVIRONMENT")?.trim()
    .toLowerCase();
  const eventEnvironment = typeof payload.env === "string"
    ? payload.env.trim().toLowerCase()
    : "";
  if (!eventEnvironment) return json({ error: "environment_required" }, 400);
  if (!configuredEnvironment || eventEnvironment !== configuredEnvironment) {
    return json({ error: "environment_mismatch" }, 409);
  }

  const webhookStatus = normalizeProviderStatus(payload.status);
  if (!isProviderSuccess(webhookStatus) && !isProviderFailure(webhookStatus)) {
    return json({ error: "unsupported_webhook_event" }, 422);
  }

  const reference = typeof payload.reference === "string"
    ? payload.reference.trim()
    : "";
  if (!reference || reference.length > 256) {
    return json({ error: "reference_required" }, 400);
  }
  const callbackInfo = typeof payload.callback_info === "string"
    ? payload.callback_info.trim()
    : "";
  if (callbackInfo.length > 128) {
    return json({ error: "callback_info_invalid" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  let apiKey: string;
  try {
    apiKey = validateFeexPayApiKey(
      Deno.env.get("FEEXPAY_ENVIRONMENT"),
      Deno.env.get("FEEXPAY_API_KEY"),
    );
  } catch {
    return json({ error: "feexpay_environment_misconfigured" }, 503);
  }
  if (!url || !serviceRole) {
    return json({ error: "backend_not_configured" }, 503);
  }

  let baseUrl: string;
  try {
    baseUrl = providerBaseUrl();
  } catch {
    return json({ error: "feexpay_environment_misconfigured" }, 503);
  }

  const service = createClient(url, serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const selectFields =
    "id,withdrawal_request_id,amount,network,phone,provider_reference,status";
  const { data: byReference, error: referenceError } = await service
    .from("feexpay_payout_attempts")
    .select(selectFields)
    .eq("provider_reference", reference)
    .maybeSingle();
  if (referenceError) return json({ error: "payout_lookup_failed" }, 500);

  let attempt = byReference as PayoutAttempt | null;
  if (!attempt && UUID.test(callbackInfo)) {
    const byId = await findAttemptById(service, callbackInfo);
    if (byId.error) return json({ error: "payout_lookup_failed" }, 500);
    attempt = byId.data;
  }
  if (!attempt) return json({ error: "payout_not_found" }, 404);
  if (callbackInfo && callbackInfo !== attempt.id) {
    return json({ error: "callback_info_mismatch" }, 409);
  }
  if (attempt.provider_reference && attempt.provider_reference !== reference) {
    return json({ error: "provider_reference_mismatch" }, 409);
  }

  const checked = await fetchVerifiedPayoutStatus(
    apiKey,
    baseUrl,
    reference,
    Number(attempt.amount),
    attempt.phone,
    attempt.id,
    attempt.network,
  );
  const webhookEvidence = safeWebhookPayload(payload);
  if (!checked.valid) {
    const { error } = await service.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.id,
      p_status: "RECONCILIATION_PENDING",
      // Never link a webhook-supplied reference before provider verification.
      p_provider_reference: attempt.provider_reference,
      p_provider_response: {
        webhook: webhookEvidence,
        verification_error: checked.reason,
      },
      p_reason: checked.reason,
      p_actor_id: null,
    });
    if (error) return json({ error: "payout_finalize_failed" }, 500);
    return json({
      outcome: "awaiting_provider_confirmation",
      attempt_id: attempt.id,
    }, 202);
  }

  const finalStatus = isProviderSuccess(checked.status)
    ? "SUCCESSFUL"
    : isProviderFailure(checked.status)
    ? "FAILED"
    : "PENDING";
  const { data: finalized, error: finalizeError } = await service.rpc(
    "finalize_feexpay_payout",
    {
      p_attempt_id: attempt.id,
      p_status: finalStatus,
      p_provider_reference: checked.reference,
      p_provider_response: {
        webhook: webhookEvidence,
        status: safeWebhookPayload(checked.snapshot as ProviderPayload),
      },
      p_reason: finalStatus === "FAILED" ? "feexpay_payout_failed" : null,
      p_actor_id: null,
    },
  );
  if (finalizeError) return json({ error: "payout_finalize_failed" }, 500);
  return json({
    outcome: "processed",
    result: Array.isArray(finalized) ? finalized[0] : finalized,
  });
});
