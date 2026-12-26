import { supabase } from "../lib/supabase";
import type { Delivery, DeliveryConfirmationQr, DeliveryRequest, DeliveryStatus, DeliveryTransfer, DeliveryTransferQr, DeliveryTransferReason, DispatchOffer, LogisticsQueueItem, Order } from "../types";

export type AdminDispatchProposal = {
  offer_id: string | null;
  delivery_id: string;
  courier_id: string | null;
  courier_name: string | null;
  offer_status: string | null;
  offer_source: "automatic" | "manual" | null;
  distance_km: number | null;
  offered_at: string | null;
  expires_at: string | null;
  responded_at: string | null;
  response_reason: string | null;
  incident_id: string | null;
  offered_by: string | null;
  delivery_status: string;
  delivery_mode: string | null;
  pickup_address: string;
  delivery_address: string;
  route_distance_km: number | null;
  route_duration_seconds: number | null;
  courier_amount: number | null;
  package_description: string | null;
  customer_instructions: string | null;
  created_at: string;
  server_now: string;
};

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
  const { data, error } = await supabase.rpc("courier_list_dispatch_and_transfer_offers");
  if (error) {
    console.error("listCourierDispatchOffers:", error.message);
    throw error;
  }
  return ((data ?? []) as Array<Omit<DispatchOffer, "id"> & { offer_id: string }>).map(({ offer_id, ...offer }) => ({
    ...offer,
    id: offer_id,
  }));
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

export async function respondToDispatchOffer(offerId: string, accept: boolean, reason?: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_respond_dispatch_offer_with_reason", {
    p_offer_id: offerId,
    p_accept: accept,
    p_reason: reason?.trim() || null,
  });
  if (error) {
    console.error("respondToDispatchOffer:", error.message);
    return { success: false, error: error.message };
  }
  return data === true ? { success: true } : { success: false, error: "dispatch_offer_unavailable" };
}

export async function reportSuspiciousDispatchOffer(offerId: string, reason?: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_report_suspected_package", {
    p_offer_id: offerId,
    p_reason: reason?.trim() || null,
  });
  if (error) {
    console.error("reportSuspiciousDispatchOffer:", error.message);
    return { success: false, error: error.message };
  }
  return data === true ? { success: true } : { success: false, error: "dispatch_offer_unavailable" };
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
  const { data, error } = await supabase.rpc("admin_dispatch_next_courier", {
    p_delivery_id: deliveryId,
  });
  if (error) {
    console.error("autoDispatchDelivery:", error.message);
    return { success: false, error: error.message };
  }
  return data === true ? { success: true } : { success: false, error: "no_eligible_courier_or_offer_pending" };
}

export type NearestCourierAssignment = {
  deliveryId: string;
  courierId: string;
  courierName: string;
  distanceKm: number;
  assignedAt: string;
};

export async function assignNearestCourier(deliveryId: string): Promise<{ success: boolean; assignment?: NearestCourierAssignment; error?: string }> {
  const { data, error } = await supabase.rpc("admin_dispatch_next_courier", {
    p_delivery_id: deliveryId,
  });
  if (error) {
    console.error("assignNearestCourier:", error.message);
    return { success: false, error: error.message };
  }
  if (data !== true) return { success: false, error: "nearest_courier_not_available" };
  const proposals = await listAdminDispatchProposals(50, 0);
  const row = proposals.find((proposal) => proposal.delivery_id === deliveryId && proposal.offer_status === "pending");
  if (!row) return { success: false, error: "dispatch_offer_not_created" };
  return {
    success: true,
    assignment: {
      deliveryId: row.delivery_id,
      courierId: row.courier_id ?? "",
      courierName: row.courier_name ?? "Coursier",
      distanceKm: Number(row.distance_km ?? 0),
      assignedAt: row.offered_at ?? row.created_at,
    },
  };
}

