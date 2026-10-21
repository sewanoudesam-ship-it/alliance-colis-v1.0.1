import { supabase } from "../lib/supabase";
import type { Delivery, DeliveryConfirmationQr, DeliveryStatus, DispatchOffer, LogisticsQueueItem } from "../types";

export async function updateCourierPresence(input: {
  isOnline: boolean;
  isAvailable: boolean;
  latitude?: number | null;
  longitude?: number | null;
  accuracyMeters?: number | null;
  deliveryId?: string | null;
}): Promise<boolean> {
  const { data, error } = await supabase.rpc("courier_update_presence", {
    p_is_online: input.isOnline,
    p_is_available: input.isAvailable,
    p_latitude: input.latitude ?? null,
    p_longitude: input.longitude ?? null,
    p_accuracy_m: input.accuracyMeters ?? null,
    p_delivery_id: input.deliveryId ?? null,
  });
  if (error) {
    console.error("updateCourierPresence:", error.message);
    return false;
  }
  return data != null;
}

export async function listCourierDispatchOffers(): Promise<DispatchOffer[]> {
  const { data, error } = await supabase.rpc("courier_list_dispatch_offers");
  if (error) {
    console.error("listCourierDispatchOffers:", error.message);
    return [];
  }
  return (data ?? []) as DispatchOffer[];
}

export type CourierLivePosition = {
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  last_seen_at: string;
};

export async function getCourierLivePosition(courierId: string): Promise<CourierLivePosition | null> {
  const { data, error } = await supabase
    .from("courier_presence")
    .select("latitude, longitude, accuracy_m, last_seen_at")
    .eq("courier_id", courierId)
    .eq("is_online", true)
    .maybeSingle();
  if (error) {
    console.error("getCourierLivePosition:", error.message);
    return null;
  }
  if (!data || data.latitude == null || data.longitude == null || !data.last_seen_at) return null;
  return data as CourierLivePosition;
}

export async function respondToDispatchOffer(offerId: string, accept: boolean): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_respond_dispatch_offer", {
    p_offer_id: offerId,
    p_accept: accept,
  });
  if (error) {
    console.error("respondToDispatchOffer:", error.message);
    return { success: false, error: error.message };
  }
  return { success: data === true };
}

