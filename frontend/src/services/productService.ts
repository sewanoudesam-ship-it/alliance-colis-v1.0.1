import { supabase } from "../lib/supabase";
import type { Product, ProductStatus } from "../types";

const PRODUCT_SELECT = "*, shops(name), categories(id,name,slug,icon,active,sort_order)";
export const MARKETPLACE_PAGE_SIZE = 24;

export type MarketplaceProductPage = { products: Product[]; hasMore: boolean; nextOffset: number };

function productUpdateError(message?: string): string {
  const normalized = (message ?? "").toLowerCase();
  if (normalized.includes("product_status_conflict")) return "Cette fiche a changé entre-temps. Actualisez-la puis réessayez.";
  if (normalized.includes("product_not_found") || normalized.includes("pgrst116")) return "Cette fiche n’existe plus ou a été supprimée.";
  if (normalized.includes("product_not_editable")) return "Cette fiche ne peut plus être modifiée dans son état actuel.";
  if (normalized.includes("product_has_finalized_sales")) return "Cette fiche est liée à une vente finalisée et ne peut plus être modifiée.";
  if (normalized.includes("product_category_required_or_inactive")) return "La catégorie sélectionnée n’est plus disponible. Actualisez la fiche puis réessayez.";
  if (normalized.includes("product_image_url_too_long")) return "L’image envoyée possède une URL trop longue. Choisissez une autre image.";
  if (normalized.includes("product_seller_not_authorized")) return "Vous n’êtes plus autorisé à modifier cette fiche.";
  if (normalized.includes("product_auth_required")) return "Votre session a expiré. Reconnectez-vous puis réessayez.";
  if (normalized.includes("product_invalid_fields") || normalized.includes("product_description_too_long")) return "Les informations du produit sont invalides ou trop longues.";
  return "La modification n’a pas été confirmée par le serveur. Actualisez la fiche puis réessayez.";
}

/** Marketplace public : les produits approuvés restent visibles même si la jointure boutique échoue. */
export async function listMarketplaceProducts(search?: string, shopId?: string, offset = 0, categoryId?: string): Promise<MarketplaceProductPage> {
  const safeOffset = Math.max(0, Math.floor(offset));
  let query = supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range(safeOffset, safeOffset + MARKETPLACE_PAGE_SIZE - 1);

  if (shopId) query = query.eq("shop_id", shopId);
  if (categoryId) query = query.eq("category_id", categoryId);
  if (search && search.trim().length > 0) {
    query = query.ilike("name", `%${search.trim()}%`);
  }

  let { data, error } = await query;

  // Une erreur de relation/permission sur shops ne doit jamais masquer les
  // produits approuvés. Le produit reste lisible selon sa propre politique RLS.
  if (error) {
    console.warn("listMarketplaceProducts: jointure boutique indisponible, repli produit seul", error.message);
    let fallbackQuery = supabase
      .from("products")
      .select("*")
      .eq("status", "approved")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(safeOffset, safeOffset + MARKETPLACE_PAGE_SIZE - 1);
    if (shopId) fallbackQuery = fallbackQuery.eq("shop_id", shopId);
    if (categoryId) fallbackQuery = fallbackQuery.eq("category_id", categoryId);
    if (search && search.trim().length > 0) {
      fallbackQuery = fallbackQuery.ilike("name", `%${search.trim()}%`);
    }
    ({ data, error } = await fallbackQuery);
  }

  if (error) {
    console.error("listMarketplaceProducts:", error.message);
    return { products: [], hasMore: false, nextOffset: safeOffset };
  }

  const rows = (data ?? []) as Product[];
  return {
    products: rows.filter(
      (product) => Number(product.stock_quantity ?? 0) - Number(product.reserved_quantity ?? 0) > 0
    ),
    hasMore: rows.length === MARKETPLACE_PAGE_SIZE,
    nextOffset: safeOffset + rows.length,
  };
}

/** Vitrine publique : récupère toutes les pages de produits physiques approuvés et disponibles. */
export async function listAllAvailableMarketplaceProducts(): Promise<Product[]> {
  const products: Product[] = [];
  let offset = 0;
  let hasMore = true;
  while (hasMore && offset < 2000) {
    const page = await listMarketplaceProducts(undefined, undefined, offset);
    products.push(...page.products);
    hasMore = page.hasMore;
    offset = page.nextOffset;
    if (page.products.length === 0 && !page.hasMore) break;
  }
  return products;
}

export async function listShopProducts(shopId: string): Promise<Product[]> {
  const { data, error } = await supabase
    .from("products")
    .select("*")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listShopProducts:", error.message);
    return [];
  }
  return (data ?? []) as Product[];
}

