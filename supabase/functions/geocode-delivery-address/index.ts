import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const DEFAULT_SEARCH_CENTER = { latitude: 5.3599517, longitude: -4.0082563 };
const cors = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });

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

  // Preserve the user's exact input; do not synthesize fallback queries.
  const queries = [query];
  const found = new Map<string, Record<string, unknown>>();
  const attempted: string[] = [];
  let failures = 0;

  for (const searchQuery of queries) {
    attempted.push(searchQuery);
    const params = new URLSearchParams({
      q: searchQuery,
      in: "countryCode:CIV",
      at: `${searchCenter.latitude},${searchCenter.longitude}`,
      limit: "10",
      lang: "fr-FR",
      apiKey: key,
    });

    try {
      const response = await fetch(`https://discover.search.hereapi.com/v1/discover?${params}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        failures++;
        console.error("here_discover_failed", { status: response.status });
        continue;
      }

      const data = await response.json();
      for (const item of Array.isArray(data.items) ? data.items : []) {
        const position = item.position ?? {};
        const itemLatitude = Number(position.lat);
        const itemLongitude = Number(position.lng);
        const title = typeof item.title === "string" ? item.title : "";
        const label = typeof item.address?.label === "string" ? item.address.label : title;
        if (!title || !Number.isFinite(itemLatitude) || !Number.isFinite(itemLongitude)
          || itemLatitude < -90 || itemLatitude > 90
          || itemLongitude < -180 || itemLongitude > 180
          || (itemLatitude === 0 && itemLongitude === 0)) continue;

        const id = `${itemLatitude.toFixed(6)},${itemLongitude.toFixed(6)}`;
        if (!found.has(id)) {
          found.set(id, {
            id: typeof item.id === "string" ? item.id : null,
            place_name: label,
            latitude: itemLatitude,
            longitude: itemLongitude,
            relevance: typeof item.scoring?.queryScore === "number" ? item.scoring.queryScore : null,
            feature_type: typeof item.resultType === "string" ? item.resultType : null,
            matched_query: searchQuery,
            match_confidence: typeof item.scoring?.queryScore === "number" && item.scoring.queryScore >= 0.8
              ? "high"
              : "medium",
            match_reason: "Résultat HERE Discover ; vérifiez le repère et le quartier avant confirmation.",
          });
        }
      }
    } catch (error) {
      failures++;
      console.error("here_discover_unavailable", { reason: error instanceof Error ? error.name : "unknown" });
    }
    if (found.size >= 15) break;
  }

  const results = [...found.values()]
    .sort((a, b) => Number(b.relevance ?? 0) - Number(a.relevance ?? 0))
    .slice(0, 5);
  if (!results.length && failures === queries.length) {
    return reply({
      error: "here_search_unavailable",
      message: "La recherche HERE est temporairement indisponible.",
      retryable: true,
    }, 502);
  }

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
    candidates_count: found.size,
    attempted_queries: attempted,
    no_confident_match: results.length === 0 || !results.some((result) => result.match_confidence === "high"),
  });
});
