import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const MODEL = "gemini-3.8-flash";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  },
});

type Feature = Record<string, unknown>;
type GeoResult = {
  id: string | null;
  place_name: string;
  latitude: number;
  longitude: number;
  relevance: number | null;
  feature_type: string | null;
  matched_query: string;
  match_confidence?: "high" | "medium" | "low";
  match_reason?: string;
};

async function geminiJson<T>(apiKey: string, system: string, input: unknown, timeoutMs = 12000): Promise<T> {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 500 },
    }),
  });
  if (!response.ok) {
    let providerCode: string | null = null;
    let providerMessage: string | null = null;
    try {
      const errorBody = await response.json();
      providerCode = typeof errorBody?.error?.status === "string" ? errorBody.error.status : null;
      providerMessage = typeof errorBody?.error?.message === "string" ? errorBody.error.message.slice(0, 180) : null;
    } catch { /* do not expose raw provider response */ }
    console.error("gemini_request_failed", { status: response.status, providerCode, providerMessage });
    throw new Error(`gemini_http_${response.status}`);
  }
  const payload = await response.json();
  const raw = payload?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  if (!raw.trim()) {
    console.error("gemini_empty_response", { finishReason: payload?.candidates?.[0]?.finishReason ?? null });
    throw new Error("gemini_empty_response");
  }
  try { return JSON.parse(raw) as T; }
  catch {
    console.error("gemini_invalid_json_response");
    throw new Error("gemini_invalid_json");
  }
}

