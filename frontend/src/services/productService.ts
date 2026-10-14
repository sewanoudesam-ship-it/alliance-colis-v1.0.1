import { supabase } from "../lib/supabase";
import type { Product, ProductStatus } from "../types";

const PRODUCT_SELECT = "*, shops(name)";

/** Marketplace public : les produits approuvés restent visibles même si la jointure boutique échoue. */
export async function listMarketplaceProducts(search?: string, shopId?: string): Promise<Product[]> {
  let query = supabase
    .from("products")
    .select(PRODUCT_SELECT)
    .eq("status", "approved")
    .order("created_at", { ascending: false });

  if (shopId) query = query.eq("shop_id", shopId);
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
      .order("created_at", { ascending: false });
    if (shopId) fallbackQuery = fallbackQuery.eq("shop_id", shopId);
    if (search && search.trim().length > 0) {
      fallbackQuery = fallbackQuery.ilike("name", `%${search.trim()}%`);
    }
    ({ data, error } = await fallbackQuery);
  }

  if (error) {
    console.error("listMarketplaceProducts:", error.message);
    return [];
  }

  return ((data ?? []) as Product[]).filter(
    (product) => Number(product.stock_quantity ?? 0) - Number(product.reserved_quantity ?? 0) > 0
  );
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
  image_url?: string;
}): Promise<{ success: boolean; error?: string }> {
  const { data: current, error: currentError } = await supabase
    .from("products")
    .select("status")
    .eq("id", productId)
    .maybeSingle();
  if (currentError || !current) return { success: false, error: "Ce produit n'est plus accessible." };

  const nextStatus = current.status === "approved" ? "pending" : current.status;
  const { error } = await supabase
    .from("products")
    .update({ ...payload, status: nextStatus })
    .eq("id", productId);
  return error ? { success: false, error: "Impossible d’enregistrer les modifications." } : { success: true };
}

export async function updateProductStatus(productId: string, status: ProductStatus): Promise<boolean> {
  const { error } = await supabase.from("products").update({ status }).eq("id", productId);
  return !error;
}

export async function deleteProduct(productId: string): Promise<boolean> {
  const { error } = await supabase.from("products").update({ status: "deleted" }).eq("id", productId);
  return !error;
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
  return updateProductStatus(productId, "approved");
}

/** Vendeur : envoie un brouillon ou un produit rejeté dans la file de validation admin. */
export async function submitProductForReview(productId: string): Promise<boolean> {
  return updateProductStatus(productId, "pending");
}

export async function rejectProduct(productId: string, reason: string): Promise<{ success: boolean; error?: string }> {
  const trimmedReason = reason.trim();
  if (!trimmedReason) return { success: false, error: "Le motif du rejet est obligatoire pour informer le propriétaire par email." };

  const { data, error } = await supabase.functions.invoke("reject-kyc-and-notify", {
    body: { entity_type: "product", product_id: productId, reason: trimmedReason },
  });
  if (error) {
    console.error("rejectProduct:", error.message);
    return { success: false, error: "Le produit n'a pas été rejeté : l'email obligatoire n'a pas pu être envoyé." };
  }
  if (!data?.success || data.email_sent !== true) {
    return { success: false, error: "Le produit n'a pas été rejeté : confirmation d'envoi email absente." };
  }
  return { success: true };
}
