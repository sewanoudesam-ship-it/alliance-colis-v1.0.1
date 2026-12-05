import { supabase } from "../lib/supabase";
import type { Product } from "../types";

type PublicProductShareResponse = {
  found?: boolean;
  product?: {
    id: string;
    public_share_id: string;
    name: string;
    description: string | null;
    price: number;
    image_url: string | null;
    stock_quantity: number;
    reserved_quantity: number;
    shop_id: string;
    shop_name: string;
  };
};

export async function getPublicProductShare(shareId: string): Promise<Product | null> {
  if (!/^[a-f0-9]{24}$/i.test(shareId)) return null;
  const { data, error } = await supabase.rpc("get_public_product_by_share_id", { p_share_id: shareId });
  if (error) {
    console.error("getPublicProductShare:", error.message);
    throw new Error("La fiche produit ne peut pas être chargée pour le moment.");
  }

  const result = data as PublicProductShareResponse | null;
  if (!result?.found || !result.product) return null;
  const item = result.product;
  return {
    id: item.id,
    public_share_id: item.public_share_id,
    name: item.name,
    description: item.description,
    price: Number(item.price),
    image_url: item.image_url,
    stock_quantity: Number(item.stock_quantity ?? 0),
    reserved_quantity: Number(item.reserved_quantity ?? 0),
    shop_id: item.shop_id,
    status: "approved",
    created_at: "",
    updated_at: "",
    shops: { name: item.shop_name },
  };
}