export async function createProduct(payload: {
  shop_id: string;
  name: string;
  description?: string;
  price: number;
  stock_quantity: number;
  category_id: string;
  image_url?: string;
  status?: ProductStatus;
}): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.from("products").insert({
    ...payload,
    status: payload.status ?? "draft",
  });
  if (error) return { success: false, error: error.message };
  return { success: true };
}

export async function updateProduct(productId: string, payload: {
  name: string;
  description?: string;
  price: number;
  category_id: string;
  image_url?: string;
}): Promise<{ success: boolean; error?: string }> {
  const { data: current, error: currentError } = await supabase
    .from("products")
    .select("status")
    .eq("id", productId)
    .maybeSingle();
  if (currentError || !current) return { success: false, error: productUpdateError(currentError?.message ?? "product_not_found") };
  const { data, error } = await supabase.rpc("seller_update_product_with_category", {
    p_product_id: productId,
    p_expected_status: current.status,
    p_name: payload.name,
    p_description: payload.description ?? null,
    p_price: payload.price,
    p_image_url: payload.image_url ?? null,
    p_category_id: payload.category_id,
  });
  if (error || !data) return { success: false, error: productUpdateError(error?.message) };
  return { success: true };
}

export async function updateProductStock(productId: string, expectedStock: number, newStock: number): Promise<{ success: boolean; product?: Product; error?: string }> {
  if (!Number.isInteger(newStock) || newStock < 0) return { success: false, error: "Le stock doit être un nombre entier positif ou nul." };
  const { data, error } = await supabase.rpc("seller_update_product_stock", {
    p_product_id: productId,
    p_expected_stock: expectedStock,
    p_new_stock: newStock,
  });
  if (error || !data) {
    const message = error?.message ?? "Stock non confirmé.";
    if (message.includes("stock_conflict")) return { success: false, error: "Le stock a changé entre-temps. Actualisez puis réessayez." };
    if (message.includes("stock_below_reserved")) return { success: false, error: "Le stock ne peut pas être inférieur aux quantités déjà réservées." };
    if (message.includes("product_deleted")) return { success: false, error: "Ce produit est supprimé et ne peut plus être réassorti." };
    return { success: false, error: "Le réassort n’a pas été confirmé par le serveur." };
  }
  return { success: true, product: data as Product };
}

export async function updateProductStatus(productId: string, status: ProductStatus): Promise<{ success: boolean; error?: string }> {
  const { data: current, error: currentError } = await supabase.from("products").select("status").eq("id", productId).maybeSingle();
  if (currentError || !current) return { success: false, error: currentError?.message ?? "product_not_found" };
  const { data, error } = await supabase.rpc("seller_transition_product_status", {
    p_product_id: productId,
    p_expected_status: current.status,
    p_new_status: status,
  });
  if (error || !data) return { success: false, error: error?.message ?? "product_transition_not_confirmed" };
  return { success: true };
}

export async function deleteProduct(productId: string): Promise<boolean> {
  const result = await updateProductStatus(productId, "deleted");
  return result.success;
}

/** Admin : produits en attente de validation avant apparition sur le marketplace. */
export async function listPendingProducts(): Promise<Product[]> {
  const { data, error } = await supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .eq("status", "pending")
    .order("created_at", { ascending: true });
  if (error) {
    console.error("listPendingProducts:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as Product[];
}

export async function approveProduct(productId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("admin_transition_product_status", {
    p_product_id: productId,
    p_expected_status: "pending",
    p_new_status: "approved",
    p_reason: null,
  });
  return !error && Boolean(data);
}

/** Vendeur : envoie un brouillon ou un produit rejeté dans la file de validation admin. */
export async function submitProductForReview(productId: string): Promise<boolean> {
  const result = await updateProductStatus(productId, "pending");
  return result.success;
}

export async function rejectProduct(productId: string, reason: string): Promise<{ success: boolean; emailSent?: boolean; error?: string }> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) return { success: false, error: "Le motif du rejet est obligatoire." };

  const { data, error } = await supabase.functions.invoke("reject-kyc-and-notify", {
    body: { entity_type: "product", product_id: productId, reason: trimmedReason },
  });
  if (error) {
    console.error("rejectProduct:", error.message);
    return { success: false, error: "La réponse du serveur est incertaine. Actualisez la file produits avant de réessayer." };
  }
  if (!data?.success) return { success: false, error: "Le statut du produit n’a pas été confirmé." };
  return { success: true, emailSent: data.email_sent === true };
}
