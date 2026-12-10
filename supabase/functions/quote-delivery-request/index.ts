// deno-lint-ignore no-import-prefix -- Supabase Edge Function uses the pinned client URL.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { validateL3Origin } from "../_shared/deliveryRequestGuards.ts";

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

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}

function validCoordinate(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min &&
    value <= max;
}

function validSource(
  value: unknown,
): value is "gps" | "manual_confirmation" | "geocoded_address" {
  return value === "gps" || value === "manual_confirmation" ||
    value === "geocoded_address";
}

function safeGeocode(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const confidence = input.match_confidence;
  if (
    confidence !== undefined && confidence !== "high" &&
    confidence !== "medium" && confidence !== "low"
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

type QuoteBody = {
  delivery_request_id?: unknown;
  pickup_resolution_id?: unknown;
  delivery_resolution_id?: unknown;
  pickup_location_source?: unknown;
  pickup_accuracy_m?: unknown;
  pickup_geocode?: unknown;
  delivery_location_source?: unknown;
  delivery_accuracy_m?: unknown;
  delivery_geocode?: unknown;
};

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
  const service = createClient(supabaseUrl, serviceRoleKey);
  const token = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: auth } = await service.auth.getUser(token);
  if (!auth.user) return json({ error: "unauthorized" }, 401);

  const { data: profile } = await service.from("profiles").select(
    "roles, is_active",
  ).eq("id", auth.user.id).maybeSingle();
  const roles = Array.isArray(profile?.roles) ? profile.roles : [];
  const isAdmin = profile?.is_active === true && roles.includes("admin");

  let body: QuoteBody;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!isUuid(body.delivery_request_id)) {
    return json({ error: "delivery_request_id_required" }, 400);
  }

  const { data: deliveryRequest, error: requestError } = await service.from(
    "delivery_requests",
  )
    .select(
      "id, customer_id, delivery_mode, origin_shop_id, pickup_address, pickup_latitude, pickup_longitude, delivery_latitude, delivery_longitude, status",
    )
    .eq("id", body.delivery_request_id)
    .maybeSingle();
  if (requestError) {
    return json({ error: "delivery_request_lookup_failed" }, 500);
  }
  if (!deliveryRequest) {
    return json({ error: "delivery_request_not_found" }, 404);
  }
  if (!isAdmin && deliveryRequest.customer_id !== auth.user.id) {
    return json({ error: "delivery_request_not_accessible" }, 403);
  }
  if (!["L2", "L3"].includes(deliveryRequest.delivery_mode)) {
    return json({ error: "invalid_delivery_mode" }, 422);
  }
  if (!["draft", "quoted"].includes(deliveryRequest.status)) {
    return json({ error: "delivery_request_not_quoteable" }, 409);
  }

  let originLatitude = Number(deliveryRequest.pickup_latitude);
  let originLongitude = Number(deliveryRequest.pickup_longitude);
  if (deliveryRequest.delivery_mode === "L3") {
    if (!isUuid(deliveryRequest.origin_shop_id)) {
      return json({ error: "l3_origin_shop_unavailable" }, 409);
    }
    const { data: originShop, error: shopError } = await service.from("shops")
      .select("status, name, address, shop_lat, shop_lng")
      .eq("id", deliveryRequest.origin_shop_id)
      .maybeSingle();
    if (shopError) return json({ error: "l3_origin_shop_lookup_failed" }, 500);
    const originCheck = validateL3Origin(originShop, deliveryRequest);
    if (!originCheck.ok) return json({ error: originCheck.reason }, 409);
    originLatitude = originCheck.pickupLatitude;
    originLongitude = originCheck.pickupLongitude;
  }

  const pickupResolutionId = body.pickup_resolution_id;
  const deliveryResolutionId = body.delivery_resolution_id;
  if (
    deliveryRequest.delivery_mode === "L2" &&
    typeof pickupResolutionId !== "string"
  ) {
    return json({ error: "pickup_location_resolution_required" }, 422);
  }
  if (typeof deliveryResolutionId !== "string") {
    return json({ error: "delivery_location_resolution_required" }, 422);
  }

  const { data: deliveryResolution, error: deliveryResolutionError } =
    await service.from("location_resolutions")
      .select(
        "id,purpose,source,provider,provider_result_id,latitude,longitude,accuracy_m,confidence,metadata,confirmed_latitude,confirmed_longitude,confirmed_at,consumed_at,expires_at",
      )
      .eq("id", deliveryResolutionId)
      .eq("user_id", auth.user.id)
      .eq("purpose", "dropoff")
      .maybeSingle();
  if (deliveryResolutionError) {
    return json({ error: "delivery_location_resolution_lookup_failed" }, 500);
  }
  if (!deliveryResolution) {
    return json({ error: "delivery_location_resolution_not_found" }, 404);
  }
  if (
    !deliveryResolution.confirmed_at || deliveryResolution.consumed_at ||
    new Date(deliveryResolution.expires_at).getTime() <= Date.now()
  ) return json({ error: "delivery_location_resolution_not_confirmed" }, 409);

  let pickupResolution: typeof deliveryResolution | null = null;
  if (deliveryRequest.delivery_mode === "L2") {
    const { data, error } = await service.from("location_resolutions")
      .select(
        "id,purpose,source,provider,provider_result_id,latitude,longitude,accuracy_m,confidence,metadata,confirmed_latitude,confirmed_longitude,confirmed_at,consumed_at,expires_at",
      )
      .eq("id", pickupResolutionId)
      .eq("user_id", auth.user.id)
      .eq("purpose", "pickup")
      .maybeSingle();
    if (error) {
      return json({ error: "pickup_location_resolution_lookup_failed" }, 500);
    }
    if (!data) {
      return json({ error: "pickup_location_resolution_not_found" }, 404);
    }
    if (
      !data.confirmed_at || data.consumed_at ||
      new Date(data.expires_at).getTime() <= Date.now()
    ) return json({ error: "pickup_location_resolution_not_confirmed" }, 409);
    pickupResolution = data;
    originLatitude = Number(data.confirmed_latitude);
    originLongitude = Number(data.confirmed_longitude);
  }

  const pickupSource = deliveryRequest.delivery_mode === "L3"
    ? "manual_confirmation"
    : pickupResolution?.source === "gps"
    ? "gps"
    : "manual_confirmation";
  const deliverySource = deliveryResolution.source === "gps"
    ? "gps"
    : deliveryResolution.source === "geocoded_address"
    ? "geocoded_address"
    : "manual_confirmation";
  const pickupAccuracy = deliveryRequest.delivery_mode === "L3"
    ? null
    : pickupResolution?.accuracy_m === null
    ? null
    : Number(pickupResolution?.accuracy_m);
  const deliveryAccuracy = deliveryResolution.accuracy_m === null
    ? null
    : Number(deliveryResolution.accuracy_m);
  const pickupGeocode = deliveryRequest.delivery_mode === "L3"
    ? null
    : pickupResolution?.source === "geocoded_address"
    ? safeGeocode({
      provider: pickupResolution.provider,
      result_id: pickupResolution.provider_result_id,
      match_confidence: pickupResolution.confidence,
      ...(pickupResolution.metadata ?? {}),
    })
    : null;
  const deliveryGeocode = deliveryResolution.source === "geocoded_address"
    ? safeGeocode({
      provider: deliveryResolution.provider,
      result_id: deliveryResolution.provider_result_id,
      match_confidence: deliveryResolution.confidence,
      ...(deliveryResolution.metadata ?? {}),
    })
    : null;

  if (!validSource(pickupSource) || !validSource(deliverySource)) {
    return json({ error: "invalid_delivery_location_source" }, 422);
  }
  if (
    (pickupAccuracy !== null &&
      (!Number.isFinite(pickupAccuracy) || pickupAccuracy < 0 ||
        pickupAccuracy > 10000)) ||
    (deliveryAccuracy !== null &&
      (!Number.isFinite(deliveryAccuracy) || deliveryAccuracy < 0 ||
        deliveryAccuracy > 10000))
  ) {
    return json({ error: "invalid_delivery_accuracy" }, 422);
  }
  if (
    (pickupSource === "gps" &&
      (pickupAccuracy === null || pickupAccuracy > 1000)) ||
    (deliverySource === "gps" &&
      (deliveryAccuracy === null || deliveryAccuracy > 1000))
  ) {
    return json({ error: "delivery_gps_accuracy_insufficient" }, 422);
  }
  if (
    deliverySource === "geocoded_address" && deliveryGeocode &&
    ["low", "medium"].includes(String(deliveryGeocode.match_confidence))
  ) {
    return json(
      { error: "delivery_location_manual_confirmation_required" },
      422,
    );
  }

  const destinationLatitude = Number(deliveryResolution.confirmed_latitude);
  const destinationLongitude = Number(deliveryResolution.confirmed_longitude);
  if (
    !validCoordinate(originLatitude, -90, 90) ||
    !validCoordinate(originLongitude, -180, 180) ||
    !validCoordinate(destinationLatitude, -90, 90) ||
    !validCoordinate(destinationLongitude, -180, 180) ||
    (originLatitude === 0 && originLongitude === 0) ||
    (destinationLatitude === 0 && destinationLongitude === 0)
  ) {
    return json({ error: "invalid_delivery_request_coordinates" }, 422);
  }

  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "routing_not_configured" }, 503);
  const coordinates =
    `${originLongitude},${originLatitude};${destinationLongitude},${destinationLatitude}`;
  const routeUrl =
    `https://api.mapbox.com/directions/v5/mapbox/driving/${coordinates}?overview=full&geometries=geojson&steps=false&access_token=${
      encodeURIComponent(mapboxToken)
    }`;
  let providerResponse: Response;
  try {
    providerResponse = await fetch(routeUrl, {
      headers: { Accept: "application/json" },
    });
  } catch {
    return json({ error: "routing_provider_unreachable" }, 502);
  }

  let provider: {
    code?: unknown;
    routes?: Array<
      { distance?: unknown; duration?: unknown; geometry?: unknown }
    >;
  } = {};
  try {
    provider = await providerResponse.json();
  } catch {
    // La réponse est contrôlée ci-dessous.
  }
  const route = provider.routes?.[0];
  const meters =
    typeof route?.distance === "number" && Number.isFinite(route.distance)
      ? route.distance
      : null;
  const seconds =
    typeof route?.duration === "number" && Number.isFinite(route.duration)
      ? Math.round(route.duration)
      : null;
  const geometry = route?.geometry && typeof route.geometry === "object"
    ? route.geometry
    : null;
  if (
    !providerResponse.ok || provider.code !== "Ok" || meters === null ||
    seconds === null || !geometry
  ) {
    return json({
      error: "route_not_found",
      provider_code: provider.code ?? null,
    }, 422);
  }

  const distanceKm = Math.round((meters / 1000) * 1000) / 1000;
  const { data: calculatedFee, error: feeError } = await service.rpc(
    "calculate_delivery_fee",
    { distance: distanceKm },
  );
  const fee = Number(calculatedFee);
  if (feeError || !Number.isFinite(fee) || fee < 0) {
    return json({ error: "delivery_fee_calculation_failed" }, 503);
  }

  const quotedAt = new Date().toISOString();
  const resolutionIds = deliveryRequest.delivery_mode === "L2"
    ? [pickupResolutionId as string, deliveryResolutionId]
    : [deliveryResolutionId];
  const { data: finalized, error: finalizeError } = await service.rpc(
    "finalize_delivery_request_quote",
    {
      p_request_id: deliveryRequest.id,
      p_resolution_ids: resolutionIds,
      p_pickup_location_source: pickupSource,
      p_pickup_accuracy_m: pickupAccuracy,
      p_pickup_geocode_metadata: pickupGeocode,
      p_delivery_location_source: deliverySource,
      p_delivery_accuracy_m: deliveryAccuracy,
      p_delivery_geocode_metadata: deliveryGeocode,
      p_route_distance_km: distanceKm,
      p_route_duration_seconds: seconds,
      p_route_geometry: geometry,
      p_route_provider: "mapbox",
      p_delivery_fee: fee,
      p_quoted_at: quotedAt,
    },
  );
  if (finalizeError || finalized !== true) {
    console.error(
      "delivery_request_quote_finalize_failed",
      finalizeError?.message ?? "not_finalized",
    );
    return json({
      error:
        finalizeError?.message === "delivery_location_resolution_not_consumable"
          ? "delivery_location_resolution_consumption_failed"
          : "delivery_request_quote_persist_failed",
    }, 409);
  }

  return json({
    success: true,
    delivery_request_id: deliveryRequest.id,
    delivery_mode: deliveryRequest.delivery_mode,
    provider: "mapbox",
    distance_km: distanceKm,
    duration_seconds: seconds,
    delivery_fee: fee,
    quoted_at: quotedAt,
    geometry,
  });
});
