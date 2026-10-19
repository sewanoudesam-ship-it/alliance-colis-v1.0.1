import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { fetchVerifiedPayoutStatus, isProviderFailure, isProviderSuccess } from "./_shared/feexpay.ts";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  let payload: Record<string, unknown>; try { payload = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const reference = typeof payload.reference === "string" ? payload.reference.trim() : ""; if (!reference) return json({ error: "reference_required" }, 400);
  const url = Deno.env.get("SUPABASE_URL"); const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"); const apiKey = Deno.env.get("FEEXPAY_API_KEY")?.trim(); if (!url || !key || !apiKey) return json({ error: "feexpay_not_configured" }, 503);
  const service = createClient(url, key); const { data: attempt, error } = await service.from("feexpay_payout_attempts").select("id,amount,provider_reference,status").eq("provider_reference", reference).maybeSingle(); if (error) return json({ error: "payout_lookup_failed" }, 500); if (!attempt) return json({ error: "payout_not_found" }, 404);
  const checked = await fetchVerifiedPayoutStatus(apiKey, Deno.env.get("FEEXPAY_BASE_URL")?.trim() || (apiKey.startsWith("test_key_") ? "https://sandbox-api.feexpay.me" : "https://api-v2.feexpay.me"), reference, Number(attempt.amount));
  if (!checked.valid) { await service.rpc("finalize_feexpay_payout", { p_attempt_id: attempt.id, p_status: "RECONCILIATION_PENDING", p_provider_reference: reference, p_provider_response: payload, p_reason: checked.reason }); return json({ outcome: "awaiting_provider_confirmation", attempt_id: attempt.id }, 202); }
  const finalStatus = isProviderSuccess(checked.status) ? "SUCCESSFUL" : isProviderFailure(checked.status) ? "FAILED" : "PENDING";
  const { data: finalized, error: finalizeError } = await service.rpc("finalize_feexpay_payout", { p_attempt_id: attempt.id, p_status: finalStatus, p_provider_reference: reference, p_provider_response: { webhook: payload, status: checked.snapshot }, p_reason: typeof checked.snapshot.reason === "string" ? checked.snapshot.reason : null });
  if (finalizeError) return json({ error: "payout_finalize_failed" }, 500);
  return json({ outcome: "processed", result: Array.isArray(finalized) ? finalized[0] : finalized });
});
