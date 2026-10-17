import { supabase } from "../lib/supabase";
import type { Payment } from "../types";

export type FeexPayPaymentResult = { success: boolean; paymentId?: string; reference?: string; status?: string; error?: string; providerStatus?: number };
export const FEEXPAY_NETWORKS = [
  { value: "mtn_ci", label: "MTN Mobile Money", hint: "Numéro MTN Côte d’Ivoire" },
  { value: "moov_ci", label: "Moov Money", hint: "Numéro Moov Côte d’Ivoire" },
  { value: "orange_ci", label: "Orange Money", hint: "Numéro Orange Côte d’Ivoire" },
  { value: "wave_ci", label: "Wave", hint: "Numéro Wave Côte d’Ivoire" },
] as const;
export type FeexPayNetwork = typeof FEEXPAY_NETWORKS[number]["value"];

export async function createFeexPayPayment(orderId: string, network: FeexPayNetwork): Promise<FeexPayPaymentResult> {
  const { data, error } = await supabase.functions.invoke("feexpay-create-payment", { body: { order_id: orderId, network } });
  if (error) {
    console.error("createFeexPayPayment:", error.message);
    let details: { error?: unknown; payment_id?: unknown; provider_status?: unknown } = {};
    const response = (error as { context?: Response }).context;
    if (response instanceof Response) { try { const body = await response.clone().json(); if (body && typeof body === "object") details = body as typeof details; } catch { /* proxy may not return JSON */ } }
    const messages: Record<string, string> = { unauthorized: "Votre session a expiré. Reconnectez-vous avant de reprendre le paiement.", order_lookup_failed: "La commande n'a pas pu être vérifiée. Réessayez dans quelques instants.", order_not_found: "Cette commande n'est pas accessible avec votre compte client.", order_not_payable: "Cette commande n'est plus éligible au paiement.", valid_ivory_coast_phone_required: "Le numéro Mobile Money ivoirien associé à la commande est invalide.", valid_payer_phone_required: "Saisissez un numéro Mobile Money ivoirien valide à débiter pour cette course.", unsupported_network: "Cet opérateur Mobile Money n'est pas supporté.", feexpay_network_not_configured: "Cet opérateur n'est pas encore activé sur le compte de paiement.", feexpay_not_configured: "Le paiement Mobile Money est temporairement indisponible.", feexpay_unreachable: "Le service Mobile Money est momentanément injoignable.", feexpay_request_failed: "FeexPay n'a pas accepté la demande de paiement.", payment_create_failed: "La tentative de paiement n'a pas pu être préparée.", payment_update_failed: "Votre demande a bien été prise en compte, mais sa confirmation prend plus de temps." };
    const code = typeof details.error === "string" ? details.error : "";
    return { success: false, paymentId: typeof details.payment_id === "string" ? details.payment_id : undefined, error: messages[code] ?? "Le paiement n'a pas pu être lancé." , providerStatus: typeof details.provider_status === "number" ? details.provider_status : undefined };
  }
  return { success: data?.success === true, paymentId: typeof data?.payment_id === "string" ? data.payment_id : undefined, reference: typeof data?.reference === "string" ? data.reference : undefined, status: typeof data?.status === "string" ? data.status : undefined, error: typeof data?.error === "string" ? data.error : undefined, providerStatus: typeof data?.provider_status === "number" ? data.provider_status : undefined };
}

export async function getPaymentForOrder(orderId: string): Promise<Payment | null> {
  const { data, error } = await supabase.from("payments").select("*").eq("order_id", orderId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) { console.error("getPaymentForOrder:", error.message); return null; }
  return data as Payment | null;
}

export async function createFeexPayDeliveryPayment(deliveryRequestId: string, network: FeexPayNetwork): Promise<FeexPayPaymentResult & { deliveryId?: string }> {
  const { data, error } = await supabase.functions.invoke("feexpay-create-delivery-payment", { body: { delivery_request_id: deliveryRequestId, network } });
  if (error) {
    console.error("createFeexPayDeliveryPayment:", error.message);
    let details: { error?: unknown } = {};
    const response = (error as { context?: Response }).context;
    if (response instanceof Response) { try { const body = await response.clone().json(); if (body && typeof body === "object") details = body as typeof details; } catch { /* proxy may not return JSON */ } }
    const code = typeof details.error === "string" ? details.error : "";
    const messages: Record<string, string> = { valid_payer_phone_required: "Saisissez un numéro Mobile Money ivoirien valide à débiter pour cette course.", delivery_request_not_payable: "Cette demande de course n'est plus éligible au paiement.", feexpay_not_configured: "Le paiement Mobile Money est temporairement indisponible.", feexpay_request_failed: "FeexPay n'a pas accepté la demande de paiement." };
    return { success: false, error: messages[code] ?? "Le paiement de la course n’a pas pu être lancé. Réessayez depuis cette même demande." };
  }
  return { success: data?.success === true, paymentId: typeof data?.payment_id === "string" ? data.payment_id : undefined, reference: typeof data?.reference === "string" ? data.reference : undefined, status: typeof data?.status === "string" ? data.status : undefined, deliveryId: typeof data?.delivery_id === "string" ? data.delivery_id : undefined, error: typeof data?.error === "string" ? data.error : undefined };
}
