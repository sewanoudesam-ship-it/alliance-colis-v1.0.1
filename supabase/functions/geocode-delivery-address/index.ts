// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions use the pinned esm.sh runtime import.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const DEFAULT_SEARCH_CENTER = { latitude: 5.36, longitude: -4.0 };
const MAPBOX_ENDPOINT = "https://api.mapbox.com/geocoding/v5/mapbox.places";
const HERE_ENDPOINT = "https://discover.search.hereapi.com/v1/discover";
const cors = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

type LocationPurpose = "customer_delivery" | "pickup" | "dropoff";
type SearchResult = {
  id: string | null;
  provider: "mapbox" | "here" | "alliance_local_poi";
  provider_title: string;
  place_name: string;
  latitude: number;
  longitude: number;
  distance_meters: number | null;
  relevance: number | null;
  feature_type: string;
  category: string | null;
  match_confidence: "high" | "medium" | "low";
  matched_query: string;
  resolution_id: string | null;
};
type LocalPoi = {
  id?: string;
  name?: string;
  locality?: string;
  neighborhood?: string | null;
  category?: string;
  latitude?: number;
  longitude?: number;
  source_id?: string;
  distance_meters?: number | null;
  relevance?: number | null;
};
type MapboxFeature = {
  id?: unknown;
  text?: unknown;
  place_name?: unknown;
  center?: unknown;
  relevance?: unknown;
  place_type?: unknown;
  properties?: { category?: unknown } | null;
};
type HereItem = {
  id?: unknown;
  title?: unknown;
  address?: { label?: unknown };
  position?: { lat?: unknown; lng?: unknown };
  distance?: unknown;
  resultType?: unknown;
  scoring?: { queryScore?: unknown } | null;
  categories?: Array<{ id?: unknown; name?: unknown; primary?: unknown }>;
};

function validCoordinate(
  value: unknown,
  min: number,
  max: number,
): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min &&
    value <= max;
}
function distanceMeters(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
) {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(bLat - aLat);
  const dLng = radians(bLng - aLng);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}
function confidenceFor(featureType: string) {
  return ["address", "poi", "street"].includes(featureType)
    ? "high" as const
    : ["neighborhood", "locality", "place"].includes(featureType)
    ? "medium" as const
    : "low" as const;
}
function mapboxFeatureType(feature: MapboxFeature) {
  const types = Array.isArray(feature.place_type) ? feature.place_type : [];
  return typeof types[0] === "string" ? types[0] : "place";
}
function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

async function persistResults(
  supabase: unknown,
  userId: string,
  purpose: LocationPurpose,
  query: string,
  results: SearchResult[],
) {
  const client = supabase as ReturnType<typeof createClient>;
  if (!results.length) return results;
  const { data, error } = await client.from("location_resolutions").insert(
    results.map((result) => ({
      user_id: userId,
      purpose,
      source: "geocoded_address",
      provider: result.provider,
      provider_result_id: result.id,
      query,
      address_label: result.place_name,
      latitude: result.latitude,
      longitude: result.longitude,
      accuracy_m: null,
      confidence: result.match_confidence,
      metadata: {
        provider_title: result.provider_title,
        feature_type: result.feature_type,
        category: result.category,
        relevance: result.relevance,
        matched_query: result.matched_query,
      },
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    })),
  ).select("id,provider_result_id");
  if (error || !data) throw new Error("location_resolution_persist_failed");
  const ids = new Map<string, string>();
  for (const row of data) {
    if (
      typeof row.provider_result_id === "string" && typeof row.id === "string"
    ) ids.set(row.provider_result_id, row.id);
  }
  for (const result of results) {
    result.resolution_id = result.id ? ids.get(result.id) ?? null : null;
  }
  return results;
}

