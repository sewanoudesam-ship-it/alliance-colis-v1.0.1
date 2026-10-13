import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { Resend } from "npm:resend";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-forward-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const forwardToken = Deno.env.get("FORWARD_TOKEN")?.trim();
  if (!forwardToken) return json({ error: "forward_not_configured" }, 503);
  const suppliedToken = new URL(request.url).searchParams.get("token") ?? request.headers.get("x-forward-token");
  if (!suppliedToken || suppliedToken !== forwardToken) return json({ error: "unauthorized" }, 401);

  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) return json({ error: "resend_not_configured" }, 503);

  let event: { type?: string; data?: { email_id?: string } };
  try {
    event = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  if (event.type !== "email.received") return json({ ignored: true });
  const emailId = event.data?.email_id;
  if (!emailId) return json({ error: "email_id_missing" }, 400);

  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.receiving.forward({
    emailId,
    to: "info.houndevisolution@gmail.com",
    from: "contact@alliancecolis.com",
  });

  if (error) {
    console.error("received_email_forward_failed", error);
    return json({ error: "forward_failed" }, 502);
  }

  return json({ success: true, forwarded: true, id: data?.id ?? null });
});
