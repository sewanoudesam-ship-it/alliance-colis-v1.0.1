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
  download_limit: number;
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

export type PublishedDigitalProduct = Pick<DigitalProduct, "id" | "shop_id" | "name" | "description" | "cover_image_url" | "price" | "download_limit" | "promotional_price" | "is_free" | "post_purchase_instructions" | "file_kind" | "created_at"> & {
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
  download_limit?: number | null;
  downloads_used?: number | null;
};

export type DigitalPurchaseFile = { file_id: string; file_name: string; mime_type: string; size_bytes: number };
export type DigitalDownloadListing = { files: DigitalPurchaseFile[]; downloads_used: number; download_limit: number; remaining_downloads: number };

export async function listPublishedDigitalProducts(search = "", shopId?: string): Promise<PublishedDigitalProduct[]> {
  let query = supabase
    .from("digital_products")
    .select("id,shop_id,name,description,cover_image_url,price,download_limit,promotional_price,is_free,post_purchase_instructions,file_kind,created_at,shop:shops(name,logo_url)")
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
    return { success: false, error: "Impossible de préparer cet achat. Vérifiez vos informations puis réessayez.", purchaseId: data?.purchase_id };
  }
  return { success: true, order: data.order as DigitalOrder };
}

export async function createFeexPayDigitalPayment(orderId: string, network: string): Promise<{ success: boolean; paymentId?: string; reference?: string; status?: string; paymentUrl?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("feexpay-create-digital-payment", { body: { digital_order_id: orderId, network } });
  const paymentUrl = typeof data?.payment_url === "string" && /^https:\/\//i.test(data.payment_url) ? data.payment_url : undefined;
  if (error) return { success: false, status: data?.status, paymentId: data?.payment_id, reference: data?.reference, paymentUrl, error: "Le paiement n’a pas pu être préparé. Consultez le suivi avant de réessayer." };
  return { success: data?.success === true, paymentId: data?.payment_id, reference: data?.reference, status: data?.status, paymentUrl, error: data?.success === true ? undefined : "Le paiement n’a pas abouti." };
}

export async function getDigitalOrderStatus(orderId: string): Promise<{ order: DigitalOrder | null; payment: { id: string; status: string; transaction_reference?: string | null } | null }> {
  const { data: order, error: orderError } = await supabase.from("digital_orders").select("id,customer_id,status,subtotal,total_amount,payment_id,paid_at,delivered_at,completed_at,created_at").eq("id", orderId).maybeSingle();
  if (orderError || !order) return { order: null, payment: null };
  const { data: payment } = await supabase.from("payments").select("id,status,transaction_reference").eq("digital_order_id", orderId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return { order: order as DigitalOrder, payment: payment as { id: string; status: string; transaction_reference?: string | null } | null };
}

export async function listDigitalPurchaseFiles(productId: string, purchaseId?: string | null): Promise<DigitalDownloadListing | { error: string }> {
  const { data, error } = await supabase.functions.invoke("digital-download", { body: { product_id: productId, purchase_id: purchaseId ?? undefined } });
  if (error || !data?.success || !Array.isArray(data.files)) return { error: data?.error ?? error?.message ?? "Les fichiers ne sont pas disponibles." };
  return {
    files: data.files as DigitalPurchaseFile[],
    downloads_used: Number(data.downloads_used ?? 0),
    download_limit: Number(data.download_limit ?? 0),
    remaining_downloads: Number(data.remaining_downloads ?? 0),
  };
}

export async function downloadDigitalPurchaseFile(productId: string, fileId: string, purchaseId?: string | null): Promise<{ success: true; downloads_used: number; download_limit: number; remaining_downloads: number } | { success: false; error: string; downloads_used?: number; download_limit?: number; remaining_downloads?: number }> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !sessionData.session?.access_token) return { success: false, error: "Reconnectez-vous pour télécharger ce fichier." };
  try {
    const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/digital-download`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${sessionData.session.access_token}`,
        "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({ product_id: productId, purchase_id: purchaseId ?? undefined, file_id: fileId }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string; downloads_used?: number; download_limit?: number; remaining_downloads?: number };
      const errorMessages: Record<string, string> = {
        download_limit_reached: "La limite de téléchargements prévue pour cet achat est atteinte.",
        digital_purchase_required: "Achat actif requis pour télécharger ce fichier.",
        digital_file_unavailable: "Ce fichier n’est pas disponible pour cet achat.",
      };
      return {
        success: false,
        error: errorMessages[payload.error ?? ""] ?? payload.error ?? "Le fichier n’a pas pu être téléchargé.",
        downloads_used: payload.downloads_used,
        download_limit: payload.download_limit,
        remaining_downloads: payload.remaining_downloads,
      };
    }
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
    let fileName = plainName ?? "fichier-numerique";
    if (encodedName) {
      try { fileName = decodeURIComponent(encodedName); } catch { fileName = plainName ?? fileName; }
    }
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    return {
      success: true,
      downloads_used: Number(response.headers.get("X-Downloads-Used") ?? 0),
      download_limit: Number(response.headers.get("X-Downloads-Limit") ?? 0),
      remaining_downloads: Number(response.headers.get("X-Downloads-Remaining") ?? 0),
    };
  } catch (cause) {
    console.error("downloadDigitalPurchaseFile:", cause);
    return { success: false, error: "Le téléchargement est momentanément indisponible. Réessayez." };
  }
}