export async function listCourierMissions(courierId: string): Promise<Delivery[]> {
  const { data, error } = await supabase
    .from("deliveries")
    .select("*")
    .eq("courier_id", courierId)
    .in("status", ["waiting", "assigned", "accepted", "picked_up", "in_progress"])
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listCourierMissions:", error.message);
    throw error;
  }
  const missions = (data ?? []) as Delivery[];
  if (missions.length === 0) return missions;

  const requestIds = missions.map((mission) => mission.delivery_request_id).filter((id): id is string => Boolean(id));
  const orderIds = missions.map((mission) => mission.order_id).filter((id): id is string => Boolean(id));
  const [{ data: requests, error: requestsError }, { data: orders, error: ordersError }] = await Promise.all([
    requestIds.length > 0
      ? supabase.from("delivery_requests").select("*").in("id", requestIds)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length > 0
      ? supabase.from("orders").select("*").in("id", orderIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (requestsError) console.warn("listCourierMissions: destination details unavailable", requestsError.message);
  if (ordersError) console.warn("listCourierMissions: order details unavailable", ordersError.message);
  const requestById = new Map((requests as DeliveryRequest[] ?? []).map((request) => [request.id, request]));
  const orderById = new Map((orders as Order[] ?? []).map((order) => [order.id, order]));
  return missions.map((mission) => ({
    ...mission,
    delivery_requests: mission.delivery_request_id ? requestById.get(mission.delivery_request_id) ?? null : null,
    orders: mission.order_id ? orderById.get(mission.order_id) ?? null : null,
  }));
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
export async function updateDeliveryStatus(deliveryId: string, status: DeliveryStatus): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_update_delivery_status", {
    p_delivery_id: deliveryId,
    p_status: status,
  });
  if (error) {
    console.error("updateDeliveryStatus:", error.message);
    return { success: false, error: error.message };
  }
  return { success: data === true };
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
  method: "qr" | "manual" | "manual_code",
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("customer_confirm_delivery", {
      p_delivery_id: deliveryId,
      p_token: token,
      p_method: method,
    });
    if (error) {
      console.error("confirmCustomerDelivery:", {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      const message = `${error.message} ${error.details ?? ""}`.toLowerCase();
      if (message.includes("authentication_required") || error.code === "401") return { success: false, error: "authentication_required" };
      if (message.includes("delivery_not_accessible")) return { success: false, error: "delivery_not_accessible" };
      if (message.includes("delivery_not_confirmable")) return { success: false, error: "delivery_not_confirmable" };
      if (message.includes("confirmation_token_required")) return { success: false, error: "confirmation_token_required" };
      if (message.includes("invalid_confirmation_token")) return { success: false, error: "invalid_confirmation_token" };
      if (error.code === "PGRST202" || error.code === "42883") return { success: false, error: "confirmation_service_unavailable" };
      return { success: false, error: "confirmation_request_failed" };
    }
    // Le RPC est contractuellement booléen. Ne jamais transformer une réponse
    // vide ou fausse en simple erreur générique côté interface.
    if (data !== true) {
      console.error("confirmCustomerDelivery: unexpected RPC result", data);
      return { success: false, error: "confirmation_not_recorded" };
    }
    return { success: true };
  } catch (cause) {
    console.error("confirmCustomerDelivery network failure:", cause);
    return { success: false, error: "network_error" };
  }
}

export async function requestDeliveryTransfer(input: {
  deliveryId: string;
  reasonCode: DeliveryTransferReason;
  description?: string;
  latitude?: number | null;
  longitude?: number | null;
  accuracyM?: number | null;
}): Promise<{ success: boolean; transferId?: string; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("courier_request_delivery_transfer", {
      p_delivery_id: input.deliveryId,
      p_reason_code: input.reasonCode,
      p_description: input.description?.trim() || null,
      p_latitude: input.latitude ?? null,
      p_longitude: input.longitude ?? null,
      p_accuracy_m: input.accuracyM ?? null,
    });
    if (error) {
      console.error("requestDeliveryTransfer RPC failed", { code: error.code, message: error.message });
      const message = error.message.toLowerCase();
      if (error.code === "23505" || message.includes("transfer_already_open")) {
        return { success: false, error: "transfer_already_open" };
      }
      if (message.includes("delivery_not_accessible")) return { success: false, error: "delivery_not_accessible" };
      if (message.includes("delivery_not_transferable")) return { success: false, error: "delivery_not_transferable" };
      if (message.includes("invalid_transfer_reason")) return { success: false, error: "invalid_transfer_reason" };
      if (message.includes("transfer_description_required")) return { success: false, error: "transfer_description_required" };
      if (message.includes("authentication_required") || error.code === "401") return { success: false, error: "authentication_required" };
      if (error.code === "PGRST202" || error.code === "42883") return { success: false, error: "transfer_service_unavailable" };
      return { success: false, error: "transfer_request_failed" };
    }
    if (typeof data !== "string" || !data) {
      console.error("requestDeliveryTransfer RPC returned no transfer id");
      return { success: false, error: "transfer_request_failed" };
    }
    return { success: true, transferId: data };
  } catch (cause) {
    console.error("requestDeliveryTransfer network failure", cause);
    return { success: false, error: "network_error" };
  }
}

