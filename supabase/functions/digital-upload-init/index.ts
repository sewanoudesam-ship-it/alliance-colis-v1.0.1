// deno-lint-ignore-file no-import-prefix -- Supabase Edge Functions use pinned esm.sh imports.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const BUCKET = "digital-files";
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

function safeFileName(value: string): string {
  const normalized = value.normalize("NFKC").trim().replace(
    /[^a-zA-Z0-9._-]+/g,
    "-",
  );
  return normalized.replace(/^-+|-+$/g, "").slice(0, 160) || "digital-file";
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
    file_name?: unknown;
    mime_type?: unknown;
    file_size_bytes?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return reply({ error: "invalid_json" }, 400);
  }

  const productId = body.product_id;
  const fileName = typeof body.file_name === "string"
    ? body.file_name.trim()
    : "";
  const mimeType = typeof body.mime_type === "string"
    ? body.mime_type.trim().toLowerCase()
    : "";
  const fileSize = Number(body.file_size_bytes);
  if (!isUuid(productId)) return reply({ error: "invalid_product_id" }, 422);
  if (!fileName || fileName.length > 255) {
    return reply({ error: "invalid_file_name" }, 422);
  }
  if (!ALL_DIGITAL_MIMES.has(mimeType)) {
    return reply({ error: "unsupported_file_type" }, 415);
  }
  if (
    !Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > MAX_FILE_SIZE
  ) {
    return reply({
      error: "file_size_not_allowed",
      max_file_size_bytes: MAX_FILE_SIZE,
    }, 422);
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
    !["pending", "approved"].includes(shop.status)
  ) {
    return reply({ error: "seller_not_authorized" }, 403);
  }
  if (!(["draft", "rejected"] as string[]).includes(product.status)) {
    return reply({ error: "product_not_uploadable" }, 409);
  }
  if (!allowedMimeForKind(product.file_kind, mimeType)) {
    return reply({ error: "file_type_does_not_match_product_kind" }, 422);
  }

  const uploadId = crypto.randomUUID();
  const path = `${productId}/${uploadId}/${safeFileName(fileName)}`;
  const { data: signed, error: signedError } = await service.storage
    .from(BUCKET)
    .createSignedUploadUrl(path);
  if (signedError || !signed?.signedUrl) {
    console.error(
      "digital_upload_signed_url_failed",
      signedError?.message ?? "missing_url",
    );
    return reply({ error: "upload_url_creation_failed" }, 503);
  }

  return reply({
    success: true,
    bucket: BUCKET,
    path,
    token: signed.token ?? null,
    signed_url: signed.signedUrl,
    expires_in_seconds: 7200,
    max_file_size_bytes: MAX_FILE_SIZE,
    expected_mime_type: mimeType,
    product_id: productId,
  });
});
