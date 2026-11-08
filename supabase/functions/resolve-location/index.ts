import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Purpose = "customer_delivery" | "pickup" | "dropoff" | "courier_navigation";
type Source = "gps" | "manual_pin";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function validCoordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function validPurpose(value: unknown): value is Purpose {
  return value === "customer_delivery" || value === "pickup" || value === "dropoff" || value === "courier_navigation";
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "backend_not_configured" }, 503);

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "unauthorized" }, 401);
  const service = createClient(supabaseUrl, serviceRoleKey);
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return json({ error: "unauthorized" }, 401);

  let body: {
    purpose?: unknown;
    source?: unknown;
    latitude?: unknown;
    longitude?: unknown;
    accuracy_m?: unknown;
    address_label?: unknown;
    query?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const purpose = body.purpose;
  const source = body.source;
  const latitude = body.latitude;
  const longitude = body.longitude;
  const accuracy = body.accuracy_m === null || body.accuracy_m === undefined ? null : Number(body.accuracy_m);
  if (!validPurpose(purpose)) return json({ error: "invalid_location_purpose" }, 422);
  if (source !== "gps" && source !== "manual_pin") return json({ error: "invalid_location_source" }, 422);
  if (!validCoordinate(latitude, -90, 90) || !validCoordinate(longitude, -180, 180) || (latitude === 0 && longitude === 0)) {
    return json({ error: "invalid_coordinates" }, 422);
  }
  if (source === "gps" && (accuracy === null || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 1000)) {
    return json({ error: "location_gps_accuracy_insufficient" }, 422);
  }
  if (source === "manual_pin" && accuracy !== null) return json({ error: "manual_pin_accuracy_not_allowed" }, 422);

  const now = Date.now();
  const expiresAt = new Date(now + 10 * 60 * 1000).toISOString();
  const { data: resolution, error: insertError } = await service
    .from("location_resolutions")
    .insert({
      user_id: auth.user.id,
      purpose,
      source,
      provider: source === "gps" ? "browser_gps" : "alliance_server_pin",
      query: typeof body.query === "string" ? body.query.trim().slice(0, 180) || null : null,
      address_label: typeof body.address_label === "string" ? body.address_label.trim().slice(0, 300) || null : null,
      latitude,
      longitude,
      accuracy_m: accuracy,
      confidence: source === "gps" ? "high" : null,
      metadata: { created_by: "resolve-location" },
      expires_at: expiresAt,
    })
    .select("id,purpose,source,latitude,longitude,accuracy_m,confidence,expires_at")
    .single();

  if (insertError || !resolution) {
    console.error("location_resolution_insert_failed", insertError?.message ?? "empty_response");
    return json({ error: "location_resolution_persist_failed" }, 503);
  }
  return json({ success: true, resolution_id: resolution.id, ...resolution });
});
