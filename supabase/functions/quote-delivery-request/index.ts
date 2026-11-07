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

function validSource(value: unknown): value is "gps" | "manual_confirmation" | "geocoded_address" {
  return value === "gps" || value === "manual_confirmation" || value === "geocoded_address";
}

function safeGeocode(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const confidence = input.match_confidence;
  if (confidence !== undefined && confidence !== "high" && confidence !== "medium" && confidence !== "low") return null;
  return {
    provider: typeof input.provider === "string" ? input.provider.slice(0, 40) : null,
    result_id: typeof input.result_id === "string" ? input.result_id.slice(0, 240) : null,
    feature_type: typeof input.feature_type === "string" ? input.feature_type.slice(0, 80) : null,
    relevance: typeof input.relevance === "number" && Number.isFinite(input.relevance) ? input.relevance : null,
    query: typeof input.query === "string" ? input.query.trim().slice(0, 180) : null,
    match_confidence: confidence ?? null,
    match_reason: typeof input.match_reason === "string" ? input.match_reason.slice(0, 240) : null,
  };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: auth } = await service.auth.getUser(token);
  if (!auth.user) return json({ error: "unauthorized" }, 401);

  const { data: profile } = await service.from("profiles").select("roles, is_active").eq("id", auth.user.id).maybeSingle();
  const roles = Array.isArray(profile?.roles) ? profile.roles : [];
  const isAdmin = profile?.is_active === true && roles.includes("admin");

  let body: { delivery_request_id?: unknown; pickup_location_source?: unknown; pickup_accuracy_m?: unknown; pickup_geocode?: unknown; delivery_location_source?: unknown; delivery_accuracy_m?: unknown; delivery_geocode?: unknown };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  if (!isUuid(body.delivery_request_id)) return json({ error: "delivery_request_id_required" }, 400);

  const { data: deliveryRequest, error: requestError } = await service
    .from("delivery_requests")
    .select("id, customer_id, delivery_mode, pickup_latitude, pickup_longitude, delivery_latitude, delivery_longitude, status")
    .eq("id", body.delivery_request_id)
    .maybeSingle();
  if (requestError) return json({ error: "delivery_request_lookup_failed" }, 500);
  if (!deliveryRequest) return json({ error: "delivery_request_not_found" }, 404);
  if (!isAdmin && deliveryRequest.customer_id !== auth.user.id) return json({ error: "delivery_request_not_accessible" }, 403);
  if (!['L2', 'L3'].includes(deliveryRequest.delivery_mode)) return json({ error: "invalid_delivery_mode" }, 422);
  if (!["draft", "quoted"].includes(deliveryRequest.status)) return json({ error: "delivery_request_not_quoteable" }, 409);

  const pickupSource = body.pickup_location_source ?? "manual_confirmation";
  const deliverySource = body.delivery_location_source ?? "manual_confirmation";
  const pickupAccuracy = body.pickup_accuracy_m === null || body.pickup_accuracy_m === undefined ? null : Number(body.pickup_accuracy_m);
  const deliveryAccuracy = body.delivery_accuracy_m === null || body.delivery_accuracy_m === undefined ? null : Number(body.delivery_accuracy_m);
  const pickupGeocode = safeGeocode(body.pickup_geocode);
  const deliveryGeocode = safeGeocode(body.delivery_geocode);
  if (!validSource(pickupSource) || !validSource(deliverySource)) return json({ error: "invalid_delivery_location_source" }, 422);
  if ((pickupAccuracy !== null && (!Number.isFinite(pickupAccuracy) || pickupAccuracy < 0 || pickupAccuracy > 10000)) || (deliveryAccuracy !== null && (!Number.isFinite(deliveryAccuracy) || deliveryAccuracy < 0 || deliveryAccuracy > 10000))) return json({ error: "invalid_delivery_accuracy" }, 422);
  if ((pickupSource === "gps" && (pickupAccuracy === null || pickupAccuracy > 1000)) || (deliverySource === "gps" && (deliveryAccuracy === null || deliveryAccuracy > 1000))) return json({ error: "delivery_gps_accuracy_insufficient" }, 422);
  if ((pickupSource === "geocoded_address" && pickupGeocode && ["low", "medium"].includes(String(pickupGeocode.match_confidence))) || (deliverySource === "geocoded_address" && deliveryGeocode && ["low", "medium"].includes(String(deliveryGeocode.match_confidence)))) return json({ error: "delivery_location_manual_confirmation_required" }, 422);

  const originLat = Number(deliveryRequest.pickup_latitude);
  const originLng = Number(deliveryRequest.pickup_longitude);
  const destinationLat = Number(deliveryRequest.delivery_latitude);
  const destinationLng = Number(deliveryRequest.delivery_longitude);
  if (!validCoordinate(originLat, -90, 90) || !validCoordinate(originLng, -180, 180) || !validCoordinate(destinationLat, -90, 90) || !validCoordinate(destinationLng, -180, 180) || (originLat === 0 && originLng === 0) || (destinationLat === 0 && destinationLng === 0)) {
    return json({ error: "invalid_delivery_request_coordinates" }, 422);
  }

  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "routing_not_configured" }, 503);
  const coordinates = `${originLng},${originLat};${destinationLng},${destinationLat}`;
  const routeUrl = `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?overview=full&geometries=geojson&steps=false&access_token=${encodeURIComponent(mapboxToken)}`;
  let providerResponse: Response;
  try { providerResponse = await fetch(routeUrl, { headers: { Accept: "application/json" } }); } catch { return json({ error: "routing_provider_unreachable" }, 502); }
  let provider: { code?: unknown; routes?: Array<{ distance?: unknown; duration?: unknown; geometry?: unknown }> } = {};
  try { provider = await providerResponse.json(); } catch { /* handled below */ }
  const route = provider.routes?.[0];
  const meters = typeof route?.distance === "number" && Number.isFinite(route.distance) ? route.distance : null;
  const seconds = typeof route?.duration === "number" && Number.isFinite(route.duration) ? Math.round(route.duration) : null;
  const geometry = route?.geometry && typeof route.geometry === "object" ? route.geometry : null;
  if (!providerResponse.ok || provider.code !== "Ok" || meters === null || seconds === null || !geometry) return json({ error: "route_not_found", provider_code: provider.code ?? null }, 422);

  const distanceKm = Math.round((meters / 1000) * 1000) / 1000;
  const { data: calculatedFee, error: feeError } = await service.rpc("calculate_delivery_fee", { distance: distanceKm });
  const fee = Number(calculatedFee);
  if (feeError || !Number.isFinite(fee) || fee < 0) return json({ error: "delivery_fee_calculation_failed" }, 503);

  const quotedAt = new Date().toISOString();
  const { error: updateError } = await service.from("delivery_requests").update({
    pickup_location_source: pickupSource,
    pickup_accuracy_m: pickupAccuracy,
    pickup_geocode_metadata: pickupGeocode,
    delivery_location_source: deliverySource,
    delivery_accuracy_m: deliveryAccuracy,
    delivery_geocode_metadata: deliveryGeocode,
    route_distance_km: distanceKm,
    route_duration_seconds: seconds,
    route_geometry: geometry,
    route_provider: "mapbox",
    route_calculated_at: quotedAt,
    delivery_fee: fee,
    quoted_at: quotedAt,
    status: "quoted",
    updated_at: quotedAt,
  }).eq("id", deliveryRequest.id).in("status", ["draft", "quoted"]);
  if (updateError) return json({ error: "delivery_request_quote_persist_failed" }, 500);

  return json({ success: true, delivery_request_id: deliveryRequest.id, delivery_mode: deliveryRequest.delivery_mode, provider: "mapbox", distance_km: distanceKm, duration_seconds: seconds, delivery_fee: fee, quoted_at: quotedAt, geometry });
});
