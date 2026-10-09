import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

type RejectPayload = { document_id?: string; reason?: string };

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
    console.error("kyc_rejection_email_not_configured");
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
  const documentId = payload.document_id?.trim();
  const reason = payload.reason?.trim();
  if (!documentId || !reason) return json({ error: "document_id_and_reason_required" }, 400);
  if (reason.length > 2000) return json({ error: "reason_too_long" }, 400);

  const { data: document, error: documentError } = await adminClient
    .from("kyc_documents")
    .select("id, user_id, requested_role, status")
    .eq("id", documentId)
    .maybeSingle();
  if (documentError) return json({ error: "kyc_lookup_failed" }, 500);
  if (!document) return json({ error: "kyc_not_found" }, 404);
  if (document.status !== "pending") return json({ error: "kyc_not_pending" }, 409);

  const { data: recipient, error: recipientError } = await adminClient
    .from("profiles")
    .select("email, full_name")
    .eq("id", document.user_id)
    .maybeSingle();
  if (recipientError) return json({ error: "recipient_lookup_failed" }, 500);
  const recipientEmail = recipient?.email?.trim();
  if (!recipientEmail) return json({ error: "recipient_email_missing" }, 422);

  const roleLabel = document.requested_role === "seller" ? "vendeur" : "coursier";
  const safeName = recipient?.full_name?.trim() || "Bonjour";
  const subject = `Alliance Colis — votre dossier KYC ${roleLabel} nécessite une correction`;
  const text = `${safeName},\n\nVotre demande KYC pour le rôle ${roleLabel} n’a pas été validée.\n\nMotif communiqué par l’administration :\n${reason}\n\nVous pouvez vous reconnecter à Alliance Colis, corriger votre dossier et le soumettre à nouveau pour le même rôle.\n\nCordialement,\nAlliance Colis\ncontact@alliancecolis.com`;
  const html = `<p>${escapeHtml(safeName)},</p><p>Votre demande KYC pour le rôle <strong>${escapeHtml(roleLabel)}</strong> n’a pas été validée.</p><p><strong>Motif communiqué par l’administration :</strong></p><blockquote>${escapeHtml(reason).replaceAll("\n", "<br>")}</blockquote><p>Vous pouvez vous reconnecter à Alliance Colis, corriger votre dossier et le soumettre à nouveau pour le même rôle.</p><p>Cordialement,<br>Alliance Colis<br><a href="mailto:contact@alliancecolis.com">contact@alliancecolis.com</a></p>`;

  const emailResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: fromEmail, to: [recipientEmail], subject, text, html }),
  });
  const emailBody = await emailResponse.text();
  if (!emailResponse.ok) {
    console.error("kyc_rejection_email_failed", emailResponse.status, emailBody);
    return json({ error: "email_send_failed" }, 502);
  }

  const { error: updateError } = await adminClient
    .from("kyc_documents")
    .update({
      status: "rejected",
      rejection_reason: reason,
      reviewed_by: authData.user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", document.id)
    .eq("status", "pending");
  if (updateError) {
    console.error("kyc_rejection_update_failed", updateError);
    return json({ error: "kyc_update_failed_after_email" }, 500);
  }

  return json({ success: true, email_sent: true, document_id: document.id });
});
