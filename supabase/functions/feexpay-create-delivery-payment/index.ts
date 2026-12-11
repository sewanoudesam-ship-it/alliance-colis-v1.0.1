import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  configuredFeexPayNetworks,
  fetchVerifiedProviderStatus,
  isProviderCancellation,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
  providerBaseUrl,
  validateFeexPayApiKey,
} from "./_shared/feexpay.ts";
import { ensurePaidDeliveryFulfillment } from "../_shared/paidDeliveryFulfillment.ts";
import { validateL3Origin } from "../_shared/deliveryRequestGuards.ts";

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

function deliveryReturnUrl(deliveryRequestId: string) {
  const params = new URLSearchParams({ tab: "delivery", order_id: deliveryRequestId });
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

function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("225") && digits.length === 13) return digits;
  if (digits.length === 10 && digits.startsWith("0")) return `225${digits}`;
  if (digits.length === 9) return `2250${digits}`;
  return null;
}

async function claimPayment(supabase: ReturnType<typeof createClient<any>>, deliveryRequestId: string, userId: string, network: string) {
  const { data, error } = await supabase.rpc("claim_feexpay_payment", {
    p_order_id: null,
    p_delivery_request_id: deliveryRequestId,
    p_user_id: userId,
    p_network: network,
  });
  if (error) return { row: null as Claim | null, error };
  return { row: (Array.isArray(data) ? data[0] : data) as Claim | null, error: null };
}

async function updatePayment(supabase: ReturnType<typeof createClient<any>>, paymentId: string, patch: Record<string, unknown>) {
  const { error } = await supabase.from("payments").update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", paymentId).neq("status", "paid");
  return error;
}

async function persistedPaymentUrl(supabase: ReturnType<typeof createClient<any>>, paymentId: string): Promise<string | undefined> {
  const { data } = await supabase.from("payments").select("provider_response").eq("id", paymentId).maybeSingle();
  const value = data?.provider_response && typeof data.provider_response === "object"
    ? (data.provider_response as Record<string, unknown>).payment_url
    : undefined;
  return typeof value === "string" && /^https:\/\//i.test(value) ? value : undefined;
}

