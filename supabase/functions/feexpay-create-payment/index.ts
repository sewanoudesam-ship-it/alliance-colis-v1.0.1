import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  configuredFeexPayNetworks,
  fetchVerifiedProviderStatus,
  isProviderCancellation,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
  validateFeexPayApiKey,
  providerBaseUrl,
} from "./_shared/feexpay.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  },
});

const PUBLIC_APP_ORIGIN = "https://alliancecolis.com";

function paymentReturnUrl(orderId: string, cancelled = false) {
  const params = new URLSearchParams({
    [cancelled ? "payment_cancelled" : "payment_return"]: "1",
    order_id: orderId,
  });
  return `${PUBLIC_APP_ORIGIN}/?${params.toString()}`;
}

type Claim = {
  payment_id: string;
  payment_status: string;
  transaction_reference: string | null;
  amount: number;
  should_create: boolean;
  reconciliation_required: boolean;
};

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function normalizeIvoryCoastPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("225") && digits.length === 13) return digits;
  if (digits.length === 10 && digits.startsWith("0")) return `225${digits}`;
  if (digits.length === 9) return `2250${digits}`;
  return null;
}

async function authenticatedUser(request: Request) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data } = await client.auth.getUser(token);
  return data.user ?? null;
}

async function claimPayment(supabase: ReturnType<typeof createClient<any>>, orderId: string, userId: string, network: string) {
  const { data, error } = await supabase.rpc("claim_feexpay_payment", {
    p_order_id: orderId,
    p_delivery_request_id: null,
    p_user_id: userId,
    p_network: network,
  });
  if (error) return { row: null as Claim | null, error };
  return { row: (Array.isArray(data) ? data[0] : data) as Claim | null, error: null };
}

async function updatePayment(
  supabase: ReturnType<typeof createClient<any>>,
  paymentId: string,
  patch: Record<string, unknown>,
) {
  const { error } = await supabase.from("payments").update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", paymentId)
    .neq("status", "paid");
  return error;
}

async function persistedPaymentUrl(supabase: ReturnType<typeof createClient<any>>, paymentId: string): Promise<string | undefined> {
  const { data } = await supabase.from("payments").select("provider_response").eq("id", paymentId).maybeSingle();
  const value = data?.provider_response && typeof data.provider_response === "object"
    ? (data.provider_response as Record<string, unknown>).payment_url
    : undefined;
  return typeof value === "string" && /^https:\/\//i.test(value) ? value : undefined;
}

