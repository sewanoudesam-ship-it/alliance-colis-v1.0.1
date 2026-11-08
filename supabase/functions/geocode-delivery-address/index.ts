// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions use the pinned esm.sh runtime import.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const DEFAULT_SEARCH_CENTER = { latitude: 5.36, longitude: -4.0 };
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

type LocationPurpose = "customer_delivery" | "pickup" | "dropoff";
type SearchResult = {
  id: string | null;
  provider: "here";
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
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(bLat - aLat);
  const dLng = radians(bLng - aLng);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function confidenceFor(resultType: string) {
  return resultType === "address" || resultType === "place"
    ? "high" as const
    : "medium" as const;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return reply({ ok: true });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const hereKey = Deno.env.get("HERE_API_KEY")?.trim();
  if (!url || !service) return reply({ error: "server_not_configured" }, 503);
  if (!hereKey) return reply({ error: "here_not_configured" }, 503);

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
  const params = new URLSearchParams({
    q: query,
    at: `${searchCenter.latitude},${searchCenter.longitude}`,
    in: "countryCode:CIV",
    limit: "10",
    lang: "fr-FR",
    apiKey: hereKey,
  });

  const requestStartedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(`${HERE_ENDPOINT}?${params.toString()}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    console.error("here_discover_unavailable", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return reply({ error: "here_search_unavailable", retryable: true }, 502);
  }

  if (!response.ok) {
    let providerError: string | null = null;
    try {
      const providerBody = await response.json();
      providerError = typeof providerBody?.error === "string"
        ? providerBody.error.slice(0, 80)
        : null;
    } catch {
      // Do not expose the provider response or request URL.
    }
    console.error("here_discover_failed", {
      status: response.status,
      providerError,
    });
    return reply({
      error: "here_search_unavailable",
      retryable: true,
      provider_status: response.status,
    }, 502);
  }

  let providerBody: { items?: HereItem[] } = {};
  try {
    providerBody = await response.json();
  } catch {
    console.error("here_discover_invalid_json");
    return reply({ error: "here_search_unavailable", retryable: true }, 502);
  }

  const results: SearchResult[] =
    (Array.isArray(providerBody.items) ? providerBody.items : []).flatMap(
      (item) => {
        const title = typeof item.title === "string" ? item.title.trim() : "";
        const itemLatitude = item.position?.lat;
        const itemLongitude = item.position?.lng;
        const resultType = typeof item.resultType === "string"
          ? item.resultType
          : "place";
        if (
          !title || !validCoordinate(itemLatitude, -90, 90) ||
          !validCoordinate(itemLongitude, -180, 180) ||
          (itemLatitude === 0 && itemLongitude === 0)
        ) return [];
        const category = Array.isArray(item.categories)
          ? item.categories.find((entry) => entry?.primary === true)?.name ??
            item.categories[0]?.name
          : undefined;
        return [{
          id: typeof item.id === "string" ? item.id : null,
          provider: "here" as const,
          provider_title: title,
          place_name: typeof item.address?.label === "string"
            ? item.address.label
            : title,
          latitude: itemLatitude,
          longitude: itemLongitude,
          distance_meters:
            typeof item.distance === "number" && Number.isFinite(item.distance)
              ? item.distance
              : hasValidProximity
              ? Math.round(
                distanceMeters(
                  latitude,
                  longitude,
                  itemLatitude,
                  itemLongitude,
                ),
              )
              : null,
          relevance: typeof item.scoring?.queryScore === "number" &&
              Number.isFinite(item.scoring.queryScore)
            ? item.scoring.queryScore
            : null,
          feature_type: resultType,
          category: typeof category === "string" ? category : null,
          match_confidence: confidenceFor(resultType),
          matched_query: query,
          resolution_id: null,
        }];
      },
    );

  if (results.length > 0) {
    const { data: resolutions, error: resolutionError } = await supabase
      .from("location_resolutions")
      .insert(results.map((result) => ({
        user_id: auth.data.user.id,
        purpose,
        source: "geocoded_address",
        provider: "here",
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
      })))
      .select("id,provider_result_id,latitude,longitude,address_label");
    if (resolutionError || !resolutions) {
      console.error(
        "location_resolution_persist_failed",
        resolutionError?.message ?? "empty_response",
      );
      return reply({ error: "location_resolution_persist_failed" }, 503);
    }
    const resolutionByKey = new Map<string, string>();
    for (const resolution of resolutions) {
      const key = resolution.provider_result_id ??
        `${Number(resolution.latitude).toFixed(6)}:${
          Number(resolution.longitude).toFixed(6)
        }:${resolution.address_label}`;
      resolutionByKey.set(key, resolution.id);
    }
    for (const result of results) {
      const key = result.id ??
        `${result.latitude.toFixed(6)}:${
          result.longitude.toFixed(6)
        }:${result.place_name}`;
      result.resolution_id = resolutionByKey.get(key) ?? null;
    }
  }

  console.log("here_discover_completed", {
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
    locality: null,
    neighborhood: null,
    landmark: null,
    results,
    search_method: "here_discover",
    here_used: true,
    mapbox_used: false,
    gemini_interpretation_used: false,
    google_maps_grounding_used: false,
    gemini_ranking_used: false,
    candidates_count: results.length,
    attempted_queries: [query],
    no_confident_match: results.length === 0,
  });
});
