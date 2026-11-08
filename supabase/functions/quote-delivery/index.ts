import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" },
});
function validCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(bLat - aLat);
  const dLng = radians(bLng - aLng);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: auth } = await service.auth.getUser(token);
  if (!auth.user) return json({ error: "unauthorized" }, 401);
  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "routing_not_configured" }, 503);
  let body: { delivery_latitude?: unknown; delivery_longitude?: unknown };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const lat = body.delivery_latitude;
  const lng = body.delivery_longitude;
  if (!validCoordinate(lat, -90, 90) || !validCoordinate(lng, -180, 180) || (lat === 0 && lng === 0)) return json({ error: "invalid_delivery_coordinates" }, 422);

  const [{ data: warehouse, error: warehouseError }, { data: rate, error: rateError }] = await Promise.all([
    service.from("warehouses").select("id,latitude,longitude").eq("active", true).not("latitude", "is", null).not("longitude", "is", null).order("created_at", { ascending: true }).limit(1).maybeSingle(),
    service.from("delivery_rates").select("id,base_distance_km,base_price,extra_price_per_km").eq("active", true).is("zone_id", null).limit(2),
  ]);
  if (warehouseError || !warehouse) return json({ error: "active_warehouse_coordinates_missing" }, 503);
  if (rateError || !rate || rate.length !== 1) return json({ error: "delivery_rate_configuration_invalid" }, 503);
  const pricing = rate[0];
  const originLat = Number(warehouse.latitude);
  const originLng = Number(warehouse.longitude);
  if (!validCoordinate(originLat, -90, 90) || !validCoordinate(originLng, -180, 180)) return json({ error: "active_warehouse_coordinates_invalid" }, 503);
  const referenceDistanceKm = haversineKm(originLat, originLng, lat, lng);
  if (referenceDistanceKm > 3) return json({ error: "delivery_location_outside_precision_radius", max_radius_km: 3, reference_distance_km: Math.round(referenceDistanceKm * 1000) / 1000 }, 422);

  const coordinates = `${originLng},${originLat};${lng},${lat}`;
  const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?overview=false&steps=false&access_token=${encodeURIComponent(mapboxToken)}`;
  let response: Response;
  try { response = await fetch(url, { headers: { Accept: "application/json" } }); } catch { return json({ error: "routing_provider_unreachable" }, 502); }
  let provider: { code?: unknown; routes?: Array<{ distance?: unknown; duration?: unknown }> } = {};
  try { provider = await response.json(); } catch { /* handled below */ }
  const route = provider.routes?.[0];
  const meters = typeof route?.distance === "number" ? route.distance : null;
  const seconds = typeof route?.duration === "number" ? Math.round(route.duration) : null;
  if (!response.ok || provider.code !== "Ok" || meters === null || seconds === null) return json({ error: "route_not_found", provider_code: provider.code ?? null }, 422);

  const distanceKm = Math.round((meters / 1000) * 1000) / 1000;
  const baseDistance = Number(pricing.base_distance_km);
  const basePrice = Number(pricing.base_price);
  const extraPerKm = Number(pricing.extra_price_per_km);
  if (![baseDistance, basePrice, extraPerKm].every(Number.isFinite)) return json({ error: "delivery_rate_configuration_invalid" }, 503);
  if (baseDistance !== 5 || basePrice !== 1000 || extraPerKm !== 100) return json({ error: "delivery_rate_configuration_invalid" }, 503);

  const { data: calculatedFee, error: feeError } = await service.rpc("calculate_delivery_fee", { distance: distanceKm });
  const fee = Number(calculatedFee);
  if (feeError || !Number.isFinite(fee) || fee < 0) return json({ error: "delivery_fee_calculation_failed" }, 503);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const { data: quote, error: quoteError } = await service.from("delivery_quotes").insert({ user_id: auth.user.id, origin_warehouse_id: warehouse.id, delivery_latitude: lat, delivery_longitude: lng, route_distance_km: distanceKm, route_duration_seconds: seconds, delivery_fee: fee, provider: "mapbox", expires_at: expiresAt }).select("id,route_distance_km,route_duration_seconds,delivery_fee,expires_at").single();
  if (quoteError || !quote) return json({ error: "delivery_quote_persist_failed" }, 500);
  return json({ success: true, quote_id: quote.id, distance_km: quote.route_distance_km, duration_seconds: quote.route_duration_seconds, delivery_fee: quote.delivery_fee, expires_at: quote.expires_at, provider: "mapbox" });
});
