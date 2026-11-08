import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const DEFAULT_SEARCH_CENTER = { latitude: 5.36, longitude: -4.0 };
const cors = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });

type HereItem = {
  id?: unknown;
  title?: unknown;
  address?: { label?: unknown };
  position?: { lat?: unknown; lng?: unknown };
  distance?: unknown;
  resultType?: unknown;
  scoring?: { queryScore?: unknown } | null;
};

type SearchResponse = { items?: HereItem[] };
type SearchMethod = "here_autocomplete" | "here_discover";
type LocationPurpose = "customer_delivery" | "pickup" | "dropoff";

const HIGH_PRECISION_TYPES = new Set(["houseNumber", "address", "intersection", "point", "poi"]);
const MEDIUM_PRECISION_TYPES = new Set(["street", "neighborhood", "locality"]);
const LOW_PRECISION_TYPES = new Set(["district", "city", "county", "state", "country", "postalCode"]);

function validCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function normalizeQuery(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}
function normalizedLabel(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr-FR")
    .replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
}
function isGenericAbidjanResult(item: HereItem, placeName: string): boolean {
  const type = typeof item.resultType === "string" ? item.resultType : "";
  if (type !== "city" && type !== "locality") return false;
  const title = typeof item.title === "string" ? normalizedLabel(item.title) : "";
  const label = normalizedLabel(placeName);
  return (title === "abidjan" || title === "abidjan, cote d'ivoire")
    && (label === "abidjan, cote d'ivoire" || label === "abidjan, cote d'ivoire, cote d'ivoire" || label === "abidjan");
}

function enrichedQuery(query: string): string {
  const normalized = query.toLocaleLowerCase("fr-FR");
  if (normalized.includes("côte d'ivoire") || normalized.includes("cote d'ivoire")) return query;
  return `${query}, Côte d'Ivoire`;
}

function classify(item: HereItem): { confidence: "high" | "medium" | "low"; reason: string } {
  const type = typeof item.resultType === "string" ? item.resultType : "";
  const score = typeof item.scoring?.queryScore === "number" && Number.isFinite(item.scoring.queryScore)
    ? item.scoring.queryScore
    : null;
  if (HIGH_PRECISION_TYPES.has(type) && (score === null || score >= 0.65)) {
    return { confidence: "high", reason: "Adresse ou point d’intérêt précis." };
  }
  if (MEDIUM_PRECISION_TYPES.has(type) && (score === null || score >= 0.55)) {
    return { confidence: "medium", reason: "Résultat local à confirmer sur la carte." };
  }
  if (LOW_PRECISION_TYPES.has(type) || score === null || (score !== null && score < 0.55)) {
    return { confidence: "low", reason: "Résultat trop général pour une livraison sans déplacement du repère." };
  }
  return { confidence: "medium", reason: "Résultat à confirmer sur la carte." };
}

function mapItems(items: HereItem[], query: string, searchMethod: SearchMethod) {
  return items.flatMap((item) => {
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const placeName = typeof item.address?.label === "string" ? item.address.label : title;
    const itemLatitude = item.position?.lat;
    const itemLongitude = item.position?.lng;
    if (!title || !validCoordinate(itemLatitude, -90, 90) || !validCoordinate(itemLongitude, -180, 180)
      || (itemLatitude === 0 && itemLongitude === 0) || isGenericAbidjanResult(item, placeName)) return [];

    const classification = classify(item);
    const score = typeof item.scoring?.queryScore === "number" && Number.isFinite(item.scoring.queryScore)
      ? item.scoring.queryScore
      : null;
    return [{
      id: typeof item.id === "string" ? item.id : null,
      provider_title: title,
      place_name: placeName,
      latitude: itemLatitude,
      longitude: itemLongitude,
      distance_meters: typeof item.distance === "number" && Number.isFinite(item.distance) ? item.distance : null,
      relevance: score,
      feature_type: typeof item.resultType === "string" ? item.resultType : null,
      matched_query: query,
      match_confidence: classification.confidence,
      match_reason: classification.reason,
      search_method: searchMethod,
      resolution_id: null as string | null,
    }];
  });
}

