import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const NETWORKS = new Set(["mtn_ci", "moov_ci", "orange_ci", "wave_ci"]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" } });
function uuid(value: unknown): value is string { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function phone(value: unknown): string | null { if (typeof value !== "string") return null; const digits = value.replace(/\D/g, ""); if (digits.startsWith("225") && digits.length === 13) return digits; if (digits.length === 10 && digits.startsWith("0")) return `225${digits}`; if (digits.length === 9) return `2250${digits}`; return null; }
function status(value: unknown): string { return typeof value === "string" ? value.trim().toUpperCase() : "UNKNOWN"; }
async function confirmed(apiKey: string, baseUrl: string, reference: string) { const response = await fetch(`${baseUrl}/api/transactions/public/single/status/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${apiKey}` } }); if (!response.ok) return false; try { const body = await response.json(); return ["SUCCESSFUL", "SUCCESS", "PAID"].includes(status(body.status)); } catch { return false; } }

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: auth } = await service.auth.getUser(token);
  if (!auth.user) return json({ error: "unauthorized" }, 401);
  const apiKey = Deno.env.get("FEEXPAY_API_KEY")?.trim(); const shopId = Deno.env.get("FEEXPAY_SHOP_ID")?.trim(); const configuredNetwork = Deno.env.get("FEEXPAY_NETWORK")?.trim() || "mtn_ci";
  if (!apiKey || !shopId || !NETWORKS.has(configuredNetwork)) return json({ error: "feexpay_not_configured" }, 503);
  const baseUrl = Deno.env.get("FEEXPAY_BASE_URL")?.trim() || (apiKey.startsWith("test_key_") ? "https://sandbox-api.feexpay.me" : "https://api-v2.feexpay.me");
  let body: { delivery_request_id?: unknown; network?: unknown }; try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!uuid(body.delivery_request_id)) return json({ error: "delivery_request_id_required" }, 400);
  if (body.network !== undefined && (typeof body.network !== "string" || !NETWORKS.has(body.network))) return json({ error: "unsupported_network" }, 400);
  const network = (body.network as string | undefined) ?? configuredNetwork;
  const { data: deliveryRequest, error: requestError } = await service.from("delivery_requests").select("id,customer_id,delivery_fee,recipient_phone,payer_phone,status").eq("id", body.delivery_request_id).maybeSingle();
  if (requestError) return json({ error: "delivery_request_lookup_failed" }, 500);
  if (!deliveryRequest || deliveryRequest.customer_id !== auth.user.id) return json({ error: "delivery_request_not_found" }, 404);
  if (deliveryRequest.status !== "quoted") return json({ error: "delivery_request_not_payable", status: deliveryRequest.status }, 409);
  const amount = Number(deliveryRequest.delivery_fee); if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: "invalid_delivery_amount" }, 500);
  const phoneNumber = phone(deliveryRequest.payer_phone); if (!phoneNumber) return json({ error: "valid_payer_phone_required" }, 400);

  const { data: existing, error: existingError } = await service.from("payments").select("id,status,transaction_reference").eq("delivery_request_id", deliveryRequest.id).eq("user_id", auth.user.id).maybeSingle();
  if (existingError) return json({ error: "payment_lookup_failed" }, 500);
  if (existing?.status === "paid") return json({ success: true, status: "paid", payment_id: existing.id, reference: existing.transaction_reference });
  if (existing?.status && ["pending", "processing"].includes(String(existing.status)) && existing.transaction_reference) {
    if (await confirmed(apiKey, baseUrl, existing.transaction_reference)) { const { error } = await service.from("payments").update({ status: "paid", paid_at: new Date().toISOString() }).eq("id", existing.id).neq("status", "paid"); if (error) return json({ error: "payment_confirmation_failed" }, 500); await service.rpc("fulfill_paid_delivery_request", { p_request_id: deliveryRequest.id, p_payment_id: existing.id }); return json({ success: true, status: "paid", payment_id: existing.id, reference: existing.transaction_reference }); }
    return json({ success: true, status: "pending", payment_id: existing.id, reference: existing.transaction_reference });
  }
  let paymentId = existing?.id;
  if (paymentId) { const { error } = await service.from("payments").update({ status: "pending", payment_method: network, provider_response: { provider: "feexpay", network, delivery_request_id: deliveryRequest.id } }).eq("id", paymentId); if (error) return json({ error: "payment_prepare_failed" }, 500); }
  else { const { data: payment, error } = await service.from("payments").insert({ order_id: null, delivery_request_id: deliveryRequest.id, user_id: auth.user.id, provider: "feexpay", amount, status: "pending", payment_method: network, provider_response: { provider: "feexpay", network, delivery_request_id: deliveryRequest.id } }).select("id").single(); if (error || !payment) return json({ error: "payment_create_failed" }, 500); paymentId = payment.id; }
  let providerResponse: Response; try { providerResponse = await fetch(`${baseUrl}/api/transactions/public/requesttopay/${network}`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ shop: shopId, amount, phoneNumber, callback_info: deliveryRequest.id }) }); } catch { await service.from("payments").update({ status: "failed" }).eq("id", paymentId); return json({ error: "feexpay_unreachable", payment_id: paymentId }, 502); }
  let providerBody: Record<string, unknown> = {}; try { const parsed = await providerResponse.json(); if (parsed && typeof parsed === "object") providerBody = parsed as Record<string, unknown>; } catch { /* provider error */ }
  const reference = typeof providerBody.reference === "string" ? providerBody.reference : null; const providerState = status(providerBody.status); const finalStatus = !providerResponse.ok || ["FAILED", "FAILURE"].includes(providerState) ? "failed" : "pending";
  const { error: updateError } = await service.from("payments").update({ transaction_reference: reference, status: finalStatus, provider_response: { provider: "feexpay", network, reference, status: providerBody.status ?? null, http_status: providerResponse.status } }).eq("id", paymentId);
  if (updateError) return json({ error: "payment_update_failed" }, 500);
  if (!providerResponse.ok || !reference) return json({ error: "feexpay_request_failed", payment_id: paymentId, provider_status: providerResponse.status }, 502);
  return json({ success: true, status: finalStatus, payment_id: paymentId, reference });
});
