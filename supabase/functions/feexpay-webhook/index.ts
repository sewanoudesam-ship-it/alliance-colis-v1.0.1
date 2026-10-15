import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

function providerStatus(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "UNKNOWN";
}

async function getProviderStatus(reference: string, baseUrl: string): Promise<string | null> {
  const apiKey = Deno.env.get("FEEXPAY_API_KEY");
  if (!apiKey) return null;
  const response = await fetch(`${baseUrl}/api/transactions/public/single/status/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) return null;
  try {
    const body = await response.json() as Record<string, unknown>;
    return providerStatus(body.status);
  } catch {
    return null;
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let payload: Record<string, unknown>;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const reference = typeof payload.reference === "string" ? payload.reference : null;
  const amount = Number(payload.amount);
  const rawStatus = providerStatus(payload.status);
  if (!reference || !Number.isFinite(amount)) return json({ error: "invalid_payload" }, 400);
  const apiKey = Deno.env.get("FEEXPAY_API_KEY")?.trim();
  if (!apiKey) return json({ error: "feexpay_not_configured" }, 503);
  const configuredBaseUrl = Deno.env.get("FEEXPAY_BASE_URL")?.trim();
  const baseUrl = configuredBaseUrl || (apiKey.startsWith("test_key_")
    ? "https://sandbox-api.feexpay.me"
    : "https://api-v2.feexpay.me");

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: payment, error: paymentError } = await supabase
    .from("payments")
    .select("id,order_id,user_id,amount,status,transaction_reference,provider")
    .eq("provider", "feexpay")
    .eq("transaction_reference", reference)
    .maybeSingle();
  if (paymentError) return json({ error: "payment_lookup_failed" }, 500);
  if (!payment) return json({ error: "payment_not_found" }, 404);
  if (Number(payment.amount) !== amount) return json({ error: "amount_mismatch" }, 409);

  const callbackOrderId = typeof payload.callback_info === "string"
    ? payload.callback_info
    : typeof payload.order_id === "string" ? payload.order_id : null;
  if (callbackOrderId && callbackOrderId !== payment.order_id) {
    return json({ error: "order_mismatch" }, 409);
  }

  const eventType = rawStatus || "UNKNOWN";
  const eventKey = `feexpay:${reference}:${eventType}`;
  let { data: webhook, error: webhookError } = await supabase
    .from("payment_webhooks")
    .insert({
      provider: "feexpay",
      event_type: eventType,
      transaction_reference: reference,
      event_key: eventKey,
      payload,
      processed: false,
    })
    .select("id")
    .single();
  if (webhookError?.code === "23505") {
    const { data: existingWebhook, error: lookupError } = await supabase
      .from("payment_webhooks")
      .select("id,processed")
      .eq("event_key", eventKey)
      .maybeSingle();
    if (lookupError || !existingWebhook) return json({ error: "webhook_log_failed" }, 500);
    webhook = existingWebhook;
    webhookError = null;
  }
  if (webhookError || !webhook) return json({ error: "webhook_log_failed" }, 500);

  if (webhook.processed || payment.status === "paid") {
    const { error: processedError } = await supabase
      .from("payment_webhooks")
      .update({ processed: true, processed_at: new Date().toISOString() })
      .eq("id", webhook.id);
    if (processedError) return json({ error: "webhook_processing_update_failed" }, 500);
    return json({ outcome: "duplicate_ignored", payment_id: payment.id });
  }

  const supportedStatuses = new Set([
    "PENDING", "SUCCESSFUL", "SUCCESS", "PAID",
    "FAILED", "FAILURE", "CANCELLED", "CANCELED",
  ]);
  if (!supportedStatuses.has(rawStatus)) {
    return json({ error: "unsupported_webhook_status", payment_id: payment.id }, 422);
  }

  if (["SUCCESSFUL", "SUCCESS", "PAID"].includes(rawStatus)) {
    const confirmedStatus = await getProviderStatus(reference, baseUrl);
    if (!confirmedStatus || !["SUCCESSFUL", "SUCCESS", "PAID"].includes(confirmedStatus)) {
      return json({ outcome: "awaiting_provider_confirmation", payment_id: payment.id }, 202);
    }

    const { error: updateError } = await supabase
      .from("payments")
      .update({
        status: "paid",
        paid_at: new Date().toISOString(),
        provider_response: {
          provider: "feexpay",
          reference,
          status: rawStatus,
          reconciled_by: "feexpay_webhook",
          webhook_id: webhook.id,
        },
      })
      .eq("id", payment.id)
      .neq("status", "paid");
    if (updateError) return json({ error: "payment_confirmation_failed" }, 500);
  } else if (["FAILED", "FAILURE"].includes(rawStatus)) {
    const confirmedStatus = await getProviderStatus(reference, baseUrl);
    if (!confirmedStatus || !["FAILED", "FAILURE"].includes(confirmedStatus)) {
      return json({ outcome: "awaiting_provider_confirmation", payment_id: payment.id }, 202);
    }
    const { error: updateError } = await supabase.from("payments").update({ status: "failed", provider_response: { provider: "feexpay", reference, status: rawStatus, reconciled_by: "feexpay_webhook", webhook_id: webhook.id } }).eq("id", payment.id).neq("status", "paid");
    if (updateError) return json({ error: "payment_failure_update_failed" }, 500);
  } else if (["CANCELLED", "CANCELED"].includes(rawStatus)) {
    const confirmedStatus = await getProviderStatus(reference, baseUrl);
    if (!confirmedStatus || !["CANCELLED", "CANCELED"].includes(confirmedStatus)) {
      return json({ outcome: "awaiting_provider_confirmation", payment_id: payment.id }, 202);
    }
    const { error: updateError } = await supabase.from("payments").update({ status: "cancelled", provider_response: { provider: "feexpay", reference, status: rawStatus, reconciled_by: "feexpay_webhook", webhook_id: webhook.id } }).eq("id", payment.id).neq("status", "paid");
    if (updateError) return json({ error: "payment_cancellation_update_failed" }, 500);
  }

  const { error: processedError } = await supabase
    .from("payment_webhooks")
    .update({ processed: true, processed_at: new Date().toISOString() })
    .eq("id", webhook.id);
  if (processedError) return json({ error: "webhook_processing_update_failed" }, 500);
  return json({ outcome: "processed", payment_id: payment.id, status: rawStatus });
});