function sortResults<T extends { match_confidence: "high" | "medium" | "low"; relevance: number | null; distance_meters: number | null }>(results: T[]): T[] {
  const rank = { high: 0, medium: 1, low: 2 };
  return results.sort((a, b) => rank[a.match_confidence] - rank[b.match_confidence]
    || (b.relevance ?? 0) - (a.relevance ?? 0)
    || (a.distance_meters ?? Number.MAX_SAFE_INTEGER) - (b.distance_meters ?? Number.MAX_SAFE_INTEGER));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return reply({ ok: true });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return reply({ error: "server_not_configured" }, 503);

  const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!bearer) return reply({ error: "unauthorized" }, 401);
  const supabase = createClient(url, service);
  const auth = await supabase.auth.getUser(bearer);
  if (auth.error || !auth.data.user) return reply({ error: "unauthorized" }, 401);

  let body: { query?: unknown; purpose?: unknown; proximity?: { latitude?: unknown; longitude?: unknown } };
  try {
    body = await req.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }

  const query = typeof body.query === "string" ? normalizeQuery(body.query) : "";
  if (query.length < 3 || query.length > 180) return reply({ error: "address_query_invalid" }, 400);
  const purpose: LocationPurpose = body.purpose === "pickup" || body.purpose === "dropoff"
    ? body.purpose
    : "customer_delivery";

  const key = Deno.env.get("HERE_API_KEY")?.trim();
  if (!key) return reply({ error: "here_not_configured" }, 503);

  const latitude = Number(body.proximity?.latitude);
  const longitude = Number(body.proximity?.longitude);
  const hasValidProximity = validCoordinate(latitude, -90, 90)
    && validCoordinate(longitude, -180, 180)
    && !(latitude === 0 && longitude === 0);
  const searchCenter = hasValidProximity ? { latitude, longitude } : DEFAULT_SEARCH_CENTER;
  const providerQuery = enrichedQuery(query);
  const commonParams = {
    at: `${searchCenter.latitude},${searchCenter.longitude}`,
    in: "countryCode:CIV",
    limit: "10",
    lang: "fr-FR",
    apiKey: key,
  };

  const startedAt = Date.now();
  async function callProvider(endpoint: "autocomplete" | "discover", searchQuery: string): Promise<{ body: SearchResponse; method: SearchMethod } | null> {
    const params = new URLSearchParams({ q: searchQuery, ...commonParams });
    try {
      const response = await fetch(`https://${endpoint}.search.hereapi.com/v1/${endpoint}?${params}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        console.error(`here_${endpoint}_failed`, { status: response.status });
        return null;
      }
      const responseBody = await response.json() as SearchResponse;
      return { body: responseBody, method: endpoint === "autocomplete" ? "here_autocomplete" : "here_discover" };
    } catch (error) {
      console.error(`here_${endpoint}_unavailable`, { reason: error instanceof Error ? error.name : "unknown" });
      return null;
    }
  }

  const autocomplete = await callProvider("autocomplete", providerQuery);
  let results = autocomplete ? mapItems(Array.isArray(autocomplete.body.items) ? autocomplete.body.items : [], providerQuery, autocomplete.method) : [];
  if (results.length < 5 || !results.some((result) => result.match_confidence === "high")) {
    const discover = await callProvider("discover", providerQuery);
    if (discover) results = results.concat(mapItems(Array.isArray(discover.body.items) ? discover.body.items : [], providerQuery, discover.method));
  }

  const uniqueResults = new Map<string, typeof results[number]>();
  for (const result of results) {
    const keyForResult = result.id ?? `${result.latitude.toFixed(6)}:${result.longitude.toFixed(6)}:${result.place_name}`;
    const previous = uniqueResults.get(keyForResult);
    if (!previous || (previous.match_confidence === "low" && result.match_confidence !== "low")) uniqueResults.set(keyForResult, result);
  }
  const sortedResults = sortResults([...uniqueResults.values()]).slice(0, 10);
  const hasConfidentMatch = sortedResults.some((result) => result.match_confidence === "high");

  if (sortedResults.length > 0) {
    const { data: resolutions, error: resolutionError } = await supabase
      .from("location_resolutions")
      .insert(sortedResults.map((result) => ({
        user_id: auth.data.user.id,
        purpose,
        source: "geocoded_address",
        provider: "here",
        provider_result_id: result.id,
        query: providerQuery,
        address_label: result.place_name,
        latitude: result.latitude,
        longitude: result.longitude,
        accuracy_m: null,
        confidence: result.match_confidence,
        metadata: {
          feature_type: result.feature_type,
          relevance: result.relevance,
          match_reason: result.match_reason,
          search_method: result.search_method,
        },
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      })))
      .select("id,provider_result_id,latitude,longitude,place_holder:address_label");
    if (resolutionError || !resolutions) {
      console.error("location_resolution_persist_failed", resolutionError?.message ?? "empty_response");
      return reply({ error: "location_resolution_persist_failed" }, 503);
    }
    const resolutionByKey = new Map<string, string>();
    for (const resolution of resolutions) {
      const key = resolution.provider_result_id ?? `${Number(resolution.latitude).toFixed(6)}:${Number(resolution.longitude).toFixed(6)}:${resolution.place_holder}`;
      resolutionByKey.set(key, resolution.id);
    }
    for (const result of sortedResults) {
      const key = result.id ?? `${result.latitude.toFixed(6)}:${result.longitude.toFixed(6)}:${result.place_name}`;
      result.resolution_id = resolutionByKey.get(key) ?? null;
    }
  }

  console.log("here_geocode_completed", {
    resultCount: sortedResults.length,
    confidentResult: hasConfidentMatch,
    proximityProvided: hasValidProximity,
    durationMs: Date.now() - startedAt,
  });

  return reply({
    success: true,
    query,
    interpreted_query: providerQuery,
    intent: "address_or_landmark",
    locality: null,
    neighborhood: null,
    landmark: null,
    results: sortedResults,
    search_method: sortedResults.some((result) => result.search_method === "here_discover")
      ? "here_discover_multi_query"
      : "here_autocomplete",
    here_used: true,
    mapbox_used: false,
    gemini_interpretation_used: false,
    google_maps_grounding_used: false,
    gemini_ranking_used: false,
    candidates_count: sortedResults.length,
    attempted_queries: [providerQuery],
    no_confident_match: !hasConfidentMatch,
  });
});
