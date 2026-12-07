import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers":
        "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });
function validCoordinate(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min &&
    value <= max;
}
function safeGeocode(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const confidence = input.match_confidence;
  if (
    confidence !== undefined && confidence !== "high" &&
    confidence !== "medium" && confidence !== "low"
  ) return null;
  if (
    input.latitude !== undefined && !validCoordinate(input.latitude, -90, 90)
  ) return null;
  if (
    input.longitude !== undefined &&
    !validCoordinate(input.longitude, -180, 180)
  ) return null;
  return {
    provider: typeof input.provider === "string"
      ? input.provider.slice(0, 40)
      : null,
    result_id: typeof input.result_id === "string"
      ? input.result_id.slice(0, 240)
      : null,
    feature_type: typeof input.feature_type === "string"
      ? input.feature_type.slice(0, 80)
      : null,
    relevance:
      typeof input.relevance === "number" && Number.isFinite(input.relevance)
        ? input.relevance
        : null,
    query: typeof input.query === "string"
      ? input.query.trim().slice(0, 180)
      : null,
    match_confidence: confidence ?? null,
    match_reason: typeof input.match_reason === "string"
      ? input.match_reason.slice(0, 240)
      : null,
  };
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "backend_not_configured" }, 503);
  }
  const service = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${serviceRoleKey}` } },
  });
  const authClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const token = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: auth } = await authClient.auth.getUser(token);
  if (!auth.user) return json({ error: "unauthorized" }, 401);
  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "routing_not_configured" }, 503);
  let body: { delivery_resolution_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (typeof body.delivery_resolution_id !== "string") {
    return json({ error: "delivery_location_resolution_required" }, 422);
  }
  const { data: resolution, error: resolutionError } = await service.from(
    "location_resolutions",
  )
    .select(
      "id,purpose,source,provider,provider_result_id,latitude,longitude,accuracy_m,confidence,metadata,confirmed_latitude,confirmed_longitude,confirmed_at,consumed_at,expires_at",
    )
    .eq("id", body.delivery_resolution_id)
    .eq("user_id", auth.user.id)
    .eq("purpose", "customer_delivery")
    .maybeSingle();
  if (resolutionError) {
    return json({ error: "delivery_location_resolution_lookup_failed" }, 500);
  }
  if (!resolution) {
    return json({ error: "delivery_location_resolution_not_found" }, 404);
  }
  if (
    !resolution.confirmed_at || resolution.consumed_at ||
    new Date(resolution.expires_at).getTime() <= Date.now()
  ) return json({ error: "delivery_location_resolution_not_confirmed" }, 409);
  const lat = Number(resolution.confirmed_latitude);
  const lng = Number(resolution.confirmed_longitude);
  const accuracy = resolution.accuracy_m === null
    ? null
    : Number(resolution.accuracy_m);
  const source = resolution.source === "gps"
    ? "gps"
    : resolution.source === "geocoded_address"
    ? "geocoded_address"
    : "manual_confirmation";
  const geocode = resolution.source === "geocoded_address"
    ? safeGeocode({
      provider: resolution.provider,
      result_id: resolution.provider_result_id,
      match_confidence: resolution.confidence,
      ...(resolution.metadata ?? {}),
    })
    : null;
  if (
    !validCoordinate(lat, -90, 90) || !validCoordinate(lng, -180, 180) ||
    (lat === 0 && lng === 0)
  ) return json({ error: "invalid_delivery_coordinates" }, 422);

  const [
    { data: warehouse, error: warehouseError },
    { data: rate, error: rateError },
  ] = await Promise.all([
    service.from("warehouses").select("id,latitude,longitude").eq(
      "active",
      true,
    ).not("latitude", "is", null).not("longitude", "is", null).order(
      "created_at",
      { ascending: true },
    ).limit(1).maybeSingle(),
    service.from("delivery_rates").select(
      "id,base_distance_km,base_price,extra_price_per_km",
    ).eq("active", true).is("zone_id", null).limit(2),
  ]);
  if (warehouseError || !warehouse) {
    return json({ error: "active_warehouse_coordinates_missing" }, 503);
  }
  if (rateError || !rate || rate.length !== 1) {
    console.error(
      "delivery_rate_lookup_failed",
      rateError?.code ?? "active_rate_count_invalid",
    );
    return json({ error: "delivery_rate_configuration_invalid" }, 503);
  }
  const pricing = rate[0];
  const originLat = Number(warehouse.latitude);
  const originLng = Number(warehouse.longitude);
  if (
    !validCoordinate(originLat, -90, 90) ||
    !validCoordinate(originLng, -180, 180)
  ) return json({ error: "active_warehouse_coordinates_invalid" }, 503);
  const coordinates = `${originLng},${originLat};${lng},${lat}`;
  const url =
    `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?overview=false&steps=false&access_token=${
      encodeURIComponent(mapboxToken)
    }`;
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    return json({ error: "routing_provider_unreachable" }, 502);
  }
  let provider: {
    code?: unknown;
    routes?: Array<{ distance?: unknown; duration?: unknown }>;
  } = {};
  try {
    provider = await response.json();
  } catch { /* handled below */ }
  const route = provider.routes?.[0];
  const meters = typeof route?.distance === "number" ? route.distance : null;
  const seconds = typeof route?.duration === "number"
    ? Math.round(route.duration)
    : null;
  if (
    !response.ok || provider.code !== "Ok" || meters === null ||
    seconds === null
  ) {
    return json({
      error: "route_not_found",
      provider_code: provider.code ?? null,
    }, 422);
  }
  const distanceKm = Math.round((meters / 1000) * 1000) / 1000;
  const baseDistance = Number(pricing.base_distance_km);
  const basePrice = Number(pricing.base_price);
  const extraPerKm = Number(pricing.extra_price_per_km);
  if (
    ![baseDistance, basePrice, extraPerKm].every(Number.isFinite) ||
    baseDistance < 0 || basePrice < 0 || extraPerKm < 0
  ) return json({ error: "delivery_rate_configuration_invalid" }, 503);
  const { data: calculatedFee, error: feeError } = await service.rpc(
    "calculate_delivery_fee",
    { distance: distanceKm },
  );
  const fee = Number(calculatedFee);
  if (feeError || !Number.isFinite(fee) || fee < 0) {
    return json({ error: "delivery_fee_calculation_failed" }, 503);
  }
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const { data: quote, error: quoteError } = await service.from(
    "delivery_quotes",
  ).insert({
    user_id: auth.user.id,
    origin_warehouse_id: warehouse.id,
    delivery_latitude: lat,
    delivery_longitude: lng,
    delivery_accuracy_m: accuracy,
    delivery_location_source: source,
    delivery_geocode_metadata: geocode,
    route_distance_km: distanceKm,
    route_duration_seconds: seconds,
    delivery_fee: fee,
    provider: "mapbox",
    expires_at: expiresAt,
  }).select(
    "id,route_distance_km,route_duration_seconds,delivery_fee,expires_at",
  ).single();
  if (quoteError || !quote) {
    return json({ error: "delivery_quote_persist_failed" }, 500);
  }
  const { data: consumedCount, error: consumeError } = await service.rpc(
    "consume_location_resolutions",
    {
      p_resolution_ids: [body.delivery_resolution_id],
    },
  );
  if (consumeError || Number(consumedCount) !== 1) {
    await service.from("delivery_quotes").delete().eq("id", quote.id);
    console.error(
      "delivery_location_resolution_consume_failed",
      consumeError?.message ?? "resolution_not_consumed",
    );
    return json(
      { error: "delivery_location_resolution_consumption_failed" },
      409,
    );
  }
  return json({
    success: true,
    quote_id: quote.id,
    distance_km: quote.route_distance_km,
    duration_seconds: quote.route_duration_seconds,
    delivery_fee: quote.delivery_fee,
    expires_at: quote.expires_at,
    provider: "mapbox",
  });
});
