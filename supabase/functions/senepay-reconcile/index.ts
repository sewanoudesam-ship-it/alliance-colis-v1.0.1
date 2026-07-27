// Supabase Edge Function : POST /functions/v1/senepay-reconcile
//
// Filet de sécurité automatique, appelé toutes les minutes par pg_cron :
// interroge SenePay directement (GET /checkout/sessions/{token}) pour tout
// lot resté "pending" plus de 30 secondes avec une session de paiement
// ouverte, et rattrape la confirmation si le webhook n'est jamais arrivé
// (delivery non garantie à 100% par nature, même documentée fiable).
//
// Protégée par un secret partagé (X-Cron-Secret) : seul pg_cron doit
// l'appeler, jamais un client public.
//
// Utilise le même verrou atomique "UPDATE ... WHERE status='pending'" que le
// webhook, pour ne jamais créditer deux fois si les deux mécanismes se
// chevauchent sur le même lot.

import { serviceClient, corsHeaders } from "../_shared/supabaseAdmin.ts";

const SENEPAY_BASE_URL = "https://api.sene-pay.com";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const cronSecret = Deno.env.get("CRON_SECRET");
  if (!cronSecret || req.headers.get("x-cron-secret") !== cronSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const apiKey = Deno.env.get("SENEPAY_API_KEY");
  const apiSecret = Deno.env.get("SENEPAY_API_SECRET");
  if (!apiKey || !apiSecret) {
    return new Response(JSON.stringify({ error: "Clés SenePay non configurées." }), { status: 500 });
  }

  const admin = serviceClient();

  const { data: pendingBatches, error } = await admin
    .from("order_batches")
    .select("id, status, total_price, payment_session_token")
    .eq("status", "pending")
    .not("payment_session_token", "is", null)
    .lt("created_at", new Date(Date.now() - 30_000).toISOString())
    .limit(50);

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }

  let confirmed = 0;
  let failed = 0;
  let stillPending = 0;
  const details: unknown[] = [];

  for (const batch of pendingBatches ?? []) {
    try {
      const res = await fetch(
        `${SENEPAY_BASE_URL}/api/v1/checkout/sessions/${batch.payment_session_token}`,
        { headers: { "X-Api-Key": apiKey, "X-Api-Secret": apiSecret } }
      );
      const sessionData = await res.json();

      if (!res.ok) {
        details.push({ batch: batch.id, error: sessionData });
        continue;
      }

      if (sessionData.status === "Complete") {
        await admin
          .from("payments")
          .update({ status: "success", raw_response: sessionData })
          .eq("batch_id", batch.id)
          .eq("reference", batch.payment_session_token);

        const { data: locked } = await admin
          .from("order_batches")
          .update({ status: "confirmed" })
          .eq("id", batch.id)
          .eq("status", "pending")
          .select("id, total_price")
          .maybeSingle();

        if (locked) {
          await admin.rpc("credit_platform_account", { p_amount: locked.total_price });
          confirmed++;
        }
      } else if (["Failed", "Cancelled", "Expired"].includes(sessionData.status)) {
        await admin
          .from("payments")
          .update({ status: "failed", raw_response: sessionData })
          .eq("batch_id", batch.id)
          .eq("reference", batch.payment_session_token);
        failed++;
      } else {
        // "Open" ou "Processing" -> le client n'a pas encore terminé, rien à faire.
        stillPending++;
      }
    } catch (err) {
      details.push({ batch: batch.id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  return new Response(
    JSON.stringify({ checked: pendingBatches?.length ?? 0, confirmed, failed, stillPending, details }),
    { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
  );
});
