// deno-lint-ignore no-import-prefix -- Match the pinned Supabase Edge Function import used in this repository.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import {
  fetchVerifiedProviderStatus,
  providerBaseUrl,
  validateFeexPayApiKey,
} from "../_shared/feexpay.ts";
import { resolveFeexPayPaymentTransition } from "../_shared/feexpayPaymentStatus.ts";

const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });

const ACTIVE_STATUSES = ["pending", "processing", "reconciliation_pending"];
const TERMINAL_STATUSES = new Set(["paid", "failed", "cancelled", "refunded"]);

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "payment_status_check_unavailable" }, 503);
  }

  const token = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) return json({ error: "unauthorized" }, 401);
  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const { data: authData, error: authError } = await supabase.auth.getUser(
    token,
  );
  const user = authError ? null : authData.user;
  if (!user) return json({ error: "unauthorized" }, 401);

  let body: { payment_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!isUuid(body.payment_id)) {
    return json({ error: "payment_id_required" }, 400);
  }

  const { data: payment, error: paymentError } = await supabase.from("payments")
    .select(
      "id,user_id,provider,status,amount,transaction_reference,order_id,delivery_request_id,digital_order_id",
    )
    .eq("id", body.payment_id)
    .maybeSingle();
  if (paymentError) return json({ error: "payment_lookup_failed" }, 500);
  if (!payment || payment.user_id !== user.id) {
    return json({ error: "payment_not_found" }, 404);
  }
  if (payment.provider !== "feexpay") {
    return json({ error: "payment_provider_not_supported" }, 409);
  }

  const currentStatus = String(payment.status);
  if (TERMINAL_STATUSES.has(currentStatus)) {
    return json({ success: true, verified: false, status: currentStatus });
  }
  if (!ACTIVE_STATUSES.includes(currentStatus)) {
    return json({
      success: false,
      verified: false,
      status: currentStatus,
      error: "payment_status_not_checkable",
    }, 409);
  }

  const reference = typeof payment.transaction_reference === "string"
    ? payment.transaction_reference.trim()
    : "";
  const callbackInfo = payment.order_id ?? payment.delivery_request_id ??
    payment.digital_order_id;
  const amount = Number(payment.amount);
  if (!reference || !callbackInfo) {
    return json({
      success: false,
      verified: false,
      status: currentStatus,
      error: "payment_reference_missing",
    });
  }
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return json({
      success: false,
      verified: false,
      status: currentStatus,
      error: "invalid_payment_amount",
    }, 409);
  }

  let apiKey: string;
  let baseUrl: string;
  try {
    apiKey = validateFeexPayApiKey(
      Deno.env.get("FEEXPAY_ENVIRONMENT"),
      Deno.env.get("FEEXPAY_API_KEY"),
    );
    baseUrl = providerBaseUrl();
  } catch {
    return json({
      success: false,
      verified: false,
      status: currentStatus,
      error: "feexpay_environment_misconfigured",
    }, 503);
  }

  // This endpoint only performs FeexPay's read-only status lookup. It has no
  // request-to-pay path and can never create or retry a debit.
  const providerCheck = await fetchVerifiedProviderStatus(
    apiKey,
    baseUrl,
    reference,
    amount,
    callbackInfo,
  );
  if (!providerCheck.valid) {
    return json({
      success: false,
      verified: false,
      status: currentStatus,
      error: providerCheck.reason,
    });
  }

  const transition = resolveFeexPayPaymentTransition(providerCheck.status);
  const providerResponse = {
    provider: "feexpay",
    reference: providerCheck.reference,
    status: providerCheck.status,
    amount: providerCheck.amount,
    callback_info: providerCheck.callbackInfo,
    provider_status_verified: true,
    reconciled_by: "feexpay_status_api",
  };

  if (transition === "paid") {
    const rpcName = payment.digital_order_id
      ? "confirm_digital_feexpay_payment"
      : "confirm_feexpay_payment";
    const { data, error } = await supabase.rpc(rpcName, {
      p_payment_id: payment.id,
      p_reference: providerCheck.reference,
      p_amount: providerCheck.amount,
      p_callback_info: providerCheck.callbackInfo,
      p_provider_status: providerCheck.status,
    });
    if (error) {
      return json({
        success: false,
        verified: true,
        status: "reconciliation_pending",
        provider_status: providerCheck.status,
        error: "payment_confirmation_failed",
      }, 202);
    }
    const result = Array.isArray(data) ? data[0] : data;
    if (
      result?.outcome === "confirmed" || result?.outcome === "already_confirmed"
    ) {
      return json({
        success: true,
        verified: true,
        status: "paid",
        provider_status: providerCheck.status,
      });
    }
    return json({
      success: false,
      verified: true,
      status: "reconciliation_pending",
      provider_status: providerCheck.status,
      error: result?.outcome === "duplicate_payment_conflict"
        ? "payment_duplicate_conflict"
        : "payment_confirmation_unconfirmed",
    }, 202);
  }

  if (transition === "failed" || transition === "cancelled") {
    const { data, error } = await supabase.from("payments")
      .update({
        status: transition,
        provider_response: providerResponse,
        updated_at: new Date().toISOString(),
      })
      .eq("id", payment.id)
      .in("status", ACTIVE_STATUSES)
      .select("status")
      .maybeSingle();
    if (error) {
      return json({
        success: false,
        verified: true,
        status: currentStatus,
        provider_status: providerCheck.status,
        error: "payment_terminal_status_save_failed",
      }, 500);
    }
    if (data?.status) {
      return json({
        success: true,
        verified: true,
        status: String(data.status),
        provider_status: providerCheck.status,
      });
    }
    const { data: latest, error: latestError } = await supabase.from("payments")
      .select("status")
      .eq("id", payment.id)
      .maybeSingle();
    if (latestError) {
      return json({
        success: false,
        verified: true,
        status: currentStatus,
        provider_status: providerCheck.status,
        error: "payment_status_read_failed",
      }, 500);
    }
    return json({
      success: true,
      verified: true,
      status: String(latest?.status ?? currentStatus),
      provider_status: providerCheck.status,
    });
  }

  if (transition === "pending") {
    if (currentStatus !== "pending") {
      const { data, error } = await supabase.from("payments")
        .update({
          status: "pending",
          provider_response: providerResponse,
          updated_at: new Date().toISOString(),
        })
        .eq("id", payment.id)
        .in("status", ACTIVE_STATUSES)
        .select("status")
        .maybeSingle();
      if (error) {
        return json({
          success: false,
          verified: true,
          status: currentStatus,
          provider_status: providerCheck.status,
          error: "payment_status_save_failed",
        }, 500);
      }
      if (!data?.status) {
        const { data: latest, error: latestError } = await supabase.from(
          "payments",
        )
          .select("status")
          .eq("id", payment.id)
          .maybeSingle();
        if (latestError) {
          return json({
            success: false,
            verified: true,
            status: currentStatus,
            provider_status: providerCheck.status,
            error: "payment_status_read_failed",
          }, 500);
        }
        return json({
          success: true,
          verified: true,
          status: String(latest?.status ?? currentStatus),
          provider_status: providerCheck.status,
        });
      }
    }
    return json({
      success: true,
      verified: true,
      status: "pending",
      provider_status: providerCheck.status,
    });
  }

  if (currentStatus !== "reconciliation_pending") {
    const { error } = await supabase.from("payments")
      .update({
        status: "reconciliation_pending",
        provider_response: {
          ...providerResponse,
          reason: "unsupported_provider_status",
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", payment.id)
      .in("status", ACTIVE_STATUSES);
    if (error) {
      return json({
        success: false,
        verified: true,
        status: currentStatus,
        provider_status: providerCheck.status,
        error: "payment_status_save_failed",
      }, 500);
    }
  }
  return json({
    success: false,
    verified: true,
    status: "reconciliation_pending",
    provider_status: providerCheck.status,
    error: "unsupported_provider_status",
  }, 202);
});