async function confirmPayment(supabase: ReturnType<typeof createClient<any>>, paymentId: string, check: { reference: string; amount: number; callbackInfo: string; status: string }) {
  const { data, error } = await supabase.rpc("confirm_feexpay_payment", {
    p_payment_id: paymentId,
    p_reference: check.reference,
    p_amount: check.amount,
    p_callback_info: check.callbackInfo,
    p_provider_status: check.status,
  });
  if (error) return { outcome: "confirmation_failed" };
  const row = Array.isArray(data) ? data[0] : data;
  return { outcome: typeof row?.outcome === "string" ? row.outcome : "confirmation_unconfirmed" };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "backend_not_configured" }, 503);
  const service = createClient(supabaseUrl, serviceRoleKey);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: auth } = await service.auth.getUser(token);
  if (!auth.user) return json({ error: "unauthorized" }, 401);

  let body: { delivery_request_id?: unknown; network?: unknown };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!uuid(body.delivery_request_id)) return json({ error: "delivery_request_id_required" }, 400);
  const deliveryRequestId = body.delivery_request_id;

  const { data: deliveryRequest, error: requestError } = await service.from("delivery_requests")
    .select("id,customer_id,delivery_fee,payer_phone,status,delivery_mode,origin_shop_id,pickup_address,pickup_latitude,pickup_longitude")
    .eq("id", deliveryRequestId)
    .maybeSingle();
  if (requestError) return json({ error: "delivery_request_lookup_failed" }, 500);
  if (!deliveryRequest || deliveryRequest.customer_id !== auth.user.id) return json({ error: "delivery_request_not_found" }, 404);

  // Une reprise d'un paiement confirmé ne dépend pas de FeexPay et ne débite rien.
  const { data: paidPayment, error: paidPaymentError } = await service.from("payments")
    .select("id,transaction_reference")
    .eq("provider", "feexpay")
    .eq("delivery_request_id", deliveryRequestId)
    .eq("user_id", auth.user.id)
    .eq("status", "paid")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (paidPaymentError) return json({ error: "paid_payment_lookup_failed" }, 500);
  if (paidPayment) {
    const fulfillment = await ensurePaidDeliveryFulfillment(() => service.rpc("fulfill_paid_delivery_request", {
      p_request_id: deliveryRequestId,
      p_payment_id: paidPayment.id,
    }));
    if (!fulfillment.ok) {
      return json({ success: true, status: "paid", fulfillment_status: "pending", error: "paid_delivery_fulfillment_pending", payment_id: paidPayment.id, reference: paidPayment.transaction_reference }, 202);
    }
    return json({ success: true, status: "paid", payment_id: paidPayment.id, reference: paidPayment.transaction_reference, delivery_id: fulfillment.deliveryId });
  }

  if (deliveryRequest.delivery_mode === "L3") {
    if (!uuid(deliveryRequest.origin_shop_id)) return json({ error: "l3_origin_shop_unavailable" }, 409);
    const { data: originShop, error: shopError } = await service.from("shops")
      .select("status,name,address,shop_lat,shop_lng")
      .eq("id", deliveryRequest.origin_shop_id)
      .maybeSingle();
    if (shopError) return json({ error: "l3_origin_shop_lookup_failed" }, 500);
    const originCheck = validateL3Origin(originShop, deliveryRequest);
    if (!originCheck.ok) return json({ error: originCheck.reason }, 409);
  }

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
  if (typeof body.network !== "string" || !enabledNetworks.has(body.network)) return json({ error: "unsupported_network" }, 400);
  const network = body.network;

  const phoneNumber = normalizePhone(deliveryRequest.payer_phone);
  if (deliveryRequest.status === "quoted" && !phoneNumber) return json({ error: "valid_payer_phone_required" }, 400);

  let claimResult = await claimPayment(service, deliveryRequestId, auth.user.id, network);
  if (claimResult.error || !claimResult.row) {
    if (deliveryRequest.status !== "quoted" && claimResult.error?.message.includes("DELIVERY_REQUEST_NOT_PAYABLE")) {
      return json({ error: "delivery_request_not_payable", status: deliveryRequest.status }, 409);
    }
    return json({ error: "payment_attempt_claim_failed" }, 500);
  }
  let claim = claimResult.row;
  const existingPaymentUrl = await persistedPaymentUrl(service, claim.payment_id);
  if (claim.payment_status === "paid") {
    const fulfillment = await ensurePaidDeliveryFulfillment(() => service.rpc("fulfill_paid_delivery_request", {
      p_request_id: deliveryRequestId,
      p_payment_id: claim.payment_id,
    }));
    if (!fulfillment.ok) {
      return json({ success: true, status: "paid", fulfillment_status: "pending", error: "paid_delivery_fulfillment_pending", payment_id: claim.payment_id, reference: claim.transaction_reference }, 202);
    }
    return json({ success: true, status: "paid", payment_id: claim.payment_id, reference: claim.transaction_reference, delivery_id: fulfillment.deliveryId });
  }
  if (claim.should_create && deliveryRequest.status !== "quoted") {
    return json({ error: "delivery_request_not_payable", status: deliveryRequest.status }, 409);
  }

  if (!claim.should_create && claim.transaction_reference) {
    const providerCheck = await fetchVerifiedProviderStatus(apiKey, baseUrl, claim.transaction_reference, Number(claim.amount), deliveryRequestId);
    if (!providerCheck.valid) {
      await updatePayment(service, claim.payment_id, {
        status: "reconciliation_pending",
        provider_response: { provider: "feexpay", network, reference: claim.transaction_reference, state: "reconciliation_pending", reason: providerCheck.reason },
      });
      return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: existingPaymentUrl });
    }

    if (isProviderSuccess(providerCheck.status)) {
      const confirmation = await confirmPayment(service, claim.payment_id, providerCheck);
      if (confirmation.outcome === "confirmed" || confirmation.outcome === "already_confirmed") return json({ success: true, status: "paid", payment_id: claim.payment_id, reference: claim.transaction_reference });
      const code = confirmation.outcome === "duplicate_payment_conflict" ? "payment_duplicate_conflict" : "payment_confirmation_unconfirmed";
      return json({ success: true, status: "reconciliation_pending", error: code, payment_id: claim.payment_id, reference: claim.transaction_reference });
    }

    if (isProviderFailure(providerCheck.status) || isProviderCancellation(providerCheck.status)) {
      const terminalStatus = isProviderCancellation(providerCheck.status) ? "cancelled" : "failed";
      const terminalError = await updatePayment(service, claim.payment_id, {
        status: terminalStatus,
        provider_response: {
          provider: "feexpay", network, reference: providerCheck.reference,
          status: providerCheck.status, amount: providerCheck.amount, callback_info: providerCheck.callbackInfo,
          provider_status_verified: true, payment_url: providerCheck.paymentUrl ?? existingPaymentUrl, reconciled_by: "feexpay_status_api",
        },
      });
      if (terminalError) return json({ error: "payment_terminal_status_save_failed", payment_id: claim.payment_id }, 500);
      claimResult = await claimPayment(service, deliveryRequestId, auth.user.id, network);
      if (claimResult.error || !claimResult.row) return json({ error: "payment_attempt_claim_failed" }, 500);
      claim = claimResult.row;
      if (!claim.should_create) return json({ success: true, status: claim.payment_status, payment_id: claim.payment_id, reference: claim.transaction_reference });
    } else {
      const isPending = providerCheck.status === "PENDING";
      const pendingError = await updatePayment(service, claim.payment_id, {
        status: isPending ? "pending" : "reconciliation_pending",
        provider_response: {
          provider: "feexpay", network, reference: providerCheck.reference,
          status: providerCheck.status, amount: providerCheck.amount, callback_info: providerCheck.callbackInfo,
          provider_status_verified: true, payment_url: providerCheck.paymentUrl ?? existingPaymentUrl, reconciled_by: "feexpay_status_api",
        },
      });
      if (pendingError) return json({ error: "payment_status_save_failed", payment_id: claim.payment_id }, 500);
      return json({ success: true, status: isPending ? "pending" : "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: providerCheck.paymentUrl ?? existingPaymentUrl });
    }
  } else if (!claim.should_create) {
    // Older failed rows without a verified provider reference stay blocked.
    return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference, payment_url: existingPaymentUrl });
  }

  const amount = Number(claim.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: "invalid_delivery_amount" }, 500);

  let providerResponse: Response;
  try {
    providerResponse = await fetch(`${baseUrl}/api/transactions/public/requesttopay/${network}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        shop: shopId,
        amount,
        phoneNumber,
        callback_info: deliveryRequestId,
        return_url: deliveryReturnUrl(deliveryRequestId),
        cancel_url: deliveryReturnUrl(deliveryRequestId),
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    await updatePayment(service, claim.payment_id, {
      status: "reconciliation_pending",
      provider_response: { provider: "feexpay", network, callback_info: deliveryRequestId, state: "reconciliation_pending", reason: "provider_response_unknown" },
    });
    return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id });
  }

  let providerBody: Record<string, unknown> = {};
  try {
    const parsed = await providerResponse.json();
    if (parsed && typeof parsed === "object") providerBody = parsed as Record<string, unknown>;
  } catch { providerBody = {}; }
  const reference = typeof providerBody.reference === "string" && providerBody.reference.trim() ? providerBody.reference.trim() : null;
  const status = normalizeProviderStatus(providerBody.status);
  const paymentUrl = typeof providerBody.payment_url === "string" && /^https:\/\//i.test(providerBody.payment_url)
    ? providerBody.payment_url
    : undefined;
  if (!reference) {
    await updatePayment(service, claim.payment_id, {
      status: "reconciliation_pending",
      provider_response: { provider: "feexpay", network, callback_info: deliveryRequestId, status, payment_url: paymentUrl, http_status: providerResponse.status, state: "reconciliation_pending", reason: "provider_reference_missing" },
    });
    return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, payment_url: paymentUrl, provider_status: providerResponse.status });
  }

  const referenceError = await updatePayment(service, claim.payment_id, {
    transaction_reference: reference,
    status: "reconciliation_pending",
    provider_response: { provider: "feexpay", network, reference, callback_info: deliveryRequestId, status, payment_url: paymentUrl, http_status: providerResponse.status, state: "provider_response_received" },
  });
  if (referenceError) return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl, error: "payment_reference_persistence_unconfirmed" });

  if (isProviderSuccess(status) || isProviderFailure(status) || isProviderCancellation(status)) {
    const check = await fetchVerifiedProviderStatus(apiKey, baseUrl, reference, amount, deliveryRequestId);
    if (check.valid && isProviderSuccess(check.status)) {
      const confirmation = await confirmPayment(service, claim.payment_id, check);
      if (confirmation.outcome === "confirmed" || confirmation.outcome === "already_confirmed") return json({ success: true, status: "paid", payment_id: claim.payment_id, reference });
      const code = confirmation.outcome === "duplicate_payment_conflict" ? "payment_duplicate_conflict" : "payment_confirmation_unconfirmed";
      return json({ success: true, status: "reconciliation_pending", error: code, payment_id: claim.payment_id, reference });
    }
    if (check.valid && (isProviderFailure(check.status) || isProviderCancellation(check.status))) {
      const terminalStatus = isProviderCancellation(check.status) ? "cancelled" : "failed";
      const error = await updatePayment(service, claim.payment_id, {
        status: terminalStatus,
        provider_response: {
          provider: "feexpay", network, reference: check.reference, status: check.status,
          amount: check.amount, callback_info: check.callbackInfo,
          provider_status_verified: true, payment_url: check.paymentUrl ?? existingPaymentUrl, reconciled_by: "feexpay_status_api",
        },
      });
      if (error) return json({ error: "payment_terminal_status_save_failed", payment_id: claim.payment_id }, 500);
      return json({ success: false, status: terminalStatus, payment_id: claim.payment_id, reference, error: "feexpay_payment_not_completed" });
    }
  }

  if (providerResponse.ok && status === "PENDING") {
    const pendingError = await updatePayment(service, claim.payment_id, {
      status: "pending",
      provider_response: { provider: "feexpay", network, reference, callback_info: deliveryRequestId, status, payment_url: paymentUrl, http_status: providerResponse.status },
    });
    if (pendingError) return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl, error: "payment_update_unconfirmed" });
    return json({ success: true, status: "pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl });
  }
  return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl, provider_status: providerResponse.status });
});
