import { supabase } from "../lib/supabase";

import type { PublicShopPage, Shop, ShopPublicLink, ShopStatus } from "../types";



export async function getShopByOwner(ownerId: string): Promise<Shop | null> {
  
  const { data, error } = await supabase
  
    .from("shops")
  
    .select("*")
  
    .eq("owner_id", ownerId)
  
    .maybeSingle();
  
  if (error) {
    
    console.error("getShopByOwner:", error.message);
    
    return null;
    
  }
  
  return data;
  
}



export async function createShop(payload: {
  
  owner_id: string;
  
  name: string;
  phone: string;
  address: string;
  
  description?: string;
  
  logo_url?: string;
  
  shop_lat?: number;
  
  shop_lng?: number;
  
}): Promise<{ success: boolean; error?: string; shop?: Shop }> {
  if (!payload.phone.trim()) return { success: false, error: "Le téléphone professionnel de la boutique est obligatoire." };
  if (!payload.address.trim()) return { success: false, error: "L’adresse descriptive de la boutique est obligatoire." };
  
  // Ne pas transmettre les propriétés optionnelles indéfinies.
  
  // PostgREST peut sinon les inclure dans la requête et rejeter l'insertion
  
  // si le schéma déployé n'est pas encore synchronisé.
  
  const insertPayload: Record<string, unknown> = {
    
    owner_id: payload.owner_id,
    
    name: payload.name.trim(),
    phone: payload.phone.trim(),
    address: payload.address.trim(),
    
    
  };
  

  
  if (payload.description?.trim()) insertPayload.description = payload.description.trim();
  
  if (payload.logo_url) insertPayload.logo_url = payload.logo_url;
  
  if (typeof payload.shop_lat === "number") insertPayload.shop_lat = payload.shop_lat;
  
  if (typeof payload.shop_lng === "number") insertPayload.shop_lng = payload.shop_lng;
  

  
  const { data, error } = await supabase
  
    .from("shops")
  
    .insert(insertPayload)
  
    .select()
  
    .single();
  
  if (error) return { success: false, error: error.message };
  
  return { success: true, shop: data };
  
}



/** Admin : liste les boutiques (filtrable par statut). */

export async function listShops(status?: ShopStatus): Promise<Shop[]> {
  
  let query = supabase.from("shops").select("*").order("created_at", { ascending: false });
  
  if (status) query = query.eq("status", status);
  
  const { data, error } = await query;
  
  if (error) {
    
    console.error("listShops:", error.message);
    
    throw new Error(error.message);
    
  }
  
  return data ?? [];
  
}



/** Accueil client : boutiques approuvées à mettre en avant. */
export async function listFeaturedShops(): Promise<Shop[]> {
  const { data, error } = await supabase
    .from("shops")
    .select("id, owner_id, name, description, logo_url, banner_url, phone, address, status, total_sales, commission_rate, created_at, updated_at")
    .eq("status", "approved")
    .order("total_sales", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(8);
  if (error) {
    console.error("listFeaturedShops:", error.message);
    return [];
  }
  return (data ?? []) as Shop[];
}

export async function setShopStatus(shopId: string, expectedStatus: ShopStatus, status: ShopStatus, reason?: string): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("admin_transition_shop_status", {
    p_shop_id: shopId,
    p_expected_status: expectedStatus,
    p_new_status: status,
    p_reason: reason?.trim() || null,
  });
  if (error || !data) {
    console.error("setShopStatus:", error?.message ?? "no row returned");
    const code = error?.message ?? "";
    const messages: Record<string, string> = {
      admin_required: "Cette opération est réservée à un administrateur actif.",
      shop_status_conflict: "Le statut de la boutique a changé. Actualisez la page avant de réessayer.",
      shop_transition_not_allowed: "Cette transition de statut n’est pas autorisée.",
      shop_transition_reason_required: "Un motif est requis pour un rejet ou une suspension.",
      shop_not_found: "La boutique n’existe plus ou n’est pas accessible.",
    };
    const known = Object.entries(messages).find(([key]) => code.includes(key));
    return { success: false, error: known?.[1] ?? "Le changement de statut n’a pas été confirmé." };
  }
  return { success: true };
}


























































