import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  },
});

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function coordinate(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isPlaceholderCoordinate(latitude: number, longitude: number): boolean {
  return latitude === 0 && longitude === 0;
}

async function getUser(request: Request, supabase: ReturnType<typeof createClient>) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data } = await supabase.auth.getUser(token);
  return data.user ?? null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const serviceClient = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const user = await getUser(request, serviceClient);
  if (!user) return json({ error: "unauthorized" }, 401);

  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "routing_not_configured" }, 503);

  let body: { delivery_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!isUuid(body.delivery_id)) return json({ error: "delivery_id_required" }, 400);

  const { data: delivery, error: deliveryError } = await serviceClient
    .from("deliveries")
    .select("id, order_id, courier_id, pickup_latitude, pickup_longitude, status, orders!inner(customer_id, delivery_latitude, delivery_longitude)")
    .eq("id", body.delivery_id)
    .maybeSingle();
  if (deliveryError) return json({ error: "delivery_lookup_failed" }, 500);
  if (!delivery) return json({ error: "delivery_not_found" }, 404);

  const order = Array.isArray(delivery.orders) ? delivery.orders[0] : delivery.orders;
  const isOwner = order?.customer_id === user.id;
  const { data: profile } = await serviceClient.from("profiles").select("roles, is_active").eq("id", user.id).maybeSingle();
  const roles = Array.isArray(profile?.roles) ? profile.roles : [];
  const isAdmin = profile?.is_active === true && roles.includes("admin");
  if (!isOwner && !isAdmin && delivery.courier_id !== user.id) return json({ error: "delivery_not_accessible" }, 403);

  const originLat = coordinate(delivery.pickup_latitude);
  const originLng = coordinate(delivery.pickup_longitude);
  const destinationLat = coordinate(order?.delivery_latitude);
  const destinationLng = coordinate(order?.delivery_longitude);
  if (originLat === null || originLng === null || destinationLat === null || destinationLng === null) {
    return json({ error: "route_coordinates_missing" }, 422);
  }
  if (isPlaceholderCoordinate(originLat, originLng) || isPlaceholderCoordinate(destinationLat, destinationLng)) {
    await serviceClient.from("deliveries").update({ route_status: "unavailable", route_provider: "mapbox" }).eq("id", delivery.id);
    return json({ error: "route_coordinates_invalid" }, 422);
  }

  const coordinates = `${originLng},${originLat};${destinationLng},${destinationLat}`;
  const routeUrl = `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?overview=false&steps=false&access_token=${encodeURIComponent(mapboxToken)}`;
  let providerResponse: Response;
  try {
    providerResponse = await fetch(routeUrl, { headers: { Accept: "application/json" } });
  } catch {
    await serviceClient.from("deliveries").update({ route_status: "unavailable" }).eq("id", delivery.id);
    return json({ error: "routing_provider_unreachable" }, 502);
  }

  let providerBody: { code?: unknown; routes?: Array<{ distance?: unknown; duration?: unknown }> } = {};
  try { providerBody = await providerResponse.json(); } catch { /* handled below */ }
  const route = providerBody.routes?.[0];
  const distanceMeters = typeof route?.distance === "number" ? route.distance : null;
  const durationSeconds = typeof route?.duration === "number" ? Math.round(route.duration) : null;
  if (!providerResponse.ok || providerBody.code !== "Ok" || distanceMeters === null || durationSeconds === null) {
    await serviceClient.from("deliveries").update({ route_status: "unavailable", route_provider: "mapbox" }).eq("id", delivery.id);
    return json({ error: "route_not_found", provider_code: providerBody.code ?? null }, 422);
  }

  const routeDistanceKm = Math.round((distanceMeters / 1000) * 1000) / 1000;
  const calculatedAt = new Date().toISOString();
  const { error: updateError } = await serviceClient
    .from("deliveries")
    .update({
      route_distance_km: routeDistanceKm,
      route_duration_seconds: durationSeconds,
      route_provider: "mapbox",
      route_calculated_at: calculatedAt,
      route_status: "calculated",
    })
    .eq("id", delivery.id);
  if (updateError) return json({ error: "route_persist_failed" }, 500);

  return json({
    success: true,
    delivery_id: delivery.id,
    provider: "mapbox",
    distance_km: routeDistanceKm,
    duration_seconds: durationSeconds,
    calculated_at: calculatedAt,
  });
});
