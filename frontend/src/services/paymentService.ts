import { supabase } from "../lib/supabase";
import type { Payment, PaymentStatus } from "../types";
import { Browser } from "@capacitor/browser";
import { Capacitor } from "@capacitor/core";

export type FeexPayPaymentResult = {
  success: boolean;
  paymentId?: string;
  reference?: string;
  status?: string;
  paymentUrl?: string;
  error?: string;
  providerStatus?: number;
};

export type FeexPayStatusCheckResult = {
  verified: boolean;
  status?: PaymentStatus;
  providerStatus?: string;
  error?: string;
};

export const FEEXPAY_NETWORKS = [
  { value: "wave_ci", label: "Wave", hint: "Numéro Wave Côte d’Ivoire" },
  { value: "orange_ci", label: "Orange Money", hint: "Numéro Orange Côte d’Ivoire" },
  { value: "mtn_ci", label: "MTN Mobile Money", hint: "Numéro MTN Côte d’Ivoire" },
  { value: "djamo_ci", label: "Djamo", hint: "Compte Djamo Côte d’Ivoire" },
  { value: "moov_ci", label: "Moov Money", hint: "Numéro Moov Côte d’Ivoire" },
] as const;
export type FeexPayNetwork = typeof FEEXPAY_NETWORKS[number]["value"];

type ErrorDetails = { error?: unknown; payment_id?: unknown; reference?: unknown; status?: unknown; payment_url?: unknown; provider_status?: unknown; fulfillment_status?: unknown; verified?: unknown };

const PAYMENT_ERROR_MESSAGES: Record<string, string> = {
  unauthorized: "Votre session a expiré. Reconnectez-vous avant de reprendre le paiement.",
  order_lookup_failed: "La commande n'a pas pu être vérifiée. Réessayez dans quelques instants.",
  order_not_found: "Cette commande n'est pas accessible avec votre compte client.",
  order_not_payable: "Cette commande n'est plus éligible au paiement.",
  delivery_request_not_payable: "Cette demande de course n'est plus éligible au paiement.",
  valid_ivory_coast_phone_required: "Le numéro Mobile Money ivoirien associé à la commande est invalide.",
  valid_payer_phone_required: "Saisissez un numéro Mobile Money ivoirien valide à débiter pour cette course.",
  unsupported_network: "Cet opérateur Mobile Money n'est pas supporté.",
  feexpay_network_not_configured: "Cet opérateur n’est pas disponible pour le moment.",
  feexpay_not_configured: "Le paiement Mobile Money est temporairement indisponible.",
  payment_attempt_claim_failed: "La tentative ne peut pas être préparée de façon sûre. Vérifiez le suivi avant toute nouvelle action.",
  payment_confirmation_failed: "Le statut du paiement reste à confirmer. Ne lancez pas un autre paiement.",
  payment_confirmation_unconfirmed: "Le statut du paiement reste à confirmer. Ne lancez pas un autre paiement.",
  payment_terminal_status_save_failed: "Le résultat du paiement reste à confirmer. Ne relancez pas le paiement.",
  payment_reference_persistence_unconfirmed: "La demande de paiement reste à confirmer. Ne relancez pas le paiement.",
  payment_reference_missing: "La référence du paiement n’est pas encore disponible. Aucun nouveau paiement n’a été lancé; contactez le support si le problème persiste.",
  payment_status_check_unavailable: "La vérification du paiement est temporairement indisponible. Aucun nouveau paiement n’a été lancé.",
  provider_status_unavailable: "Le statut du paiement n’a pas pu être confirmé. Aucun nouveau paiement n’a été lancé.",
  provider_status_invalid: "La réponse au paiement n’a pas pu être vérifiée. Aucun nouveau paiement n’a été lancé.",
  provider_reference_mismatch: "La référence du paiement ne correspond pas. Le paiement reste en cours de confirmation.",
  provider_amount_mismatch: "Le montant du paiement ne correspond pas. Le paiement reste en cours de confirmation.",
  provider_callback_mismatch: "Les informations de la commande ne correspondent pas. Le paiement reste en cours de confirmation.",
  payment_duplicate_conflict: "Un autre paiement de cette commande ou course est déjà confirmé. N’effectuez aucun nouveau paiement et contactez le support.",
  payment_update_unconfirmed: "Le statut de votre paiement reste à vérifier. Ne lancez pas un autre paiement.",
  feexpay_payment_not_completed: "Cette tentative n’a pas abouti. Vous pouvez réessayer depuis cette même commande ou course.",
  invalid_delivery_amount: "Le montant du devis n’est pas valide. Contactez le support avant de payer.",
  paid_delivery_fulfillment_pending: "Paiement confirmé. La course est en cours de préparation; ne payez pas à nouveau.",
};

