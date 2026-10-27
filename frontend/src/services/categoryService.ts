import { supabase } from "../lib/supabase";
import type { ProductCategory } from "../types";

export async function listActiveCategories(): Promise<ProductCategory[]> {
  const { data, error } = await supabase
    .from("categories")
    .select("id,name,slug,icon,active,sort_order")
    .eq("active", true)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as ProductCategory[];
}
