// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions use the pinned esm.sh runtime import.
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

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }

  const service = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const token = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  );
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: auth } = await service.auth.getUser(token);
  if (!auth.user) return json({ error: "unauthorized" }, 401);

  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "geocoding_not_configured" }, 503);

  let body: { latitude?: unknown; longitude?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const latitude = body.latitude;
  const longitude = body.longitude;
  if (
    !validCoordinate(latitude, -90, 90) ||
    !validCoordinate(longitude, -180, 180) ||
    (latitude === 0 && longitude === 0)
  ) {
    return json({ error: "invalid_delivery_coordinates" }, 422);
  }

  const { data: nearbyPois, error: nearbyPoiError } = await service.rpc(
    "nearest_local_points_of_interest",
    {
      p_latitude: latitude,
      p_longitude: longitude,
      p_radius_meters: 200,
      p_limit: 1,
    },
  );
  if (nearbyPoiError) {
    console.error("nearest_local_poi_lookup_failed", nearbyPoiError.message);
  }
  const nearbyPoi = Array.isArray(nearbyPois) ? nearbyPois[0] : null;
  if (nearbyPoi && typeof nearbyPoi.name === "string") {
    const address = [
      nearbyPoi.name,
      nearbyPoi.neighborhood,
      nearbyPoi.locality,
      "Abidjan",
    ]
      .filter((part): part is string =>
        typeof part === "string" && part.trim().length > 0
      )
      .join(", ");
    return json({
      success: true,
      address,
      provider: "alliance_local_poi",
      latitude,
      longitude,
      poi_distance_meters: typeof nearbyPoi.distance_meters === "number"
        ? Math.round(nearbyPoi.distance_meters)
        : null,
    });
  }

  const params = new URLSearchParams({
    access_token: mapboxToken,
    country: "ci",
    language: "fr",
    limit: "1",
    types: "address,poi,place,locality,neighborhood",
  });
  const url =
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${longitude},${latitude}.json?${params}`;
  let response: Response;
  try {
    response = await fetch(url, { headers: { Accept: "application/json" } });
  } catch {
    return json({ error: "geocoding_provider_unreachable" }, 502);
  }

  let providerBody: {
    code?: unknown;
    message?: unknown;
    features?: Array<Record<string, unknown>>;
  } = {};
  try {
    providerBody = await response.json();
  } catch { /* handled below */ }
  if (!response.ok) {
    console.error("mapbox_reverse_geocoding_failed", {
      status: response.status,
      code: typeof providerBody.code === "string" ? providerBody.code : null,
      message: typeof providerBody.message === "string"
        ? providerBody.message.slice(0, 160)
        : null,
    });
    return json({
      success: false,
      error: "geocoding_provider_failed",
      provider_status: response.status,
      provider_code: typeof providerBody.code === "string"
        ? providerBody.code
        : null,
    });
  }

  const feature = providerBody.features?.[0];
  const placeName = typeof feature?.place_name === "string"
    ? feature.place_name
    : null;
  if (!placeName) {
    return json({ success: false, error: "address_not_found" }, 404);
  }

  return json({
    success: true,
    address: placeName,
    provider: "mapbox",
    latitude,
    longitude,
  });
});
