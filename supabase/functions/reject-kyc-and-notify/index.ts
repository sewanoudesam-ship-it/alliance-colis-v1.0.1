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
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "contact@alliancecolis.com";
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey) {
    console.error("rejection_email_not_configured");
    return json({ error: "email_provider_not_configured" }, 503);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "missing_authorization" }, 401);

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const token = authorization.slice("Bearer ".length);
  const { data: authData, error: authError } = await adminClient.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "invalid_authorization" }, 401);

  const { data: adminProfile, error: adminProfileError } = await adminClient
    .from("profiles")
    .select("roles")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (adminProfileError || !adminProfile?.roles?.includes("admin")) return json({ error: "administrator_required" }, 403);

  let payload: RejectPayload;
  try {
    payload = await request.json() as RejectPayload;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const entityType = payload.entity_type ?? "kyc";
  const entityId = (entityType === "product" ? payload.product_id : payload.document_id)?.trim();
  const reason = payload.reason?.trim();
  if (!entityId || !reason) return json({ error: "entity_id_and_reason_required" }, 400);
  if (reason.length > 2000) return json({ error: "reason_too_long" }, 400);

  let recipientUserId: string;
  let recipientEmail: string | undefined;
  let recipientName: string | undefined;
  let subject: string;
  let contextLabel: string;
  let updateQuery;

  if (entityType === "product") {
    const { data: product, error: productError } = await adminClient
      .from("products")
      .select("id, name, status, shop_id, shops(owner_id)")
      .eq("id", entityId)
      .maybeSingle();
    if (productError) return json({ error: "product_lookup_failed" }, 500);
    if (!product) return json({ error: "product_not_found" }, 404);
    if (product.status !== "pending") return json({ error: "product_not_pending" }, 409);
    const ownerId = (product.shops as { owner_id?: string } | null)?.owner_id;
    if (!ownerId) return json({ error: "product_owner_not_found" }, 422);
    recipientUserId = ownerId;
    contextLabel = `produit « ${product.name} »`;
    updateQuery = adminClient.from("products").update({ status: "rejected", rejection_reason: reason, updated_at: new Date().toISOString() }).eq("id", product.id).eq("status", "pending");
    subject = `Alliance Colis — votre produit nécessite une correction`;
  } else {
    const { data: document, error: documentError } = await adminClient
      .from("kyc_documents")
      .select("id, user_id, requested_role, status")
      .eq("id", entityId)
      .maybeSingle();
    if (documentError) return json({ error: "kyc_lookup_failed" }, 500);
    if (!document) return json({ error: "kyc_not_found" }, 404);
    if (document.status !== "pending") return json({ error: "kyc_not_pending" }, 409);
    recipientUserId = document.user_id;
    const roleLabel = document.requested_role === "seller" ? "vendeur" : "coursier";
    contextLabel = `demande KYC pour le rôle ${roleLabel}`;
    updateQuery = adminClient.from("kyc_documents").update({ status: "rejected", rejection_reason: reason, reviewed_by: authData.user.id, reviewed_at: new Date().toISOString() }).eq("id", document.id).eq("status", "pending");
    subject = `Alliance Colis — votre dossier KYC nécessite une correction`;
  }

  const { data: recipient, error: recipientError } = await adminClient
    .from("profiles")
    .select("email, full_name")
    .eq("id", recipientUserId)
    .maybeSingle();
  if (recipientError) return json({ error: "recipient_lookup_failed" }, 500);
  const { data: authRecipient, error: authRecipientError } = await adminClient.auth.admin.getUserById(recipientUserId);
  if (authRecipientError) return json({ error: "recipient_auth_lookup_failed" }, 500);
  recipientEmail = authRecipient.user?.email?.trim() ?? recipient?.email?.trim();
  recipientName = recipient?.full_name?.trim();
  if (!recipientEmail) return json({ error: "recipient_email_missing" }, 422);

  const safeName = recipientName || "Bonjour";
  const text = `${safeName},\n\nVotre ${contextLabel} n’a pas été validé(e).\n\nNote de l’administration :\n${reason}\n\nVeuillez vous reconnecter à Alliance Colis, corriger les éléments indiqués et soumettre à nouveau votre dossier ou produit.\n\nCordialement,\nAlliance Colis\ncontact@alliancecolis.com`;
  const html = `<p>${escapeHtml(safeName)},</p><p>Votre ${escapeHtml(contextLabel)} n’a pas été validé(e).</p><p><strong>Note de l’administration :</strong></p><blockquote>${escapeHtml(reason).replaceAll("\n", "<br>")}</blockquote><p>Veuillez vous reconnecter à Alliance Colis, corriger les éléments indiqués et soumettre à nouveau votre dossier ou produit.</p><p>Cordialement,<br>Alliance Colis<br><a href="mailto:contact@alliancecolis.com">contact@alliancecolis.com</a></p>`;

  const emailResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: fromEmail, to: [recipientEmail], subject, text, html }),
  });
  const emailBody = await emailResponse.text();
  if (!emailResponse.ok) {
    console.error("rejection_email_failed", emailResponse.status, emailBody);
    return json({ error: "email_send_failed" }, 502);
  }

  const { error: updateError } = await updateQuery;
  if (updateError) {
    console.error("rejection_update_failed_after_email", updateError);
    return json({ error: "rejection_update_failed_after_email" }, 500);
  }

  return json({ success: true, email_sent: true, entity_type: entityType, entity_id: entityId });
});
