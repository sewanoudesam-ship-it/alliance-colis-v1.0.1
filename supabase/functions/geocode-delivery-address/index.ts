import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const DEFAULT_SEARCH_CENTER = { latitude: 5.36, longitude: -4.0 };
// Mapbox Geocoding v5 does not accept `street` in the `types` parameter.
// Sending it makes the provider reject every search with HTTP 422.
const ALLOWED_TYPES = new Set(["address", "poi", "neighborhood", "locality", "place"]);
const BROAD_TYPES = new Set(["country", "region", "district", "postcode"]);
const cors = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });

type MapboxFeature = {
  id?: unknown;
  text?: unknown;
  place_name?: unknown;
  center?: unknown;
  geometry?: { coordinates?: unknown };
  relevance?: unknown;
  place_type?: unknown;
  properties?: { category?: unknown };
};

type LocationPurpose = "customer_delivery" | "pickup" | "dropoff";

type GeocodeResult = {
  id: string | null;
  provider_title: string;
  place_name: string;
  latitude: number;
  longitude: number;
  distance_meters: number | null;
  relevance: number | null;
  feature_type: string;
  category: string | null;
  match_confidence: "high" | "medium";
  matched_query: string;
  resolution_id: string | null;
};

function validCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(bLat - aLat);
  const dLng = radians(bLng - aLng);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return reply({ ok: true });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const key = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!url || !service) return reply({ error: "server_not_configured" }, 503);
  if (!key) return reply({ error: "mapbox_not_configured" }, 503);

  const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!bearer) return reply({ error: "unauthorized" }, 401);
  const supabase = createClient(url, service);
  const auth = await supabase.auth.getUser(bearer);
  if (auth.error || !auth.data.user) return reply({ error: "unauthorized" }, 401);

  let body: {
    query?: unknown;
    purpose?: unknown;
    proximity?: { latitude?: unknown; longitude?: unknown };
  };
  try {
    body = await req.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }

  const query = typeof body.query === "string" ? body.query.trim().replace(/\s+/g, " ") : "";
  if (query.length < 3 || query.length > 180) return reply({ error: "address_query_invalid" }, 400);
  const purpose: LocationPurpose = body.purpose === "pickup" || body.purpose === "dropoff"
    ? body.purpose
    : "customer_delivery";

  const latitude = Number(body.proximity?.latitude);
  const longitude = Number(body.proximity?.longitude);
  const hasValidProximity = validCoordinate(latitude, -90, 90)
    && validCoordinate(longitude, -180, 180)
    && !(latitude === 0 && longitude === 0);
  const searchCenter = hasValidProximity ? { latitude, longitude } : DEFAULT_SEARCH_CENTER;
  const params = new URLSearchParams({
    access_token: key,
    autocomplete: "true",
    country: "ci",
    language: "fr",
    limit: "10",
    proximity: `${searchCenter.longitude},${searchCenter.latitude}`,
    types: [...ALLOWED_TYPES].join(","),
    q: query,
  });

  const requestStartedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?${params}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    console.error("mapbox_geocoding_unavailable", { reason: error instanceof Error ? error.name : "unknown" });
    return reply({ error: "mapbox_search_unavailable", retryable: true }, 502);
  }
  if (!response.ok) {
    console.error("mapbox_geocoding_failed", { status: response.status });
    return reply({ error: "mapbox_search_unavailable", retryable: true, provider_status: response.status }, 502);
  }

  let providerBody: { features?: MapboxFeature[] } = {};
  try {
    providerBody = await response.json();
  } catch {
    return reply({ error: "mapbox_search_unavailable", retryable: true }, 502);
  }

  const results: GeocodeResult[] = (Array.isArray(providerBody.features) ? providerBody.features : []).flatMap((feature) => {
    const types = Array.isArray(feature.place_type)
      ? feature.place_type.filter((value): value is string => typeof value === "string")
      : [];
    const featureType = types.find((value) => ALLOWED_TYPES.has(value)) ?? types[0] ?? null;
    if (!featureType || BROAD_TYPES.has(featureType) || !ALLOWED_TYPES.has(featureType)) return [];
    const center = Array.isArray(feature.center) ? feature.center : feature.geometry?.coordinates;
    const itemLongitude = center?.[0];
    const itemLatitude = center?.[1];
    if (!validCoordinate(itemLatitude, -90, 90) || !validCoordinate(itemLongitude, -180, 180)
      || (itemLatitude === 0 && itemLongitude === 0)) return [];
    const placeName = typeof feature.place_name === "string"
      ? feature.place_name
      : typeof feature.text === "string" ? feature.text : "";
    if (!placeName) return [];
    const confidence = featureType === "address" || featureType === "poi" || featureType === "street"
      ? "high"
      : "medium";
    return [{
      id: typeof feature.id === "string" ? feature.id : null,
      provider_title: typeof feature.text === "string" ? feature.text : placeName,
      place_name: placeName,
      latitude: itemLatitude,
      longitude: itemLongitude,
      distance_meters: hasValidProximity ? Math.round(distanceMeters(latitude, longitude, itemLatitude, itemLongitude)) : null,
      relevance: typeof feature.relevance === "number" && Number.isFinite(feature.relevance) ? feature.relevance : null,
      feature_type: featureType,
      category: typeof feature.properties?.category === "string" ? feature.properties.category : null,
      match_confidence: confidence,
      matched_query: query,
      resolution_id: null,
    }];
  });

  if (results.length > 0) {
    const { data: resolutions, error: resolutionError } = await supabase
      .from("location_resolutions")
      .insert(results.map((result) => ({
        user_id: auth.data.user.id,
        purpose,
        source: "geocoded_address",
        provider: "mapbox",
        provider_result_id: result.id,
        query,
        address_label: result.place_name,
        latitude: result.latitude,
        longitude: result.longitude,
        accuracy_m: null,
        confidence: result.match_confidence,
        metadata: {
          feature_type: result.feature_type,
          category: result.category,
          relevance: result.relevance,
          matched_query: result.matched_query,
        },
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      })))
      .select("id,provider_result_id,latitude,longitude,address_label");
    if (resolutionError || !resolutions) {
      console.error("location_resolution_persist_failed", resolutionError?.message ?? "empty_response");
      return reply({ error: "location_resolution_persist_failed" }, 503);
    }
    const resolutionByKey = new Map<string, string>();
    for (const resolution of resolutions) {
      const keyForResult = resolution.provider_result_id
        ?? `${Number(resolution.latitude).toFixed(6)}:${Number(resolution.longitude).toFixed(6)}:${resolution.address_label}`;
      resolutionByKey.set(keyForResult, resolution.id);
    }
    for (const result of results) {
      const keyForResult = result.id
        ?? `${result.latitude.toFixed(6)}:${result.longitude.toFixed(6)}:${result.place_name}`;
      result.resolution_id = resolutionByKey.get(keyForResult) ?? null;
    }
  }

  console.log("mapbox_geocoding_completed", {
    resultCount: results.length,
    proximityProvided: hasValidProximity,
    purpose,
    durationMs: Date.now() - requestStartedAt,
  });
  return reply({
    success: true,
    query,
    interpreted_query: query,
    intent: "address_or_landmark",
    results,
    search_method: "mapbox",
    here_used: false,
    mapbox_used: true,
    candidates_count: results.length,
    attempted_queries: [query],
    no_confident_match: results.every((result) => result.match_confidence !== "high"),
  });
});
