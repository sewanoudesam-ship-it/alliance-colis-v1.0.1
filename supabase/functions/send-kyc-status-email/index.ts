import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character));
}
function roleLabel(value: string | undefined) { return value === "seller" ? "vendeur" : "coursier"; }

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "contact@alliancecolis.com";
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey) return json({ error: "email_provider_not_configured" }, 503);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "missing_authorization" }, 401);
  const token = authorization.slice("Bearer ".length);
  const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // Autorise soit le service role utilisé par un planificateur serveur, soit un administrateur connecté.
  if (token !== serviceRoleKey) {
    const { data: authData, error: authError } = await adminClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "invalid_authorization" }, 401);
    const { data: profile } = await adminClient.from("profiles").select("roles").eq("id", authData.user.id).maybeSingle();
    if (!profile?.roles?.includes("admin")) return json({ error: "administrator_required" }, 403);
  }

  const { data: pending, error: pendingError } = await adminClient
    .from("notification_logs")
    .select("id, user_id, notification_id, attempt_count, notifications(title, message, reference_type, reference_id)")
    .eq("channel", "email")
    .eq("status", "pending")
    .lte("next_attempt_at", new Date().toISOString())
    .or("locked_at.is.null,locked_at.lt." + new Date(Date.now() - 10 * 60 * 1000).toISOString())
    .order("created_at", { ascending: true })
    .limit(10);
  if (pendingError) return json({ error: "queue_read_failed" }, 500);

  let sent = 0; let failed = 0; let skipped = 0;
  for (const item of pending ?? []) {
    const attempt = (item.attempt_count ?? 0) + 1;
    const { data: claimed, error: claimError } = await adminClient.from("notification_logs").update({ locked_at: new Date().toISOString(), attempt_count: attempt }).eq("id", item.id).eq("status", "pending").select("id").maybeSingle();
    if (claimError || !claimed) { skipped += 1; continue; }

    const { data: recipient } = await adminClient.from("profiles").select("email, full_name").eq("id", item.user_id).maybeSingle();
    const notification = item.notifications as { title?: string; message?: string; reference_type?: string; reference_id?: string } | null;
    const { data: kycCase } = notification?.reference_id ? await adminClient.from("kyc_cases").select("requested_role, status, decision_reason").eq("id", notification.reference_id).maybeSingle() : { data: null };
    const email = recipient?.email?.trim();
    if (!email) {
      await adminClient.from("notification_logs").update({ status: "failed", error_message: "recipient_email_missing", locked_at: null }).eq("id", item.id);
      failed += 1; continue;
    }

    const subject = `Alliance Colis — ${notification?.title ?? "Mise à jour de votre dossier KYC"}`;
    const message = notification?.message ?? "Votre dossier KYC a été mis à jour.";
    const greeting = recipient?.full_name?.trim() || "Bonjour";
    const text = `${greeting},\n\n${message}\n\nRôle concerné : ${roleLabel(kycCase?.requested_role)}.\n\nConnectez-vous à Alliance Colis pour consulter votre dossier et, si nécessaire, le resoumettre.\n\nCordialement,\nAlliance Colis\ncontact@alliancecolis.com`;
    const html = `<p>${escapeHtml(greeting)},</p><p>${escapeHtml(message)}</p><p><strong>Rôle concerné :</strong> ${escapeHtml(roleLabel(kycCase?.requested_role))}</p><p>Connectez-vous à Alliance Colis pour consulter votre dossier et, si nécessaire, le resoumettre.</p><p>Cordialement,<br>Alliance Colis<br><a href="mailto:contact@alliancecolis.com">contact@alliancecolis.com</a></p>`;

    const response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json", "Idempotency-Key": `alliance-kyc-${item.notification_id}` }, body: JSON.stringify({ from: fromEmail, to: [email], subject, text, html }) });
    const body = await response.text();
    if (response.ok) {
      let providerReference: string | null = null;
      try { providerReference = JSON.parse(body)?.id ?? null; } catch { /* réponse provider non JSON */ }
      await adminClient.from("notification_logs").update({ status: "sent", provider_reference: providerReference, sent_at: new Date().toISOString(), error_message: null, locked_at: null }).eq("id", item.id);
      sent += 1;
    } else {
      const exhausted = attempt >= 5;
      await adminClient.from("notification_logs").update({ status: exhausted ? "failed" : "pending", error_message: body.slice(0, 1000), locked_at: null, next_attempt_at: new Date(Date.now() + Math.min(attempt * 5, 60) * 60 * 1000).toISOString() }).eq("id", item.id);
      failed += 1;
    }
  }

  return json({ success: true, processed: (pending ?? []).length, sent, failed, skipped });
});
