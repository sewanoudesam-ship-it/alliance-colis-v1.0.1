import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const ALLOWED_NETWORKS = new Set(["mtn_ci", "moov_ci", "orange_ci", "wave_ci"]);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  },
});

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function normalizeIvoryCoastPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("225") && digits.length === 13) return digits;
  // FeexPay attend le format ivoirien international avec les 10 chiffres
  // nationaux conservés : 0500000000 devient 2250500000000.
  if (digits.length === 10 && digits.startsWith("0")) return `225${digits}`;
  if (digits.length === 9) return `2250${digits}`;
  return null;
}

function providerStatus(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "UNKNOWN";
}

async function providerStatusIsConfirmed(apiKey: string, baseUrl: string, reference: string): Promise<boolean> {
  const response = await fetch(`${baseUrl}/api/transactions/public/single/status/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) return false;
  try {
    const body = await response.json() as Record<string, unknown>;
    return ["SUCCESSFUL", "SUCCESS", "PAID"].includes(providerStatus(body.status));
  } catch {
    return false;
  }
}

async function authenticatedUser(request: Request) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const client = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const { data } = await client.auth.getUser(token);
  return data.user ?? null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const user = await authenticatedUser(request);
  if (!user) return json({ error: "unauthorized" }, 401);

  const apiKey = Deno.env.get("FEEXPAY_API_KEY")?.trim();
  const shopId = Deno.env.get("FEEXPAY_SHOP_ID")?.trim();
  const configuredDefaultNetwork = Deno.env.get("FEEXPAY_NETWORK")?.trim() || "mtn_ci";
  if (!apiKey || !shopId || !ALLOWED_NETWORKS.has(configuredDefaultNetwork)) {
    return json({ error: "feexpay_not_configured" }, 503);
  }
  // Une clé sandbox FeexPay commence par test_key_. Si aucune URL n’est
  // explicitement configurée, sélectionner l’API sandbox évite un 401 dû à
  // l’envoi d’une clé test vers l’API live.
  const configuredBaseUrl = Deno.env.get("FEEXPAY_BASE_URL")?.trim();
  const baseUrl = configuredBaseUrl || (apiKey.startsWith("test_key_")
    ? "https://sandbox-api.feexpay.me"
    : "https://api-v2.feexpay.me");

  let body: { order_id?: unknown; network?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const orderId = body.order_id;
  if (!isUuid(orderId)) return json({ error: "order_id_required" }, 400);
  if (body.network !== undefined && (typeof body.network !== "string" || !ALLOWED_NETWORKS.has(body.network))) {
    return json({ error: "unsupported_network" }, 400);
  }
  // Le réseau choisi par le client est transmis tel quel à FeexPay. Aucun
  // réseau valide ne retombe silencieusement sur MTN ou sur la configuration
  // par défaut : cela éviterait un débit sur le mauvais opérateur.
  const network = (body.network as string | undefined) ?? configuredDefaultNetwork;

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id,customer_id,total_amount,customer_phone,status")
    .eq("id", orderId)
    .maybeSingle();
  if (orderError) return json({ error: "order_lookup_failed" }, 500);
  if (!order || order.customer_id !== user.id) return json({ error: "order_not_found" }, 404);
  if (!["pending", "payment_pending"].includes(String(order.status))) {
    return json({ error: "order_not_payable", status: order.status }, 409);
  }

  const phoneNumber = normalizeIvoryCoastPhone(order.customer_phone);
  if (!phoneNumber) return json({ error: "valid_ivory_coast_phone_required" }, 400);

  const { data: existing, error: existingError } = await supabase
    .from("payments")
    .select("id,status,transaction_reference,amount,payment_method")
    .eq("order_id", orderId)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingError) return json({ error: "payment_lookup_failed" }, 500);
  if (existing?.status === "paid") {
    return json({ success: true, status: "paid", payment_id: existing.id, reference: existing.transaction_reference });
  }
  if (["pending", "processing"].includes(String(existing?.status)) && existing?.transaction_reference) {
    if (await providerStatusIsConfirmed(apiKey, baseUrl, existing.transaction_reference)) {
      const { error: confirmationError } = await supabase
        .from("payments")
        .update({
          status: "paid",
          paid_at: new Date().toISOString(),
          provider_response: { provider: "feexpay", reference: existing.transaction_reference, status: "SUCCESSFUL", reconciled_by: "create_payment_retry" },
        })
        .eq("id", existing.id)
        .neq("status", "paid");
      if (confirmationError) return json({ error: "payment_confirmation_failed" }, 500);
      return json({ success: true, status: "paid", payment_id: existing.id, reference: existing.transaction_reference });
    }
    return json({ success: true, status: "pending", payment_id: existing.id, reference: existing.transaction_reference });
  }

  const amount = Number(order.total_amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) return json({ error: "invalid_order_amount" }, 500);

  let paymentId = existing?.id ?? null;
  if (paymentId && ["pending", "processing"].includes(String(existing?.status))) {
    const { error: resetError } = await supabase
      .from("payments")
      .update({ status: "pending", payment_method: network, provider_response: { provider: "feexpay", network } })
      .eq("id", paymentId);
    if (resetError) return json({ error: "payment_prepare_failed" }, 500);
  } else {
    const { data: payment, error: paymentError } = await supabase
      .from("payments")
      .insert({
        order_id: orderId,
        user_id: user.id,
        provider: "feexpay",
        amount,
        status: "pending",
        payment_method: network,
        provider_response: { provider: "feexpay", network },
      })
      .select("id")
      .single();
    if (paymentError || !payment) return json({ error: "payment_create_failed" }, 500);
    paymentId = payment.id;
  }

  let providerResponse: Response;
  try {
    providerResponse = await fetch(`${baseUrl}/api/transactions/public/requesttopay/${network}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        shop: shopId,
        amount,
        phoneNumber,
        callback_info: orderId,
      }),
    });
  } catch (error) {
    console.error("feexpay_network_error", error);
    await supabase
      .from("payments")
      .update({ status: "failed", provider_response: { provider: "feexpay", network, error: "provider_unreachable" } })
      .eq("id", paymentId);
    return json({ error: "feexpay_unreachable", payment_id: paymentId }, 502);
  }

  let providerBody: Record<string, unknown> = {};
  try {
    const parsed = await providerResponse.json();
    if (parsed && typeof parsed === "object") providerBody = parsed as Record<string, unknown>;
  } catch {
    providerBody = { message: "invalid_provider_json" };
  }

  const reference = typeof providerBody.reference === "string" ? providerBody.reference : null;
  const status = providerStatus(providerBody.status);
  const mappedStatus = !providerResponse.ok || ["FAILED", "FAILURE"].includes(status) ? "failed" : "pending";
  const confirmed = reference && ["SUCCESSFUL", "SUCCESS", "PAID"].includes(status)
    ? await providerStatusIsConfirmed(apiKey, baseUrl, reference)
    : false;
  const finalStatus = confirmed ? "paid" : mappedStatus;

  const { error: updateError } = await supabase
    .from("payments")
    .update({
      transaction_reference: reference,
      status: finalStatus,
      paid_at: finalStatus === "paid" ? new Date().toISOString() : null,
      provider_response: {
        provider: "feexpay",
        network,
        status: providerBody.status ?? null,
        message: typeof providerBody.message === "string" ? providerBody.message : null,
        reference,
        http_status: providerResponse.status,
      },
    })
    .eq("id", paymentId);
  if (updateError) {
    console.error("feexpay_payment_update_failed", {
      paymentId,
      providerStatus: providerResponse.status,
      providerState: status,
      finalStatus,
      reference,
      error: updateError.message,
    });
    return json({ error: "payment_update_failed" }, 500);
  }

  if (!providerResponse.ok || !reference) {
    const providerMessage = typeof providerBody.message === "string" ? providerBody.message.toLowerCase() : "";
    const networkNotConfigured = providerResponse.status === 404 && providerMessage.includes("channel") && providerMessage.includes("not configured");
    return json({
      success: false,
      error: providerResponse.status === 401
        ? "feexpay_unauthorized"
        : networkNotConfigured ? "feexpay_network_not_configured" : "feexpay_request_failed",
      network,
      payment_id: paymentId,
      provider_status: providerResponse.status,
    }, 502);
  }

  return json({ success: true, status: finalStatus, payment_id: paymentId, reference });
});
