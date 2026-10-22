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

function validCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function isPlaceholder(latitude: number, longitude: number) {
  return latitude === 0 && longitude === 0;
}

function isFresh(timestamp: string | null | undefined, maxAgeSeconds = 120) {
  if (!timestamp) return false;
  const age = Date.now() - Date.parse(timestamp);
  return Number.isFinite(age) && age >= 0 && age <= maxAgeSeconds * 1000;
}

/** The Supabase Edge Gateway has already verified this JWT (verify_jwt=true). */
function getVerifiedSubject(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = parts[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(parts[1].length / 4) * 4, "=");
    const claims = JSON.parse(atob(payload)) as { sub?: unknown };
    return typeof claims.sub === "string" && claims.sub.length > 0 ? claims.sub : null;
  } catch {
    return null;
  }
}

async function recordIncident(service: ReturnType<typeof createClient>, deliveryId: string, code: string, details: Record<string, unknown> = {}) {
  await service.from("delivery_incidents").upsert({
    delivery_id: deliveryId,
    code,
    severity: "blocking",
    status: "open",
    details,
  }, { onConflict: "delivery_id,code,status" });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  const authenticatedUserId = getVerifiedSubject(token);
  if (!authenticatedUserId) return json({ error: "unauthorized" }, 401);

  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "routing_not_configured" }, 503);

  let body: { delivery_id?: unknown };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!isUuid(body.delivery_id)) return json({ error: "delivery_id_required" }, 400);

  const { data: delivery, error: deliveryError } = await service
    .from("deliveries")
    .select("id, delivery_request_id, courier_id, status, orders(customer_id, delivery_latitude, delivery_longitude)")
    .eq("id", body.delivery_id)
    .maybeSingle();
  if (deliveryError) return json({ error: "delivery_lookup_failed" }, 500);
  if (!delivery) return json({ error: "delivery_not_found" }, 404);

  const order = Array.isArray(delivery.orders) ? delivery.orders[0] : delivery.orders;
  const { data: deliveryRequest, error: requestError } = delivery.delivery_request_id
    ? await service.from("delivery_requests").select("id, customer_id, delivery_latitude, delivery_longitude").eq("id", delivery.delivery_request_id).maybeSingle()
    : { data: null, error: null };
  if (requestError) return json({ error: "delivery_request_lookup_failed" }, 500);
  const { data: profile } = await service.from("profiles").select("roles, is_active").eq("id", authenticatedUserId).maybeSingle();
  const roles = Array.isArray(profile?.roles) ? profile.roles : [];
  const isAdmin = profile?.is_active === true && roles.includes("admin");
  const isCustomer = order?.customer_id === authenticatedUserId || deliveryRequest?.customer_id === authenticatedUserId;
  if (!isAdmin && !isCustomer && delivery.courier_id !== authenticatedUserId) return json({ error: "delivery_not_accessible" }, 403);
  if (!delivery.courier_id || !["accepted", "picked_up", "in_progress"].includes(String(delivery.status))) return json({ error: "delivery_not_in_progress" }, 409);

  const { data: presence, error: presenceError } = await service
    .from("courier_presence")
    .select("courier_id, latitude, longitude, accuracy_m, last_seen_at, is_online")
    .eq("courier_id", delivery.courier_id)
    .maybeSingle();
  if (presenceError) return json({ error: "courier_position_lookup_failed" }, 500);

  const latitude = presence?.latitude;
  const longitude = presence?.longitude;
  if (!presence?.is_online || !validCoordinate(latitude, -90, 90) || !validCoordinate(longitude, -180, 180) || isPlaceholder(latitude, longitude)) {
    await recordIncident(service, delivery.id, "courier_position_invalid");
    await service.from("deliveries").update({ remaining_route_status: "unavailable" }).eq("id", delivery.id);
    return json({ error: "courier_position_invalid" }, 422);
  }
  if (!validCoordinate(presence.accuracy_m, 0, 1000)) {
    await recordIncident(service, delivery.id, "courier_position_invalid", { reason: "accuracy" });
    await service.from("deliveries").update({ remaining_route_status: "unavailable" }).eq("id", delivery.id);
    return json({ error: "courier_position_accuracy_invalid" }, 422);
  }
  if (!isFresh(presence.last_seen_at)) {
    await recordIncident(service, delivery.id, "courier_position_stale", { last_seen_at: presence.last_seen_at ?? null });
    await service.from("deliveries").update({ remaining_route_status: "stale" }).eq("id", delivery.id);
    return json({ error: "courier_position_stale", last_seen_at: presence.last_seen_at ?? null }, 409);
  }

  const destinationLatitude = deliveryRequest?.delivery_latitude ?? order?.delivery_latitude;
  const destinationLongitude = deliveryRequest?.delivery_longitude ?? order?.delivery_longitude;
  if (!validCoordinate(destinationLatitude, -90, 90) || !validCoordinate(destinationLongitude, -180, 180) || isPlaceholder(destinationLatitude, destinationLongitude)) {
    await recordIncident(service, delivery.id, "missing_destination_coordinates");
    await service.from("deliveries").update({ remaining_route_status: "unavailable" }).eq("id", delivery.id);
    return json({ error: "destination_coordinates_invalid" }, 422);
  }

  const coordinates = `${longitude},${latitude};${destinationLongitude},${destinationLatitude}`;
  const routeUrl = `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?overview=full&geometries=geojson&steps=false&access_token=${encodeURIComponent(mapboxToken)}`;
  let providerResponse: Response;
  try {
    providerResponse = await fetch(routeUrl, { headers: { Accept: "application/json" } });
  } catch {
    await recordIncident(service, delivery.id, "route_provider_unavailable");
    await service.from("deliveries").update({ remaining_route_status: "unavailable" }).eq("id", delivery.id);
    return json({ error: "routing_provider_unreachable" }, 502);
  }

  let providerBody: {
    code?: unknown;
    routes?: Array<{ distance?: unknown; duration?: unknown; geometry?: unknown }>;
  } = {};
  try { providerBody = await providerResponse.json(); } catch { /* handled below */ }
  const route = providerBody.routes?.[0];
  const distanceMeters = typeof route?.distance === "number" && Number.isFinite(route.distance) ? Math.round(route.distance) : null;
  const durationSeconds = typeof route?.duration === "number" && Number.isFinite(route.duration) ? Math.round(route.duration) : null;
  const geometry = route?.geometry && typeof route.geometry === "object" ? route.geometry : null;
  if (!providerResponse.ok || providerBody.code !== "Ok" || distanceMeters === null || durationSeconds === null || !geometry) {
    await recordIncident(service, delivery.id, "route_provider_unavailable", { provider_code: providerBody.code ?? null });
    await service.from("deliveries").update({ remaining_route_status: "unavailable" }).eq("id", delivery.id);
    return json({ error: "route_not_found", provider_code: providerBody.code ?? null }, 422);
  }

  const calculatedAt = new Date().toISOString();
  const { error: updateError } = await service
    .from("deliveries")
    .update({
      remaining_route_distance_m: distanceMeters,
      remaining_route_duration_seconds: durationSeconds,
      remaining_route_geometry: geometry,
      remaining_route_calculated_at: calculatedAt,
      remaining_route_status: "calculated",
    })
    .eq("id", delivery.id);
  if (updateError) return json({ error: "remaining_route_persist_failed" }, 500);

  return json({
    success: true,
    delivery_id: delivery.id,
    provider: "mapbox",
    distance_meters: distanceMeters,
    duration_seconds: durationSeconds,
    geometry,
    calculated_at: calculatedAt,
    position_last_seen_at: presence.last_seen_at,
  });
});
