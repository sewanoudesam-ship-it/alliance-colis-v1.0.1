// deno-lint-ignore-file no-import-prefix no-explicit-any -- Supabase Edge runtime uses a pinned client URL and runtime schema.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  feexPayPayoutPath,
  fetchVerifiedPayoutStatus,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
  providerBaseUrl,
  toFeexPayPayoutPhone,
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
function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}
const PROVIDER_FIELDS = [
  "reference",
  "status",
  "amount",
  "callback_info",
  "code",
  "message",
  "reason",
  "statusCode",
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
    "authentication_required",
    "automatic_payout_identity_required",
    "automatic_payout_owner_required",
    "withdrawal_not_found",
    "withdrawal_not_pending",
    "payout_network_not_supported",
    "payout_already_started",
    "invalid_payout_amount",
    "invalid_payout_phone",
    "withdrawal_terminal_state",
    "payout_rpc_upgrade_required",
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

async function getAuthenticatedUser(
  request: Request,
  service: ReturnType<typeof createClient<any>>,
) {
  const token = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) return null;
  const { data } = await service.auth.getUser(token);
  return data.user ?? null;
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
  let body: {
    request_id?: unknown;
    mode?: unknown;
    provider_reference?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (typeof body.request_id !== "string" || !UUID.test(body.request_id)) {
    return json({ error: "request_id_required" }, 400);
  }
  const mode = body.mode === undefined || body.mode === "launch" ||
      body.mode === "automatic"
    ? "automatic"
    : body.mode === "reconcile"
    ? "reconcile"
    : null;
  if (!mode) return json({ error: "payout_mode_invalid" }, 400);
  const authenticatedUser = await getAuthenticatedUser(request, service);
  if (!authenticatedUser) {
    return json({ error: "authentication_required" }, 401);
  }
  const actor = mode === "reconcile"
    ? await getAdminUser(request, service)
    : null;
  if (mode === "reconcile" && !actor) {
    return json({ error: "admin_required" }, 403);
  }
  if (
    body.provider_reference !== undefined &&
    typeof body.provider_reference !== "string"
  ) return json({ error: "provider_reference_invalid" }, 400);
  const manualReference = typeof body.provider_reference === "string"
    ? body.provider_reference.trim()
    : "";
  if (
    manualReference.length > 256 ||
    hasControlCharacters(manualReference)
  ) return json({ error: "provider_reference_invalid" }, 400);
  if (mode === "automatic" && manualReference) {
    return json({ error: "provider_reference_not_allowed_for_launch" }, 400);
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

  // A manual reconciliation must refer to an already persisted attempt. It may
  // never create an attempt and then mistake an unrelated payout for this request.
  const { data: existingAttempt, error: lookupError } = await service
    .from("feexpay_payout_attempts")
    .select("id")
    .eq("withdrawal_request_id", body.request_id)
    .maybeSingle();
  if (lookupError) return json({ error: "payout_lookup_failed" }, 500);
  if (mode === "reconcile" && !existingAttempt) {
    return json({ error: "payout_reconciliation_attempt_required" }, 409);
  }

  const { data: start, error: startError } = mode === "reconcile"
    ? await service.rpc("start_feexpay_payout", {
      p_request_id: body.request_id,
      p_actor_id: actor?.id,
    })
    : await service.rpc("start_feexpay_payout_automatic", {
      p_request_id: body.request_id,
      p_user_id: authenticatedUser.id,
    });
  const attempt = Array.isArray(start) ? start[0] : start;
  if (startError || !attempt) {
    const code = knownDatabaseError(startError?.message);
    const status = code === "admin_required"
      ? 403
      : code === "payout_start_failed"
      ? 500
      : 409;
    return json({ error: code }, status);
  }

  const amount = Number(attempt.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return json({ error: "invalid_payout_amount" }, 500);
  }
  const phoneNumber = toFeexPayPayoutPhone(attempt.network, attempt.phone);
  const payoutPath = feexPayPayoutPath(attempt.network);
  if (
    attempt.should_call_provider &&
    (!phoneNumber || !payoutPath)
  ) {
    return json({ error: "payout_network_or_phone_not_supported" }, 409);
  }

  if (!attempt.should_call_provider) {
    const storedReference = typeof attempt.provider_reference === "string"
      ? attempt.provider_reference.trim()
      : "";
    if (
      manualReference && storedReference &&
      manualReference !== storedReference
    ) {
      return json({ error: "provider_reference_mismatch" }, 409);
    }
    const referenceToCheck = storedReference || manualReference;
    if (!referenceToCheck) {
      const { error } = await service.rpc("finalize_feexpay_payout", {
        p_attempt_id: attempt.attempt_id,
        p_status: "RECONCILIATION_PENDING",
        p_provider_reference: storedReference || null,
        p_provider_response: {
          verification_error: "provider_reference_missing",
        },
        p_reason: "provider_reference_missing",
        p_actor_id: actor?.id ?? null,
      });
      if (error) return json({ error: "payout_finalize_failed" }, 500);
      return json({
        success: true,
        status: "reconciliation_pending",
        attempt_id: attempt.attempt_id,
        reference: null,
        message:
          "No new payout was sent; enter a FeexPay reference to reconcile this attempt.",
      }, 202);
    }

    const checked = await fetchVerifiedPayoutStatus(
      apiKey,
      baseUrl,
      referenceToCheck,
      amount,
      attempt.phone,
      attempt.attempt_id,
      attempt.network,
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
          p_provider_reference: checked.reference,
          p_provider_response: { status: providerEvidence(checked.snapshot) },
          p_reason: isProviderFailure(checked.status)
            ? "feexpay_payout_failed"
            : null,
          p_actor_id: actor?.id ?? null,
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
    const { error } = await service.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: "RECONCILIATION_PENDING",
      // An unverified manual reference must not become the canonical reference.
      p_provider_reference: checked.valid
        ? checked.reference
        : storedReference || null,
      p_provider_response: {
        status_check: checked.valid ? providerEvidence(checked.snapshot) : null,
        verification_error: checked.valid ? null : checked.reason,
      },
      p_reason: reason,
      p_actor_id: actor?.id ?? null,
    });
    if (error) return json({ error: "payout_finalize_failed" }, 500);
    return json({
      success: true,
      status: "reconciliation_pending",
      reason,
      attempt_id: attempt.attempt_id,
      reference: checked.valid ? checked.reference : storedReference || null,
    }, 202);
  }

  if (!phoneNumber || !payoutPath) {
    const { error } = await service.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: "RECONCILIATION_PENDING",
      p_provider_reference: null,
      p_provider_response: {
        verification_error: "payout_network_or_phone_not_supported",
      },
      p_reason: "payout_network_or_phone_not_supported",
      p_actor_id: actor?.id ?? null,
    });
    if (error) return json({ error: "payout_finalize_failed" }, 500);
    return json({ error: "payout_network_or_phone_not_supported" }, 409);
  }

  const motif = `AllianceColis${attempt.request_id.slice(0, 8).toUpperCase()}`;
  const requestPayload = {
    amount,
    phoneNumber,
    shop: shopId,
    motif,
    callback_info: attempt.attempt_id,
  };

  const { data: providerCallMarked, error: providerCallMarkError } =
    await service.rpc("mark_feexpay_provider_call_started", {
      p_attempt_id: attempt.attempt_id,
    });
  if (providerCallMarkError || providerCallMarked !== true) {
    return json({ error: "payout_provider_call_guard_failed" }, 503);
  }

  let providerResponse: Response;
  try {
    providerResponse = await fetch(`${baseUrl}${payoutPath}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestPayload),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    const { error } = await service.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: "RECONCILIATION_PENDING",
      p_provider_reference: null,
      p_provider_response: { state: "provider_response_unknown" },
      p_reason: "provider_response_unknown",
      p_actor_id: actor?.id ?? null,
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
    const { error } = await service.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: "RECONCILIATION_PENDING",
      p_provider_reference: null,
      p_provider_response: {
        launch: safeLaunch,
        http_status: providerResponse.status,
      },
      p_reason: reference
        ? "provider_reference_invalid"
        : "provider_reference_missing",
      p_actor_id: actor?.id ?? null,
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
    attempt.network,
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
        p_actor_id: actor?.id ?? null,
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
  const { error } = await service.rpc("finalize_feexpay_payout", {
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
    p_actor_id: actor?.id ?? null,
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
