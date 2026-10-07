import { supabase } from "../lib/supabase";
import type { Order, OrderStatus } from "../types";

export type CheckoutOrder = Pick<Order, "id" | "status" | "subtotal" | "delivery_fee" | "total_amount">;

export type CheckoutResult = {
  success: boolean;
  order?: CheckoutOrder;
  error?: string;
};

/**
 * Seul point d'entrée frontend pour transformer le panier en commande.
 * Le RPC vérifie le stock, calcule les montants côté serveur, réserve le stock
 * et vide cart_items dans une transaction.
 */
export async function checkoutCart(
  deliveryAddress: string,
  customerPhone?: string,
  notes?: string
): Promise<CheckoutResult> {
  if (!deliveryAddress.trim()) return { success: false, error: "Adresse de livraison requise." };

  const { data, error } = await supabase.rpc("checkout_cart", {
    p_delivery_address: deliveryAddress.trim(),
    p_customer_phone: customerPhone?.trim() || null,
    p_notes: notes?.trim() || null,
  });

  if (error) {
    console.error("checkoutCart:", error.message);
    return { success: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.order_id) return { success: false, error: "La commande n'a pas été retournée par le serveur." };

  return {
    success: true,
    order: {
      id: row.order_id,
      status: row.status,
      subtotal: Number(row.subtotal),
      delivery_fee: Number(row.delivery_fee),
      total_amount: Number(row.total_amount),
    },
  };
}

export async function listCustomerOrders(userId: string): Promise<Order[]> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*), deliveries(*)")
    .eq("customer_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listCustomerOrders:", error.message);
    return [];
  }
  return (data ?? []) as Order[];
}

export async function getCustomerOrder(userId: string, orderId: string): Promise<Order | null> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*), deliveries(*)")
    .eq("id", orderId)
    .eq("customer_id", userId)
    .maybeSingle();
  if (error) {
    console.error("getCustomerOrder:", error.message);
    return null;
  }
  return data as Order | null;
}

/** Vue vendeur : les lignes de commande filtrées par boutique. */
export async function listShopOrders(shopId: string): Promise<Order[]> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items!inner(*)")
    .eq("order_items.shop_id", shopId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listShopOrders:", error.message);
    return [];
  }
  return (data ?? []) as Order[];
}

/** Le vendeur peut uniquement signaler la préparation ou l'annulation autorisée. */
export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<boolean> {
  if (!["preparing", "cancelled"].includes(status)) return false;
  const { error } = await supabase.from("orders").update({ status }).eq("id", orderId);
  return !error;
}

/** Vue admin en lecture seule des commandes réelles. */
export async function listAllOrders(): Promise<Order[]> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*), deliveries(*)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("listAllOrders:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as Order[];
}
