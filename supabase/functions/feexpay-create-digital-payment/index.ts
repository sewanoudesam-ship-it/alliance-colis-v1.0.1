import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { configuredFeexPayNetworks, fetchVerifiedProviderStatus, isProviderCancellation, isProviderFailure, isProviderSuccess, normalizeProviderStatus, providerBaseUrl, validateFeexPayApiKey } from "./feexpay.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" } });
const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const PUBLIC_APP_ORIGIN = "https://alliancecolis.com";

function digitalReturnUrl(orderId: string, cancelled = false) {
  const params = new URLSearchParams({
    [cancelled ? "digital_payment_cancelled" : "digital_payment_return"]: "1",
    digital_order_id: orderId,
  });
  return `${PUBLIC_APP_ORIGIN}/?${params.toString()}`;
}

type Claim = { payment_id: string; payment_status: string; transaction_reference: string | null; amount: number; should_create: boolean };

async function currentUser(request: Request, service: ReturnType<typeof createClient<any>>) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const { data } = await service.auth.getUser(token);
  return data.user ?? null;
}

async function updatePayment(service: ReturnType<typeof createClient<any>>, id: string, patch: Record<string, unknown>) {
  return service.from("payments").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).neq("status", "paid");
}

async function confirm(service: ReturnType<typeof createClient<any>>, paymentId: string, reference: string, amount: number, callbackInfo: string, status: string) {
  const { data, error } = await service.rpc("confirm_digital_feexpay_payment", { p_payment_id: paymentId, p_reference: reference, p_amount: amount, p_callback_info: callbackInfo, p_provider_status: status });
  if (error) return { outcome: "confirmation_failed" };
  const row = Array.isArray(data) ? data[0] : data;
  return { outcome: typeof row?.outcome === "string" ? row.outcome : "confirmation_unconfirmed" };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "server_not_configured" }, 503);
  const service = createClient(url, key);
  const user = await currentUser(request, service);
  if (!user) return json({ error: "unauthorized" }, 401);
  let body: { digital_order_id?: unknown; network?: unknown };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!isUuid(body.digital_order_id)) return json({ error: "digital_order_id_required" }, 422);
  if (typeof body.network !== "string") return json({ error: "unsupported_network" }, 400);

  let apiKey: string; let baseUrl: string; let enabled: Set<string>;
  try { apiKey = validateFeexPayApiKey(Deno.env.get("FEEXPAY_ENVIRONMENT"), Deno.env.get("FEEXPAY_API_KEY")); baseUrl = providerBaseUrl(); enabled = configuredFeexPayNetworks(Deno.env.get("FEEXPAY_NETWORKS")); }
  catch { return json({ error: "feexpay_not_configured" }, 503); }
  if (!enabled.has(body.network)) return json({ error: "unsupported_network" }, 400);
  const shopId = Deno.env.get("FEEXPAY_SHOP_ID")?.trim();
  if (!shopId) return json({ error: "feexpay_not_configured" }, 503);

  const { data: order, error: orderError } = await service.from("digital_orders").select("id,customer_id,customer_phone,total_amount,status").eq("id", body.digital_order_id).maybeSingle();
  if (orderError) return json({ error: "digital_order_lookup_failed" }, 500);
  if (!order || order.customer_id !== user.id) return json({ error: "digital_order_not_found" }, 404);
  if (!order.customer_phone) return json({ error: "valid_ivory_coast_phone_required" }, 400);

  const { data: claimData, error: claimError } = await service.rpc("claim_digital_feexpay_payment", { p_digital_order_id: order.id, p_user_id: user.id, p_network: body.network });
  if (claimError) return json({ error: claimError.message.includes("NOT_PAYABLE") ? "digital_order_not_payable" : "payment_attempt_claim_failed" }, 409);
  const claim = (Array.isArray(claimData) ? claimData[0] : claimData) as Claim | null;
  if (!claim) return json({ error: "payment_attempt_claim_failed" }, 500);
  if (claim.payment_status === "paid") return json({ success: true, status: "paid", payment_id: claim.payment_id, reference: claim.transaction_reference });

  const amount = Number(claim.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: "invalid_order_amount" }, 500);
  if (!claim.should_create && claim.transaction_reference) {
    const check = await fetchVerifiedProviderStatus(apiKey, baseUrl, claim.transaction_reference, amount, order.id);
    if (!check.valid) return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference });
    if (isProviderSuccess(check.status)) {
      const result = await confirm(service, claim.payment_id, check.reference, check.amount, check.callbackInfo, check.status);
      if (["confirmed", "already_confirmed"].includes(result.outcome)) return json({ success: true, status: "paid", payment_id: claim.payment_id, reference: check.reference, payment_url: check.paymentUrl });
      return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference: claim.transaction_reference });
    }
    if (isProviderFailure(check.status) || isProviderCancellation(check.status)) {
      const terminal = await updatePayment(service, claim.payment_id, { status: isProviderCancellation(check.status) ? "cancelled" : "failed", provider_response: { provider: "feexpay", reference: check.reference, status: check.status, provider_status_verified: true, reconciled_by: "feexpay_status_api" } });
      if (terminal.error) return json({ error: "payment_terminal_status_save_failed", payment_id: claim.payment_id }, 500);
    } else {
      await updatePayment(service, claim.payment_id, { status: "pending", provider_response: { provider: "feexpay", reference: check.reference, status: check.status, provider_status_verified: true, reconciled_by: "feexpay_status_api" } });
      return json({ success: true, status: "pending", payment_id: claim.payment_id, reference: claim.transaction_reference });
    }
  }

  const response = await fetch(`${baseUrl}/api/transactions/public/requesttopay/${body.network}`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ shop: shopId, amount, phoneNumber: order.customer_phone, callback_info: order.id, return_url: digitalReturnUrl(order.id), cancel_url: digitalReturnUrl(order.id, true) }), signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!response) { await updatePayment(service, claim.payment_id, { status: "reconciliation_pending", provider_response: { provider: "feexpay", state: "reconciliation_pending", reason: "provider_response_unknown" } }); return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id }); }
  let provider: Record<string, unknown> = {}; try { const parsed = await response.json(); if (parsed && typeof parsed === "object") provider = parsed as Record<string, unknown>; } catch { /* keep empty */ }
  const reference = typeof provider.reference === "string" ? provider.reference.trim() : "";
  const paymentUrl = typeof provider.payment_url === "string" && /^https:\/\//i.test(provider.payment_url) ? provider.payment_url : undefined;
  const status = normalizeProviderStatus(provider.status);
  if (!reference) { await updatePayment(service, claim.payment_id, { status: "reconciliation_pending", provider_response: { provider: "feexpay", callback_info: order.id, status, payment_url: paymentUrl, http_status: response.status, state: "reconciliation_pending", reason: "provider_reference_missing" } }); return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, payment_url: paymentUrl }); }
  const saved = await updatePayment(service, claim.payment_id, { transaction_reference: reference, status: "reconciliation_pending", provider_response: { provider: "feexpay", reference, callback_info: order.id, status, payment_url: paymentUrl, http_status: response.status } });
  if (saved.error) return json({ success: true, status: "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl });

  const check = await fetchVerifiedProviderStatus(apiKey, baseUrl, reference, amount, order.id);
  if (check.valid && isProviderSuccess(check.status)) {
    const result = await confirm(service, claim.payment_id, check.reference, check.amount, check.callbackInfo, check.status);
    if (["confirmed", "already_confirmed"].includes(result.outcome)) return json({ success: true, status: "paid", payment_id: claim.payment_id, reference, payment_url: check.paymentUrl ?? paymentUrl });
  }
  if (check.valid && (isProviderFailure(check.status) || isProviderCancellation(check.status))) {
    await updatePayment(service, claim.payment_id, { status: isProviderCancellation(check.status) ? "cancelled" : "failed", provider_response: { provider: "feexpay", reference: check.reference, status: check.status, provider_status_verified: true, reconciled_by: "feexpay_status_api" } });
    return json({ success: false, status: isProviderCancellation(check.status) ? "cancelled" : "failed", payment_id: claim.payment_id, reference, payment_url: check.paymentUrl ?? paymentUrl });
  }
  await updatePayment(service, claim.payment_id, { status: status === "PENDING" ? "pending" : "reconciliation_pending", provider_response: { provider: "feexpay", reference, callback_info: order.id, status, payment_url: paymentUrl } });
  return json({ success: true, status: status === "PENDING" ? "pending" : "reconciliation_pending", payment_id: claim.payment_id, reference, payment_url: paymentUrl });
});
