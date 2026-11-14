import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
function uuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return json({ ok: true });
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return json({ error: "server_not_configured" }, 503);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "")
    .trim();
  if (!token) return json({ error: "unauthorized" }, 401);
  const service = createClient(url, key);
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return json({ error: "unauthorized" }, 401);
  let body: { purchase_id?: unknown; file_id?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!uuid(body.purchase_id) || !uuid(body.file_id)) {
    return json({ error: "purchase_and_file_required" }, 400);
  }
  const { data: purchase, error: purchaseError } = await service.from(
    "digital_purchases",
  ).select("id,customer_id,product_id,status").eq("id", body.purchase_id)
    .maybeSingle();
  if (purchaseError) return json({ error: "purchase_lookup_failed" }, 500);
  if (
    !purchase || purchase.customer_id !== auth.user.id ||
    purchase.status !== "active"
  ) return json({ error: "digital_access_denied" }, 403);
  const { data: file, error: fileError } = await service.from(
    "digital_product_files",
  ).select(
    "id,product_id,storage_bucket,file_path,original_file_name,mime_type",
  ).eq("id", body.file_id).eq("product_id", purchase.product_id).eq(
    "is_current",
    true,
  ).maybeSingle();
  if (fileError) return json({ error: "digital_file_lookup_failed" }, 500);
  if (!file || file.storage_bucket !== "digital-files") {
    return json({ error: "digital_file_not_available" }, 404);
  }
  const requestId = crypto.randomUUID();
  const { error: logError } = await service.from("digital_download_logs")
    .insert({
      purchase_id: purchase.id,
      customer_id: auth.user.id,
      product_id: purchase.product_id,
      file_id: file.id,
      request_id: requestId,
    });
  if (logError) return json({ error: "digital_download_log_failed" }, 500);
  const { data: signed, error: signError } = await service.storage.from(
    "digital-files",
  ).createSignedUrl(file.file_path, 120);
  if (signError || !signed?.signedUrl) {
    return json({ error: "digital_download_url_failed" }, 503);
  }
  return json({
    success: true,
    signed_url: signed.signedUrl,
    expires_in_seconds: 120,
    file_name: file.original_file_name,
    mime_type: file.mime_type,
    request_id: requestId,
  });
});
