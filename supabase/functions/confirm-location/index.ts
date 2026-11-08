import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

type ConfirmationMethod = "exact_match" | "manual_pin";

type LocationResolution = {
  id: string;
  user_id: string;
  purpose: string;
  source: "gps" | "geocoded_address" | "manual_pin";
  provider: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  confidence: "high" | "medium" | "low" | null;
  expires_at: string;
  confirmed_at: string | null;
  consumed_at: string | null;
};

const MAX_PIN_DISPLACEMENT_M = 1000;
const MAX_EXACT_MATCH_DRIFT_M = 50;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function coordinate(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function parsePoint(latitude: unknown, longitude: unknown): { latitude: number; longitude: number } | null {
  if (!coordinate(latitude, -90, 90) || !coordinate(longitude, -180, 180) ||
    (latitude === 0 && longitude === 0)) return null;
  return { latitude, longitude };
}

function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const earthRadius = 6371008.8;
  const toRadians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(Math.min(1, a)));
}

function parseMethod(value: unknown): ConfirmationMethod | null {
  return value === "exact_match" || value === "manual_pin" ? value : null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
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
    resolution_id?: unknown;
    confirmation_latitude?: unknown;
    confirmation_longitude?: unknown;
    confirmation_method?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  if (!isUuid(body.resolution_id)) return json({ error: "resolution_id_required" }, 400);
  const method = parseMethod(body.confirmation_method);
  if (!method) return json({ error: "invalid_confirmation_method" }, 422);

  const { data: resolution, error: lookupError } = await service
    .from("location_resolutions")
    .select("id,user_id,purpose,source,provider,latitude,longitude,accuracy_m,confidence,expires_at,confirmed_at,consumed_at")
    .eq("id", body.resolution_id)
    .eq("user_id", auth.user.id)
    .maybeSingle() as { data: LocationResolution | null; error: unknown };

  if (lookupError) return json({ error: "location_resolution_lookup_failed" }, 500);
  if (!resolution) return json({ error: "location_resolution_not_found" }, 404);

  if (resolution.confirmed_at || resolution.consumed_at || new Date(resolution.expires_at).getTime() <= Date.now()) {
    return json({ error: "location_resolution_not_confirmable" }, 409);
  }
  if (resolution.source === "gps" && (resolution.accuracy_m === null || resolution.accuracy_m > 1000)) {
    return json({ error: "location_gps_accuracy_insufficient" }, 422);
  }

  const suppliedLatitude = body.confirmation_latitude;
  const suppliedLongitude = body.confirmation_longitude;
  let confirmedLatitude = resolution.latitude;
  let confirmedLongitude = resolution.longitude;

  if (method === "manual_pin") {
    const suppliedPoint = parsePoint(suppliedLatitude, suppliedLongitude);
    if (!suppliedPoint) {
      return json({ error: "invalid_confirmation_coordinates" }, 422);
    }
    const displacement = distanceMeters(
      resolution.latitude,
      resolution.longitude,
      suppliedPoint.latitude,
      suppliedPoint.longitude,
    );
    if (displacement > MAX_PIN_DISPLACEMENT_M) {
      return json({ error: "location_pin_displacement_too_large", max_displacement_m: MAX_PIN_DISPLACEMENT_M }, 422);
    }
    confirmedLatitude = suppliedPoint.latitude;
    confirmedLongitude = suppliedPoint.longitude;
  } else if (suppliedLatitude !== undefined || suppliedLongitude !== undefined) {
    const suppliedPoint = parsePoint(suppliedLatitude, suppliedLongitude);
    if (!suppliedPoint) {
      return json({ error: "invalid_confirmation_coordinates" }, 422);
    }
    const drift = distanceMeters(
      resolution.latitude,
      resolution.longitude,
      suppliedPoint.latitude,
      suppliedPoint.longitude,
    );
    if (drift > MAX_EXACT_MATCH_DRIFT_M) {
      return json({ error: "location_exact_match_drift_too_large", max_drift_m: MAX_EXACT_MATCH_DRIFT_M }, 422);
    }
    confirmedLatitude = suppliedPoint.latitude;
    confirmedLongitude = suppliedPoint.longitude;
  }

  const confirmedAt = new Date().toISOString();
  const { data: confirmed, error: updateError } = await service
    .from("location_resolutions")
    .update({
      confirmed_latitude: confirmedLatitude,
      confirmed_longitude: confirmedLongitude,
      confirmation_method: method,
      confirmed_at: confirmedAt,
      updated_at: confirmedAt,
    })
    .eq("id", resolution.id)
    .eq("user_id", auth.user.id)
    .is("confirmed_at", null)
    .is("consumed_at", null)
    .gt("expires_at", confirmedAt)
    .select("id,purpose,source,provider,latitude,longitude,accuracy_m,confidence,confirmed_latitude,confirmed_longitude,confirmation_method,confirmed_at,expires_at")
    .maybeSingle();

  if (updateError) return json({ error: "location_resolution_confirmation_failed" }, 500);
  if (!confirmed) return json({ error: "location_resolution_not_confirmable" }, 409);

  return json({
    success: true,
    resolution_id: confirmed.id,
    purpose: confirmed.purpose,
    source: confirmed.source,
    provider: confirmed.provider,
    latitude: confirmed.confirmed_latitude,
    longitude: confirmed.confirmed_longitude,
    accuracy_m: confirmed.accuracy_m,
    confidence: confirmed.confidence,
    confirmation_method: confirmed.confirmation_method,
    confirmed_at: confirmed.confirmed_at,
    expires_at: confirmed.expires_at,
  });
});
