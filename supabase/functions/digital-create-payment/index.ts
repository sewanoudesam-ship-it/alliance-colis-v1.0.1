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
} from "../_shared/feexpay.ts";

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
type Claim = {
  payment_id: string;
  payment_status: string;
  transaction_reference: string | null;
  amount: number;
  should_create: boolean;
};
function uuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}
function ciPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/\D/g, "");
  if (digits.startsWith("225") && digits.length === 13) return digits;
  if (digits.length === 10 && digits.startsWith("0")) return `225${digits}`;
  if (digits.length === 9) return `2250${digits}`;
  return null;
}
async function authUser(
  request: Request,
  service: ReturnType<typeof createClient<any>>,
) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "")
    .trim();
  if (!token) return null;
  const { data } = await service.auth.getUser(token);
  return data.user ?? null;
}
async function updatePayment(
  service: ReturnType<typeof createClient<any>>,
  paymentId: string,
  patch: Record<string, unknown>,
) {
  const { error } = await service.from("payments").update({
    ...patch,
    updated_at: new Date().toISOString(),
  }).eq("id", paymentId).neq("status", "paid");
  return error;
}
async function confirm(
  service: ReturnType<typeof createClient<any>>,
  paymentId: string,
  reference: string,
  amount: number,
  callback: string,
  status: string,
) {
  const { data, error } = await service.rpc("confirm_digital_feexpay_payment", {
    p_payment_id: paymentId,
    p_reference: reference,
    p_amount: amount,
    p_callback_info: callback,
    p_provider_status: status,
  });
  if (error) return null;
  const row = Array.isArray(data) ? data[0] : data;
  return typeof row?.outcome === "string" ? row.outcome : null;
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "server_not_configured" }, 503);
  const service = createClient(url, key);
  const user = await authUser(request, service);
  if (!user) return json({ error: "unauthorized" }, 401);
  let body: { digital_order_id?: unknown; network?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!uuid(body.digital_order_id)) {
    return json({ error: "digital_order_id_required" }, 400);
  }
  let apiKey: string, baseUrl: string, networks: Set<string>;
  try {
    apiKey = validateFeexPayApiKey(
      Deno.env.get("FEEXPAY_ENVIRONMENT"),
      Deno.env.get("FEEXPAY_API_KEY"),
    );
    baseUrl = providerBaseUrl();
    networks = configuredFeexPayNetworks(Deno.env.get("FEEXPAY_NETWORKS"));
  } catch {
    return json({ error: "feexpay_environment_misconfigured" }, 503);
  }
  if (typeof body.network !== "string" || !networks.has(body.network)) {
    return json({ error: "unsupported_network" }, 400);
  }
  const network = body.network;
  const orderId = body.digital_order_id;
  const { data: order, error: orderError } = await service.from(
    "digital_orders",
  ).select("id,customer_id,total_amount,status").eq("id", orderId)
    .maybeSingle();
  if (orderError) return json({ error: "digital_order_lookup_failed" }, 500);
  if (!order || order.customer_id !== user.id) {
    return json({ error: "digital_order_not_found" }, 404);
  }
  const { data: profile } = await service.from("profiles").select("phone").eq(
    "id",
    user.id,
  ).maybeSingle();
  const phoneNumber = ciPhone(profile?.phone);
  if (!phoneNumber) {
    return json({ error: "valid_ivory_coast_phone_required" }, 400);
  }
  const { data: claimData, error: claimError } = await service.rpc(
    "claim_digital_feexpay_payment",
    { p_digital_order_id: orderId, p_user_id: user.id, p_network: network },
  );
  const claim = (Array.isArray(claimData) ? claimData[0] : claimData) as
    | Claim
    | null;
  if (claimError || !claim) {
    return json({ error: "digital_payment_attempt_claim_failed" }, 500);
  }
  if (claim.payment_status === "paid") {
    return json({
      success: true,
      status: "paid",
      payment_id: claim.payment_id,
      reference: claim.transaction_reference,
    });
  }
  if (!claim.should_create && claim.transaction_reference) {
    const check = await fetchVerifiedProviderStatus(
      apiKey,
      baseUrl,
      claim.transaction_reference,
      Number(claim.amount),
      orderId,
    );
    if (check.valid && isProviderSuccess(check.status)) {
      const outcome = await confirm(
        service,
        claim.payment_id,
        check.reference,
        check.amount,
        check.callbackInfo,
        check.status,
      );
      if (outcome === "confirmed" || outcome === "already_confirmed") {
        return json({
          success: true,
          status: "paid",
          payment_id: claim.payment_id,
          reference: check.reference,
        });
      }
    }
    if (
      check.valid &&
      (isProviderFailure(check.status) || isProviderCancellation(check.status))
    ) {
      const terminal = isProviderCancellation(check.status)
        ? "cancelled"
        : "failed";
      await updatePayment(service, claim.payment_id, {
        status: terminal,
        provider_response: {
          provider: "feexpay",
          reference: check.reference,
          status: check.status,
          provider_status_verified: true,
          callback_info: orderId,
        },
      });
      return json({
        success: false,
        status: terminal,
        payment_id: claim.payment_id,
        error: "feexpay_payment_not_completed",
      });
    }
    return json({
      success: true,
      status: "reconciliation_pending",
      payment_id: claim.payment_id,
      reference: claim.transaction_reference,
    });
  }
  const amount = Number(claim.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return json({ error: "invalid_digital_order_amount" }, 500);
  }
  const shopId = Deno.env.get("FEEXPAY_SHOP_ID")?.trim();
  if (!shopId) return json({ error: "feexpay_not_configured" }, 503);
  let providerResponse: Response;
  try {
    providerResponse = await fetch(
      `${baseUrl}/api/transactions/public/requesttopay/${network}`,
      {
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
        signal: AbortSignal.timeout(20000),
      },
    );
  } catch {
    await updatePayment(service, claim.payment_id, {
      status: "reconciliation_pending",
      provider_response: {
        provider: "feexpay",
        network,
        callback_info: orderId,
        reason: "provider_response_unknown",
      },
    });
    return json({
      success: true,
      status: "reconciliation_pending",
      payment_id: claim.payment_id,
    });
  }
  let providerBody: Record<string, unknown> = {};
  try {
    const parsed = await providerResponse.json();
    if (parsed && typeof parsed === "object") {
      providerBody = parsed as Record<string, unknown>;
    }
  } catch { /* provider returned no JSON */ }
  const reference = typeof providerBody.reference === "string"
    ? providerBody.reference.trim()
    : "";
  const status = normalizeProviderStatus(providerBody.status);
  if (!reference) {
    await updatePayment(service, claim.payment_id, {
      status: "reconciliation_pending",
      provider_response: {
        provider: "feexpay",
        network,
        callback_info: orderId,
        status,
        http_status: providerResponse.status,
        reason: "provider_reference_missing",
      },
    });
    return json({
      success: true,
      status: "reconciliation_pending",
      payment_id: claim.payment_id,
    });
  }
  await updatePayment(service, claim.payment_id, {
    transaction_reference: reference,
    status: "reconciliation_pending",
    provider_response: {
      provider: "feexpay",
      network,
      reference,
      callback_info: orderId,
      status,
      http_status: providerResponse.status,
    },
  });
  const check = await fetchVerifiedProviderStatus(
    apiKey,
    baseUrl,
    reference,
    amount,
    orderId,
  );
  if (check.valid && isProviderSuccess(check.status)) {
    const outcome = await confirm(
      service,
      claim.payment_id,
      check.reference,
      check.amount,
      check.callbackInfo,
      check.status,
    );
    if (outcome === "confirmed" || outcome === "already_confirmed") {
      return json({
        success: true,
        status: "paid",
        payment_id: claim.payment_id,
        reference,
      });
    }
  }
  if (
    check.valid &&
    (isProviderFailure(check.status) || isProviderCancellation(check.status))
  ) {
    const terminal = isProviderCancellation(check.status)
      ? "cancelled"
      : "failed";
    await updatePayment(service, claim.payment_id, {
      status: terminal,
      provider_response: {
        provider: "feexpay",
        reference,
        status: check.status,
        provider_status_verified: true,
        callback_info: orderId,
      },
    });
    return json({
      success: false,
      status: terminal,
      payment_id: claim.payment_id,
      reference,
      error: "feexpay_payment_not_completed",
    });
  }
  await updatePayment(service, claim.payment_id, {
    status: status === "PENDING" ? "pending" : "reconciliation_pending",
    provider_response: {
      provider: "feexpay",
      network,
      reference,
      callback_info: orderId,
      status,
      http_status: providerResponse.status,
    },
  });
  return json({
    success: true,
    status: status === "PENDING" ? "pending" : "reconciliation_pending",
    payment_id: claim.payment_id,
    reference,
  });
});
