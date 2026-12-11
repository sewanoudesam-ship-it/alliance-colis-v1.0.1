import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  fetchVerifiedProviderStatus,
  isProviderCancellation,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
  providerBaseUrl,
  type ProviderStatusCheck,
  validateFeexPayApiKey,
} from "../_shared/feexpay.ts";
import { ensurePaidDeliveryFulfillment } from "../_shared/paidDeliveryFulfillment.ts";
import { paymentReferenceDecision } from "../_shared/paymentReferenceGuard.ts";

type VerifiedProviderStatus = Extract<ProviderStatusCheck, { valid: true }>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

const constantTimeEqual = (expected: Uint8Array, actual: Uint8Array): boolean => {
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected[index] ^ actual[index];
  }
  return difference === 0;
};

const hexToBytes = (value: string): Uint8Array | null => {
  if (!/^[0-9a-f]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
};

async function verifyFeexPayHmac(request: Request, rawBody: string): Promise<boolean> {
  const timestamp = request.headers.get("x-feexpay-timestamp")?.trim() ?? "";
  const deliveryId = request.headers.get("x-feexpay-delivery-id")?.trim() ?? "";
  const signatureHeader = request.headers.get("x-feexpay-signature")?.trim() ?? "";
  const secret = Deno.env.get("FEEXPAY_PAYIN_WEBHOOK_SECRET")?.trim() ?? "";
  if (!/^\d+$/.test(timestamp) || !deliveryId || !signatureHeader || !secret) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isSafeInteger(age) || age > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${deliveryId}.${rawBody}`),
  ));
  return signatureHeader.split(",").some((part) => {
    const [version, value] = part.trim().split("=", 2);
    const candidate = value ? hexToBytes(value) : null;
    return version === "v1" && candidate !== null && constantTimeEqual(digest, candidate);
  });
}

type Payment = {
  id: string;
  order_id: string | null;
  delivery_request_id: string | null;
  digital_order_id: string | null;
  user_id: string;
  amount: number;
  status: string;
  transaction_reference: string | null;
  provider: string;
};

async function markWebhookProcessed(supabase: ReturnType<typeof createClient<any>>, webhookId: string) {
  return supabase.from("payment_webhooks")
    .update({ processed: true, processed_at: new Date().toISOString() })
    .eq("id", webhookId);
}

async function mapUnlinkedAttempt(supabase: ReturnType<typeof createClient<any>>, callbackInfo: string): Promise<Payment | null> {
  const orderQuery = await supabase.from("payments")
    .select("id,order_id,delivery_request_id,digital_order_id,user_id,amount,status,transaction_reference,provider")
    .eq("provider", "feexpay")
    .eq("order_id", callbackInfo)
    .is("transaction_reference", null)
    .eq("status", "reconciliation_pending")
    .order("created_at", { ascending: false })
    .limit(2);
  if (orderQuery.error) throw new Error("payment_lookup_failed");
  let candidates = orderQuery.data ?? [];

  if (candidates.length === 0) {
    const deliveryQuery = await supabase.from("payments")
      .select("id,order_id,delivery_request_id,digital_order_id,user_id,amount,status,transaction_reference,provider")
      .eq("provider", "feexpay")
      .eq("delivery_request_id", callbackInfo)
      .is("transaction_reference", null)
      .eq("status", "reconciliation_pending")
      .order("created_at", { ascending: false })
      .limit(2);
    if (deliveryQuery.error) throw new Error("payment_lookup_failed");
    candidates = deliveryQuery.data ?? [];
  }

  if (candidates.length === 0) {
    const digitalQuery = await supabase.from("payments")
      .select("id,order_id,delivery_request_id,digital_order_id,user_id,amount,status,transaction_reference,provider")
      .eq("provider", "feexpay")
      .eq("digital_order_id", callbackInfo)
      .is("transaction_reference", null)
      .eq("status", "reconciliation_pending")
      .order("created_at", { ascending: false })
      .limit(2);
    if (digitalQuery.error) throw new Error("payment_lookup_failed");
    candidates = digitalQuery.data ?? [];
  }

  // Never guess which old attempt to attach if the callback is ambiguous.
  if (candidates.length !== 1) return null;
  return candidates[0] as Payment;
}

async function linkVerifiedProviderReference(
  supabase: ReturnType<typeof createClient<any>>,
  payment: Payment,
  providerCheck: VerifiedProviderStatus,
): Promise<boolean> {
  const decision = paymentReferenceDecision(
    payment.transaction_reference,
    providerCheck.reference,
  );
  if (decision === "already_linked") return true;
  if (decision !== "link") return false;

  const { data, error } = await supabase.from("payments")
    .update({
      transaction_reference: providerCheck.reference,
      updated_at: new Date().toISOString(),
    })
    .eq("id", payment.id)
    .is("transaction_reference", null)
    .select("transaction_reference")
    .maybeSingle();
  if (error) return false;
  if (data?.transaction_reference === providerCheck.reference) {
    payment.transaction_reference = providerCheck.reference;
    return true;
  }

  // Une requête concurrente peut avoir lié la même référence; ne jamais écraser
  // une référence différente déjà persistée.
  const { data: current, error: lookupError } = await supabase.from("payments")
    .select("transaction_reference")
    .eq("id", payment.id)
    .maybeSingle();
  if (lookupError || current?.transaction_reference !== providerCheck.reference) {
    return false;
  }
  payment.transaction_reference = providerCheck.reference;
  return true;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const rawBody = await request.text();
  if (!await verifyFeexPayHmac(request, rawBody)) return json({ error: "unauthorized" }, 401);
  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_payload");
    payload = parsed as Record<string, unknown>;
  } catch { return json({ error: "invalid_json" }, 400); }

  const configuredEnvironment = Deno.env.get("FEEXPAY_ENVIRONMENT")?.trim().toLowerCase();
  const eventEnvironment = typeof payload.env === "string" ? payload.env.trim().toLowerCase() : "";
  if (!eventEnvironment) return json({ error: "environment_required" }, 400);
  if (!configuredEnvironment || eventEnvironment !== configuredEnvironment) return json({ error: "environment_mismatch" }, 409);

  const reference = typeof payload.reference === "string" ? payload.reference.trim() : "";
  const amount = Number(payload.amount);
  const rawStatus = normalizeProviderStatus(payload.status);
  if (!isProviderSuccess(rawStatus) && !isProviderFailure(rawStatus)) {
    return json({ error: "unsupported_webhook_event" }, 422);
  }
  const callbackInfo = typeof payload.callback_info === "string"
    ? payload.callback_info
    : typeof payload.order_id === "string" ? payload.order_id : null;
  if (!reference || !Number.isSafeInteger(amount) || amount <= 0) return json({ error: "invalid_payload" }, 400);

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!serviceRoleKey || !supabaseUrl) return json({ error: "feexpay_not_configured" }, 503);
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  let { data: payment, error: paymentError } = await supabase.from("payments")
    .select("id,order_id,delivery_request_id,digital_order_id,user_id,amount,status,transaction_reference,provider")
    .eq("provider", "feexpay")
    .eq("transaction_reference", reference)
    .maybeSingle();
  if (paymentError) return json({ error: "payment_lookup_failed" }, 500);

  if (!payment && callbackInfo) {
    try { payment = await mapUnlinkedAttempt(supabase, callbackInfo); }
    catch { return json({ error: "payment_lookup_failed" }, 500); }
  }
  if (!payment) return json({ error: "payment_not_found" }, 404);
  if (payment.transaction_reference !== null && payment.transaction_reference !== reference) return json({ error: "payment_reference_mismatch" }, 409);
  if (Number(payment.amount) !== amount) return json({ error: "amount_mismatch" }, 409);

  const expectedCallback = payment.order_id ?? payment.delivery_request_id ?? payment.digital_order_id;
  if (!expectedCallback || (callbackInfo && callbackInfo !== expectedCallback)) return json({ error: "order_mismatch" }, 409);

  const eventType = rawStatus || "UNKNOWN";
  const eventKey = `feexpay:${reference}:${eventType}`;
  let { data: webhook, error: webhookError } = await supabase.from("payment_webhooks")
    .insert({
      provider: "feexpay",
      event_type: eventType,
      transaction_reference: reference,
      event_key: eventKey,
      // Keep only fields needed to explain and reconcile the callback.
      payload: { reference, status: eventType, amount, callback_info: callbackInfo },
      processed: false,
    })
    .select("id,processed")
    .single();

  if (webhookError?.code === "23505") {
    const { data: existingWebhook, error: lookupError } = await supabase.from("payment_webhooks")
      .select("id,processed")
      .eq("event_key", eventKey)
      .maybeSingle();
    if (lookupError || !existingWebhook) return json({ error: "webhook_log_failed" }, 500);
    webhook = existingWebhook;
    webhookError = null;
  }
  if (webhookError || !webhook) return json({ error: "webhook_log_failed" }, 500);

  if (payment.status === "paid" && payment.delivery_request_id) {
    const fulfillment = await ensurePaidDeliveryFulfillment(() => supabase.rpc("fulfill_paid_delivery_request", {
      p_request_id: payment.delivery_request_id,
      p_payment_id: payment.id,
    }));
    if (!fulfillment.ok) return json({ error: "paid_delivery_fulfillment_pending", payment_id: payment.id }, 503);
  }

  if (webhook.processed || payment.status === "paid") {
    const { error } = await markWebhookProcessed(supabase, webhook.id);
    if (error) return json({ error: "webhook_processing_update_failed" }, 500);
    return json({ outcome: "duplicate_ignored", payment_id: payment.id });
  }

  const supported = isProviderSuccess(eventType) || isProviderFailure(eventType);
  if (!supported) return json({ error: "unsupported_webhook_status", payment_id: payment.id }, 422);

  // Les nouveaux événements restent vérifiés côté serveur auprès de FeexPay.
  let apiKey: string;
  let baseUrl: string;
  try {
    apiKey = validateFeexPayApiKey(Deno.env.get("FEEXPAY_ENVIRONMENT"), Deno.env.get("FEEXPAY_API_KEY"));
    baseUrl = providerBaseUrl();
  } catch {
    return json({ error: "feexpay_environment_misconfigured" }, 503);
  }

  const providerCheck = await fetchVerifiedProviderStatus(apiKey, baseUrl, reference, Number(payment.amount), expectedCallback);
  if (!providerCheck.valid) {
    const { error } = await supabase.from("payments").update({
      status: "reconciliation_pending",
      provider_response: { provider: "feexpay", reference, state: "reconciliation_pending", reason: providerCheck.reason },
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id).neq("status", "paid");
    if (error) return json({ error: "payment_reconciliation_save_failed" }, 500);
    return json({ outcome: "awaiting_provider_confirmation", payment_id: payment.id }, 202);
  }

  // Lier une référence issue d'un webhook non authentifié uniquement après la
  // relecture FeexPay ayant vérifié référence, montant et callback_info.
  if (!await linkVerifiedProviderReference(supabase, payment, providerCheck)) {
    return json({ error: "provider_reference_link_conflict" }, 409);
  }

  if (isProviderSuccess(providerCheck.status)) {
    // Le RPC confirme le paiement et appelle le fulfillment L2/L3 dans la même transaction.
    const { data, error } = await supabase.rpc(payment.digital_order_id ? "confirm_digital_feexpay_payment" : "confirm_feexpay_payment", {
      p_payment_id: payment.id,
      p_reference: providerCheck.reference,
      p_amount: providerCheck.amount,
      p_callback_info: providerCheck.callbackInfo,
      p_provider_status: providerCheck.status,
    });
    if (error) return json({ error: "payment_confirmation_failed" }, 500);
    const outcome = Array.isArray(data) ? data[0]?.outcome : data?.outcome;
    if (outcome === "duplicate_payment_conflict") {
      const { error: processedError } = await markWebhookProcessed(supabase, webhook.id);
      if (processedError) return json({ error: "webhook_processing_update_failed" }, 500);
      return json({ outcome: "duplicate_payment_conflict", payment_id: payment.id }, 409);
    }
    if (outcome !== "confirmed" && outcome !== "already_confirmed") return json({ error: "payment_confirmation_unconfirmed" }, 202);
  } else if (isProviderFailure(providerCheck.status) || isProviderCancellation(providerCheck.status)) {
    const terminalStatus = isProviderCancellation(providerCheck.status) ? "cancelled" : "failed";
    const { error } = await supabase.from("payments").update({
      status: terminalStatus,
      provider_response: {
        provider: "feexpay", reference: providerCheck.reference,
        status: providerCheck.status, amount: providerCheck.amount,
        callback_info: providerCheck.callbackInfo,
        provider_status_verified: true, reconciled_by: "feexpay_status_api",
      },
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id).neq("status", "paid");
    if (error) return json({ error: "payment_failure_update_failed" }, 500);
  } else if (providerCheck.status === "PENDING") {
    const { error } = await supabase.from("payments").update({
      status: "pending",
      provider_response: {
        provider: "feexpay", reference: providerCheck.reference,
        status: providerCheck.status, amount: providerCheck.amount,
        callback_info: providerCheck.callbackInfo,
        provider_status_verified: true, reconciled_by: "feexpay_status_api",
      },
      updated_at: new Date().toISOString(),
    }).eq("id", payment.id).neq("status", "paid");
    if (error) return json({ error: "payment_status_update_failed" }, 500);
  } else {
    return json({ outcome: "awaiting_provider_confirmation", payment_id: payment.id }, 202);
  }

  const { error: processedError } = await markWebhookProcessed(supabase, webhook.id);
  if (processedError) return json({ error: "webhook_processing_update_failed" }, 500);
  return json({ outcome: "processed", payment_id: payment.id, status: providerCheck.status });
});