async function confirmedPayment(
  supabase: ReturnType<typeof createClient<any>>,
  paymentId: string,
  reference: string,
  amount: number,
  callbackInfo: string,
  status: string,
) {
  const { data, error } = await supabase.rpc("confirm_feexpay_payment", {
    p_payment_id: paymentId,
    p_reference: reference,
    p_amount: amount,
    p_callback_info: callbackInfo,
    p_provider_status: status,
  });
  if (error) return { outcome: "confirmation_failed", error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  return { outcome: typeof row?.outcome === "string" ? row.outcome : "confirmation_unconfirmed", error: null };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const user = await authenticatedUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);

  let apiKey: string;
  let baseUrl: string;
  let enabledNetworks: Set<string>;
  try {
    apiKey = validateFeexPayApiKey(Deno.env.get("FEEXPAY_ENVIRONMENT"), Deno.env.get("FEEXPAY_API_KEY"));
    baseUrl = providerBaseUrl();
    enabledNetworks = configuredFeexPayNetworks(Deno.env.get("FEEXPAY_NETWORKS"));
  } catch {
    return json({ error: "feexpay_environment_misconfigured" }, 503);
  }
  const shopId = Deno.env.get("FEEXPAY_SHOP_ID")?.trim();
  if (!shopId) return json({ error: "feexpay_not_configured" }, 503);

  let body: { order_id?: unknown; network?: unknown };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!isUuid(body.order_id)) return json({ error: "order_id_required" }, 400);
  if (typeof body.network !== "string" || !enabledNetworks.has(body.network)) return json({ error: "unsupported_network" }, 400);
  const orderId = body.order_id;
  const network = body.network;
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: order, error: orderError } = await supabase.from("orders")
    .select("id,customer_id,total_amount,customer_phone,status")
    .eq("id", orderId)
    .maybeSingle();
  if (orderError) return json({ error: "order_lookup_failed" }, 500);
  if (!order || order.customer_id !== user.id) return json({ error: "order_not_found" }, 404);
  if (!["pending", "payment_pending"].includes(String(order.status))) return json({ error: "order_not_payable", status: order.status }, 409);
  const phoneNumber = normalizeIvoryCoastPhone(order.customer_phone);
  if (!phoneNumber) return json({ error: "valid_ivory_coast_phone_required" }, 400);

  let claimResult = await claimPayment(supabase, orderId, user.id, network);
  if (claimResult.error || !claimResult.row) return json({ error: "payment_attempt_claim_failed" }, 500);
  let claim = claimResult.row;
  const existingPaymentUrl = await persistedPaymentUrl(supabase, claim.payment_id);

  if (claim.payment_status === "paid") {
    return json({ success: true, status: "paid", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: existingPaymentUrl });
  }

  if (!claim.should_create && claim.transaction_reference) {
    const providerCheck = await fetchVerifiedProviderStatus(apiKey, baseUrl, claim.transaction_reference, Number(claim.amount), orderId);
    if (!providerCheck.valid) {
      await updatePayment(supabase, claim.payment_id, {
        status: "reconciliation_pending",
        provider_response: {
          provider: "feexpay", network, reference: claim.transaction_reference,
          state: "reconciliation_pending", reason: providerCheck.reason,
        },
      });
      return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: existingPaymentUrl });
    }

    if (isProviderSuccess(providerCheck.status)) {
      const confirmation = await confirmedPayment(supabase, claim.payment_id, providerCheck.reference, providerCheck.amount, providerCheck.callbackInfo, providerCheck.status);
      if (confirmation.outcome === "duplicate_payment_conflict") {
        return json({ success: true, status: "reconciliation_pending", error: "payment_duplicate_conflict", payment_id: claim.payment_id, reference: claim.transaction_reference });
      }
      if (confirmation.outcome === "confirmed" || confirmation.outcome === "already_confirmed") {
        return json({ success: true, status: "paid", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: existingPaymentUrl });
      }
      return json({ success: true, status: "reconciliation_pending", error: "payment_confirmation_unconfirmed", payment_id: claim.payment_id, reference: claim.transaction_reference });
    }

    if (isProviderFailure(providerCheck.status) || isProviderCancellation(providerCheck.status)) {
      const terminalStatus = isProviderCancellation(providerCheck.status) ? "cancelled" : "failed";
      const terminalUpdate = await updatePayment(supabase, claim.payment_id, {
        status: terminalStatus,
        provider_response: {
          provider: "feexpay", network, reference: providerCheck.reference,
          status: providerCheck.status, amount: providerCheck.amount,
          callback_info: providerCheck.callbackInfo,
          provider_status_verified: true,
          payment_url: providerCheck.paymentUrl ?? existingPaymentUrl,
          reconciled_by: "feexpay_status_api",
        },
      });
      if (terminalUpdate) return json({ error: "payment_terminal_status_save_failed", payment_id: claim.payment_id }, 500);
      claimResult = await claimPayment(supabase, orderId, user.id, network);
      if (claimResult.error || !claimResult.row) return json({ error: "payment_attempt_claim_failed" }, 500);
      claim = claimResult.row;
      if (!claim.should_create) {
        return json({ success: true, status: claim.payment_status, payment_id: claim.payment_id, reference: claim.transaction_reference });
      }
    } else {
      const pendingUpdate = await updatePayment(supabase, claim.payment_id, {
        status: providerCheck.status === "PENDING" ? "pending" : "reconciliation_pending",
        provider_response: {
          provider: "feexpay", network, reference: providerCheck.reference,
          status: providerCheck.status, amount: providerCheck.amount,
          callback_info: providerCheck.callbackInfo,
          provider_status_verified: true,
          payment_url: providerCheck.paymentUrl ?? existingPaymentUrl,
          reconciled_by: "feexpay_status_api",
        },
      });
      if (pendingUpdate) return json({ error: "payment_status_save_failed", payment_id: claim.payment_id }, 500);
      return json({ success: true, status: providerCheck.status === "PENDING" ? "pending" : "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: providerCheck.paymentUrl ?? existingPaymentUrl });
    }
  } else if (!claim.should_create) {
    // A legacy failed/cancelled row without a verifiable external reference is
    // deliberately held; it is never treated as permission to send another Payin.
    return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: existingPaymentUrl });
  }

  const amount = Number(claim.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: "invalid_order_amount" }, 500);

  // The RPC creates one durable local attempt before any external network call.
  // FeexPay documents callback_info as metadata, not as an idempotency key.
  let providerResponse: Response;
  try {
    providerResponse = await fetch(`${baseUrl}/api/transactions/public/requesttopay/${network}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        shop: shopId,
        amount,
        phoneNumber,
        callback_info: orderId,
        return_url: paymentReturnUrl(orderId),
        cancel_url: paymentReturnUrl(orderId, true),
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    await updatePayment(supabase, claim.payment_id, {
      status: "reconciliation_pending",
      provider_response: { provider: "feexpay", network, callback_info: orderId, state: "reconciliation_pending", reason: "provider_response_unknown" },
    });
    return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id });
  }

  let providerBody: Record<string, unknown> = {};
  try {
    const parsed = await providerResponse.json();
    if (parsed && typeof parsed === "object") providerBody = parsed as Record<string, unknown>;
  } catch {
    providerBody = {};
  }
  const reference = typeof providerBody.reference === "string" && providerBody.reference.trim() ? providerBody.reference.trim() : null;
  const status = normalizeProviderStatus(providerBody.status);
  const paymentUrl = typeof providerBody.payment_url === "string" && /^https:\/\//i.test(providerBody.payment_url)
    ? providerBody.payment_url
    : undefined;

  if (!reference) {
    await updatePayment(supabase, claim.payment_id, {
      status: "reconciliation_pending",
      provider_response: { provider: "feexpay", network, callback_info: orderId, status, payment_url: paymentUrl, http_status: providerResponse.status, state: "reconciliation_pending", reason: "provider_reference_missing" },
    });
    return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, payment_url: paymentUrl, provider_status: providerResponse.status });
  }

  const referenceUpdate = await updatePayment(supabase, claim.payment_id, {
    transaction_reference: reference,
    status: "reconciliation_pending",
    provider_response: { provider: "feexpay", network, reference, callback_info: orderId, status, payment_url: paymentUrl, http_status: providerResponse.status, state: "provider_response_received" },
  });
  if (referenceUpdate) {
    return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl, error: "payment_reference_persistence_unconfirmed" });
  }

  if (isProviderSuccess(status) || isProviderFailure(status) || isProviderCancellation(status)) {
    const check = await fetchVerifiedProviderStatus(apiKey, baseUrl, reference, amount, orderId);
    if (check.valid && isProviderSuccess(check.status)) {
      const confirmation = await confirmedPayment(supabase, claim.payment_id, check.reference, check.amount, check.callbackInfo, check.status);
      if (confirmation.outcome === "confirmed" || confirmation.outcome === "already_confirmed") {
        return json({ success: true, status: "paid", payment_id: claim.payment_id, reference });
      }
      const outcome = confirmation.outcome === "duplicate_payment_conflict" ? "payment_duplicate_conflict" : "payment_confirmation_unconfirmed";
      return json({ success: true, status: "reconciliation_pending", error: outcome, payment_id: claim.payment_id, reference });
    }
    if (check.valid && (isProviderFailure(check.status) || isProviderCancellation(check.status))) {
      const terminalStatus = isProviderCancellation(check.status) ? "cancelled" : "failed";
      const terminalUpdate = await updatePayment(supabase, claim.payment_id, {
        status: terminalStatus,
        provider_response: {
          provider: "feexpay", network, reference: check.reference,
          status: check.status, amount: check.amount, callback_info: check.callbackInfo,
          provider_status_verified: true, reconciled_by: "feexpay_status_api",
        },
      });
      if (terminalUpdate) return json({ error: "payment_terminal_status_save_failed", payment_id: claim.payment_id }, 500);
      return json({ success: false, status: terminalStatus, payment_id: claim.payment_id, reference, error: "feexpay_payment_not_completed" });
    }
  }

  if (providerResponse.ok && status === "PENDING") {
    const pendingUpdate = await updatePayment(supabase, claim.payment_id, {
      status: "pending",
      provider_response: { provider: "feexpay", network, reference, callback_info: orderId, status, payment_url: paymentUrl, http_status: providerResponse.status },
    });
    if (pendingUpdate) return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl, error: "payment_update_unconfirmed" });
    return json({ success: true, status: "pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl });
  }

  return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl, provider_status: providerResponse.status });
});
