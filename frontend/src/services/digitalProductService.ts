import { supabase } from "../lib/supabase";

export const DIGITAL_FILE_BUCKET = "digital-files";
export const DIGITAL_MAX_FILE_SIZE = 50 * 1024 * 1024;

export type DigitalProductStatus = "draft" | "pending_review" | "published" | "rejected" | "suspended" | "archived";
export type DigitalFileKind = "pdf" | "epub" | "zip" | "document" | "image" | "archive" | "other";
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
  file_kind: DigitalFileKind;
  status: DigitalProductStatus;
  created_at: string;
  updated_at: string;
  digital_product_files?: DigitalFile[];
  digital_previews?: DigitalPreview[];
};

export type PublishedDigitalProduct = Pick<DigitalProduct, "id" | "shop_id" | "name" | "description" | "cover_image_url" | "price" | "file_kind" | "created_at">;

export async function listPublishedDigitalProducts(search = ""): Promise<PublishedDigitalProduct[]> {
  let query = supabase
    .from("digital_products")
    .select("id,shop_id,name,description,cover_image_url,price,file_kind,created_at")
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(24);
  if (search.trim()) query = query.ilike("name", `%${search.trim().replace(/[%_,]/g, " ")}%`);
  const { data, error } = await query;
  if (error) {
    console.error("listPublishedDigitalProducts:", error.message);
    return [];
  }
  return (data ?? []) as PublishedDigitalProduct[];
}

export async function listDigitalProducts(shopId: string): Promise<DigitalProduct[]> {
  const { data, error } = await supabase
    .from("digital_products")
    .select("id,shop_id,owner_id,name,description,cover_image_url,category_id,price,file_kind,status,created_at,updated_at,digital_product_files(id,product_id,file_path,original_file_name,mime_type,file_size_bytes,sha256,is_current,created_at),digital_previews(id,product_id,source_file_id,file_path,page_count,mime_type,is_current,created_at)")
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
  file_kind: DigitalFileKind;
  category_id?: string | null;
}): Promise<{ product?: DigitalProduct; error?: string }> {
  const { data, error } = await supabase
    .from("digital_products")
    .insert({ ...payload, status: "draft" })
    .select("id,shop_id,owner_id,name,description,cover_image_url,category_id,price,file_kind,status,created_at,updated_at")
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

export type DigitalPurchase = {
  id: string;
  customer_id: string;
  product_id: string;
  status: "active" | "revoked" | "refunded" | "blocked";
  granted_at: string;
  revoked_at?: string | null;
  digital_order_items?: { product_name: string; subtotal: number; digital_products?: Pick<DigitalProduct, "name" | "cover_image_url" | "file_kind"> | null } | null;
  digital_product_files?: DigitalFile[];
};

export async function createDigitalOrder(productId: string): Promise<{ orderId?: string; totalAmount?: number; productName?: string; error?: string }> {
  const { data, error } = await supabase.rpc("create_digital_order", { p_product_id: productId });
  const row = (Array.isArray(data) ? data[0] : data) as { order_id?: string; total_amount?: number; product_name?: string } | null;
  if (error || !row?.order_id) return { error: error?.message ?? "La commande digitale n’a pas pu être créée." };
  return { orderId: row.order_id, totalAmount: Number(row.total_amount), productName: row.product_name };
}

export async function createDigitalPayment(orderId: string, network: string): Promise<{ success: boolean; status?: string; paymentId?: string; reference?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("digital-create-payment", { body: { digital_order_id: orderId, network } });
  if (error) return { success: false, error: error.message };
  return { success: data?.success === true, status: data?.status, paymentId: data?.payment_id, reference: data?.reference, error: data?.error };
}

export async function listCustomerDigitalPurchases(): Promise<DigitalPurchase[]> {
  const { data, error } = await supabase
    .from("digital_purchases")
    .select("id,customer_id,product_id,status,granted_at,revoked_at,digital_order_items(product_name,subtotal)")
    .order("granted_at", { ascending: false });
  if (error) { console.error("listCustomerDigitalPurchases:", error.message); return []; }
  const purchases = (data ?? []) as unknown as DigitalPurchase[];
  const productIds = purchases.map((purchase) => purchase.product_id).filter(Boolean);
  if (productIds.length === 0) return purchases;
  const { data: files, error: filesError } = await supabase
    .from("digital_product_files")
    .select("id,product_id,file_path,original_file_name,mime_type,file_size_bytes,sha256,is_current,created_at")
    .in("product_id", productIds)
    .eq("is_current", true)
    .limit(100);
  if (filesError) { console.error("listCustomerDigitalFiles:", filesError.message); return purchases; }
  const filesByProduct = new Map<string, DigitalFile[]>();
  for (const file of (files ?? []) as DigitalFile[]) {
    const list = filesByProduct.get(file.product_id) ?? [];
    list.push(file); filesByProduct.set(file.product_id, list);
  }
  return purchases.map((purchase) => ({ ...purchase, digital_product_files: filesByProduct.get(purchase.product_id) ?? [] }));
}

export async function createDigitalDownloadUrl(purchaseId: string, fileId: string): Promise<{ signedUrl?: string; fileName?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("digital-download-url", { body: { purchase_id: purchaseId, file_id: fileId } });
  if (error || !data?.success) return { error: data?.error ?? error?.message ?? "Le téléchargement n’est pas disponible." };
  return { signedUrl: data.signed_url, fileName: data.file_name };
}

export async function sha256File(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
