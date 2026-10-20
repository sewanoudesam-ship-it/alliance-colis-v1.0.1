import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  fetchVerifiedPayoutStatus,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
  providerBaseUrl,
  toFeexPayCIPayoutPhone,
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
  "reference",
  "status",
  "amount",
  "callback_info",
] as const;

type ProviderBody = Record<string, unknown>;

function providerEvidence(value: object): ProviderBody {
  const source = value as ProviderBody;
  const safe: ProviderBody = {};
  for (const field of PROVIDER_FIELDS) {
    const candidate = source[field];
    if (typeof candidate === "string" || typeof candidate === "number") {
      safe[field] = candidate;
    }
  }
  return safe;
}

function knownDatabaseError(message: string | undefined): string {
  const known = [
    "admin_required",
    "withdrawal_not_found",
    "withdrawal_not_pending",
    "payout_network_not_supported",
    "payout_already_started",
    "invalid_payout_amount",
    "invalid_payout_phone",
    "withdrawal_terminal_state",
  ];
  return known.find((code) => message?.includes(code)) ?? "payout_start_failed";
}

async function getAdminUser(
  request: Request,
  service: ReturnType<typeof createClient<any>>,
) {
  const token = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) return null;
  const { data } = await service.auth.getUser(token);
  if (!data.user) return null;
  const { data: profile, error } = await service.from("profiles")
    .select("roles,is_active")
    .eq("id", data.user.id)
    .maybeSingle();
  if (
    error || !profile?.is_active || !Array.isArray(profile.roles) ||
    !profile.roles.includes("admin")
  ) return null;
  return data.user;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRole) {
    return json({ error: "backend_not_configured" }, 503);
  }
  const service = createClient(supabaseUrl, serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const actor = await getAdminUser(request, service);
  if (!actor) return json({ error: "admin_required" }, 403);
  const userToken = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  ).trim();
  if (!userToken) return json({ error: "admin_required" }, 403);
  const rpcClient = createClient(supabaseUrl, serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${userToken}` } },
  });

  let body: { request_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (typeof body.request_id !== "string" || !UUID.test(body.request_id)) {
    return json({ error: "request_id_required" }, 400);
  }

  let apiKey: string;
  const shopId = Deno.env.get("FEEXPAY_SHOP_ID")?.trim();
  try {
    apiKey = validateFeexPayApiKey(
      Deno.env.get("FEEXPAY_ENVIRONMENT"),
      Deno.env.get("FEEXPAY_API_KEY"),
    );
  } catch {
    return json({ error: "feexpay_environment_misconfigured" }, 503);
  }
  if (!shopId) return json({ error: "feexpay_not_configured" }, 503);

  let baseUrl: string;
  try {
    baseUrl = providerBaseUrl();
  } catch {
    return json({ error: "feexpay_environment_misconfigured" }, 503);
  }

  const { data: start, error: startError } = await rpcClient.rpc(
    "start_feexpay_payout",
    {
      p_request_id: body.request_id,
    },
  );
  const attempt = Array.isArray(start) ? start[0] : start;
  if (startError || !attempt) {
    return json({ error: knownDatabaseError(startError?.message) }, 409);
  }

  const amount = Number(attempt.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return json({ error: "invalid_payout_amount" }, 500);
  }
  const phoneNumber = toFeexPayCIPayoutPhone(attempt.phone);
  if (!phoneNumber || attempt.network !== "moov") {
    return json({ error: "payout_network_or_phone_not_supported" }, 409);
  }

  if (!attempt.should_call_provider) {
    if (!attempt.provider_reference) {
      const { error } = await rpcClient.rpc("finalize_feexpay_payout", {
        p_attempt_id: attempt.attempt_id,
        p_status: "RECONCILIATION_PENDING",
        p_provider_response: {
          verification_error: "provider_reference_missing",
        },
        p_reason: "provider_reference_missing",
        p_actor_id: actor.id,
      });
      if (error) return json({ error: "payout_finalize_failed" }, 500);
      return json({
        success: true,
        status: "reconciliation_pending",
        attempt_id: attempt.attempt_id,
        reference: null,
        message: "No new payout was sent; provider reconciliation is required.",
      }, 202);
    }

    const checked = await fetchVerifiedPayoutStatus(
      apiKey,
      baseUrl,
      attempt.provider_reference,
      amount,
      attempt.phone,
      attempt.attempt_id,
    );
    if (
      checked.valid &&
      (isProviderSuccess(checked.status) || isProviderFailure(checked.status))
    ) {
      const { data: finalized, error } = await rpcClient.rpc(
        "finalize_feexpay_payout",
        {
          p_attempt_id: attempt.attempt_id,
          p_status: checked.status,
          p_provider_reference: checked.reference,
          p_provider_response: { status: providerEvidence(checked.snapshot) },
          p_reason: isProviderFailure(checked.status)
            ? "feexpay_payout_failed"
            : null,
          p_actor_id: actor.id,
        },
      );
      if (error) return json({ error: "payout_finalize_failed" }, 500);
      const result = Array.isArray(finalized) ? finalized[0] : finalized;
      return json({
        success: true,
        status: result?.status,
        result,
        reference: checked.reference,
      });
    }

    const reason = checked.valid ? "provider_status_pending" : checked.reason;
    const { error } = await rpcClient.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: "RECONCILIATION_PENDING",
      p_provider_reference: attempt.provider_reference,
      p_provider_response: {
        status_check: checked.valid ? providerEvidence(checked.snapshot) : null,
        verification_error: checked.valid ? null : checked.reason,
      },
      p_reason: reason,
      p_actor_id: actor.id,
    });
    if (error) return json({ error: "payout_finalize_failed" }, 500);
    return json({
      success: true,
      status: "reconciliation_pending",
      reason,
      attempt_id: attempt.attempt_id,
      reference: attempt.provider_reference,
    }, 202);
  }

  const motif = `AllianceColis${attempt.request_id.slice(0, 8).toUpperCase()}`;
  const requestPayload = {
    amount,
    phoneNumber,
    shop: shopId,
    motif,
    callback_info: attempt.attempt_id,
  };

  let providerResponse: Response;
  try {
    providerResponse = await fetch(`${baseUrl}/api/payouts/public/moov_ci`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestPayload),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    const { error } = await rpcClient.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: "RECONCILIATION_PENDING",
      p_provider_response: { state: "provider_response_unknown" },
      p_reason: "provider_response_unknown",
      p_actor_id: actor.id,
    });
    if (error) return json({ error: "payout_finalize_failed" }, 500);
    return json({
      success: true,
      status: "reconciliation_pending",
      attempt_id: attempt.attempt_id,
      message:
        "No automatic retry was made; reconcile this attempt with FeexPay.",
    }, 202);
  }

  let providerBody: ProviderBody = {};
  try {
    const parsed: unknown = await providerResponse.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      providerBody = parsed as ProviderBody;
    }
  } catch {
    providerBody = {};
  }
  const safeLaunch = providerEvidence(providerBody);
  const reference = typeof providerBody.reference === "string"
    ? providerBody.reference.trim()
    : "";
  const immediateStatus = normalizeProviderStatus(providerBody.status);

  if (!reference || reference.length > 256) {
    const { error } = await rpcClient.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: "RECONCILIATION_PENDING",
      p_provider_response: {
        launch: safeLaunch,
        http_status: providerResponse.status,
      },
      p_reason: reference
        ? "provider_reference_invalid"
        : "provider_reference_missing",
      p_actor_id: actor.id,
    });
    if (error) return json({ error: "payout_finalize_failed" }, 500);
    return json({
      success: true,
      status: "reconciliation_pending",
      attempt_id: attempt.attempt_id,
      message:
        "Provider response is ambiguous; no second payout will be sent automatically.",
    }, 202);
  }

  const checked = await fetchVerifiedPayoutStatus(
    apiKey,
    baseUrl,
    reference,
    amount,
    attempt.phone,
    attempt.attempt_id,
  );
  if (
    checked.valid &&
    (isProviderSuccess(checked.status) || isProviderFailure(checked.status))
  ) {
    const { data: finalized, error } = await service.rpc(
      "finalize_feexpay_payout",
      {
        p_attempt_id: attempt.attempt_id,
        p_status: checked.status,
        p_provider_reference: reference,
        p_provider_response: {
          launch: { ...safeLaunch, http_status: providerResponse.status },
          status: providerEvidence(checked.snapshot),
          immediate_status: immediateStatus,
        },
        p_reason: isProviderFailure(checked.status)
          ? "feexpay_payout_failed"
          : null,
        p_actor_id: actor.id,
      },
    );
    if (error) {
      return json({
        error: "payout_finalize_failed",
        attempt_id: attempt.attempt_id,
      }, 500);
    }
    const result = Array.isArray(finalized) ? finalized[0] : finalized;
    return json({ success: true, status: result?.status, result, reference });
  }

  const reason = checked.valid ? "provider_status_pending" : checked.reason;
  const { error } = await rpcClient.rpc("finalize_feexpay_payout", {
    p_attempt_id: attempt.attempt_id,
    p_status: "RECONCILIATION_PENDING",
    p_provider_reference: reference,
    p_provider_response: {
      launch: { ...safeLaunch, http_status: providerResponse.status },
      status_check: checked.valid ? providerEvidence(checked.snapshot) : null,
      verification_error: checked.valid ? null : checked.reason,
      immediate_status: immediateStatus,
    },
    p_reason: reason,
    p_actor_id: actor.id,
  });
  if (error) {
    return json({
      error: "payout_finalize_failed",
      attempt_id: attempt.attempt_id,
    }, 500);
  }
  return json({
    success: true,
    status: "reconciliation_pending",
    reason,
    attempt_id: attempt.attempt_id,
    reference,
  }, 202);
});