async function mapboxSearch(query: string, token: string, proximity?: { latitude?: unknown; longitude?: unknown }): Promise<GeoResult[]> {
  const params = new URLSearchParams({
    access_token: token, country: "ci", language: "fr", limit: "5",
    autocomplete: "true", types: "address,poi,place,locality,neighborhood",
  });
  const lat = Number(proximity?.latitude), lon = Number(proximity?.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 &&
      lon >= -180 && lon <= 180 && !(lat === 0 && lon === 0)) {
    params.set("proximity", `${lon},${lat}`);
  }
  const response = await fetch(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?${params}`,
    { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) },
  );
  let data: { code?: unknown; features?: Feature[] } = {};
  try { data = await response.json(); } catch { /* provider returned invalid JSON */ }
  if (!response.ok) {
    console.error("mapbox_geocoding_failed", { status: response.status, code: data.code ?? null });
    return [];
  }
  return (data.features ?? []).flatMap((f) => {
    const c = Array.isArray(f.center) ? f.center : [];
    const longitude = typeof c[0] === "number" ? c[0] : null;
    const latitude = typeof c[1] === "number" ? c[1] : null;
    const place = typeof f.place_name === "string" ? f.place_name : null;
    if (longitude === null || latitude === null || !place || (latitude === 0 && longitude === 0)) return [];
    return [{
      id: typeof f.id === "string" ? f.id : null,
      place_name: place,
      latitude,
      longitude,
      relevance: typeof f.relevance === "number" ? f.relevance : null,
      feature_type: Array.isArray(f.place_type) ? String(f.place_type[0] ?? "") : null,
      matched_query: query,
    }];
  });
}

async function interpretQuery(query: string, apiKey: string): Promise<{ normalized_query: string; search_queries: string[]; intent: string; locality: string | null; neighborhood: string | null; landmark: string | null }> {
  const system = `Tu es un assistant de recherche de lieux en Côte d'Ivoire. Interprète la requête, ne devine pas l'existence d'un lieu. Réponds uniquement en JSON avec les clés normalized_query, search_queries (maximum 4 variantes distinctes, courtes et utiles, incluant si pertinent une version avec "Abidjan, Côte d'Ivoire"), intent, locality, neighborhood, landmark. Conserve les noms propres et repères locaux. Ne fabrique jamais d'adresse ni de coordonnées. Si un élément est inconnu, utilise null. La requête originale doit rester prioritaire.`;
  const result = await geminiJson<{
    normalized_query?: unknown; search_queries?: unknown; intent?: unknown;
    locality?: unknown; neighborhood?: unknown; landmark?: unknown;
  }>(apiKey, system, { query, country: "Côte d'Ivoire", language: "fr" });
  const variants = Array.isArray(result.search_queries)
    ? result.search_queries.filter((v): v is string => typeof v === "string").map((v) => v.trim().replace(/\s+/g, " ")).filter((v) => v.length >= 3 && v.length <= 180)
    : [];
  return {
    normalized_query: typeof result.normalized_query === "string" ? result.normalized_query.trim().slice(0, 180) : query,
    search_queries: [...new Set([query, ...(typeof result.normalized_query === "string" ? [result.normalized_query] : []), ...variants])].filter((v) => v.length >= 3 && v.length <= 180).slice(0, 5),
    intent: typeof result.intent === "string" ? result.intent.slice(0, 80) : "address_or_landmark",
    locality: typeof result.locality === "string" ? result.locality.slice(0, 100) : null,
    neighborhood: typeof result.neighborhood === "string" ? result.neighborhood.slice(0, 100) : null,
    landmark: typeof result.landmark === "string" ? result.landmark.slice(0, 120) : null,
  };
}

async function rankCandidates(query: string, interpretation: Awaited<ReturnType<typeof interpretQuery>>, candidates: GeoResult[], apiKey: string): Promise<GeoResult[]> {
  if (candidates.length === 0) return [];
  const system = `Tu évalues la pertinence de candidats géographiques pour une recherche en Côte d'Ivoire. Tu ne dois PAS inventer d'informations ni modifier les coordonnées. Retourne uniquement un JSON { "ranked": [{ "index": number, "confidence": "high"|"medium"|"low", "reason": string }] }. Utilise seulement les index reçus. Privilégie le repère et le quartier demandés, puis la commune. Une correspondance de commune seule ne suffit pas pour une demande de carrefour précis. Si le nom exact ou la zone est incompatible, confidence low. Le classement est une évaluation textuelle, pas une preuve d'existence.`;
  const input = {
    original_query: query,
    interpretation: { locality: interpretation.locality, neighborhood: interpretation.neighborhood, landmark: interpretation.landmark, intent: interpretation.intent },
    candidates: candidates.map((c, index) => ({
      index, name: c.place_name, type: c.feature_type, provider_relevance: c.relevance,
      latitude: c.latitude, longitude: c.longitude,
    })),
  };
  const ranked = await geminiJson<{ ranked?: Array<{ index?: number; confidence?: string; reason?: string }> }>(apiKey, system, input, 6000);
  if (!Array.isArray(ranked.ranked)) return candidates;
  const byIndex = new Map<number, { confidence: "high" | "medium" | "low"; reason: string }>();
  for (const item of ranked.ranked) {
    if (!Number.isInteger(item.index) || (item.index as number) < 0 || (item.index as number) >= candidates.length) continue;
    const confidence = item.confidence === "high" || item.confidence === "medium" ? item.confidence : "low";
    byIndex.set(item.index as number, { confidence, reason: typeof item.reason === "string" ? item.reason.slice(0, 180) : "" });
  }
  return candidates.map((candidate, index) => ({
    ...candidate,
    match_confidence: byIndex.get(index)?.confidence ?? "low",
    match_reason: byIndex.get(index)?.reason ?? "Pertinence non confirmée par Gemini.",
  })).sort((a, b) => {
    const score = (x: GeoResult) => x.match_confidence === "high" ? 3 : x.match_confidence === "medium" ? 2 : 1;
    return score(b) - score(a) || (b.relevance ?? 0) - (a.relevance ?? 0);
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "server_not_configured" }, 503);
  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const bearer = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!bearer) return json({ error: "unauthorized" }, 401);
  const { data: userData, error: authError } = await supabase.auth.getUser(bearer);
  if (authError || !userData.user) return json({ error: "unauthorized" }, 401);

  let body: { query?: unknown; proximity?: { latitude?: unknown; longitude?: unknown } };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const query = typeof body.query === "string" ? body.query.trim().replace(/\s+/g, " ") : "";
  if (query.length < 3 || query.length > 180) return json({ error: "address_query_invalid" }, 400);

  const geminiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!geminiKey) return json({ error: "gemini_not_configured" }, 503);
  if (!mapboxToken) return json({ error: "geocoding_not_configured" }, 503);

  let interpretation: Awaited<ReturnType<typeof interpretQuery>>;
  try {
    // Gemini is now the first step for every valid address query.
    interpretation = await interpretQuery(query, geminiKey);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown";
    console.error("gemini_interpretation_failed", { reason });
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    // Gemini enriches and ranks the search, but it must not block a real
    // provider result. Mapbox remains the sole source of coordinates.
    try {
      const fallback = await mapboxSearch(query, mapboxToken, body.proximity);
      const fallbackResults = fallback.map((candidate) => ({
        ...candidate,
        match_confidence: "low" as const,
        match_reason: "Résultat Mapbox direct ; interprétation Gemini indisponible, confirmation utilisateur requise.",
      }));
      if (fallbackResults.length > 0) {
        return json({
          success: true,
          query,
          interpreted_query: query,
          intent: "address_or_landmark",
          locality: null,
          neighborhood: null,
          landmark: null,
          results: fallbackResults.slice(0, 5),
          search_method: "mapbox_fallback_after_gemini_error",
          gemini_interpretation_used: false,
          gemini_ranking_used: false,
          candidates_count: fallbackResults.length,
          attempted_queries: [query],
          no_confident_match: true,
        });
      }
    } catch {
      console.error("mapbox_fallback_after_gemini_failed");
    }
    return json({
      error: timedOut ? "gemini_timeout" : "gemini_search_unavailable",
      message: timedOut
        ? "Gemini met trop de temps à répondre. Réessayez dans quelques secondes."
        : "Gemini n'a pas pu interpréter cette recherche.",
      retryable: true,
    }, timedOut ? 504 : 502);
  }

  const candidateMap = new Map<string, GeoResult>();
  const attempted: string[] = [];
  for (const searchQuery of interpretation.search_queries.slice(0, 5)) {
    attempted.push(searchQuery);
    try {
      const found = await mapboxSearch(searchQuery, mapboxToken, body.proximity);
      for (const item of found) {
        const key = `${item.latitude.toFixed(6)},${item.longitude.toFixed(6)}`;
        if (!candidateMap.has(key)) candidateMap.set(key, item);
      }
    } catch {
      console.error("mapbox_search_unreachable");
    }
    if (candidateMap.size >= 15) break;
  }

  const candidates = [...candidateMap.values()].slice(0, 15);
  let ranked: GeoResult[] = [];
  if (candidates.length) {
    try {
      // Gemini evaluates candidates even when the initial Mapbox query returned results.
      ranked = await rankCandidates(query, interpretation, candidates, geminiKey);
    } catch {
      console.error("gemini_candidate_ranking_failed");
      ranked = candidates.map((candidate) => ({ ...candidate, match_confidence: "low" as const, match_reason: "Évaluation Gemini indisponible ; correspondance non confirmée." }));
    }
  }

  const confident = ranked.filter((r) => r.match_confidence !== "low");
  return json({
    success: true,
    query,
    interpreted_query: interpretation.normalized_query,
    intent: interpretation.intent,
    locality: interpretation.locality,
    neighborhood: interpretation.neighborhood,
    landmark: interpretation.landmark,
    results: confident.length ? confident.slice(0, 5) : ranked.slice(0, 5),
    search_method: "gemini_first_multi_query",
    gemini_interpretation_used: true,
    gemini_ranking_used: candidates.length > 0 && ranked.some((r) => r.match_reason !== "Évaluation Gemini indisponible ; correspondance non confirmée."),
    candidates_count: candidates.length,
    attempted_queries: attempted,
    no_confident_match: candidates.length > 0 && confident.length === 0,
  });
});
