import { serviceClient } from "../_shared/supabaseAdmin.ts";

const supabase = serviceClient();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function extractOrderId(payload: Record<string, unknown>): string | null {
  const record = payload.record;
  if (!record || typeof record !== "object") return null;
  const orderId = (record as Record<string, unknown>).order_id;
  return isUuid(orderId) ? orderId : null;
}

function isReadyTransition(payload: Record<string, unknown>): boolean {
  const record = payload.record;
  const oldRecord = payload.old_record;
  if (!record || typeof record !== "object") return false;
  if (!oldRecord || typeof oldRecord !== "object") return false;

  const newStatus = (record as Record<string, unknown>).status;
  const oldStatus = (oldRecord as Record<string, unknown>).status;
  return newStatus === "ready" && oldStatus !== "ready";
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value = await request.json();
    return value && typeof value === "object" ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const webhookSecret = Deno.env.get("automatic_order_fulfillment");
  const suppliedApiKey = request.headers.get("apikey");
  if (!webhookSecret || !suppliedApiKey || suppliedApiKey !== webhookSecret) {
    return json({ error: "unauthorized_webhook" }, 401);
  }

  const payload = await readJson(request);
  if (!payload) {
    return json({ error: "invalid_json" }, 400);
  }

  if (payload.schema !== "public" || payload.table !== "shop_preparations") {
    return json({ outcome: "ignored", reason: "unexpected_source" });
  }

  if (payload.type !== "UPDATE" || !isReadyTransition(payload)) {
    return json({ outcome: "ignored", reason: "not_ready_transition" });
  }

  const orderId = extractOrderId(payload);
  if (!orderId) {
    return json({ error: "missing_order_id" }, 400);
  }

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("id")
    .eq("id", orderId)
    .maybeSingle();

  if (orderError) {
    console.error("order_read_failed", orderError);
    return json({ error: "order_read_failed" }, 500);
  }
  if (!order) {
    return json({ outcome: "ignored", reason: "order_not_found" });
  }

  const { data: orderItems, error: itemsError } = await supabase
    .from("order_items")
    .select("shop_id")
    .eq("order_id", orderId);

  if (itemsError) {
    console.error("order_items_read_failed", itemsError);
    return json({ error: "order_items_read_failed" }, 500);
  }

  const requiredShopIds = [...new Set(
    (orderItems ?? []).map((item) => item.shop_id).filter(isUuid),
  )];

  if (requiredShopIds.length === 0) {
    return json({ outcome: "ignored", reason: "no_required_shops" });
  }

  const { data: preparations, error: preparationsError } = await supabase
    .from("shop_preparations")
    .select("shop_id,status")
    .eq("order_id", orderId);

  if (preparationsError) {
    console.error("preparations_read_failed", preparationsError);
    return json({ error: "preparations_read_failed" }, 500);
  }

  const preparationsByShop = new Map<string, Array<{ status: string }>>();
  for (const preparation of preparations ?? []) {
    if (!isUuid(preparation.shop_id)) continue;
    const existing = preparationsByShop.get(preparation.shop_id) ?? [];
    existing.push({ status: preparation.status });
    preparationsByShop.set(preparation.shop_id, existing);
  }

  const allRequiredReady = requiredShopIds.every((shopId) => {
    const shopPreparations = preparationsByShop.get(shopId);
    return Boolean(
      shopPreparations?.length &&
        shopPreparations.every((preparation) => preparation.status === "ready"),
    );
  });

  if (!allRequiredReady) {
    return json({
      outcome: "no_op",
      reason: "required_preparations_not_ready",
      order_id: orderId,
    });
  }

  const { data: packageId, error: packageError } = await supabase.rpc(
    "consolidate_order_package",
    { p_order_id: orderId },
  );

  if (packageError) {
    console.error("consolidation_failed", packageError);
    return json({ error: "consolidation_failed" }, 500);
  }
  if (!isUuid(packageId)) {
    console.error("consolidation_invalid_package_id", packageId);
    return json({ error: "invalid_package_id" }, 500);
  }

  const { data: deliveryId, error: deliveryError } = await supabase.rpc(
    "create_delivery_for_package",
    { p_package_id: packageId },
  );

  if (deliveryError) {
    console.error("delivery_creation_failed", deliveryError);
    return json({ error: "delivery_creation_failed", package_id: packageId }, 500);
  }
  if (!isUuid(deliveryId)) {
    console.error("delivery_invalid_id", deliveryId);
    return json({ error: "invalid_delivery_id", package_id: packageId }, 500);
  }

  const { data: administrators, error: administratorsError } = await supabase
    .from("profiles")
    .select("id")
    .contains("roles", ["admin"])
    .eq("is_active", true);

  if (administratorsError) {
    console.error("admin_recipients_read_failed", administratorsError);
    return json({
      outcome: "delivery_created",
      order_id: orderId,
      package_id: packageId,
      delivery_id: deliveryId,
      admin_notification: "failed",
    });
  }

  let notificationFailures = 0;
  for (const administrator of administrators ?? []) {
    if (!isUuid(administrator.id)) continue;

    const { error: notificationError } = await supabase.rpc(
      "create_notification",
      {
        target_user: administrator.id,
        notif_title: "Nouvelle livraison",
        notif_message: "Une nouvelle livraison a été créée.",
        notif_type: "delivery",
        ref_type: "delivery",
        ref_id: deliveryId,
      },
    );

    if (notificationError) {
      notificationFailures += 1;
      console.error("admin_notification_failed", {
        administrator_id: administrator.id,
        delivery_id: deliveryId,
        error: notificationError,
      });
    }
  }

  return json({
    outcome: "delivery_created",
    order_id: orderId,
    package_id: packageId,
    delivery_id: deliveryId,
    admin_notification: administrators?.length === 0
      ? "no_recipients"
      : notificationFailures === 0
      ? "sent"
      : "partial_failure",
    admin_notification_failures: notificationFailures,
  });
});