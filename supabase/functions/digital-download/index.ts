import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return reply({ ok: true });
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!token) return reply({ error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL"); const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return reply({ error: "server_not_configured" }, 503);
  const service = createClient(url, key);
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return reply({ error: "unauthorized" }, 401);
  let body: { product_id?: unknown; purchase_id?: unknown };
  try { body = await request.json(); } catch { return reply({ error: "invalid_json" }, 400); }
  if (!isUuid(body.product_id)) return reply({ error: "product_id_required" }, 422);
  const purchaseQuery = service.from("digital_purchases").select("id,customer_id,product_id,status").eq("customer_id", auth.user.id).eq("product_id", body.product_id).eq("status", "active");
  const { data: purchase, error: purchaseError } = await (isUuid(body.purchase_id)
    ? purchaseQuery.eq("id", body.purchase_id).maybeSingle()
    : purchaseQuery.order("granted_at", { ascending: false }).limit(1).maybeSingle());
  if (purchaseError) return reply({ error: "purchase_lookup_failed" }, 500);
  if (!purchase) return reply({ error: "digital_purchase_required" }, 403);
  const { data: purchaseFiles, error: fileError } = await service.from("digital_purchase_files").select("id,file_id,file_path,original_file_name,mime_type,file_size_bytes").eq("purchase_id", purchase.id).order("created_at", { ascending: true }).limit(50);
  if (fileError) return reply({ error: "digital_file_lookup_failed" }, 500);
  if (!purchaseFiles?.length) return reply({ error: "digital_file_unavailable" }, 409);
  const files: Array<{ file_id: string; file_name: string; mime_type: string; size_bytes: number; signed_url: string; expires_in_seconds: number }> = [];
  for (const file of purchaseFiles) {
    const requestId = crypto.randomUUID();
    const { error: logError } = await service.from("digital_download_logs").insert({ request_id: requestId, purchase_id: purchase.id, customer_id: auth.user.id, product_id: body.product_id, file_id: file.file_id });
    if (logError) return reply({ error: "digital_download_log_failed" }, 500);
    const { data: signed, error: signedError } = await service.storage.from("digital-files").createSignedUrl(file.file_path, 600, { download: file.original_file_name });
    if (signedError || !signed?.signedUrl) return reply({ error: "digital_download_url_failed" }, 503);
    files.push({ file_id: file.file_id, file_name: file.original_file_name, mime_type: file.mime_type, size_bytes: Number(file.file_size_bytes), signed_url: signed.signedUrl, expires_in_seconds: 600 });
  }
  return reply({ success: true, files });
});
