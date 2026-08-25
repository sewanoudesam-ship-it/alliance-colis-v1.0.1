import { supabase } from "../lib/supabase";
import type { Payment } from "../types";

export type PaydunyaInvoiceResult = {
  success: boolean;
  paymentUrl?: string;
  paymentId?: string;
  error?: string;
};

/**
 * Demande au serveur de créer ou réutiliser la facture PayDunya d'une commande
 * payment_pending. Aucun montant, secret ou token fournisseur n'est envoyé par
 * le navigateur.
 */
export async function createPaydunyaInvoice(orderId: string): Promise<PaydunyaInvoiceResult> {
  const { data, error } = await supabase.functions.invoke("paydunya-create-invoice", {
    body: { order_id: orderId },
  });

  if (error) {
    console.error("createPaydunyaInvoice:", error.message);
    return { success: false, error: error.message };
  }

  const paymentUrl = data?.payment_url;
  if (!paymentUrl || typeof paymentUrl !== "string") {
    return { success: false, error: "Le serveur n'a pas retourné d'URL de paiement." };
  }

  return {
    success: true,
    paymentUrl,
    paymentId: typeof data?.payment_id === "string" ? data.payment_id : undefined,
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
