import { serviceClient } from "../_shared/supabaseAdmin.ts";

const supabase = serviceClient();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isReadyTransition(payload: Record<string, unknown>): boolean {
  const record = payload.record;
  const oldRecord = payload.old_record;
  if (!record || typeof record !== "object" || !oldRecord || typeof oldRecord !== "object") return false;
  const newStatus = (record as Record<string, unknown>).status;
  const oldStatus = (oldRecord as Record<string, unknown>).status;
  return newStatus === "ready" && oldStatus !== "ready";
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok");
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const expectedToken = Deno.env.get("ALLIANCE_FULFILLMENT_TRIGGER_TOKEN")?.trim();
  const suppliedToken = request.headers.get("x-trigger-token")?.trim() ?? "";
  if (!expectedToken || !suppliedToken || suppliedToken !== expectedToken) return json({ error: "unauthorized_webhook" }, 401);

  let payload: Record<string, unknown>;
  try {
    const value = await request.json();
    if (!value || typeof value !== "object") return json({ error: "invalid_json" }, 400);
    payload = value as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  if (payload.schema !== "public" || payload.table !== "shop_preparations") return json({ outcome: "ignored", reason: "unexpected_source" });
  if (payload.type !== "UPDATE" || !isReadyTransition(payload)) return json({ outcome: "ignored", reason: "not_ready_transition" });

  const record = payload.record as Record<string, unknown>;
  const orderId = record.order_id;
  if (!isUuid(orderId)) return json({ error: "missing_order_id" }, 400);

  const { data: order, error: orderError } = await supabase.from("orders").select("id").eq("id", orderId).maybeSingle();
  if (orderError) return json({ error: "order_read_failed" }, 500);
  if (!order) return json({ outcome: "ignored", reason: "order_not_found" });

  const { data: orderItems, error: itemsError } = await supabase.from("order_items").select("shop_id").eq("order_id", orderId);
  if (itemsError) return json({ error: "order_items_read_failed" }, 500);
  const requiredShopIds = [...new Set((orderItems ?? []).map((item) => item.shop_id).filter(isUuid))];
  if (requiredShopIds.length === 0) return json({ outcome: "ignored", reason: "no_required_shops" });

  const { data: preparations, error: preparationsError } = await supabase.from("shop_preparations").select("shop_id,status").eq("order_id", orderId);
  if (preparationsError) return json({ error: "preparations_read_failed" }, 500);
  const allRequiredReady = requiredShopIds.every((shopId) => {
    const shopPreparations = (preparations ?? []).filter((preparation) => preparation.shop_id === shopId);
    return shopPreparations.length > 0 && shopPreparations.every((preparation) => preparation.status === "ready");
  });
  if (!allRequiredReady) return json({ outcome: "no_op", reason: "required_preparations_not_ready", order_id: orderId });

  const { data: packageId, error: packageError } = await supabase.rpc("consolidate_order_package", { p_order_id: orderId });
  if (packageError) return json({ error: "consolidation_failed" }, 500);
  if (!isUuid(packageId)) return json({ error: "invalid_package_id" }, 500);

  const { data: deliveryId, error: deliveryError } = await supabase.rpc("create_delivery_for_package", { p_package_id: packageId });
  if (deliveryError) return json({ error: "delivery_creation_failed", package_id: packageId }, 500);
  if (!isUuid(deliveryId)) return json({ error: "invalid_delivery_id", package_id: packageId }, 500);

  const { error: orderStatusError } = await supabase
    .from("orders")
    .update({ status: "in_delivery", updated_at: new Date().toISOString() })
    .eq("id", orderId)
    .in("status", ["paid", "preparing"]);
  if (orderStatusError) {
    return json({ error: "order_status_update_failed", order_id: orderId, package_id: packageId, delivery_id: deliveryId }, 500);
  }

  const { data: administrators, error: administratorsError } = await supabase.from("profiles").select("id").contains("roles", ["admin"]).eq("is_active", true);
  if (administratorsError) return json({ outcome: "delivery_created", order_id: orderId, package_id: packageId, delivery_id: deliveryId, admin_notification: "failed" });

  let notificationFailures = 0;
  for (const administrator of administrators ?? []) {
    if (!isUuid(administrator.id)) continue;
    const { error: notificationError } = await supabase.rpc("create_notification", {
      target_user: administrator.id,
      notif_title: "Nouvelle livraison",
      notif_message: "Une nouvelle livraison a été créée.",
      notif_type: "delivery",
      ref_type: "delivery",
      ref_id: deliveryId,
    });
    if (notificationError) notificationFailures += 1;
  }

  return json({
    outcome: "delivery_created",
    order_id: orderId,
    package_id: packageId,
    delivery_id: deliveryId,
    admin_notification: administrators?.length === 0 ? "no_recipients" : notificationFailures === 0 ? "sent" : "partial_failure",
    admin_notification_failures: notificationFailures,
  });
});