export async function listDigitalPurchaseHistory(): Promise<DigitalPurchaseHistoryItem[]> {
  const { data, error } = await supabase.rpc("list_my_digital_purchase_history");
  if (error) {
    console.error("listDigitalPurchaseHistory:", error.message);
    return [];
  }
  return (data ?? []).map((item) => ({
    order_id: item.order_id,
    order_status: item.order_status as DigitalOrder["status"],
    order_amount: Number(item.order_amount),
    order_created_at: item.order_created_at,
    paid_at: item.paid_at,
    purchase_id: item.purchase_id,
    purchase_status: item.purchase_status,
    product_id: item.product_id,
    product_name: item.product_name,
    payment_id: item.payment_id,
    payment_status: item.payment_status,
    transaction_reference: item.transaction_reference,
    download_limit: item.download_limit == null ? null : Number(item.download_limit),
    downloads_used: item.downloads_used == null ? null : Number(item.downloads_used),
  }));
}

export async function listDigitalProducts(shopId: string): Promise<DigitalProduct[]> {
  const { data, error } = await supabase
    .from("digital_products")
    .select("id,shop_id,owner_id,name,description,cover_image_url,category_id,price,download_limit,promotional_price,is_free,post_purchase_instructions,file_kind,status,created_at,updated_at,digital_product_files(id,product_id,file_path,original_file_name,mime_type,file_size_bytes,sha256,is_current,sort_order,created_at),digital_previews(id,product_id,source_file_id,file_path,page_count,mime_type,is_current,created_at)")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listDigitalProducts:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as unknown as DigitalProduct[];
}

export async function createDigitalProduct(payload: {
  shop_id: string;
  owner_id: string;
  name: string;
  description?: string;
  price: number;
  download_limit: number;
  promotional_price?: number | null;
  is_free?: boolean;
  post_purchase_instructions?: string;
  file_kind: DigitalFileKind;
  category_id?: string | null;
}): Promise<{ product?: DigitalProduct; error?: string }> {
  const { data, error } = await supabase
    .from("digital_products")
    .insert({ ...payload, status: "draft" })
    .select("id,shop_id,owner_id,name,description,cover_image_url,category_id,price,download_limit,promotional_price,is_free,post_purchase_instructions,file_kind,status,created_at,updated_at")
    .single();
  if (error || !data) {
    console.error("createDigitalProduct:", error?.message);
    return { error: error?.message ?? "Le brouillon numérique n’a pas pu être créé." };
  }
  return { product: data as DigitalProduct };
}

export type DigitalProductEditableFields = {
  name: string;
  description: string | null;
  price: number;
  promotional_price: number | null;
  is_free: boolean;
  download_limit: number;
  post_purchase_instructions: string | null;
  category_id: string | null;
  cover_image_url?: string | null;
};

