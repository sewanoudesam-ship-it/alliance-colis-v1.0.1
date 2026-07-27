// Supabase Edge Function : POST /functions/v1/senepay-webhook
//
// Reçoit les notifications SenePay (checkout.session.completed / .failed),
// vérifie la signature HMAC-SHA256 (header X-SenePay-Signature) avec le
// webhookSigningSecret, puis met à jour `payments` et `order_batches`.
//
// Verrou atomique : le passage "pending -> confirmed" se fait en UNE seule
// requête UPDATE ... WHERE status='pending', dont on vérifie qu'elle a
// effectivement modifié une ligne. Ça garantit un crédit UNIQUE même si ce
// webhook et la réconciliation périodique (senepay-reconcile) s'exécutent au
// même instant pour le même lot — aucune double écriture possible.

import { serviceClient, corsHeaders } from "../_shared/supabaseAdmin.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const rawBody = await req.text();
  const signature = req.headers.get("x-senepay-signature") ?? "";
  const webhookSecret = Deno.env.get("SENEPAY_WEBHOOK_SECRET");

  if (!webhookSecret) {
    console.error("SENEPAY_WEBHOOK_SECRET non configuré côté serveur.");
    return new Response("Server misconfigured", { status: 500 });
  }

  const expected = await hmacSha256Hex(webhookSecret, rawBody);
  if (expected !== signature) {
    return new Response("Invalid signature", { status: 401 });
  }

  const payload = JSON.parse(rawBody);
  const admin = serviceClient();

  const { data: batch } = await admin
    .from("order_batches")
    .select("id, status, total_price")
    .eq("payment_session_token", payload.sessionToken)
    .maybeSingle();

  if (!batch) {
    return new Response(JSON.stringify({ received: true, note: "no matching batch" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (payload.event === "checkout.session.completed") {
    await admin
      .from("payments")
      .update({ status: "success", raw_response: payload })
      .eq("batch_id", batch.id)
      .eq("reference", payload.sessionToken);

    // UPDATE conditionnel atomique : ne credite le compte central QUE si
    // c'est bien CET appel qui a fait basculer pending -> confirmed.
    const { data: locked } = await admin
      .from("order_batches")
      .update({ status: "confirmed" })
      .eq("id", batch.id)
      .eq("status", "pending")
      .select("id, total_price")
      .maybeSingle();

    if (locked) {
      await admin.rpc("credit_platform_account", { p_amount: locked.total_price });
    }
  }

  if (payload.event === "checkout.session.failed") {
    await admin
      .from("payments")
      .update({ status: "failed", raw_response: payload })
      .eq("batch_id", batch.id)
      .eq("reference", payload.sessionToken);
  }

  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
