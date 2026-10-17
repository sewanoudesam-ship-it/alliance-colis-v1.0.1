import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  },
});

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const { data: userData } = await supabase.auth.getUser(token);
  if (!userData.user) return json({ error: "unauthorized" }, 401);

  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!mapboxToken) return json({ error: "geocoding_not_configured" }, 503);

  let body: { query?: unknown; proximity?: { latitude?: unknown; longitude?: unknown } };
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const query = typeof body.query === "string" ? body.query.trim() : "";
  if (query.length < 3 || query.length > 180) return json({ error: "address_query_invalid" }, 400);

  const params = new URLSearchParams({
    access_token: mapboxToken,
    country: "ci",
    language: "fr",
    limit: "5",
    autocomplete: "false",
    types: "address,poi,place,locality,neighborhood",
  });
  const proximityLatitude = Number(body.proximity?.latitude);
  const proximityLongitude = Number(body.proximity?.longitude);
  if (Number.isFinite(proximityLatitude) && Number.isFinite(proximityLongitude)
    && proximityLatitude >= -90 && proximityLatitude <= 90
    && proximityLongitude >= -180 && proximityLongitude <= 180
    && !(proximityLatitude === 0 && proximityLongitude === 0)) {
    params.set("proximity", `${proximityLongitude},${proximityLatitude}`);
  }
  const url = `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?${params}`;
  let response: Response;
  try { response = await fetch(url, { headers: { Accept: "application/json" } }); }
  catch { return json({ error: "geocoding_provider_unreachable" }, 502); }

  let providerBody: { code?: unknown; message?: unknown; features?: Array<Record<string, unknown>> } = {};
  try { providerBody = await response.json(); } catch { /* handled below */ }
  if (!response.ok) {
    console.error("mapbox_geocoding_failed", {
      status: response.status,
      code: typeof providerBody.code === "string" ? providerBody.code : null,
      message: typeof providerBody.message === "string" ? providerBody.message.slice(0, 160) : null,
    });
    return json({
      success: false,
      error: "geocoding_provider_failed",
      provider_status: response.status,
      provider_code: typeof providerBody.code === "string" ? providerBody.code : null,
    });
  }

  const results = (providerBody.features ?? []).flatMap((feature) => {
    const center = Array.isArray(feature.center) ? feature.center : [];
    const longitude = typeof center[0] === "number" ? center[0] : null;
    const latitude = typeof center[1] === "number" ? center[1] : null;
    const placeName = typeof feature.place_name === "string" ? feature.place_name : null;
    if (longitude === null || latitude === null || !placeName || (latitude === 0 && longitude === 0)) return [];
    return [{
      id: typeof feature.id === "string" ? feature.id : null,
      place_name: placeName,
      latitude,
      longitude,
      relevance: typeof feature.relevance === "number" ? feature.relevance : null,
      feature_type: Array.isArray(feature.place_type) ? feature.place_type[0] : null,
    }];
  });

  return json({ success: true, query, results });
});