function digitalProductMutationError(message?: string): string {
  const value = (message ?? "").toLowerCase();
  if (value.includes("digital_product_status_conflict")) return "La fiche a changé entre-temps. Actualisez-la puis réessayez.";
  if (value.includes("digital_product_review_in_progress")) return "La fiche est en cours d’examen. Attendez la décision administrative.";
  if (value.includes("digital_product_not_editable")) return "Cette fiche n’est pas modifiable dans son état actuel.";
  if (value.includes("digital_product_seller_not_authorized")) return "Vous n’êtes plus autorisé à modifier cette fiche ou cette boutique.";
  if (value.includes("digital_product_category_inactive")) return "La catégorie n’est plus active. Choisissez une catégorie disponible ou retirez-la.";
  if (value.includes("digital_product_invalid_price")) return "Le prix ou la promotion n’est pas valide.";
  if (value.includes("digital_product_invalid_fields")) return "Vérifiez le titre, la description, les instructions et la limite de téléchargements.";
  if (value.includes("digital_product_not_found")) return "Cette fiche n’existe plus ou a été supprimée.";
  if (value.includes("digital_product_auth_required")) return "Votre session a expiré. Reconnectez-vous puis réessayez.";
  return "La modification n’a pas été confirmée. Actualisez la fiche puis réessayez.";
}

export async function updateDigitalProduct(
  productId: string,
  expectedStatus: DigitalProductStatus,
  fields: DigitalProductEditableFields,
): Promise<{ product?: DigitalProduct; error?: string }> {
  const { data, error } = await supabase.rpc("seller_update_digital_product", {
    p_product_id: productId,
    p_expected_status: expectedStatus,
    p_name: fields.name,
    p_description: fields.description,
    p_price: fields.price,
    p_promotional_price: fields.promotional_price,
    p_is_free: fields.is_free,
    p_download_limit: fields.download_limit,
    p_post_purchase_instructions: fields.post_purchase_instructions,
    p_category_id: fields.category_id,
    p_cover_image_url: fields.cover_image_url ?? null,
  });
  if (error || !data) return { error: digitalProductMutationError(error?.message) };
  return { product: data as DigitalProduct };
}

export async function retireDigitalProductFile(productId: string, fileId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("seller_retire_digital_product_file", {
    p_product_id: productId,
    p_file_id: fileId,
  });
  if (error || data !== true) return digitalProductMutationError(error?.message ?? "digital_file_not_current");
  return null;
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
  return updateExistingDigitalProduct(productId, { cover_image_url: coverImageUrl });
}

export async function updateDigitalDownloadLimit(productId: string, downloadLimit: number): Promise<string | null> {
  if (!Number.isInteger(downloadLimit) || downloadLimit < 1 || downloadLimit > 2_147_483_647) return "Saisissez un nombre entier positif de téléchargements.";
  return updateExistingDigitalProduct(productId, { download_limit: downloadLimit });
}

async function updateExistingDigitalProduct(
  productId: string,
  patch: Partial<DigitalProductEditableFields>,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("digital_products")
    .select("id,name,description,price,promotional_price,is_free,download_limit,post_purchase_instructions,category_id,cover_image_url,status")
    .eq("id", productId)
    .maybeSingle();
  if (error || !data) return digitalProductMutationError(error?.message ?? "digital_product_not_found");
  const current = data as Pick<DigitalProduct, "id" | "name" | "description" | "price" | "promotional_price" | "is_free" | "download_limit" | "post_purchase_instructions" | "category_id" | "cover_image_url" | "status">;
  const result = await updateDigitalProduct(current.id, current.status, {
    name: patch.name ?? current.name,
    description: patch.description === undefined ? current.description ?? null : patch.description,
    price: patch.price ?? current.price,
    promotional_price: patch.promotional_price === undefined ? current.promotional_price ?? null : patch.promotional_price,
    is_free: patch.is_free ?? current.is_free,
    download_limit: patch.download_limit ?? current.download_limit,
    post_purchase_instructions: patch.post_purchase_instructions === undefined ? current.post_purchase_instructions ?? null : patch.post_purchase_instructions,
    category_id: patch.category_id === undefined ? current.category_id ?? null : patch.category_id,
    cover_image_url: patch.cover_image_url === undefined ? current.cover_image_url ?? null : patch.cover_image_url,
  });
  return result.error ?? null;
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
