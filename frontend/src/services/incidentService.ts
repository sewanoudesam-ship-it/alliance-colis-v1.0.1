import { supabase } from "../lib/supabase";
import type { DeliveryIncident } from "../types";

export async function listDeliveryIncidents(status: DeliveryIncident["status"] = "open"): Promise<DeliveryIncident[]> {
  const { data, error } = await supabase
    .from("delivery_incidents")
    .select("id, delivery_id, code, severity, status, details, created_at, resolved_at, resolved_by, resolution_note, deliveries!inner(order_id, status, delivery_address, delivery_mode)")
    .eq("status", status)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    console.error("listDeliveryIncidents:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []).map((row) => ({
    ...row,
    deliveries: Array.isArray(row.deliveries) ? row.deliveries[0] ?? null : row.deliveries,
  })) as unknown as DeliveryIncident[];
}

export async function resolveDeliveryIncident(
  incidentId: string,
  status: "resolved" | "ignored_with_reason",
  resolutionNote?: string,
): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("admin_update_delivery_incident", {
    p_incident_id: incidentId,
    p_status: status,
    p_resolution_note: resolutionNote?.trim() || null,
  });
  if (error) {
    console.error("resolveDeliveryIncident:", error.message);
    return { success: false, error: error.message };
  }
  return { success: data === true };
}
