// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions use pinned esm.sh imports.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });
function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}
function hasAdminRole(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((role) => String(role).trim() === "admin");
  }
  if (typeof value !== "string") return false;
  const normalized = value.trim();
  if (!normalized) return false;
  const roles = normalized.startsWith("{") && normalized.endsWith("}")
    ? normalized.slice(1, -1).split(",")
    : normalized.split(",");
  return roles.some((role) => role.trim().replace(/^"|"$/g, "") === "admin");
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return reply({ ok: true });
  if (request.method !== "POST") {
    return reply({ error: "method_not_allowed" }, 405);
  }
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return reply({ error: "server_not_configured" }, 503);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "")
    .trim();
  if (!token) return reply({ error: "unauthorized" }, 401);
  const service = createClient(url, key);
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return reply({ error: "unauthorized" }, 401);
  let body: { product_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }
  if (!isUuid(body.product_id)) {
    return reply({ error: "invalid_product_id" }, 422);
  }
  const { data: profile } = await service.from("profiles").select(
    "roles,is_active",
  ).eq("id", auth.user.id).maybeSingle();
  const isAdmin = profile?.is_active === true && hasAdminRole(profile.roles);
  const { data: product, error } = await service.from("digital_products")
    .select("id,owner_id,status").eq("id", body.product_id).maybeSingle();
  if (error) return reply({ error: "product_read_failed" }, 500);
  if (!product) return reply({ error: "product_not_found" }, 404);
  if (!isAdmin && product.owner_id !== auth.user.id) {
    return reply({ error: "forbidden" }, 403);
  }
  const { data: preview, error: previewError } = await service.from(
    "digital_previews",
  ).select("file_path,page_count,mime_type").eq("product_id", product.id).eq(
    "is_current",
    true,
  ).maybeSingle();
  if (previewError) return reply({ error: "preview_read_failed" }, 500);
  if (!preview) return reply({ error: "preview_not_found" }, 404);
  const { data: signed, error: signedError } = await service.storage.from(
    "digital-previews",
  ).createSignedUrl(preview.file_path, 600);
  if (signedError || !signed?.signedUrl) {
    return reply({ error: "preview_url_creation_failed" }, 503);
  }
  return reply({
    success: true,
    signed_url: signed.signedUrl,
    expires_in_seconds: 600,
    page_count: preview.page_count,
    mime_type: preview.mime_type,
  });
});
