// Supabase Edge Runtime resolves this pinned HTTPS import at deploy time.
// deno-lint-ignore-file no-import-prefix
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { addBuyerPdfWatermark } from "./watermark.ts";

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers":
    "Content-Disposition, X-Downloads-Used, X-Downloads-Limit, X-Downloads-Remaining, X-PDF-Watermarked",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    .test(value);

type Body = { product_id?: unknown; purchase_id?: unknown; file_id?: unknown };
type Purchase = {
  id: string;
  customer_id: string;
  product_id: string;
  status: string;
  download_limit: number;
  downloads_used: number;
};
type PurchaseFile = {
  id: string;
  file_id: string;
  file_path: string;
  original_file_name: string;
  mime_type: string;
  file_size_bytes: number;
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") {
    return reply({ error: "method_not_allowed" }, 405);
  }

  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "")
    .trim();
  if (!token) return reply({ error: "unauthorized" }, 401);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return reply({ error: "server_not_configured" }, 503);

  const service = createClient(url, key);
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return reply({ error: "unauthorized" }, 401);

  let body: Body;
  try {
    body = await request.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }
  if (!isUuid(body.product_id)) {
    return reply({ error: "product_id_required" }, 422);
  }
  if (body.purchase_id != null && !isUuid(body.purchase_id)) {
    return reply({ error: "purchase_id_invalid" }, 422);
  }
  if (body.file_id != null && !isUuid(body.file_id)) {
    return reply({ error: "file_id_invalid" }, 422);
  }

  let purchaseQuery = service.from("digital_purchases")
    .select("id,customer_id,product_id,status,download_limit,downloads_used")
    .eq("customer_id", auth.user.id)
    .eq("product_id", body.product_id)
    .eq("status", "active");
  if (isUuid(body.purchase_id)) {
    purchaseQuery = purchaseQuery.eq("id", body.purchase_id);
  }
  const { data: purchase, error: purchaseError } =
    await (isUuid(body.purchase_id)
      ? purchaseQuery.maybeSingle()
      : purchaseQuery.order("granted_at", { ascending: false }).limit(1)
        .maybeSingle());
  if (purchaseError) return reply({ error: "purchase_lookup_failed" }, 500);
  if (!purchase) return reply({ error: "digital_purchase_required" }, 403);

  const { data: purchaseFiles, error: fileError } = await service.from(
    "digital_purchase_files",
  )
    .select("id,file_id,file_path,original_file_name,mime_type,file_size_bytes")
    .eq("purchase_id", purchase.id)
    .order("created_at", { ascending: true })
    .limit(50);
  if (fileError) return reply({ error: "digital_file_lookup_failed" }, 500);
  if (!purchaseFiles?.length) {
    return reply({ error: "digital_file_unavailable" }, 409);
  }

  if (body.file_id == null) {
    const files = (purchaseFiles as PurchaseFile[]).map((file) => ({
      file_id: file.file_id,
      file_name: file.original_file_name,
      mime_type: file.mime_type,
      size_bytes: Number(file.file_size_bytes),
    }));
    const purchaseState = purchase as Purchase;
    return reply({
      success: true,
      files,
      downloads_used: Number(purchaseState.downloads_used),
      download_limit: Number(purchaseState.download_limit),
      remaining_downloads: Math.max(
        Number(purchaseState.download_limit) -
          Number(purchaseState.downloads_used),
        0,
      ),
    });
  }

  const file = (purchaseFiles as PurchaseFile[]).find((candidate) =>
    candidate.file_id === body.file_id
  );
  if (!file) return reply({ error: "digital_file_unavailable" }, 403);

  const requestId = crypto.randomUUID();
  const { data: claim, error: claimError } = await service.rpc(
    "claim_digital_download",
    {
      p_purchase_id: purchase.id,
      p_customer_id: auth.user.id,
      p_product_id: body.product_id,
      p_file_id: file.file_id,
      p_request_id: requestId,
    },
  );
  if (claimError) {
    console.error("digital-download:claim:", claimError.message);
    return reply({ error: "digital_download_claim_failed" }, 500);
  }
  const quota = claim as {
    allowed?: boolean;
    code?: string;
    downloads_used?: number;
    download_limit?: number;
    remaining_downloads?: number;
  } | null;
  if (!quota?.allowed) {
    const status = quota?.code === "download_limit_reached" ? 429 : 403;
    return reply({
      error: quota?.code ?? "digital_purchase_required",
      downloads_used: quota?.downloads_used,
      download_limit: quota?.download_limit,
      remaining_downloads: quota?.remaining_downloads,
    }, status);
  }

  // Réserver avant de lire Storage évite de transférer des fichiers pour un
  // achat épuisé. Si Storage échoue, annuler la réservation atomiquement.
  const { data: download, error: storageError } = await service.storage.from(
    "digital-files",
  ).download(file.file_path);
  if (storageError || !download) {
    const { error: releaseError } = await service.rpc(
      "release_digital_download",
      {
        p_request_id: requestId,
        p_customer_id: auth.user.id,
      },
    );
    if (releaseError) {
      console.error("digital-download:release:", releaseError.message);
    }
    return reply({ error: "digital_file_unavailable" }, 503);
  }

  let fileBody: ReadableStream<Uint8Array> | Uint8Array = download.stream();
  let fileSize = download.size;
  let pdfWatermarked = false;
  if (file.mime_type.toLowerCase() === "application/pdf") {
    try {
      const buyerIdentifier = auth.user.email?.trim() ||
        auth.user.phone?.trim() ||
        `Compte ${auth.user.id.slice(0, 8)}`;
      const originalBytes = new Uint8Array(await download.arrayBuffer());
      fileBody = await addBuyerPdfWatermark(originalBytes, buyerIdentifier);
      fileSize = fileBody.byteLength;
      pdfWatermarked = true;
    } catch (cause) {
      console.error("digital_pdf_watermark_failed", cause);
      const { error: releaseError } = await service.rpc(
        "release_digital_download",
        { p_request_id: requestId, p_customer_id: auth.user.id },
      );
      if (releaseError) {
        console.error(
          "digital-download:watermark-release:",
          releaseError.message,
        );
      }
      return reply({ error: "pdf_personalization_failed" }, 503);
    }
  }

  const safeAsciiName =
    file.original_file_name.replace(/[^a-zA-Z0-9._ -]/g, "_").replace(
      /["\\]/g,
      "_",
    ) || "fichier-numerique";
  const contentDisposition =
    `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${
      encodeURIComponent(file.original_file_name)
    }`;
  return new Response(fileBody as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": file.mime_type || "application/octet-stream",
      "Content-Disposition": contentDisposition,
      "Content-Length": String(fileSize),
      "Cache-Control": "private, no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": headers["Access-Control-Allow-Headers"],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Expose-Headers": headers["Access-Control-Expose-Headers"],
      "X-Downloads-Used": String(quota.downloads_used),
      "X-Downloads-Limit": String(quota.download_limit),
      "X-Downloads-Remaining": String(quota.remaining_downloads),
      "X-PDF-Watermarked": String(pdfWatermarked),
    },
  });
});
