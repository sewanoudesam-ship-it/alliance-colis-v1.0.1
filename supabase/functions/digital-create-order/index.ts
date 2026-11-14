import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
function normalizePhone(value: unknown): string | null { if (typeof value !== "string") return null; const digits = value.replace(/\D/g, ""); if (digits.startsWith("225") && digits.length === 13) return digits; if (digits.length === 10 && digits.startsWith("0")) return `225${digits}`; if (digits.length === 9) return `2250${digits}`; return null; }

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
  let body: { product_id?: unknown; phone?: unknown };
  try { body = await request.json(); } catch { return reply({ error: "invalid_json" }, 400); }
  if (!isUuid(body.product_id)) return reply({ error: "product_id_required" }, 422);
  const phone = normalizePhone(body.phone);
  if (!phone) return reply({ error: "valid_ivory_coast_phone_required" }, 400);
  const { data: owned, error: ownedError } = await service.from("digital_purchases").select("id").eq("customer_id", auth.user.id).eq("product_id", body.product_id).eq("status", "active").limit(1).maybeSingle();
  if (ownedError) return reply({ error: "purchase_lookup_failed" }, 500);
  if (owned) return reply({ error: "digital_product_already_owned", purchase_id: owned.id }, 409);
  const { data: product, error: productError } = await service.from("digital_products").select("id,shop_id,owner_id,name,price,promotional_price,is_free,post_purchase_instructions,status").eq("id", body.product_id).maybeSingle();
  if (productError) return reply({ error: "product_lookup_failed" }, 500);
  if (!product || product.status !== "published") return reply({ error: "digital_product_unavailable" }, 409);
  const price = product.is_free ? 0 : Number(product.promotional_price ?? product.price);
  if (!Number.isSafeInteger(price) || price < 0 || (!product.is_free && price <= 0)) return reply({ error: "digital_product_price_invalid" }, 409);
  const { data: shop, error: shopError } = await service.from("shops").select("id,status").eq("id", product.shop_id).maybeSingle();
  if (shopError) return reply({ error: "shop_lookup_failed" }, 500);
  if (!shop || shop.status !== "approved") return reply({ error: "digital_shop_unavailable" }, 409);
  const { data: files, error: fileError } = await service.from("digital_product_files").select("id,file_path,original_file_name,mime_type,file_size_bytes").eq("product_id", product.id).eq("is_current", true).order("sort_order", { ascending: true }).order("created_at", { ascending: true }).limit(50);
  if (fileError) return reply({ error: "digital_file_lookup_failed" }, 500);
  if (!files?.length) return reply({ error: "digital_file_unavailable" }, 409);
  const { data: order, error: orderError } = await service.from("digital_orders").insert({ customer_id: auth.user.id, customer_phone: phone, status: product.is_free ? "completed" : "pending_payment", subtotal: price, total_amount: price, ...(product.is_free ? { delivered_at: new Date().toISOString(), completed_at: new Date().toISOString() } : {}) }).select("id,customer_id,status,subtotal,total_amount,created_at,paid_at,delivered_at,completed_at").single();
  if (orderError || !order) return reply({ error: "digital_order_create_failed" }, 500);
  const { data: item, error: itemError } = await service.from("digital_order_items").insert({ order_id: order.id, product_id: product.id, shop_id: product.shop_id, seller_id: product.owner_id, product_name: product.name, unit_price: price, quantity: 1, subtotal: price }).select("id,product_id,product_name,unit_price,subtotal").single();
  if (itemError || !item) { await service.from("digital_orders").delete().eq("id", order.id); return reply({ error: "digital_order_item_create_failed" }, 500); }
  if (product.is_free) {
    const { data: purchase, error: purchaseError } = await service.from("digital_purchases").insert({ order_item_id: item.id, customer_id: auth.user.id, product_id: product.id, status: "active" }).select("id").single();
    if (purchaseError || !purchase) return reply({ error: "free_purchase_create_failed" }, 500);
    const snapshots = files.map((file) => ({ purchase_id: purchase.id, file_id: file.id, original_file_name: file.original_file_name, mime_type: file.mime_type, file_size_bytes: file.file_size_bytes, file_path: file.file_path }));
    const { error: snapshotError } = await service.from("digital_purchase_files").insert(snapshots);
    if (snapshotError) return reply({ error: "free_purchase_files_create_failed" }, 500);
  }
  return reply({ success: true, free: product.is_free, order: { ...order, item, post_purchase_instructions: product.post_purchase_instructions } });
});
