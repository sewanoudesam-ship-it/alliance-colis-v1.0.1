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

  let body: { query?: unknown; proximity?: { latitude?: unknown; longitude?: unknown } };
  try {
    body = await req.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }

  const query = typeof body.query === "string" ? body.query.trim().replace(/\s+/g, " ") : "";
  if (query.length < 3 || query.length > 180) return reply({ error: "address_query_invalid" }, 400);

  const key = Deno.env.get("HERE_API_KEY")?.trim();
  if (!key) return reply({ error: "here_not_configured" }, 503);

  const latitude = Number(body.proximity?.latitude);
  const longitude = Number(body.proximity?.longitude);
  const hasValidProximity = Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && latitude >= -90
    && latitude <= 90
    && longitude >= -180
    && longitude <= 180
    && !(latitude === 0 && longitude === 0);
  const searchCenter = hasValidProximity
    ? { latitude, longitude }
    : DEFAULT_SEARCH_CENTER;

  // Same HERE Discover contract as the verified Termux calls: exact q, at, limit, lang, apiKey.
  const params = new URLSearchParams({
    q: query,
    at: `${searchCenter.latitude},${searchCenter.longitude}`,
    limit: "10",
    lang: "fr-FR",
    apiKey: key,
  });

  const requestStartedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(`https://discover.search.hereapi.com/v1/discover?${params}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    console.error("here_discover_unavailable", { reason: error instanceof Error ? error.name : "unknown" });
    return reply({ error: "here_search_unavailable", retryable: true }, 502);
  }

  if (!response.ok) {
    let providerError: string | null = null;
    try {
      const body = await response.json();
      providerError = typeof body?.error === "string" ? body.error.slice(0, 80) : null;
    } catch { /* never log the request URL or API key */ }
    console.error("here_discover_failed", { status: response.status, providerError });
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

  const results = (Array.isArray(providerBody.items) ? providerBody.items : []).flatMap((item) => {
    const title = typeof item.title === "string" ? item.title : "";
    const itemLatitude = item.position?.lat;
    const itemLongitude = item.position?.lng;
    if (!title || typeof itemLatitude !== "number" || !Number.isFinite(itemLatitude)
      || typeof itemLongitude !== "number" || !Number.isFinite(itemLongitude)
      || itemLatitude < -90 || itemLatitude > 90
      || itemLongitude < -180 || itemLongitude > 180
      || (itemLatitude === 0 && itemLongitude === 0)) return [];

    return [{
      id: typeof item.id === "string" ? item.id : null,
      provider_title: title,
      place_name: typeof item.address?.label === "string" ? item.address.label : title,
      latitude: itemLatitude,
      longitude: itemLongitude,
      distance_meters: typeof item.distance === "number" && Number.isFinite(item.distance) ? item.distance : null,
      relevance: typeof item.scoring?.queryScore === "number" && Number.isFinite(item.scoring.queryScore)
        ? item.scoring.queryScore
        : null,
      feature_type: typeof item.resultType === "string" ? item.resultType : null,
      matched_query: query,
    }];
  });
  console.log("here_discover_completed", {
    status: response.status,
    resultCount: results.length,
    proximityProvided: hasValidProximity,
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
