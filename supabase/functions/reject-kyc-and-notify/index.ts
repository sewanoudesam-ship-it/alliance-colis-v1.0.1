import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type RejectPayload = { entity_type?: "kyc" | "product"; document_id?: string; product_id?: string; reason?: string };

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[character] ?? character));
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY")?.trim();
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "contact@alliancecolis.com";
  if (!supabaseUrl || !serviceRoleKey || !anonKey) return json({ error: "backend_not_configured" }, 503);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "missing_authorization" }, 401);
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const token = authorization.slice("Bearer ".length);
  const { data: authData, error: authError } = await adminClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "invalid_authorization" }, 401);

  const { data: adminProfile, error: adminProfileError } = await adminClient
    .from("profiles")
    .select("roles,is_active")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (adminProfileError || !adminProfile?.is_active || !adminProfile.roles?.includes("admin")) {
    return json({ error: "administrator_required" }, 403);
  }

  let payload: RejectPayload;
  try {
    payload = await request.json() as RejectPayload;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const entityType = payload.entity_type ?? "kyc";
  if (entityType !== "product") return json({ error: "kyc_decision_rpc_required" }, 410);

  const productId = payload.product_id?.trim();
  const reason = payload.reason?.trim();
  if (!productId || !reason) return json({ error: "entity_id_and_reason_required" }, 400);
  if (reason.length > 2000) return json({ error: "reason_too_long" }, 400);

  const { data: product, error: productError } = await adminClient
    .from("products")
    .select("id, name, status, shops(owner_id)")
    .eq("id", productId)
    .maybeSingle();
  if (productError) return json({ error: "product_lookup_failed" }, 500);
  if (!product) return json({ error: "product_not_found" }, 404);
  if (product.status !== "pending") return json({ error: "product_not_pending" }, 409);

  const ownerId = (product.shops as { owner_id?: string } | null)?.owner_id;
  if (!ownerId) return json({ error: "product_owner_not_found" }, 422);

  const { data: recipient } = await adminClient
    .from("profiles")
    .select("email,full_name")
    .eq("id", ownerId)
    .maybeSingle();
  const { data: authRecipient } = await adminClient.auth.admin.getUserById(ownerId);
  const recipientEmail = authRecipient.user?.email?.trim() ?? recipient?.email?.trim();
  const recipientName = recipient?.full_name?.trim() || "Bonjour";

  const { data: updated, error: updateError } = await userClient.rpc("admin_transition_product_status", {
    p_product_id: product.id,
    p_expected_status: "pending",
    p_new_status: "rejected",
    p_reason: reason,
  });
  if (updateError) return json({ error: "product_rejection_update_failed" }, 500);
  const updatedRow = Array.isArray(updated) ? updated[0] : updated;
  if (!updatedRow?.id) return json({ error: "product_not_pending" }, 409);

  // Le statut d’administration est acquis indépendamment de Resend. Une
  // indisponibilité email est explicitement renvoyée à l’interface.
  if (!resendApiKey) {
    console.error("product_rejection_email_not_configured");
    return json({ success: true, email_sent: false, entity_type: "product", entity_id: product.id });
  }
  if (!recipientEmail) {
    console.error("product_rejection_recipient_email_missing");
    return json({ success: true, email_sent: false, entity_type: "product", entity_id: product.id });
  }

  const contextLabel = `produit « ${product.name} »`;
  const text = `${recipientName},\n\nVotre ${contextLabel} n’a pas été validé.\n\nNote de l’administration :\n${reason}\n\nVeuillez vous reconnecter à Alliance Colis, corriger les éléments indiqués et soumettre à nouveau le produit.\n\nCordialement,\nAlliance Colis\ncontact@alliancecolis.com`;
  const html = `<p>${escapeHtml(recipientName)},</p><p>Votre ${escapeHtml(contextLabel)} n’a pas été validé.</p><p><strong>Note de l’administration :</strong></p><blockquote>${escapeHtml(reason).replaceAll("\n", "<br>")}</blockquote><p>Veuillez vous reconnecter à Alliance Colis, corriger les éléments indiqués et soumettre à nouveau le produit.</p><p>Cordialement,<br>Alliance Colis<br><a href="mailto:contact@alliancecolis.com">contact@alliancecolis.com</a></p>`;
  const emailResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: fromEmail, to: [recipientEmail], subject: "Alliance Colis — votre produit nécessite une correction", text, html }),
  });
  if (!emailResponse.ok) {
    console.error("product_rejection_email_failed", emailResponse.status);
    return json({ success: true, email_sent: false, entity_type: "product", entity_id: product.id });
  }

  return json({ success: true, email_sent: true, entity_type: "product", entity_id: product.id });
});
