import { supabase } from "../lib/supabase";

export const DIGITAL_FILE_BUCKET = "digital-files";
export const DIGITAL_MAX_FILE_SIZE = 50 * 1024 * 1024;

export type DigitalProductStatus = "draft" | "pending_review" | "published" | "hidden" | "rejected" | "suspended" | "archived";
export type DigitalFileKind = "pdf" | "epub" | "zip" | "document" | "image" | "audio" | "video" | "text" | "archive" | "other";
export type DigitalPreview = {
  id: string;
  product_id: string;
  source_file_id: string;
  file_path: string;
  page_count: number;
  mime_type: string;
  is_current: boolean;
  created_at: string;
};
export type DigitalFile = {
  id: string;
  product_id: string;
  file_path: string;
  original_file_name: string;
  mime_type: string;
  file_size_bytes: number;
  sha256?: string | null;
  is_current: boolean;
  sort_order?: number;
  created_at: string;
};
export type DigitalProduct = {
  id: string;
  shop_id: string;
  owner_id: string;
  name: string;
  description?: string | null;
  cover_image_url?: string | null;
  category_id?: string | null;
  price: number;
  promotional_price?: number | null;
  is_free: boolean;
  post_purchase_instructions?: string | null;
  file_kind: DigitalFileKind;
  status: DigitalProductStatus;
  created_at: string;
  updated_at: string;
  digital_product_files?: DigitalFile[];
  digital_previews?: DigitalPreview[];
};

export type PublishedDigitalProduct = Pick<DigitalProduct, "id" | "shop_id" | "name" | "description" | "cover_image_url" | "price" | "promotional_price" | "is_free" | "post_purchase_instructions" | "file_kind" | "created_at"> & {
  shop?: { name: string; logo_url?: string | null }[] | null;
};

export type DigitalOrder = {
  id: string;
  customer_id: string;
  status: "pending_payment" | "payment_processing" | "paid" | "delivered" | "completed" | "payment_failed" | "cancelled" | "refunded" | "disputed" | "blocked";
  subtotal: number;
  total_amount: number;
  payment_id?: string | null;
  paid_at?: string | null;
  delivered_at?: string | null;
  completed_at?: string | null;
  created_at: string;
};

export type DigitalOrderResult = { success: true; order: DigitalOrder } | { success: false; error: string; purchaseId?: string };

export type DigitalPurchaseHistoryItem = {
  order_id: string;
  order_status: DigitalOrder["status"];
  order_amount: number;
  order_created_at: string;
  paid_at?: string | null;
  purchase_id?: string | null;
  purchase_status?: string | null;
  product_id: string;
  product_name: string;
  payment_id?: string | null;
  payment_status?: string | null;
  transaction_reference?: string | null;
};

export async function listPublishedDigitalProducts(search = "", shopId?: string): Promise<PublishedDigitalProduct[]> {
  let query = supabase
    .from("digital_products")
    .select("id,shop_id,name,description,cover_image_url,price,promotional_price,is_free,post_purchase_instructions,file_kind,created_at,shop:shops(name,logo_url)")
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(24);
  if (search.trim()) query = query.ilike("name", `%${search.trim().replace(/[%_,]/g, " ")}%`);
  if (shopId) query = query.eq("shop_id", shopId);
  const { data, error } = await query;
  if (error) {
    console.error("listPublishedDigitalProducts:", error.message);
    return [];
  }
  return (data ?? []) as PublishedDigitalProduct[];
}

export async function createDigitalOrder(productId: string, phone: string): Promise<DigitalOrderResult> {
  const { data, error } = await supabase.functions.invoke("digital-create-order", { body: { product_id: productId, phone } });
  if (error || !data?.success || !data.order?.id) {
    return { success: false, error: data?.error ?? error?.message ?? "La commande digitale n’a pas pu être créée.", purchaseId: data?.purchase_id };
  }
  return { success: true, order: data.order as DigitalOrder };
}

