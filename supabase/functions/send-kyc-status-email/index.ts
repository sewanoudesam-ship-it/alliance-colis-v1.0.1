import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

function roleLabel(value: string | undefined) {
  return value === "seller" ? "Vendeur" : "Coursier";
}

type QueueItem = { id: string; user_id: string; notification_id: string; attempt_count: number };
type Notification = { title?: string; message?: string; reference_id?: string };
type KycCase = { requested_role?: string; status?: string };
type EmailContent = { subject: string; text: string; html: string };

function buildEmailContent(
  name: string,
  role: string,
  status: string | undefined,
  adminMessage: string,
): EmailContent {
  const safeName = name || "Bonjour";
  const roleText = roleLabel(role);
  const signoffText = "Cordialement,\nL’équipe Alliance Colis\ncontact@alliancecolis.com";
  const signoffHtml = "Cordialement,<br><strong>L’équipe Alliance Colis</strong><br><a href=\"mailto:contact@alliancecolis.com\">contact@alliancecolis.com</a>";
  const portalText = "🌐 https://www.alliancecolis.com";
  const portalHtml = "<p>🌐 <a href=\"https://www.alliancecolis.com\">www.alliancecolis.com</a></p>";

  if (status === "approved") {
    const subject = `🎉 Bienvenue chez Alliance Colis — votre dossier KYC est approuvé`;
    const text = `${safeName},\n\n🎉 Félicitations et bienvenue dans la communauté des collaborateurs Alliance Colis !\n\nVotre dossier KYC a été officiellement approuvé par notre administration.\n\n👤 Rôle activé : ${roleText}\n\nVous pouvez maintenant accéder à votre espace professionnel pour gérer votre activité, tout en conservant vos fonctionnalités habituelles de client : accueil, marketplace, panier et suivi des commandes.\n\n🚀 Nous sommes heureux de vous compter parmi nos collaborateurs.\n\nConnectez-vous à Alliance Colis pour commencer votre activité :\n${portalText}\n\n${signoffText}`;
    const html = `<p>${escapeHtml(safeName)},</p><p>🎉 <strong>Félicitations et bienvenue dans la communauté des collaborateurs Alliance Colis !</strong></p><p>Votre dossier KYC a été <strong>officiellement approuvé</strong> par notre administration.</p><p>👤 <strong>Rôle activé :</strong> ${escapeHtml(roleText)}</p><p>Vous pouvez maintenant accéder à votre espace professionnel pour gérer votre activité, tout en conservant vos fonctionnalités habituelles de client : accueil, marketplace, panier et suivi des commandes.</p><p>🚀 Nous sommes heureux de vous compter parmi nos collaborateurs.</p>${portalHtml}<p>${signoffHtml}</p>`;
    return { subject, text, html };
  }

  if (status === "needs_correction" || status === "rejected") {
    const subject = `😔 Action nécessaire — votre dossier KYC doit être corrigé`;
    const reason = adminMessage || "L’administration demande une correction de votre dossier KYC.";
    const text = `${safeName},\n\n😔 Nous sommes désolés, mais votre dossier KYC n’a pas pu être approuvé lors de cette vérification.\n\n👤 Rôle concerné : ${roleText}\n\n📝 Motif communiqué par l’administration :\n${reason}\n\n✅ Vous pouvez corriger les éléments indiqués et soumettre à nouveau votre dossier pour le même rôle.\n\n🔒 Cette décision ne supprime pas vos droits de client.\n\nConnectez-vous à Alliance Colis pour corriger votre dossier :\n${portalText}\n\n${signoffText}`;
    const html = `<p>${escapeHtml(safeName)},</p><p>😔 Nous sommes désolés, mais votre dossier KYC n’a pas pu être approuvé lors de cette vérification.</p><p>👤 <strong>Rôle concerné :</strong> ${escapeHtml(roleText)}</p><p>📝 <strong>Motif communiqué par l’administration :</strong></p><blockquote>${escapeHtml(reason).replaceAll("\n", "<br>")}</blockquote><p>✅ Vous pouvez corriger les éléments indiqués et soumettre à nouveau votre dossier pour le même rôle.</p><p>🔒 Cette décision ne supprime pas vos droits de client.</p>${portalHtml}<p>${signoffHtml}</p>`;
    return { subject, text, html };
  }

  if (status === "submitted" || status === "under_review") {
    const subject = `⏳ Votre dossier KYC est en cours d’examen`;
    const text = `${safeName},\n\n📥 Nous avons bien reçu votre dossier KYC.\n\n⏳ Votre demande pour le rôle « ${roleText} » est actuellement en cours d’examen par l’administration Alliance Colis.\n\nNotre équipe vous informera dès qu’une décision aura été prise.\n\nMerci pour votre confiance.\n\n${signoffText}`;
    const html = `<p>${escapeHtml(safeName)},</p><p>📥 Nous avons bien reçu votre dossier KYC.</p><p>⏳ Votre demande pour le rôle « <strong>${escapeHtml(roleText)}</strong> » est actuellement en cours d’examen par l’administration Alliance Colis.</p><p>Notre équipe vous informera dès qu’une décision aura été prise.</p><p>Merci pour votre confiance.</p><p>${signoffHtml}</p>`;
    return { subject, text, html };
  }

  const subject = `📩 Mise à jour de votre dossier KYC Alliance Colis`;
  const message = adminMessage || "Votre dossier KYC a été mis à jour.";
  const text = `${safeName},\n\n📩 ${message}\n\n👤 Rôle concerné : ${roleText}\n\nConnectez-vous à Alliance Colis pour consulter l’état de votre dossier.\n${portalText}\n\n${signoffText}`;
  const html = `<p>${escapeHtml(safeName)},</p><p>📩 ${escapeHtml(message)}</p><p>👤 <strong>Rôle concerné :</strong> ${escapeHtml(roleText)}</p>${portalHtml}<p>${signoffHtml}</p>`;
  return { subject, text, html };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const workerToken = Deno.env.get("KYC_EMAIL_WORKER_TOKEN")?.trim();
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") ?? "contact@alliancecolis.com";
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey || !workerToken) return json({ error: "email_provider_not_configured" }, 503);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "missing_authorization" }, 401);
  const token = authorization.slice("Bearer ".length);
  const adminClient = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  if (token !== workerToken) {
    const { data: authData, error: authError } = await adminClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "invalid_authorization" }, 401);
    const { data: profile } = await adminClient.from("profiles").select("roles,is_active").eq("id", authData.user.id).maybeSingle();
    if (!profile?.is_active || !profile.roles?.includes("admin")) return json({ error: "administrator_required" }, 403);
  }

  const { data: pending, error: pendingError } = await adminClient.rpc("claim_pending_kyc_email_logs", { p_limit: 10 });
  if (pendingError) return json({ error: "queue_read_failed" }, 500);

  let sent = 0;
  let failed = 0;
  for (const item of (pending ?? []) as QueueItem[]) {
    const attempt = item.attempt_count ?? 1;
    const { data: notification } = await adminClient.from("notifications").select("title, message, reference_id").eq("id", item.notification_id).maybeSingle() as { data: Notification | null };
    const { data: recipient } = await adminClient.from("profiles").select("email, full_name").eq("id", item.user_id).maybeSingle();
    const { data: kycCase } = notification?.reference_id
      ? await adminClient.from("kyc_cases").select("requested_role, status").eq("id", notification.reference_id).maybeSingle() as { data: KycCase | null }
      : { data: null as KycCase | null };
    const { data: legacyKyc } = notification?.reference_id && !kycCase
      ? await adminClient.from("kyc_documents").select("requested_role, status").eq("id", notification.reference_id).maybeSingle() as { data: KycCase | null }
      : { data: null as KycCase | null };
    const email = recipient?.email?.trim();
    if (!email) {
      await adminClient.from("notification_logs").update({ status: "failed", error_message: "recipient_email_missing", locked_at: null }).eq("id", item.id);
      failed += 1;
      continue;
    }

    const content = buildEmailContent(
      recipient?.full_name?.trim() || "Bonjour",
      kycCase?.requested_role ?? legacyKyc?.requested_role ?? "courier",
      kycCase?.status ?? (legacyKyc?.status === "pending" ? "under_review" : legacyKyc?.status),
      notification?.message?.trim() ?? "",
    );
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `alliance-kyc-${item.notification_id}`,
      },
      body: JSON.stringify({ from: fromEmail, to: [email], subject: content.subject, text: content.text, html: content.html }),
    });
    const body = await response.text();
    if (response.ok) {
      let providerReference: string | null = null;
      try { providerReference = JSON.parse(body)?.id ?? null; } catch { /* provider response */ }
      await adminClient.from("notification_logs").update({ status: "sent", provider_reference: providerReference, sent_at: new Date().toISOString(), error_message: null, locked_at: null }).eq("id", item.id);
      sent += 1;
    } else {
      const exhausted = attempt >= 5;
      await adminClient.from("notification_logs").update({ status: exhausted ? "failed" : "pending", error_message: body.slice(0, 1000), locked_at: null, next_attempt_at: new Date(Date.now() + Math.min(attempt * 5, 60) * 60 * 1000).toISOString() }).eq("id", item.id);
      failed += 1;
    }
  }

  return json({ success: true, processed: (pending ?? []).length, sent, failed });
});
