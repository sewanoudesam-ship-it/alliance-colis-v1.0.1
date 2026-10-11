import { supabase } from "../lib/supabase";
import type { Payment } from "../types";

export type FeexPayPaymentResult = {
  success: boolean;
  paymentId?: string;
  reference?: string;
  status?: string;
  error?: string;
};

export const FEEXPAY_NETWORKS = [
  { value: "mtn_ci", label: "MTN Mobile Money", hint: "Numéro MTN Côte d’Ivoire" },
  { value: "moov_ci", label: "Moov Money", hint: "Numéro Moov Côte d’Ivoire" },
  { value: "orange_ci", label: "Orange Money", hint: "Numéro Orange Côte d’Ivoire" },
  { value: "wave_ci", label: "Wave", hint: "Numéro Wave Côte d’Ivoire" },
] as const;

export type FeexPayNetwork = typeof FEEXPAY_NETWORKS[number]["value"];

/**
 * Demande au serveur de créer ou réutiliser un paiement FeexPay d'une commande
 * en attente. Aucun montant, secret ou token fournisseur n'est envoyé par
 * le navigateur.
 */
export async function createFeexPayPayment(orderId: string, network: FeexPayNetwork): Promise<FeexPayPaymentResult> {
  const { data, error } = await supabase.functions.invoke("feexpay-create-payment", {
    body: { order_id: orderId, network },
  });

  if (error) {
    console.error("createFeexPayPayment:", error.message);
    return { success: false, error: error.message };
  }

  return {
    success: data?.success === true,
    paymentId: typeof data?.payment_id === "string" ? data.payment_id : undefined,
    reference: typeof data?.reference === "string" ? data.reference : undefined,
    status: typeof data?.status === "string" ? data.status : undefined,
    error: typeof data?.error === "string" ? data.error : undefined,
  };
}

export async function getPaymentForOrder(orderId: string): Promise<Payment | null> {
  const { data, error } = await supabase
    .from("payments")
    .select("*")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("getPaymentForOrder:", error.message);
    return null;
  }
  return data as Payment | null;
}