export async function createFeexPayDigitalPayment(orderId: string, network: string): Promise<{ success: boolean; paymentId?: string; reference?: string; status?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("feexpay-create-digital-payment", { body: { digital_order_id: orderId, network } });
  if (error) return { success: false, status: data?.status, paymentId: data?.payment_id, reference: data?.reference, error: data?.error ?? "Le paiement digital n’a pas pu être préparé." };
  return { success: data?.success === true, paymentId: data?.payment_id, reference: data?.reference, status: data?.status, error: data?.error };
}

export async function getDigitalOrderStatus(orderId: string): Promise<{ order: DigitalOrder | null; payment: { id: string; status: string; transaction_reference?: string | null } | null }> {
  const { data: order, error: orderError } = await supabase.from("digital_orders").select("id,customer_id,status,subtotal,total_amount,payment_id,paid_at,delivered_at,completed_at,created_at").eq("id", orderId).maybeSingle();
  if (orderError || !order) return { order: null, payment: null };
  const { data: payment } = await supabase.from("payments").select("id,status,transaction_reference").eq("digital_order_id", orderId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return { order: order as DigitalOrder, payment: payment as { id: string; status: string; transaction_reference?: string | null } | null };
}

export async function getDigitalDownloadUrl(productId: string, purchaseId?: string | null): Promise<{ files?: Array<{ file_id: string; file_name: string; mime_type: string; size_bytes: number; signed_url: string; expires_in_seconds: number }>; error?: string }> {
  const { data, error } = await supabase.functions.invoke("digital-download", { body: { product_id: productId, purchase_id: purchaseId ?? undefined } });
  if (error || !data?.success || !Array.isArray(data.files)) return { error: data?.error ?? error?.message ?? "Le téléchargement sécurisé n’est pas disponible." };
  return { files: data.files };
}

export async function listDigitalPurchaseHistory(userId: string): Promise<DigitalPurchaseHistoryItem[]> {
  const { data: orders, error: ordersError } = await supabase
    .from("digital_orders")
    .select("id,status,total_amount,payment_id,paid_at,created_at,digital_order_items(id,product_id,product_name)")
    .eq("customer_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (ordersError || !orders?.length) return [];

  const orderIds = orders.map((order) => order.id);
  const [{ data: payments }, { data: purchases }] = await Promise.all([
    supabase.from("payments").select("id,digital_order_id,status,transaction_reference").in("digital_order_id", orderIds).order("created_at", { ascending: false }).limit(100),
    supabase.from("digital_purchases").select("id,order_item_id,product_id,status").eq("customer_id", userId).in("product_id", orders.flatMap((order) => (order.digital_order_items ?? []).map((item) => item.product_id))).limit(100),
  ]);
  const paymentByOrder = new Map((payments ?? []).map((payment) => [payment.digital_order_id, payment]));
  const purchaseByItem = new Map((purchases ?? []).map((purchase) => [purchase.order_item_id, purchase]));
  return orders.flatMap((order) => (order.digital_order_items ?? []).map((item) => {
    const payment = paymentByOrder.get(order.id);
    const purchase = purchaseByItem.get(item.id);
    return {
      order_id: order.id,
      order_status: order.status as DigitalOrder["status"],
      order_amount: Number(order.total_amount),
      order_created_at: order.created_at,
      paid_at: order.paid_at,
      purchase_id: purchase?.id ?? null,
      purchase_status: purchase?.status ?? null,
      product_id: item.product_id,
      product_name: item.product_name,
      payment_id: payment?.id ?? order.payment_id ?? null,
      payment_status: payment?.status ?? null,
      transaction_reference: payment?.transaction_reference ?? null,
    };
  }));
}

export async function listDigitalProducts(shopId: string): Promise<DigitalProduct[]> {
  const { data, error } = await supabase
    .from("digital_products")
    .select("id,shop_id,owner_id,name,description,cover_image_url,category_id,price,promotional_price,is_free,post_purchase_instructions,file_kind,status,created_at,updated_at,digital_product_files(id,product_id,file_path,original_file_name,mime_type,file_size_bytes,sha256,is_current,sort_order,created_at),digital_previews(id,product_id,source_file_id,file_path,page_count,mime_type,is_current,created_at)")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listDigitalProducts:", error.message);
    return [];
  }
  return (data ?? []) as unknown as DigitalProduct[];
}

export async function createDigitalProduct(payload: {
  shop_id: string;
  owner_id: string;
  name: string;
  description?: string;
  price: number;
  promotional_price?: number | null;
  is_free?: boolean;
  post_purchase_instructions?: string;
  file_kind: DigitalFileKind;
  category_id?: string | null;
}): Promise<{ product?: DigitalProduct; error?: string }> {
  const { data, error } = await supabase
    .from("digital_products")
    .insert({ ...payload, status: "draft" })
    .select("id,shop_id,owner_id,name,description,cover_image_url,category_id,price,promotional_price,is_free,post_purchase_instructions,file_kind,status,created_at,updated_at")
    .single();
  if (error || !data) {
    console.error("createDigitalProduct:", error?.message);
    return { error: error?.message ?? "Le brouillon numérique n’a pas pu être créé." };
  }
  return { product: data as DigitalProduct };
}

export async function requestDigitalUpload(payload: {
  product_id: string;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
}): Promise<{ bucket: string; path: string; token: string; expected_mime_type: string; max_file_size_bytes: number } | { error: string }> {
  const { data, error } = await supabase.functions.invoke("digital-upload-init", { body: payload });
  if (error || !data?.success || typeof data.path !== "string" || typeof data.token !== "string") {
    return { error: data?.error ?? error?.message ?? "L’URL d’upload n’a pas pu être créée." };
  }
  return {
    bucket: data.bucket,
    path: data.path,
    token: data.token,
    expected_mime_type: data.expected_mime_type,
    max_file_size_bytes: Number(data.max_file_size_bytes),
  };
}

export async function uploadDigitalFile(path: string, token: string, file: File): Promise<string | null> {
  const { error } = await supabase.storage.from(DIGITAL_FILE_BUCKET).uploadToSignedUrl(path, token, file);
  if (error) {
    console.error("uploadDigitalFile:", error.message);
    return error.message;
  }
  return null;
}

export async function finalizeDigitalUpload(payload: {
  product_id: string;
  path: string;
  original_file_name: string;
  mime_type: string;
  declared_size_bytes: number;
  sha256?: string;
}): Promise<{ file?: DigitalFile; preview?: DigitalPreview | null; preview_status?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("digital-upload-finalize", { body: payload });
  if (error || !data?.success) {
    return { error: data?.error ?? error?.message ?? "Le fichier n’a pas pu être finalisé." };
  }
  return { file: data.file as DigitalFile, preview: (data.preview as DigitalPreview | null) ?? null, preview_status: data.preview_status };
}

export async function getDigitalPreviewUrl(productId: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke("digital-preview-url", { body: { product_id: productId } });
  if (error || !data?.success || typeof data.signed_url !== "string") return null;
  return data.signed_url;
}

export async function updateDigitalCover(productId: string, coverImageUrl: string): Promise<string | null> {
  const { error } = await supabase
    .from("digital_products")
    .update({ cover_image_url: coverImageUrl, updated_at: new Date().toISOString() })
    .eq("id", productId)
    .in("status", ["draft", "pending_review", "rejected"]);
  if (error) {
    console.error("updateDigitalCover:", error.message);
    return error.message;
  }
  return null;
}

export async function submitDigitalProductForReview(productId: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("submit_digital_product_for_review", { p_product_id: productId });
  if (error) {
    console.error("submitDigitalProductForReview:", error.message);
    return { ok: false, error: error.message };
  }
  if (data !== true) return { ok: false, error: "Ajoutez un fichier avant de soumettre le contenu à validation." };
  return { ok: true };
}

export async function sha256File(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
