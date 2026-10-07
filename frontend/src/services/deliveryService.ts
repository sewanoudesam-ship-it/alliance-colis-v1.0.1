import { supabase } from "../lib/supabase";
import type { Delivery, DeliveryStatus } from "../types";

export async function listCourierMissions(courierId: string): Promise<Delivery[]> {
  const { data, error } = await supabase
    .from("deliveries")
    .select("*, orders(*)")
    .eq("courier_id", courierId)
    .in("status", ["assigned", "accepted", "picked_up", "in_progress"])
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listCourierMissions:", error.message);
    return [];
  }
  return (data ?? []) as Delivery[];
}

export async function listCourierHistory(courierId: string): Promise<Delivery[]> {
  const { data, error } = await supabase
    .from("deliveries")
    .select("*, orders(*)")
    .eq("courier_id", courierId)
    .in("status", ["delivered", "failed", "cancelled"])
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listCourierHistory:", error.message);
    return [];
  }
  return (data ?? []) as Delivery[];
}

/** Mise à jour opérationnelle, sans possibilité de modifier un paiement. */
export async function updateDeliveryStatus(deliveryId: string, status: DeliveryStatus): Promise<boolean> {
  const patch: { status: DeliveryStatus; picked_up_at?: string; delivered_at?: string } = { status };
  if (status === "picked_up") patch.picked_up_at = new Date().toISOString();
  if (status === "delivered") patch.delivered_at = new Date().toISOString();

  const { error } = await supabase.from("deliveries").update(patch).eq("id", deliveryId);
  return !error;
}

/** Suivi client : une livraison est rattachée directement à une commande. */
export async function getDeliveryByOrder(orderId: string): Promise<Delivery | null> {
  const { data, error } = await supabase
    .from("deliveries")
    .select("*")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("getDeliveryByOrder:", error.message);
    return null;
  }
  return data as Delivery | null;
}

export async function listAllActiveDeliveries(): Promise<Delivery[]> {
  const { data, error } = await supabase
    .from("deliveries")
    .select("*, orders(*)")
    .in("status", ["waiting", "assigned", "accepted", "picked_up", "in_progress"])
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listAllActiveDeliveries:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as Delivery[];
}