export async function listLogisticsQueue(): Promise<LogisticsQueueItem[]> {
  const { data, error } = await supabase.rpc("admin_logistics_queue");
  if (error) {
    console.error("listLogisticsQueue:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as LogisticsQueueItem[];
}

export async function autoDispatchDelivery(deliveryId: string): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.rpc("admin_dispatch_next_courier", {
    p_delivery_id: deliveryId,
  });
  if (error) {
    console.error("autoDispatchDelivery:", error.message);
    return { success: false, error: error.message };
  }
  return { success: true };
}

export type NearestCourierAssignment = {
  deliveryId: string;
  courierId: string;
  courierName: string;
  distanceKm: number;
  assignedAt: string;
};

export async function assignNearestCourier(deliveryId: string): Promise<{ success: boolean; assignment?: NearestCourierAssignment; error?: string }> {
  const { data, error } = await supabase.rpc("admin_assign_nearest_courier", {
    p_delivery_id: deliveryId,
  });
  if (error) {
    console.error("assignNearestCourier:", error.message);
    return { success: false, error: error.message };
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { success: false, error: "nearest_courier_not_assigned" };
  return {
    success: true,
    assignment: {
      deliveryId: row.delivery_id,
      courierId: row.courier_id,
      courierName: row.courier_name,
      distanceKm: Number(row.distance_km),
      assignedAt: row.assigned_at,
    },
  };
}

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

export type AdminCourierAssignmentOption = {
  courier_id: string;
  courier_name: string;
  is_online: boolean;
  is_available: boolean;
  is_busy: boolean;
  has_recent_gps: boolean;
  last_seen_at: string | null;
  accuracy_m: number | null;
  active_delivery_id: string | null;
  assignable: boolean;
};

export async function listAdminCourierAssignmentOptions(): Promise<AdminCourierAssignmentOption[]> {
  const { data, error } = await supabase.rpc("admin_list_courier_assignment_options");
  if (error) {
    console.error("listAdminCourierAssignmentOptions:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as AdminCourierAssignmentOption[];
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

export async function getCourierDelivery(deliveryId: string): Promise<Delivery | null> {
  const { data, error } = await supabase
    .from("deliveries")
    .select("*")
    .eq("id", deliveryId)
    .maybeSingle();
  if (error) {
    console.error("getCourierDelivery:", error.message);
    return null;
  }
  return data as Delivery | null;
}

/** Mise à jour opérationnelle via un RPC qui impose le propriétaire et la transition. */
export async function updateDeliveryStatus(deliveryId: string, status: DeliveryStatus): Promise<boolean> {
  const { data, error } = await supabase.rpc("courier_update_delivery_status", {
    p_delivery_id: deliveryId,
    p_status: status,
  });
  if (error) {
    console.error("updateDeliveryStatus:", error.message);
    return false;
  }
  return data === true;
}

export async function acceptAssignedDelivery(deliveryId: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_accept_assigned_delivery", {
    p_delivery_id: deliveryId,
  });
  if (error) {
    console.error("acceptAssignedDelivery:", error.message);
    return { success: false, error: error.message };
  }
  return { success: data === true };
}

export async function getCourierDeliveryConfirmationQr(deliveryId: string): Promise<{ payload: DeliveryConfirmationQr | null; error?: string }> {
  const { data, error } = await supabase.rpc("courier_get_delivery_confirmation_qr", {
    p_delivery_id: deliveryId,
  });
  if (error) {
    console.error("getCourierDeliveryConfirmationQr:", error.message);
    return { payload: null, error: error.message };
  }
  const row = Array.isArray(data) ? data[0] : data;
  return { payload: (row ?? null) as DeliveryConfirmationQr | null };
}

export async function confirmCustomerDelivery(
  deliveryId: string,
  token: string | null,
  method: "qr" | "manual",
): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("customer_confirm_delivery", {
    p_delivery_id: deliveryId,
    p_token: token,
    p_method: method,
  });
  if (error) {
    console.error("confirmCustomerDelivery:", error.message);
    return { success: false, error: error.message };
  }
  return { success: data === true };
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

export async function calculateDeliveryRoute(deliveryId: string): Promise<{
  success: boolean;
  distanceKm?: number;
  durationSeconds?: number;
  geometry?: GeoJSON.Geometry;
  error?: string;
}> {
  const { data, error } = await supabase.functions.invoke("calculate-delivery-route", {
    body: { delivery_id: deliveryId },
  });
  if (error) {
    console.error("calculateDeliveryRoute:", error.message);
    return { success: false, error: error.message };
  }
  if (!data?.success) return { success: false, error: data?.error ?? "Itinéraire indisponible." };
  return {
    success: true,
    distanceKm: Number(data.distance_km),
    durationSeconds: Number(data.duration_seconds),
    geometry: data.geometry as GeoJSON.Geometry | undefined,
  };
}

export async function calculateRemainingDeliveryRoute(deliveryId: string): Promise<{
  success: boolean;
  distanceMeters?: number;
  durationSeconds?: number;
  geometry?: GeoJSON.Geometry;
  calculatedAt?: string;
  error?: string;
}> {
  const { data, error } = await supabase.functions.invoke("calculate-delivery-remaining-route", {
    body: { delivery_id: deliveryId },
  });
  if (error) {
    console.error("calculateRemainingDeliveryRoute:", error.message);
    return { success: false, error: error.message };
  }
  if (!data?.success) {
    const providerCode = typeof data?.provider_code === "string" ? ` (${data.provider_code})` : "";
    return { success: false, error: `${data?.error ?? "Itinéraire restant indisponible."}${providerCode}` };
  }
  return {
    success: true,
    distanceMeters: Number(data.distance_meters),
    durationSeconds: Number(data.duration_seconds),
    geometry: data.geometry as GeoJSON.Geometry | undefined,
    calculatedAt: typeof data.calculated_at === "string" ? data.calculated_at : undefined,
  };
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

export async function assignDeliveryCourier(deliveryId: string, courierId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("admin_assign_delivery_courier", {
    p_delivery_id: deliveryId,
    p_courier_id: courierId,
  });
  if (error) {
    console.error("assignDeliveryCourier:", error.message);
    return false;
  }
  return data === true;
}
