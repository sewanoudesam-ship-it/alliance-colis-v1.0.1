import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok");
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("RESEND_FROM_EMAIL") ?? "contact@alliancecolis.com";
  if (!url || !serviceKey || !resendKey) return json({ error: "email_provider_not_configured" }, 503);

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const { data: authorized, error: authError } = await db.rpc("verify_wallet_email_worker_token", { p_token: token });
  if (authError || authorized !== true) return json({ error: "unauthorized" }, 401);

  const { data: jobs, error } = await db.from("wallet_email_notifications")
    .select("id,payout_id,user_id,attempt_count")
    .in("status", ["pending", "failed"])
    .lte("next_attempt_at", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) return json({ error: "queue_read_failed" }, 500);

  let sent = 0;
  let failed = 0;
  for (const job of jobs ?? []) {
    const { data: claimed } = await db.from("wallet_email_notifications")
      .update({ status: "processing", locked_at: new Date().toISOString(), attempt_count: job.attempt_count + 1 })
      .eq("id", job.id)
      .in("status", ["pending", "failed"])
      .select("id")
      .maybeSingle();
    if (!claimed) continue;

    const [{ data: profile }, { data: payout }] = await Promise.all([
      db.from("profiles").select("email,full_name").eq("id", job.user_id).maybeSingle(),
      db.from("scheduled_wallet_payouts").select("payout_type,amount,processed_at,status").eq("id", job.payout_id).maybeSingle(),
    ]);

    if (!profile?.email || !payout || payout.status !== "paid") {
      await db.from("wallet_email_notifications").update({
        status: "failed",
        error_message: !profile?.email ? "recipient_email_missing" : "payout_not_confirmed_paid",
        locked_at: null,
        next_attempt_at: new Date(Date.now() + 3600000).toISOString(),
      }).eq("id", job.id);
      failed++;
      continue;
    }

    const seller = payout.payout_type === "seller";
    const name = profile.full_name?.trim() || "Bonjour";
    const amount = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Number(payout.amount));
    const subject = seller ? "🎉💰 Bonne nouvelle ! Vos revenus de vente sont disponibles" : "🛵🎉 Bravo ! Vos gains de livraison sont disponibles";
    const intro = seller
      ? "Les revenus de vos ventes sur Alliance Colis viennent d’être crédités sur votre portefeuille vendeur. 🛍️"
      : "Les revenus de vos livraisons sur Alliance Colis viennent d’être crédités sur votre portefeuille coursier. 📦🛵";
    const encouragement = seller
      ? "Continuez à développer votre boutique et à satisfaire vos clients. Chaque vente compte ! 📈✨"
      : "Merci pour votre engagement et votre contribution à la satisfaction de nos clients. Chaque livraison compte ! 💪🏆";
    const date = payout.processed_at ? new Date(payout.processed_at).toLocaleString("fr-FR", { timeZone: "Africa/Abidjan" }) : "Aujourd’hui";
    const text = `${name},\n\n🎉 Excellente nouvelle !\n\n${intro}\n\n📊 RÉSUMÉ DE VOTRE CRÉDIT\n💵 Montant crédité : ${amount} FCFA\n📅 Date : ${date}\n🟢 Statut : Disponible dans votre portefeuille\n\n${encouragement}\n\n👇 Accédez à votre portefeuille : https://www.alliancecolis.com\n\n🔐 Ne communiquez jamais votre code PIN ni vos informations confidentielles.\n\nMerci de faire confiance à Alliance Colis ! 💛\n\n🤝 L’équipe Alliance Colis\n📦 Vos colis, notre priorité !`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#222;line-height:1.7"><div style="background:#ffcc00;padding:22px;text-align:center;font-size:25px;font-weight:bold">📦 Alliance Colis</div><div style="padding:24px;border:1px solid #eee"><p>${esc(name)} 👋</p><h2>${seller ? "🎉💰 Vos revenus de vente sont disponibles !" : "🛵🎉 Vos gains de livraison sont disponibles !"}</h2><p>${esc(intro)}</p><div style="background:#fff8d6;padding:18px;border-radius:10px"><h3>📊 RÉSUMÉ DE VOTRE CRÉDIT</h3><p style="font-size:22px;font-weight:bold">💵 ${esc(amount)} FCFA</p><p>📅 Date : ${esc(date)}</p><p>🟢 Statut : <strong>Disponible dans votre portefeuille</strong></p></div><p>${esc(encouragement)}</p><p style="text-align:center;margin:28px"><a href="https://www.alliancecolis.com" style="background:#ffcc00;color:#222;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:bold">💛 Accéder à mon portefeuille</a></p><p>🔐 Ne communiquez jamais votre code PIN ni vos informations confidentielles.</p><p>Merci de faire confiance à Alliance Colis ! 💛</p><p>🤝 <strong>L’équipe Alliance Colis</strong><br>📦 Vos colis, notre priorité !</p></div></div>`;

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json", "Idempotency-Key": `alliance-wallet-payout-${job.payout_id}` },
      body: JSON.stringify({ from, to: [profile.email], subject, text, html }),
    });
    const responseBody = await response.text();
    if (response.ok) {
      let providerReference: string | null = null;
      try { providerReference = JSON.parse(responseBody)?.id ?? null; } catch { /* provider returned non-JSON success */ }
      await db.from("wallet_email_notifications").update({ status: "sent", provider_reference: providerReference, sent_at: new Date().toISOString(), error_message: null, locked_at: null }).eq("id", job.id);
      sent++;
    } else {
      const attempts = job.attempt_count + 1;
      await db.from("wallet_email_notifications").update({ status: attempts >= 5 ? "failed" : "pending", error_message: responseBody.slice(0, 1000), locked_at: null, next_attempt_at: new Date(Date.now() + Math.min(attempts * 5, 60) * 60000).toISOString() }).eq("id", job.id);
      failed++;
    }
  }
  return json({ success: true, processed: jobs?.length ?? 0, sent, failed });
});
