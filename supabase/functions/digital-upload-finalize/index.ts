// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions use pinned esm.sh imports.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { PDFDocument } from "https://esm.sh/pdf-lib@1.17.1";

const FILE_BUCKET = "digital-files";
const PREVIEW_BUCKET = "digital-previews";
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const corsHeaders = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders });

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}
function safePath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 &&
    !value.includes("..") && !value.startsWith("/") &&
    /^[0-9a-f-]+\/[0-9a-f-]+\/[a-zA-Z0-9._-]+$/.test(value);
}
const MIME_BY_KIND: Record<string, string[]> = {
  pdf: ["application/pdf"],
  epub: ["application/epub+zip"],
  zip: ["application/zip"],
  document: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
  image: ["image/jpeg", "image/png", "image/webp"],
  audio: ["audio/mpeg", "audio/wav", "audio/x-wav"],
  video: ["video/mp4"],
  text: ["text/plain"],
  archive: ["application/zip"],
  other: [],
};
const ALL_DIGITAL_MIMES = new Set([
  "application/pdf",
  "application/epub+zip",
  "application/zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "image/jpeg",
  "image/png",
  "image/webp",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "video/mp4",
  "text/plain",
]);
function allowedMimeForKind(kind: string, value: string): boolean {
  if (!ALL_DIGITAL_MIMES.has(value)) return false;
  return kind === "other" || MIME_BY_KIND[kind]?.includes(value) === true;
}
function isPdf(bytes: Uint8Array): boolean {
  return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
}
function hexDigest(bytes: ArrayBuffer): Promise<string> {
  return crypto.subtle.digest("SHA-256", bytes).then((digest) =>
    Array.from(new Uint8Array(digest)).map((byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("")
  );
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return reply({ ok: true });
  if (request.method !== "POST") {
    return reply({ error: "method_not_allowed" }, 405);
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return reply({ error: "server_not_configured" }, 503);
  }
  const bearer = request.headers.get("Authorization")?.replace(
    /^Bearer\s+/i,
    "",
  ).trim();
  if (!bearer) return reply({ error: "unauthorized" }, 401);
  const service = createClient(supabaseUrl, serviceRoleKey);
  const { data: auth, error: authError } = await service.auth.getUser(bearer);
  if (authError || !auth.user) return reply({ error: "unauthorized" }, 401);

  let body: {
    product_id?: unknown;
    path?: unknown;
    original_file_name?: unknown;
    mime_type?: unknown;
    declared_size_bytes?: unknown;
    sha256?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }
  const productId = body.product_id;
  const path = body.path;
  const fileName = typeof body.original_file_name === "string"
    ? body.original_file_name.trim()
    : "";
  const mimeType = typeof body.mime_type === "string"
    ? body.mime_type.trim().toLowerCase()
    : "";
  const declaredSize = Number(body.declared_size_bytes);
  const declaredSha = typeof body.sha256 === "string"
    ? body.sha256.trim().toLowerCase()
    : null;
  if (!isUuid(productId)) return reply({ error: "invalid_product_id" }, 422);
  if (!safePath(path) || !path.startsWith(`${productId}/`)) {
    return reply({ error: "invalid_upload_path" }, 422);
  }
  if (!fileName || fileName.length > 255) {
    return reply({ error: "invalid_file_name" }, 422);
  }
  if (
    !Number.isSafeInteger(declaredSize) || declaredSize <= 0 ||
    declaredSize > MAX_FILE_SIZE
  ) return reply({ error: "file_size_not_allowed" }, 422);
  if (declaredSha && !/^[a-f0-9]{64}$/.test(declaredSha)) {
    return reply({ error: "invalid_sha256" }, 422);
  }
  if (!ALL_DIGITAL_MIMES.has(mimeType)) {
    return reply({ error: "unsupported_file_type" }, 415);
  }

  const { data: product, error: productError } = await service
    .from("digital_products")
    .select("id,shop_id,owner_id,file_kind,status")
    .eq("id", productId)
    .maybeSingle();
  if (productError) return reply({ error: "product_read_failed" }, 500);
  if (!product) return reply({ error: "product_not_found" }, 404);
  if (product.owner_id !== auth.user.id) {
    return reply({ error: "forbidden" }, 403);
  }
  const [
    { data: profile, error: profileError },
    { data: shop, error: shopError },
  ] = await Promise.all([
    service.from("profiles").select("is_active,roles").eq("id", auth.user.id)
      .maybeSingle(),
    service.from("shops").select("id,owner_id,status").eq("id", product.shop_id)
      .maybeSingle(),
  ]);
  if (profileError || shopError) {
    return reply({ error: "seller_authorization_check_failed" }, 500);
  }
  if (
    profile?.is_active !== true || !profile.roles?.includes("seller") ||
    shop?.owner_id !== auth.user.id ||
    !["pending", "approved"].includes(shop?.status ?? "")
  ) {
    return reply({ error: "seller_not_authorized" }, 403);
  }
  if (!(["draft", "rejected"] as string[]).includes(product.status)) {
    return reply({ error: "product_not_uploadable" }, 409);
  }
  if (!allowedMimeForKind(product.file_kind, mimeType)) {
    return reply({ error: "file_type_does_not_match_product_kind" }, 422);
  }

  const { data: existing } = await service.from("digital_product_files")
    .select(
      "id,product_id,file_path,file_size_bytes,mime_type,sha256,is_current",
    )
    .eq("file_path", path)
    .maybeSingle();
  if (existing) {
    return reply({ success: true, idempotent: true, file: existing });
  }

  const { data: downloaded, error: downloadError } = await service.storage.from(
    FILE_BUCKET,
  ).download(path);
  if (downloadError || !downloaded) {
    return reply({ error: "uploaded_file_not_found" }, 404);
  }
  const bytes = new Uint8Array(await downloaded.arrayBuffer());
  if (bytes.byteLength !== declaredSize) {
    return reply({ error: "file_size_mismatch" }, 422);
  }
  if (bytes.byteLength > MAX_FILE_SIZE) {
    return reply({ error: "file_size_not_allowed" }, 422);
  }
  if (mimeType === "application/pdf" && !isPdf(bytes)) {
    return reply({ error: "pdf_signature_invalid" }, 422);
  }
  if (product.file_kind === "pdf" && mimeType !== "application/pdf") {
    return reply({ error: "pdf_product_requires_pdf_file" }, 422);
  }
  const sha256 = await hexDigest(bytes.buffer);
  if (declaredSha && declaredSha !== sha256) {
    return reply({ error: "sha256_mismatch" }, 422);
  }

  const { data: inserted, error: insertError } = await service.from(
    "digital_product_files",
  )
    .insert({
      product_id: productId,
      storage_bucket: FILE_BUCKET,
      file_path: path,
      original_file_name: fileName,
      mime_type: mimeType,
      file_size_bytes: bytes.byteLength,
      sha256,
      is_current: true,
    })
    .select(
      "id,product_id,file_path,file_size_bytes,mime_type,sha256,is_current,created_at",
    )
    .single();
  if (insertError || !inserted) {
    await service.storage.from(FILE_BUCKET).remove([path]);
    console.error(
      "digital_file_metadata_insert_failed",
      insertError?.message ?? "missing_row",
    );
    return reply({ error: "file_metadata_insert_failed" }, 500);
  }

  if (mimeType !== "application/pdf") {
    return reply({
      success: true,
      file: inserted,
      preview: null,
      preview_status: "not_applicable",
    });
  }

  let sourcePdf: PDFDocument;
  try {
    sourcePdf = await PDFDocument.load(bytes, { ignoreEncryption: false });
  } catch {
    await service.from("digital_product_files").delete().eq("id", inserted.id);
    await service.storage.from(FILE_BUCKET).remove([path]);
    return reply({ error: "invalid_pdf" }, 422);
  }
  if (sourcePdf.getPageCount() < 2) {
    await service.from("digital_product_files").delete().eq("id", inserted.id);
    await service.storage.from(FILE_BUCKET).remove([path]);
    return reply(
      { error: "pdf_requires_at_least_two_pages", minimum_pages: 2 },
      422,
    );
  }

  const previewPdf = await PDFDocument.create();
  const previewPageCount = Math.min(5, sourcePdf.getPageCount());
  const pages = await previewPdf.copyPages(
    sourcePdf,
    Array.from({ length: previewPageCount }, (_, index) => index),
  );
  pages.forEach((page) => previewPdf.addPage(page));
  const previewBytes = await previewPdf.save();
  const previewPath =
    `${productId}/${inserted.id}/preview-pages-1-${previewPageCount}.pdf`;
  const { error: previewUploadError } = await service.storage.from(
    PREVIEW_BUCKET,
  ).upload(previewPath, previewBytes, {
    contentType: "application/pdf",
    upsert: false,
  });
  if (previewUploadError) {
    await service.from("digital_product_files").delete().eq("id", inserted.id);
    await service.storage.from(FILE_BUCKET).remove([path]);
    console.error("digital_preview_upload_failed", previewUploadError.message);
    return reply({ error: "preview_generation_failed" }, 503);
  }
  const { data: preview, error: previewInsertError } = await service.rpc(
    "activate_digital_preview",
    {
      p_product_id: productId,
      p_source_file_id: inserted.id,
      p_file_path: previewPath,
      p_page_count: previewPageCount,
    },
  );
  if (previewInsertError || !preview) {
    await service.storage.from(PREVIEW_BUCKET).remove([previewPath]);
    await service.from("digital_product_files").delete().eq("id", inserted.id);
    await service.storage.from(FILE_BUCKET).remove([path]);
    console.error(
      "digital_preview_metadata_insert_failed",
      previewInsertError?.message ?? "missing_row",
    );
    return reply({ error: "preview_metadata_insert_failed" }, 500);
  }
  return reply({
    success: true,
    file: inserted,
    preview: preview as Record<string, unknown>,
    preview_status: "generated",
  });
});