export async function updateShopLocation(
  shopId: string,
  latitude: number,
  longitude: number,
): Promise<{ success: boolean; error?: string; shop?: Shop }> {
  const { data, error } = await supabase.rpc("seller_update_shop_location", {
    p_shop_id: shopId,
    p_shop_lat: latitude,
    p_shop_lng: longitude,
  });
  if (error) {
    console.error("updateShopLocation:", error.message);
    return { success: false, error: error.message };
  }
  const shop = Array.isArray(data) ? data[0] : data;
  return { success: true, shop: shop as Shop };
}

export async function updateShopProfile(shopId: string, payload: { name: string; description: string; phone: string; address: string }): Promise<{ success: boolean; error?: string; shop?: Shop }> {
  if (!payload.phone.trim()) return { success: false, error: "Le téléphone professionnel de la boutique est obligatoire." };
  if (!payload.address.trim()) return { success: false, error: "L’adresse descriptive de la boutique est obligatoire." };
  const { data, error } = await supabase.rpc("seller_update_shop_profile", {
    p_shop_id: shopId,
    p_name: payload.name.trim(),
    p_description: payload.description.trim() || null,
    p_phone: payload.phone.trim(),
    p_address: payload.address.trim(),
  });
  if (error || !data) {
    const message = error?.message ?? "Profil boutique non confirmé.";
    if (message.includes("shop_name_invalid")) return { success: false, error: "Le nom de la boutique doit contenir entre 2 et 160 caractères." };
    if (message.includes("shop_owner_required")) return { success: false, error: "Vous n’êtes pas autorisé à modifier cette boutique." };
    return { success: false, error: "Le profil de la boutique n’a pas été enregistré." };
  }
  return { success: true, shop: (Array.isArray(data) ? data[0] : data) as Shop };
}

export async function listDeliveryOriginShops(): Promise<Shop[]> {
  const { data, error } = await supabase
    .from("shops")
    .select("id, owner_id, name, address, shop_lat, shop_lng, status")
    .eq("status", "approved")
    .not("shop_lat", "is", null)
    .not("shop_lng", "is", null)
    .order("name", { ascending: true });
  if (error) {
    console.error("listDeliveryOriginShops:", error.message);
    return [];
  }
  return (data ?? []) as Shop[];
}

export async function getShopPublicLink(shopId: string): Promise<ShopPublicLink> {
  const { data, error } = await supabase.rpc("get_shop_public_link", { p_shop_id: shopId });
  if (error) throw new Error(error.message);
  return (data ?? { shop_id: shopId, slug: null }) as ShopPublicLink;
}

export async function checkShopPublicSlug(slug: string): Promise<{ available: boolean; normalized_slug: string; reason?: string | null }> {
  const { data, error } = await supabase.rpc("check_shop_public_slug", { p_slug: slug });
  if (error) throw new Error(error.message);
  return data as { available: boolean; normalized_slug: string; reason?: string | null };
}

export async function setShopPublicSlug(shopId: string, slug: string): Promise<{ success: boolean; slug: string; previous_slug?: string | null }> {
  const { data, error } = await supabase.rpc("set_shop_public_slug", { p_shop_id: shopId, p_slug: slug });
  if (error) throw new Error(error.message);
  return data as { success: boolean; slug: string; previous_slug?: string | null };
}

export async function getPublicShopBySlug(slug: string): Promise<PublicShopPage> {
  const { data, error } = await supabase.rpc("get_public_shop_by_slug", { p_slug: slug });
  if (error) throw new Error(error.message);
  return (data ?? { found: false, reason: "not_found" }) as PublicShopPage;
}