export async function listCourierDeliveryTransfers(): Promise<DeliveryTransfer[]> {
  const { data, error } = await supabase.rpc("courier_list_delivery_transfers");
  if (error) throw error;
  return (data ?? []) as DeliveryTransfer[];
}

export async function acceptDeliveryTransfer(transferId: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_accept_delivery_transfer", { p_transfer_id: transferId });
  if (error) return { success: false, error: error.message };
  return { success: data === true };
}

export async function declineDeliveryTransfer(transferId: string, reason: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_decline_delivery_transfer", { p_transfer_id: transferId, p_reason: reason.trim() });
  if (error) return { success: false, error: error.message };
  return { success: data === true };
}

export async function confirmTransferHandover(transferId: string, location?: { latitude?: number | null; longitude?: number | null; accuracyM?: number | null }): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_confirm_transfer_handover", {
    p_transfer_id: transferId,
    p_latitude: location?.latitude ?? null,
    p_longitude: location?.longitude ?? null,
    p_accuracy_m: location?.accuracyM ?? null,
  });
  if (error) return { success: false, error: error.message };
  return { success: data === true };
}

export async function getCourierTransferQr(transferId: string): Promise<{ payload: DeliveryTransferQr | null; error?: string }> {
  const { data, error } = await supabase.rpc("courier_get_transfer_qr", { p_transfer_id: transferId });
  if (error) return { payload: null, error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  return { payload: (row ?? null) as DeliveryTransferQr | null };
}

export async function confirmTransferReceipt(transferId: string, token: string, location?: { latitude?: number | null; longitude?: number | null; accuracyM?: number | null }): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("courier_confirm_transfer_receipt", {
    p_transfer_id: transferId,
    p_token: token,
    p_latitude: location?.latitude ?? null,
    p_longitude: location?.longitude ?? null,
    p_accuracy_m: location?.accuracyM ?? null,
  });
  if (error) return { success: false, error: error.message };
  return { success: data === true };
}

export async function listAdminDeliveryTransfers(): Promise<DeliveryTransfer[]> {
  const { data, error } = await supabase.rpc("admin_list_delivery_transfers");
  if (error) throw error;
  return (data ?? []) as DeliveryTransfer[];
}

export async function decideDeliveryTransfer(transferId: string, approved: boolean, note?: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("admin_decide_delivery_transfer", { p_transfer_id: transferId, p_approved: approved, p_note: note?.trim() || null });
  if (error) return { success: false, error: error.message };
  return { success: data === true };
}

export async function designateDeliveryTransfer(transferId: string, replacementCourierId: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("admin_designate_delivery_transfer", { p_transfer_id: transferId, p_replacement_courier_id: replacementCourierId });
  if (error) return { success: false, error: error.message };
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
  if (!error && data) return data as Delivery;
  if (error) console.warn("getDeliveryByOrder direct read unavailable, using customer RPC:", error.message);
  const fallback = await supabase.rpc("get_customer_delivery_by_order", { p_order_id: orderId });
  if (fallback.error) {
    console.error("getDeliveryByOrder customer RPC:", fallback.error.message);
    return null;
  }
  const row = Array.isArray(fallback.data) ? fallback.data[0] : fallback.data;
  return (row ?? null) as Delivery | null;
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

type RouteDestination = {
  latitude: number;
  longitude: number;
  kind?: "pickup" | "delivery";
  address?: string | null;
};
type RouteInstruction = { instruction: string; distanceMeters: number | null };
type RoutePayload = {
  success?: boolean;
  error?: unknown;
  provider_code?: unknown;
  destination?: { latitude?: unknown; longitude?: unknown; kind?: unknown; address?: unknown };
  distance_meters?: unknown;
  duration_seconds?: unknown;
  geometry?: unknown;
  calculated_at?: unknown;
  courier_accuracy_m?: unknown;
  instructions?: Array<{ instruction?: unknown; distance_meters?: unknown }>;
};

function edgeResponseStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const context = (error as { context?: unknown }).context;
  return context instanceof Response ? context.status : null;
}

function parseRouteDestination(value: RoutePayload["destination"]): RouteDestination | undefined {
  if (typeof value?.latitude !== "number" || !Number.isFinite(value.latitude)
    || typeof value.longitude !== "number" || !Number.isFinite(value.longitude)) return undefined;
  return {
    latitude: value.latitude,
    longitude: value.longitude,
    kind: value.kind === "pickup" ? "pickup" : value.kind === "delivery" ? "delivery" : undefined,
    address: typeof value.address === "string" ? value.address : null,
  };
}

