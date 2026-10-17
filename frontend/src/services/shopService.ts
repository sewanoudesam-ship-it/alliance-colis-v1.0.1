import { supabase } from "../lib/supabase";

import type { Shop, ShopStatus } from "../types";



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
  
  description?: string;
  
  logo_url?: string;
  
  shop_lat?: number;
  
  shop_lng?: number;
  
}): Promise<{ success: boolean; error?: string; shop?: Shop }> {
  
  // Ne pas transmettre les propriétés optionnelles indéfinies.
  
  // PostgREST peut sinon les inclure dans la requête et rejeter l'insertion
  
  // si le schéma déployé n'est pas encore synchronisé.
  
  const insertPayload: Record<string, unknown> = {
    
    owner_id: payload.owner_id,
    
    name: payload.name,
    
    status: "pending",
    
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

export async function setShopStatus(shopId: string, status: ShopStatus): Promise<boolean> {
  
  const { error } = await supabase.from("shops").update({ status }).eq("id", shopId);
  
  if (error) {
    
    console.error("setShopStatus:", error.message);
    
    return false;
    
  }
  
  return true;
  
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