const PAYMENT_STATUS_COLUMNS = "id,order_id,delivery_request_id,digital_order_id,user_id,provider,transaction_reference,amount,status,payment_method,provider_response,paid_at,created_at,updated_at";

const PAYMENT_PRIORITY = ["paid", "processing", "reconciliation_pending", "pending", "failed", "cancelled", "refunded"] as const;

function paymentPriority(status: string): number {
  const index = PAYMENT_PRIORITY.indexOf(status as typeof PAYMENT_PRIORITY[number]);
  return index === -1 ? PAYMENT_PRIORITY.length : index;
}

async function getLatestRelevantPayment(subjectColumn: "order_id" | "delivery_request_id" | "digital_order_id", subjectId: string): Promise<Payment | null> {
  const { data, error } = await supabase.from("payments")
    .select(PAYMENT_STATUS_COLUMNS)
    .eq(subjectColumn, subjectId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw error;
  return ((data ?? []) as Payment[]).sort((a, b) => paymentPriority(a.status) - paymentPriority(b.status) || Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
}

function errorMessage(code: unknown, fallback: string): string | undefined {
  if (typeof code !== "string" || !code) return undefined;
  return PAYMENT_ERROR_MESSAGES[code] ?? fallback;
}

async function readInvocationError(error: unknown): Promise<ErrorDetails> {
  const response = (error as { context?: Response } | null)?.context;
  if (!(response instanceof Response)) return {};
  try {
    const body = await response.clone().json();
    return body && typeof body === "object" ? body as ErrorDetails : {};
  } catch {
    return {};
  }
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberField(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function paymentUrlField(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export async function openPaymentCheckout(paymentUrl: string): Promise<boolean> {
  const safeUrl = paymentUrlField(paymentUrl);
  if (!safeUrl) return false;
  try {
    if (Capacitor.isNativePlatform()) {
      // Wave demande une ouverture par le navigateur système, pas dans la WebView.
      await Browser.open({ url: safeUrl });
    } else {
      window.location.assign(safeUrl);
    }
    return true;
  } catch (error) {
    console.error("openPaymentCheckout:", error);
    return false;
  }
}

export async function createFeexPayPayment(orderId: string, network: FeexPayNetwork): Promise<FeexPayPaymentResult> {
  const { data, error } = await supabase.functions.invoke("feexpay-create-payment", { body: { order_id: orderId, network } });
  if (error) {
    console.error("createFeexPayPayment:", error.message);
    const details = await readInvocationError(error);
    const code = stringField(details.error);
    const uncertain = new Set(["payment_confirmation_failed", "payment_confirmation_unconfirmed", "payment_terminal_status_save_failed", "payment_status_save_failed", "payment_reconciliation_save_failed", "payment_failure_update_failed", "payment_reference_link_failed"]);
    return {
      success: false,
      paymentId: stringField(details.payment_id),
      reference: stringField(details.reference),
      status: stringField(details.status) ?? (uncertain.has(code ?? "") ? "reconciliation_pending" : undefined),
      paymentUrl: paymentUrlField(details.payment_url),
      error: errorMessage(code, "La réponse du paiement est incertaine. Vérifiez le suivi avant toute nouvelle action."),
      providerStatus: numberField(details.provider_status),
    };
  }
  const code = stringField(data?.error);
  return {
    success: data?.success === true,
    paymentId: stringField(data?.payment_id),
    reference: stringField(data?.reference),
    status: stringField(data?.status),
    paymentUrl: paymentUrlField(data?.payment_url),
    error: errorMessage(code, "Le paiement n’a pas abouti."),
    providerStatus: numberField(data?.provider_status),
  };
}

export async function checkFeexPayPaymentStatus(paymentId: string): Promise<FeexPayStatusCheckResult> {
  const { data, error } = await supabase.functions.invoke("feexpay-check-payment-status", {
    body: { payment_id: paymentId },
  });
  if (error) {
    console.error("checkFeexPayPaymentStatus:", error.message);
    const details = await readInvocationError(error);
    const code = stringField(details.error);
    return {
      verified: details.verified === true,
      status: stringField(details.status) as PaymentStatus | undefined,
      providerStatus: stringField(details.provider_status),
      error: errorMessage(code, "La vérification du statut n’a pas abouti. Aucun nouveau paiement n’a été lancé."),
    };
  }
  const code = stringField(data?.error);
  return {
    verified: data?.verified === true,
    status: stringField(data?.status) as PaymentStatus | undefined,
    providerStatus: stringField(data?.provider_status),
    error: errorMessage(code, "La vérification du statut n’a pas abouti. Aucun nouveau paiement n’a été lancé."),
  };
}

export async function getPaymentForOrder(orderId: string): Promise<Payment | null> {
  try { return await getLatestRelevantPayment("order_id", orderId); }
  catch (error) { console.error("getPaymentForOrder:", error); throw error; }
}

export async function getPaymentById(paymentId: string): Promise<Payment | null> {
  const { data, error } = await supabase.from("payments")
    .select(PAYMENT_STATUS_COLUMNS)
    .eq("id", paymentId)
    .maybeSingle();
  if (error) { console.error("getPaymentById:", error.message); throw error; }
  return data as Payment | null;
}

export async function getPaymentForDeliveryRequest(deliveryRequestId: string): Promise<Payment | null> {
  try { return await getLatestRelevantPayment("delivery_request_id", deliveryRequestId); }
  catch (error) { console.error("getPaymentForDeliveryRequest:", error); throw error; }
}

export async function getPaymentForDigitalOrder(digitalOrderId: string): Promise<Payment | null> {
  const { data, error } = await supabase.from("payments")
    .select(PAYMENT_STATUS_COLUMNS)
    .eq("digital_order_id", digitalOrderId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) { console.error("getPaymentForDigitalOrder:", error.message); throw error; }
  return data as Payment | null;
}

export async function createFeexPayDeliveryPayment(deliveryRequestId: string, network: FeexPayNetwork): Promise<FeexPayPaymentResult & { deliveryId?: string; fulfillmentPending?: boolean }> {
  const { data, error } = await supabase.functions.invoke("feexpay-create-delivery-payment", { body: { delivery_request_id: deliveryRequestId, network } });
  if (error) {
    console.error("createFeexPayDeliveryPayment:", error.message);
    const details = await readInvocationError(error);
    const code = stringField(details.error);
    const uncertain = new Set(["payment_confirmation_failed", "payment_confirmation_unconfirmed", "payment_terminal_status_save_failed", "payment_status_save_failed", "payment_reconciliation_save_failed", "payment_failure_update_failed", "payment_reference_link_failed"]);
    return {
      success: false,
      paymentId: stringField(details.payment_id),
      reference: stringField(details.reference),
      status: stringField(details.status) ?? (uncertain.has(code ?? "") ? "reconciliation_pending" : undefined),
      paymentUrl: paymentUrlField(details.payment_url),
      error: errorMessage(code, "Le paiement de la course est incertain. Vérifiez le suivi avant toute nouvelle action."),
      providerStatus: numberField(details.provider_status),
    };
  }
  const code = stringField(data?.error);
  return {
    success: data?.success === true,
    paymentId: stringField(data?.payment_id),
    reference: stringField(data?.reference),
    status: stringField(data?.status),
    paymentUrl: paymentUrlField(data?.payment_url),
    deliveryId: stringField(data?.delivery_id),
    fulfillmentPending: stringField(data?.fulfillment_status) === "pending",
    error: errorMessage(code, "Le paiement de la course n’a pas abouti."),
    providerStatus: numberField(data?.provider_status),
  };
}
