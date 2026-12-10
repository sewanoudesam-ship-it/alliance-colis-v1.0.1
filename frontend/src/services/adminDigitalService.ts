import { supabase } from "../lib/supabase";
import type { DigitalFileKind, DigitalProductStatus } from "./digitalProductService";

export type AdminDigitalAudit = { id: string; product_id: string; actor_id: string; previous_status: DigitalProductStatus; new_status: DigitalProductStatus; reason?: string | null; created_at: string };
export type AdminDigitalProduct = {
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
  digital_product_files?: Array<{ id: string; file_path: string; original_file_name: string; mime_type: string; file_size_bytes: number; sha256?: string | null; is_current: boolean; created_at: string }>;
  digital_previews?: Array<{ id: string; file_path: string; page_count: number; is_current: boolean; created_at: string }>;
  audit: AdminDigitalAudit[];
};

export async function listAdminDigitalProducts(): Promise<AdminDigitalProduct[]> {
  const { data, error } = await supabase.functions.invoke("admin-digital-products", { body: { action: "list" } });
  if (error || !data?.success) throw new Error(data?.error ?? error?.message ?? "Impossible de charger la file Digital.");
  return (data.products ?? []) as AdminDigitalProduct[];
}

export async function transitionAdminDigitalProduct(payload: { product_id: string; next_status: Extract<DigitalProductStatus, "published" | "rejected" | "suspended" | "archived">; reason?: string }): Promise<{ status: DigitalProductStatus; notification: string }> {
  const { data, error } = await supabase.functions.invoke("admin-digital-products", { body: { action: "transition", ...payload } });
  if (error || !data?.success) throw new Error(data?.error ?? error?.message ?? "La décision Digital n’a pas été confirmée.");
  return { status: data.status as DigitalProductStatus, notification: data.notification as string };
}

export async function restoreAdminDigitalProduct(payload: { product_id: string; reason: string }): Promise<{ status: DigitalProductStatus; notification: string }> {
  const { data, error } = await supabase.functions.invoke("admin-digital-products", { body: { action: "restore", ...payload } });
  if (error || !data?.success) throw new Error(data?.error ?? error?.message ?? "La restauration Digital n’a pas été confirmée.");
  return { status: data.status as DigitalProductStatus, notification: data.notification as string };
}