async function searchMapbox(
  token: string,
  query: string,
  latitude: number,
  longitude: number,
) {
  const params = new URLSearchParams({
    access_token: token,
    autocomplete: "true",
    country: "CI",
    language: "fr",
    limit: "8",
    proximity: `${longitude},${latitude}`,
    types: "address,poi,street,neighborhood,locality,place",
  });
  const response = await fetch(
    `${MAPBOX_ENDPOINT}/${encodeURIComponent(query)}.json?${params}`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) throw new Error(`mapbox_${response.status}`);
  const body = await response.json() as { features?: MapboxFeature[] };
  return (Array.isArray(body.features) ? body.features : []).flatMap(
    (feature): SearchResult[] => {
      const center = Array.isArray(feature.center) ? feature.center : [];
      const lng = center[0];
      const lat = center[1];
      const title = cleanText(feature.text) || cleanText(feature.place_name);
      const placeName = cleanText(feature.place_name) || title;
      const featureType = mapboxFeatureType(feature);
      if (
        !title || !validCoordinate(lat, -90, 90) ||
        !validCoordinate(lng, -180, 180) || (lat === 0 && lng === 0)
      ) return [];
      return [{
        id: typeof feature.id === "string" ? feature.id : null,
        provider: "mapbox",
        provider_title: title,
        place_name: placeName,
        latitude: lat,
        longitude: lng,
        distance_meters: Math.round(
          distanceMeters(latitude, longitude, lat, lng),
        ),
        relevance: typeof feature.relevance === "number" &&
            Number.isFinite(feature.relevance)
          ? feature.relevance
          : null,
        feature_type: featureType,
        category: cleanText(feature.properties?.category) || null,
        match_confidence: confidenceFor(featureType),
        matched_query: query,
        resolution_id: null,
      }];
    },
  );
}

