import { supabase } from "../lib/supabase";

export type OrderShareLink = {
  share_link_id: string;
  order_id: string | null;
  delivery_request_id?: string | null;
  recipient_email: string | null;
  recipient_user_id: string | null;
  email_verified: boolean;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  active: boolean;
  access_attempts: number;
  last_access_at: string | null;
};

export type SharedOrderTracking = {
  share_link_id: string;
  order_reference: string;
  order_status: string;
  payment_status: string | null;
  order_created_at: string;
  items: Array<{ name: string; quantity: number }>;
  delivery_mode?: "L1" | "L2" | "L3" | null;
  delivery_status: string | null;
  delivery_address: string | null;
  courier_name: string | null;
  courier_phone: string | null;
  courier_avatar_url: string | null;
  route_distance_km: number | null;
  remaining_route_distance_m: number | null;
  remaining_route_duration_seconds: number | null;
  route_geometry: GeoJSON.Geometry | null;
  remaining_route_geometry: GeoJSON.Geometry | null;
  courier_lat: number | null;
  courier_lng: number | null;
  courier_accuracy_m: number | null;
  courier_last_seen_at: string | null;
  updated_at: string;
};

export type AdminOrderShare = {
  share_link_id: string;
  order_id: string;
  order_reference: string;
  owner_id: string;
  owner_name: string | null;
  recipient_email: string | null;
  recipient_user_id: string | null;
  recipient_email_verified: boolean;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  revoke_reason: string | null;
  access_attempts: number;
  last_access_at: string | null;
  recent_events: Array<{ event: string; at: string; user_id: string | null }>;
};

type RpcResult<T> = { ok?: boolean; code?: string; [key: string]: unknown } & T;

async function invoke<T>(name: string, args: Record<string, unknown>): Promise<RpcResult<T>> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as RpcResult<T>;
}

export async function createOrderShare(orderId: string) {
  return invoke<{ share_link_id?: string; token?: string; expires_at?: string }>("create_order_share_link", {
    p_order_id: orderId,
    p_recipient_email: null,
  });
}

export async function listMyOrderShares(orderId: string) {
  return invoke<{ shares?: OrderShareLink[] }>("list_my_order_share_links", { p_order_id: orderId });
}

export async function createDeliveryRequestShare(deliveryRequestId: string) {
  return invoke<{ share_link_id?: string; token?: string; expires_at?: string }>("create_delivery_request_share_link", {
    p_delivery_request_id: deliveryRequestId,
  });
}

export async function listMyDeliveryRequestShares(deliveryRequestId: string) {
  return invoke<{ shares?: OrderShareLink[] }>("list_my_delivery_request_share_links", {
    p_delivery_request_id: deliveryRequestId,
  });
}

export async function revokeOrderShare(shareLinkId: string, reason?: string) {
  return invoke<Record<string, never>>("revoke_order_share_link", {
    p_share_link_id: shareLinkId,
    p_reason: reason ?? "Révoqué par le propriétaire",
  });
}

export async function claimOrderShare(token: string) {
  return invoke<{ share_link_id?: string }>("claim_order_share_link", { p_token: token });
}

export async function getOrderShareTracking(token: string) {
  return invoke<{ tracking?: SharedOrderTracking }>("get_order_share_tracking", { p_token: token });
}

export async function listAdminOrderShares(limit = 200, offset = 0) {
  return invoke<{ shares?: AdminOrderShare[] }>("admin_list_order_share_links", {
    p_limit: limit,
    p_offset: offset,
  });
}

export async function adminRevokeOrderShare(shareLinkId: string, reason: string) {
  return invoke<Record<string, never>>("admin_revoke_order_share_link", {
    p_share_link_id: shareLinkId,
    p_reason: reason,
  });
}
