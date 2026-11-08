import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function validCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const mapboxToken = Deno.env.get("MAPBOX_ACCESS_TOKEN")?.trim();
  if (!supabaseUrl || !serviceRoleKey || !mapboxToken) return json({ error: "map_backend_not_configured" }, 503);

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const service = createClient(supabaseUrl, serviceRoleKey);
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return json({ error: "unauthorized" }, 401);

  let body: { latitude?: unknown; longitude?: unknown; zoom?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const latitude = body.latitude;
  const longitude = body.longitude;
  const zoom = body.zoom === undefined ? 16 : Number(body.zoom);
  if (!validCoordinate(latitude, -85.0511, 85.0511) || !validCoordinate(longitude, -180, 180) ||
    (latitude === 0 && longitude === 0)) return json({ error: "invalid_coordinates" }, 422);
  if (!Number.isInteger(zoom) || zoom < 12 || zoom > 19) return json({ error: "invalid_zoom" }, 422);

  const marker = `pin-s-e63946(${longitude},${latitude})`;
  const center = `${longitude},${latitude},${zoom},0`;
  const providerUrl = `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/${marker}/${center}/800x400@2x?logo=false&attribution=false&access_token=${encodeURIComponent(mapboxToken)}`;
  let providerResponse: Response;
  try {
    providerResponse = await fetch(providerUrl, { headers: { Accept: "image/png,image/*" } });
  } catch {
    return json({ error: "map_provider_unreachable" }, 502);
  }
  if (!providerResponse.ok) {
    console.error("mapbox_static_map_failed", { status: providerResponse.status });
    return json({ error: "map_provider_failed" }, 502);
  }

  const image = await providerResponse.arrayBuffer();
  return new Response(image, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": providerResponse.headers.get("content-type") ?? "image/png",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
