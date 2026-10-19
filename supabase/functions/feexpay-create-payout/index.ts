import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { fetchVerifiedPayoutStatus, isProviderFailure, isProviderSuccess, normalizeProviderStatus, providerBaseUrl } from "./_shared/feexpay.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getAdminUser(request: Request, service: ReturnType<typeof createClient<any>>) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data } = await service.auth.getUser(token);
  if (!data.user) return null;
  const { data: profile, error } = await service.from("profiles").select("roles,is_active").eq("id", data.user.id).maybeSingle();
  if (error || !profile?.is_active || !Array.isArray(profile.roles) || !profile.roles.includes("admin")) return null;
  return data.user;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRole) return json({ error: "backend_not_configured" }, 503);
  const service = createClient(supabaseUrl, serviceRole);
  const actor = await getAdminUser(request, service);
  if (!actor) return json({ error: "admin_required" }, 403);

  let body: { request_id?: unknown };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (typeof body.request_id !== "string" || !UUID.test(body.request_id)) return json({ error: "request_id_required" }, 400);

  const apiKey = Deno.env.get("FEEXPAY_API_KEY")?.trim();
  const shopId = Deno.env.get("FEEXPAY_SHOP_ID")?.trim();
  if (!apiKey || !shopId) return json({ error: "feexpay_not_configured" }, 503);
  const baseUrl = providerBaseUrl(apiKey);

  const { data: start, error: startError } = await service.rpc("start_feexpay_payout", { p_request_id: body.request_id });
  const attempt = Array.isArray(start) ? start[0] : start;
  if (startError || !attempt) return json({ error: startError?.message ?? "payout_start_failed" }, 409);
  if (!attempt.should_call_provider) {
    if (attempt.provider_reference) {
      const checked = await fetchVerifiedPayoutStatus(apiKey, baseUrl, attempt.provider_reference, Number(attempt.amount));
      if (checked.valid && (isProviderSuccess(checked.status) || isProviderFailure(checked.status))) {
        const { data: finalized, error } = await service.rpc("finalize_feexpay_payout", {
          p_attempt_id: attempt.attempt_id,
          p_status: checked.status,
          p_provider_reference: checked.reference,
          p_provider_response: checked.snapshot,
          p_reason: typeof checked.snapshot.reason === "string" ? checked.snapshot.reason : null,
          p_actor_id: actor.id,
        });
        if (error) return json({ error: "payout_finalize_failed" }, 500);
        return json({ success: true, result: Array.isArray(finalized) ? finalized[0] : finalized });
      }
    }
    return json({ success: true, status: attempt.status, attempt_id: attempt.attempt_id, reference: attempt.provider_reference });
  }

  const amount = Number(attempt.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: "invalid_payout_amount" }, 500);
  let providerResponse: Response;
  try {
    providerResponse = await fetch(`${baseUrl}/api/payouts/public/moov_ci`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ amount, phoneNumber: attempt.phone, shop: shopId, motif: `Alliance Colis retrait ${attempt.request_id.slice(0, 8)}` }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    await service.rpc("finalize_feexpay_payout", { p_attempt_id: attempt.attempt_id, p_status: "RECONCILIATION_PENDING", p_provider_response: { state: "provider_response_unknown" }, p_reason: "provider_response_unknown", p_actor_id: actor.id });
    return json({ success: true, status: "reconciliation_pending", attempt_id: attempt.attempt_id }, 202);
  }

  let providerBody: Record<string, unknown> = {};
  try { const parsed = await providerResponse.json(); if (parsed && typeof parsed === "object") providerBody = parsed as Record<string, unknown>; } catch { providerBody = {}; }
  const reference = typeof providerBody.reference === "string" && providerBody.reference.trim() ? providerBody.reference.trim() : null;
  const immediateStatus = normalizeProviderStatus(providerBody.status);
  if (!reference) {
    await service.rpc("finalize_feexpay_payout", { p_attempt_id: attempt.attempt_id, p_status: "RECONCILIATION_PENDING", p_provider_response: { ...providerBody, http_status: providerResponse.status }, p_reason: providerResponse.ok ? "provider_reference_missing" : "provider_reference_unavailable", p_actor_id: actor.id });
    return json({ success: true, status: "reconciliation_pending", attempt_id: attempt.attempt_id, provider_status: providerResponse.status }, 202);
  }

  const checked = await fetchVerifiedPayoutStatus(apiKey, baseUrl, reference, amount);
  if (checked.valid && (isProviderSuccess(checked.status) || isProviderFailure(checked.status))) {
    const { data: finalized, error } = await service.rpc("finalize_feexpay_payout", {
      p_attempt_id: attempt.attempt_id,
      p_status: checked.status,
      p_provider_reference: reference,
      p_provider_response: { launch: providerBody, status: checked.snapshot, immediate_status: immediateStatus },
      p_reason: typeof checked.snapshot.reason === "string" ? checked.snapshot.reason : null,
      p_actor_id: actor.id,
    });
    if (error) return json({ error: "payout_finalize_failed", attempt_id: attempt.attempt_id }, 500);
    return json({ success: true, result: Array.isArray(finalized) ? finalized[0] : finalized, reference });
  }

  await service.rpc("finalize_feexpay_payout", {
    p_attempt_id: attempt.attempt_id,
    p_status: "RECONCILIATION_PENDING",
    p_provider_reference: reference,
    p_provider_response: { launch: providerBody, status_check: checked, immediate_status: immediateStatus },
    p_reason: checked.valid ? "provider_status_pending" : checked.reason,
    p_actor_id: actor.id,
  });
  return json({ success: true, status: "reconciliation_pending", attempt_id: attempt.attempt_id, reference }, 202);
});