async function routeFailure(error: unknown): Promise<{
  error: string;
  providerCode?: string;
  destination?: RouteDestination;
  accuracyMeters?: number;
}> {
  const context = typeof error === "object" && error !== null
    ? (error as { context?: unknown }).context
    : undefined;
  let payload: RoutePayload = {};
  if (context instanceof Response) {
    try { payload = await context.clone().json() as RoutePayload; } catch { /* map status below */ }
  }
  const status = edgeResponseStatus(error);
  const code = typeof payload.error === "string" ? payload.error
    : status === 401 ? "unauthorized"
    : status === 503 ? "route_service_unavailable"
    : "route_request_failed";
  return {
    error: code,
    providerCode: typeof payload.provider_code === "string" ? payload.provider_code : undefined,
    destination: parseRouteDestination(payload.destination),
    accuracyMeters: typeof payload.courier_accuracy_m === "number" ? payload.courier_accuracy_m : undefined,
  };
}

export async function calculateRemainingDeliveryRoute(deliveryId: string): Promise<{
  success: boolean;
  distanceMeters?: number;
  durationSeconds?: number;
  geometry?: GeoJSON.Geometry;
  calculatedAt?: string;
  destination?: RouteDestination;
  accuracyMeters?: number;
  instructions?: RouteInstruction[];
  providerCode?: string;
  error?: string;
}> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) return { success: false, error: sessionError ? "authentication_service_unavailable" : "unauthorized" };

  const invoke = (token: string) => supabase.functions.invoke("calculate-delivery-remaining-route", {
    body: { delivery_id: deliveryId },
    headers: { Authorization: `Bearer ${token}` },
  });
  let response = await invoke(accessToken);
  if (response.error && edgeResponseStatus(response.error) === 401) {
    const refreshed = await supabase.auth.refreshSession();
    const refreshedToken = refreshed.data.session?.access_token;
    if (refreshedToken && refreshedToken !== accessToken) response = await invoke(refreshedToken);
  }

  const { data, error } = response;
  if (error) {
    console.error("calculateRemainingDeliveryRoute:", error.message);
    return { success: false, ...(await routeFailure(error)) };
  }
  const payload = data as RoutePayload | null;
  if (!payload?.success) {
    return {
      success: false,
      error: typeof payload?.error === "string" ? payload.error : "route_request_failed",
      providerCode: typeof payload?.provider_code === "string" ? payload.provider_code : undefined,
      destination: parseRouteDestination(payload?.destination),
      accuracyMeters: typeof payload?.courier_accuracy_m === "number" ? payload.courier_accuracy_m : undefined,
    };
  }
  return {
    success: true,
    distanceMeters: typeof payload.distance_meters === "number" ? payload.distance_meters : undefined,
    durationSeconds: typeof payload.duration_seconds === "number" ? payload.duration_seconds : undefined,
    geometry: payload.geometry as GeoJSON.Geometry | undefined,
    calculatedAt: typeof payload.calculated_at === "string" ? payload.calculated_at : undefined,
    destination: parseRouteDestination(payload.destination),
    accuracyMeters: typeof payload.courier_accuracy_m === "number" ? payload.courier_accuracy_m : undefined,
    instructions: (payload.instructions ?? []).flatMap((item) => typeof item.instruction === "string" && item.instruction.length > 0
      ? [{ instruction: item.instruction, distanceMeters: typeof item.distance_meters === "number" ? item.distance_meters : null }]
      : []),
    providerCode: typeof payload.provider_code === "string" ? payload.provider_code : undefined,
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

export async function listAdminDispatchProposals(limit = 200, offset = 0): Promise<AdminDispatchProposal[]> {
  const { data, error } = await supabase.rpc("admin_list_dispatch_proposals", {
    p_limit: limit,
    p_offset: offset,
  });
  if (error) {
    console.error("listAdminDispatchProposals:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as AdminDispatchProposal[];
}

export async function getAdminDispatchOfferSeconds(): Promise<number> {
  const { data, error } = await supabase.rpc("admin_get_dispatch_offer_seconds");
  if (error) {
    console.error("getAdminDispatchOfferSeconds:", error.message);
    throw new Error(error.message);
  }
  return Number(data) || 180;
}

export async function setAdminDispatchOfferSeconds(seconds: number): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("admin_set_dispatch_offer_seconds", { p_seconds: seconds });
  if (error) {
    console.error("setAdminDispatchOfferSeconds:", error.message);
    return { success: false, error: error.message };
  }
  return Number(data) === seconds ? { success: true } : { success: false, error: "dispatch_duration_not_saved" };
}
