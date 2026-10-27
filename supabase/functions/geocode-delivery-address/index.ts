import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" },
});
type Feature = Record<string, unknown>;
type Result = { id: string | null; place_name: string; latitude: number; longitude: number; relevance: number | null; feature_type: string | null; matched_query: string };

async function mapboxSearch(query: string, token: string, proximity?: { latitude?: unknown; longitude?: unknown }): Promise<Result[]> {
  const params = new URLSearchParams({ access_token: token, country: "ci", language: "fr", limit: "5", autocomplete: "true", types: "address,poi,place,locality,neighborhood" });
  const lat = Number(proximity?.latitude), lon = Number(proximity?.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 && !(lat === 0 && lon === 0)) params.set("proximity", `${lon},${lat}`);
  const response = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?${params}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000) });
  let data: { code?: unknown; features?: Feature[] } = {};
  try { data = await response.json(); } catch { /* invalid response */ }
  if (!response.ok) { console.error("mapbox_geocoding_failed", { status: response.status, code: data.code ?? null }); return []; }
  return (data.features ?? []).flatMap((f) => {
    const c = Array.isArray(f.center) ? f.center : [];
    const longitude = typeof c[0] === "number" ? c[0] : null, latitude = typeof c[1] === "number" ? c[1] : null;
    const place = typeof f.place_name === "string" ? f.place_name : null;
    if (longitude === null || latitude === null || !place || (latitude === 0 && longitude === 0)) return [];
    return [{ id: typeof f.id === "string" ? f.id : null, place_name: place, latitude, longitude, relevance: typeof f.relevance === "number" ? f.relevance : null, feature_type: Array.isArray(f.place_type) ? String(f.place_type[0] ?? "") : null, matched_query: query }];
  });
}
async function expandQuery(query: string, apiKey: string): Promise<string[]> {
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent", {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(3500),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: "Tu aides à rechercher des lieux réels en Côte d'Ivoire. Retourne uniquement un JSON valide {\"queries\":[\"...\"]} contenant au maximum 3 variantes courtes de la requête, en conservant les noms propres et en corrigeant seulement les fautes probables, espaces, accents ou alias locaux. Ne donne jamais d'adresse ni de coordonnées inventées. Pas d'explication." }] },
      contents: [{ role: "user", parts: [{ text: query }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1, maxOutputTokens: 120 },
    }),
  });
  if (!response.ok) { console.error("gemini_query_expansion_failed", { status: response.status }); return []; }
  const data = await response.json();
  const raw = data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.queries) ? parsed.queries.filter((v: unknown): v is string => typeof v === "string").map((v: string) => v.trim().slice(0, 180)).filter((v: string) => v.length >= 3 && v.toLowerCase() !== query.toLowerCase()).slice(0, 3) : [];
  } catch { console.error("gemini_query_expansion_invalid_json"); return []; }
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL"), serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "server_not_configured" }, 503);
  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: userData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !userData.user) return json({ error: "unauthorized" }, 401);
  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "geocoding_not_configured" }, 503);
  let body: { query?: unknown; proximity?: { latitude?: unknown; longitude?: unknown } };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const query = typeof body.query === "string" ? body.query.trim().replace(/\s+/g, " ") : "";
  if (query.length < 3 || query.length > 180) return json({ error: "address_query_invalid" }, 400);
  let results: Result[] = [];
  try { results = await mapboxSearch(query, mapboxToken, body.proximity); } catch { console.error("mapbox_geocoding_unreachable"); }
  let usedGemini = false;
  if (results.length === 0) {
    const geminiKey = Deno.env.get("GEMINI_API_KEY")?.trim();
    if (geminiKey) {
      const variants = await expandQuery(query, geminiKey).catch(() => []);
      usedGemini = variants.length > 0;
      for (const variant of variants) {
        try { results.push(...await mapboxSearch(variant, mapboxToken, body.proximity)); if (results.length >= 5) break; }
        catch { /* try next variant */ }
      }
    }
  }
  const seen = new Set<string>();
  results = results.filter((item) => { const k = `${item.latitude.toFixed(6)},${item.longitude.toFixed(6)}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
  return json({ success: true, query, results, search_method: results.length === 0 ? "mapbox_no_match" : (usedGemini ? "gemini_query_expansion_mapbox" : "mapbox"), gemini_expansion_used: usedGemini });
});