async function searchHere(
  token: string,
  query: string,
  latitude: number,
  longitude: number,
) {
  const params = new URLSearchParams({
    q: query,
    at: `${latitude},${longitude}`,
    in: "countryCode:CIV",
    limit: "8",
    lang: "fr-FR",
    apiKey: token,
  });
  const response = await fetch(`${HERE_ENDPOINT}?${params}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`here_${response.status}`);
  const body = await response.json() as { items?: HereItem[] };
  return (Array.isArray(body.items) ? body.items : []).flatMap(
    (item): SearchResult[] => {
      const title = cleanText(item.title);
      const lat = item.position?.lat;
      const lng = item.position?.lng;
      const featureType = cleanText(item.resultType) || "place";
      if (
        !title || !validCoordinate(lat, -90, 90) ||
        !validCoordinate(lng, -180, 180) || (lat === 0 && lng === 0)
      ) return [];
      const category = Array.isArray(item.categories)
        ? cleanText(
          item.categories.find((entry) => entry?.primary === true)?.name ??
            item.categories[0]?.name,
        )
        : "";
      return [{
        id: typeof item.id === "string" ? item.id : null,
        provider: "here",
        provider_title: title,
        place_name: cleanText(item.address?.label) || title,
        latitude: lat,
        longitude: lng,
        distance_meters: typeof item.distance === "number"
          ? item.distance
          : Math.round(distanceMeters(latitude, longitude, lat, lng)),
        relevance: typeof item.scoring?.queryScore === "number"
          ? item.scoring.queryScore
          : null,
        feature_type: featureType,
        category: category || null,
        match_confidence: confidenceFor(featureType),
        matched_query: query,
        resolution_id: null,
      }];
    },
  );
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return reply({ ok: true });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  const hereKey = Deno.env.get("HERE_API_KEY")?.trim();
  if (!url || !service) return reply({ error: "server_not_configured" }, 503);
  if (!mapboxToken && !hereKey) {
    return reply({ error: "geocoding_not_configured" }, 503);
  }
  const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!bearer) return reply({ error: "unauthorized" }, 401);
  const supabase = createClient(url, service);
  const auth = await supabase.auth.getUser(bearer);
  if (auth.error || !auth.data.user) {
    return reply({ error: "unauthorized" }, 401);
  }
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
  const query = typeof body.query === "string"
    ? body.query.trim().replace(/\s+/g, " ")
    : "";
  if (query.length < 3 || query.length > 180) {
    return reply({ error: "address_query_invalid" }, 400);
  }
  const purpose: LocationPurpose =
    body.purpose === "pickup" || body.purpose === "dropoff"
      ? body.purpose
      : "customer_delivery";
  const latitude = Number(body.proximity?.latitude);
  const longitude = Number(body.proximity?.longitude);
  const hasValidProximity = validCoordinate(latitude, -90, 90) &&
    validCoordinate(longitude, -180, 180) &&
    !(latitude === 0 && longitude === 0);
  const searchCenter = hasValidProximity
    ? { latitude, longitude }
    : DEFAULT_SEARCH_CENTER;
  const localPois = await supabase.rpc("search_local_points_of_interest", {
    p_query: query,
    p_latitude: hasValidProximity ? latitude : null,
    p_longitude: hasValidProximity ? longitude : null,
    p_limit: 5,
  });
  const localResults: SearchResult[] =
    (Array.isArray(localPois.data) ? localPois.data as LocalPoi[] : []).flatMap(
      (poi) => {
        if (
          !poi || !cleanText(poi.name) ||
          !validCoordinate(poi.latitude, -90, 90) ||
          !validCoordinate(poi.longitude, -180, 180)
        ) return [];
        return [{
          id: `alliance-local:${cleanText(poi.source_id)}`,
          provider: "alliance_local_poi",
          provider_title: cleanText(poi.name),
          place_name: [
            cleanText(poi.name),
            cleanText(poi.neighborhood),
            cleanText(poi.locality),
          ].filter(Boolean).join(", "),
          latitude: poi.latitude!,
          longitude: poi.longitude!,
          distance_meters: typeof poi.distance_meters === "number"
            ? Math.round(poi.distance_meters)
            : null,
          relevance: typeof poi.relevance === "number" ? poi.relevance : null,
          feature_type: "poi",
          category: cleanText(poi.category) || null,
          match_confidence: "high",
          matched_query: query,
          resolution_id: null,
        }];
      },
    );
  let providerResults: SearchResult[] = [];
  let providerUsed: "mapbox" | "here" | "none" = "none";
  if (mapboxToken) {
    try {
      providerResults = await searchMapbox(
        mapboxToken,
        query,
        searchCenter.latitude,
        searchCenter.longitude,
      );
      providerUsed = "mapbox";
    } catch (error) {
      console.error(
        "mapbox_search_failed",
        error instanceof Error ? error.message : "unknown",
      );
    }
  }
  if (!providerResults.length && hereKey) {
    try {
      providerResults = await searchHere(
        hereKey,
        query,
        searchCenter.latitude,
        searchCenter.longitude,
      );
      providerUsed = "here";
    } catch (error) {
      console.error(
        "here_search_failed",
        error instanceof Error ? error.message : "unknown",
      );
    }
  }
  const seen = new Set<string>();
  const results = [...localResults, ...providerResults].filter((result) => {
    const key = `${result.latitude.toFixed(5)}:${result.longitude.toFixed(5)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 10);
  try {
    await persistResults(supabase, auth.data.user.id, purpose, query, results);
  } catch (error) {
    console.error(
      "location_resolution_persist_failed",
      error instanceof Error ? error.message : "unknown",
    );
    return reply({ error: "location_resolution_persist_failed" }, 503);
  }
  return reply({
    success: true,
    query,
    interpreted_query: query,
    intent: "address_or_landmark",
    locality: null,
    neighborhood: null,
    landmark: results[0]?.provider_title ?? null,
    results,
    search_method: localResults.length && !providerResults.length
      ? "alliance_local_poi"
      : providerUsed === "mapbox"
      ? "mapbox"
      : providerUsed === "here"
      ? "here_discover"
      : "mapbox_no_match",
    here_used: providerUsed === "here",
    mapbox_used: providerUsed === "mapbox",
    gemini_interpretation_used: false,
    google_maps_grounding_used: false,
    gemini_ranking_used: false,
    candidates_count: results.length,
    attempted_queries: [query],
    no_confident_match: results.length === 0,
  });
});
