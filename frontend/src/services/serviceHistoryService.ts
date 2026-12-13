import { supabase } from "../lib/supabase";
import type { AdminDeliveryRequest, CustomerServiceHistoryItem, DeliveryRequest } from "../types";

export async function listCustomerServiceHistory(): Promise<CustomerServiceHistoryItem[] | null> {
  const { data, error } = await supabase.rpc("list_customer_service_history", {
    p_limit: 200,
    p_offset: 0,
  });
  if (error) {
    console.error("listCustomerServiceHistory:", error.message);
    return null;
  }
  return (data ?? []).map((item: CustomerServiceHistoryItem) => ({
    ...item,
    amount: Number(item.amount ?? 0),
  }));
}

export async function getCustomerDeliveryRequest(requestId: string): Promise<DeliveryRequest | null> {
  const { data, error } = await supabase
    .from("delivery_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();
  if (error) {
    console.error("getCustomerDeliveryRequest:", error.message);
    return null;
  }
  return data as DeliveryRequest | null;
}

export async function getDeliveryByRequest(requestId: string) {
  const { data, error } = await supabase
    .from("deliveries")
    .select("*")
    .eq("delivery_request_id", requestId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!error && data) return data;
  if (error) console.warn("getDeliveryByRequest direct read unavailable, using customer RPC:", error.message);
  const fallback = await supabase.rpc("get_customer_delivery_by_request", { p_request_id: requestId });
  if (fallback.error) {
    console.error("getDeliveryByRequest customer RPC:", fallback.error.message);
    return null;
  }
  const row = Array.isArray(fallback.data) ? fallback.data[0] : fallback.data;
  return row ?? null;
}

export async function listAdminDeliveryRequests(): Promise<AdminDeliveryRequest[]> {
  const { data, error } = await supabase.rpc("admin_delivery_request_queue", {
    p_limit: 200,
    p_offset: 0,
  });
  if (error) {
    console.error("listAdminDeliveryRequests:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []).map((item: AdminDeliveryRequest) => ({
    ...item,
    amount: Number(item.amount ?? 0),
    route_distance_km: item.route_distance_km == null ? null : Number(item.route_distance_km),
    route_duration_seconds: item.route_duration_seconds == null ? null : Number(item.route_duration_seconds),
  }));
}
