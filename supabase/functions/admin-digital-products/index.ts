// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions use pinned esm.sh imports.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const cors = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });
const STATUSES = [
  "draft",
  "pending_review",
  "published",
  "rejected",
  "suspended",
  "archived",
] as const;
type DigitalStatus = typeof STATUSES[number];
function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}
function isStatus(value: unknown): value is DigitalStatus {
  return typeof value === "string" && STATUSES.includes(value as DigitalStatus);
}
function hasAdminRole(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some((role) => String(role).trim() === "admin");
  }
  if (typeof value !== "string") return false;
  const normalized = value.trim();
  if (!normalized) return false;
  const roles = normalized.startsWith("{") && normalized.endsWith("}")
    ? normalized.slice(1, -1).split(",")
    : normalized.split(",");
  return roles.some((role) => role.trim().replace(/^"|"$/g, "") === "admin");
}
function transitionAllowed(from: DigitalStatus, to: DigitalStatus): boolean {
  if (from === to) return false;
  if (to === "published") {
    return from === "pending_review" || from === "suspended";
  }
  if (to === "rejected") return from === "pending_review";
  if (to === "suspended") return from === "published";
  if (to === "archived") return from !== "archived";
  return false;
}
function isRestoreAction(value: unknown): boolean {
  return value === "restore";
}
// deno-lint-ignore no-explicit-any -- Supabase client schema is generated at runtime in this Edge Function.
async function requireAdmin(service: any, request: Request) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "")
    .trim();
  if (!token) return null;
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return null;
  const { data: profile } = await service.from("profiles").select(
    "id,roles,is_active",
  ).eq("id", auth.user.id).maybeSingle();
  if (!profile?.is_active || !hasAdminRole(profile.roles)) return null;
  return auth.user;
}
// deno-lint-ignore no-explicit-any -- Supabase client schema is generated at runtime in this Edge Function.
async function listProducts(service: any) {
  const { data: products, error } = await service.from("digital_products")
    .select(
      "id,shop_id,owner_id,name,description,cover_image_url,category_id,price,file_kind,status,created_at,updated_at,digital_product_files(id,file_path,original_file_name,mime_type,file_size_bytes,sha256,is_current,created_at),digital_previews(id,file_path,page_count,mime_type,is_current,created_at)",
    )
    .order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error("digital_products_read_failed");
  // deno-lint-ignore no-explicit-any -- PostgREST nested rows are intentionally schema-agnostic here.
  const ids = (products ?? []).map((product: any) => product.id).filter(isUuid);
  if (ids.length === 0) return [];
  const { data: audit, error: auditError } = await service.from(
    "digital_product_status_audit",
  )
    .select(
      "id,product_id,actor_id,previous_status,new_status,reason,created_at",
    )
    .in("product_id", ids).order("created_at", { ascending: false }).limit(
      1000,
    );
  if (auditError) throw new Error("digital_audit_read_failed");
  const auditByProduct = new Map<string, unknown[]>();
  for (const row of audit ?? []) {
    const productId = String(row.product_id);
    auditByProduct.set(productId, [
      ...(auditByProduct.get(productId) ?? []),
      row,
    ]);
  }
  // deno-lint-ignore no-explicit-any -- PostgREST nested rows are intentionally schema-agnostic here.
  return (products ?? []).map((product: any) => ({
    ...product,
    audit: auditByProduct.get(product.id) ?? [],
  }));
}
Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return reply({ ok: true });
  if (request.method !== "POST") {
    return reply({ error: "method_not_allowed" }, 405);
  }
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return reply({ error: "server_not_configured" }, 503);
  const service = createClient(url, key);
  if (!await requireAdmin(service, request)) {
    return reply({ error: "forbidden" }, 403);
  }
  let body: {
    action?: unknown;
    product_id?: unknown;
    next_status?: unknown;
    reason?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }
  if (body.action === "list") {
    try {
      return reply({ success: true, products: await listProducts(service) });
    } catch (error) {
      console.error(error);
      return reply({
        error: error instanceof Error
          ? error.message
          : "digital_products_read_failed",
      }, 500);
    }
  }
  if (isRestoreAction(body.action)) {
    if (!isUuid(body.product_id)) {
      return reply({ error: "invalid_restore_request" }, 422);
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 5) return reply({ error: "reason_required" }, 422);
    if (reason.length > 2000) return reply({ error: "reason_too_long" }, 422);
    const { data: product, error: productError } = await service.from(
      "digital_products",
    ).select("id,owner_id,name,status").eq("id", body.product_id).maybeSingle();
    if (productError) return reply({ error: "product_read_failed" }, 500);
    if (!product) return reply({ error: "product_not_found" }, 404);
    if (product.status !== "archived") {
      return reply({
        error: "restore_only_archived_products",
        current_status: product.status,
      }, 409);
    }
    const { count: currentFileCount, error: fileError } = await service.from(
      "digital_product_files",
    ).select("id", { count: "exact", head: true }).eq("product_id", product.id)
      .eq("is_current", true);
    if (fileError) return reply({ error: "product_files_read_failed" }, 500);
    const nextStatus: DigitalStatus = (currentFileCount ?? 0) > 0
      ? "pending_review"
      : "draft";
    const token = request.headers.get("Authorization")?.replace(
      /^Bearer\s+/i,
      "",
    )
      .trim() as string;
    const { data: auth } = await service.auth.getUser(token);
    const { data: updated, error: updateError } = await service.from(
      "digital_products",
    ).update({ status: nextStatus, updated_at: new Date().toISOString() })
      .eq("id", product.id).eq("status", "archived").select("id").maybeSingle();
    if (updateError) {
      return reply({ error: "product_status_update_failed" }, 500);
    }
    if (!updated) return reply({ error: "product_status_conflict" }, 409);
    const { error: auditError } = await service.from(
      "digital_product_status_audit",
    ).insert({
      product_id: product.id,
      actor_id: auth.user!.id,
      previous_status: "archived",
      new_status: nextStatus,
      reason,
    });
    if (auditError) return reply({ error: "audit_insert_failed" }, 500);
    const notificationMessage = nextStatus === "pending_review"
      ? `Votre produit numérique « ${product.name} » a été restauré et renvoyé en revue administrative.`
      : `Votre produit numérique « ${product.name} » a été restauré en brouillon. Ajoutez un fichier livrable avant la revue administrative.`;
    const { error: notificationError } = await service.rpc(
      "create_notification",
      {
        target_user: product.owner_id,
        notif_title: "Produit numérique restauré",
        notif_message: notificationMessage,
        notif_type: "system",
        ref_type: "digital_product",
        ref_id: product.id,
      },
    );
    return reply({
      success: true,
      product_id: product.id,
      previous_status: "archived",
      status: nextStatus,
      notification: notificationError ? "failed" : "sent",
    });
  }
  if (
    body.action !== "transition" || !isUuid(body.product_id) ||
    !isStatus(body.next_status)
  ) return reply({ error: "invalid_transition_request" }, 422);
  const nextStatus = body.next_status;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (
    ["rejected", "suspended", "archived"].includes(nextStatus) &&
    reason.length < 5
  ) return reply({ error: "reason_required" }, 422);
  if (reason.length > 2000) return reply({ error: "reason_too_long" }, 422);
  const { data: product, error: productError } = await service.from(
    "digital_products",
  ).select("id,owner_id,name,status").eq("id", body.product_id).maybeSingle();
  if (productError) return reply({ error: "product_read_failed" }, 500);
  if (!product) return reply({ error: "product_not_found" }, 404);
  if (
    !isStatus(product.status) || !transitionAllowed(product.status, nextStatus)
  ) {
    return reply({
      error: "transition_not_allowed",
      current_status: product.status,
      next_status: nextStatus,
    }, 409);
  }
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "")
    .trim() as string;
  const { data: auth } = await service.auth.getUser(token);
  const { error: updateError } = await service.from("digital_products").update({
    status: nextStatus,
    updated_at: new Date().toISOString(),
  }).eq("id", product.id).eq("status", product.status);
  if (updateError) return reply({ error: "product_status_update_failed" }, 500);
  const { error: auditError } = await service.from(
    "digital_product_status_audit",
  ).insert({
    product_id: product.id,
    actor_id: auth.user!.id,
    previous_status: product.status,
    new_status: nextStatus,
    reason: reason || null,
  });
  if (auditError) return reply({ error: "audit_insert_failed" }, 500);
  const notificationMessage = nextStatus === "published"
    ? `Votre produit numérique « ${product.name} » a été validé.`
    : nextStatus === "rejected"
    ? `Votre produit numérique « ${product.name} » nécessite une correction. Motif : ${reason}`
    : nextStatus === "suspended"
    ? `Votre produit numérique « ${product.name} » a été suspendu. Motif : ${reason}`
    : `Votre produit numérique « ${product.name} » a été archivé. Motif : ${reason}`;
  const { error: notificationError } = await service.rpc(
    "create_notification",
    {
      target_user: product.owner_id,
      notif_title: "Mise à jour de votre produit numérique",
      notif_message: notificationMessage,
      notif_type: "system",
      ref_type: "digital_product",
      ref_id: product.id,
    },
  );
  return reply({
    success: true,
    product_id: product.id,
    previous_status: product.status,
    status: nextStatus,
    notification: notificationError ? "failed" : "sent",
  });
});
