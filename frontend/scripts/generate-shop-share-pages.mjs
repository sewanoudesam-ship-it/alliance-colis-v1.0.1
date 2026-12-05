import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const DIST = new URL("../dist/", import.meta.url);
const ORIGIN = "https://www.alliancecolis.com";
const MAX_SOURCE_IMAGE_BYTES = 12 * 1024 * 1024;
const FALLBACK_SHOPS = [
  {
    slug: "houndevi-shop",
    name: "HOUNDEVI Shop",
    description: "HoundeVi Shop – Votre univers de solutions digitales !",
    logo_url: "https://cyhegnomrlzdbeepfnia.supabase.co/storage/v1/object/public/shops/e4c213ec-9355-49ef-921c-32aa9127641c/ef1143d7-07b7-4e2d-ad6d-5e33acd92e61-1000370671.png",
  },
];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function upsertTwitterMeta(html, name, tag) {
  const pattern = new RegExp(`<meta name="${name}"[^>]*>`);
  return pattern.test(html) ? html.replace(pattern, tag) : html.replace("</head>", `  ${tag}\n  </head>`);
}

function normalizeShop(value) {
  if (!value || typeof value !== "object") return null;
  const slug = String(value.slug ?? "").trim().toLowerCase();
  const name = String(value.name ?? "").trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?$/.test(slug) || !name) return null;
  return {
    slug,
    name,
    description: String(value.description ?? `Découvrez ${name} sur Alliance Colis.`).trim().slice(0, 300),
    logo_url: String(value.logo_url ?? "").trim(),
    banner_url: String(value.banner_url ?? "").trim(),
  };
}

async function loadShops() {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (supabaseUrl && supabaseAnonKey) {
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/get_public_shop_share_metadata`, {
        method: "POST",
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${supabaseAnonKey}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      if (response.ok) {
        const shops = (await response.json()).map(normalizeShop).filter(Boolean);
        if (shops.length) {
          console.log(`Public shop share metadata loaded: ${shops.length} approved shop(s)`);
          return shops;
        }
      } else {
        console.warn(`Public shop share metadata RPC returned HTTP ${response.status}`);
      }
    } catch (error) {
      console.warn("Impossible de charger les métadonnées publiques des boutiques:", error.message);
    }
  }

  const configured = process.env.SHOP_SHARE_METADATA_JSON;
  if (configured) {
    try {
      const parsed = JSON.parse(configured);
      const shops = (Array.isArray(parsed) ? parsed : [parsed]).map(normalizeShop).filter(Boolean);
      if (shops.length) return shops;
    } catch (error) {
      console.warn("SHOP_SHARE_METADATA_JSON invalide, utilisation du catalogue de secours:", error.message);
    }
  }
  return FALLBACK_SHOPS.map(normalizeShop).filter(Boolean);
}

function fallbackImageMetadata(url, shopName) {
  return {
    url,
    type: "image/png",
    width: 512,
    height: 512,
    alt: `Alliance Colis — ${shopName}`,
  };
}

async function readImageWithLimit(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("image response has no readable body");
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_SOURCE_IMAGE_BYTES) {
      await reader.cancel();
      throw new Error("source image exceeds build limit");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, totalBytes);
}

async function mapWithConcurrency(items, limit, callback) {
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      await callback(items[index]);
    }
  });
  await Promise.all(workers);
}

async function createSocialImage(shop, fallbackImage) {
  const source = shop.logo_url || shop.banner_url || fallbackImage;
  const alt = shop.logo_url
    ? `Logo de ${shop.name}`
    : shop.banner_url
      ? `Image de couverture de ${shop.name}`
      : `Alliance Colis — ${shop.name}`;
  let sourceUrl;
  let supabaseOrigin;
  try {
    sourceUrl = new URL(source);
    supabaseOrigin = process.env.VITE_SUPABASE_URL ? new URL(process.env.VITE_SUPABASE_URL).origin : "";
  } catch {
    return fallbackImageMetadata(fallbackImage, shop.name);
  }

  // Only fetch public shop images from this project's own Supabase Storage.
  // This prevents seller-controlled URLs from turning the build into an SSRF proxy.
  if (sourceUrl.protocol !== "https:" || !supabaseOrigin || sourceUrl.origin !== supabaseOrigin
      || !sourceUrl.pathname.startsWith("/storage/v1/object/public/shops/")) {
    return fallbackImageMetadata(fallbackImage, shop.name);
  }

  try {
    const response = await fetch(sourceUrl, {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`image fetch returned HTTP ${response.status}`);
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_SOURCE_IMAGE_BYTES) {
      throw new Error("source image exceeds build limit");
    }
    if (!response.headers.get("content-type")?.toLowerCase().startsWith("image/")) {
      throw new Error("source response is not an image");
    }

    const input = await readImageWithLimit(response);
    if (input.length === 0) throw new Error("source image is empty");

    const output = await sharp(input, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(1200, 630, { fit: "contain", background: "#ffffff" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 84, mozjpeg: true })
      .toBuffer();
    const hash = createHash("sha256").update(output).digest("hex").slice(0, 16);
    const relativePath = `share/shops/${shop.slug}-${hash}.jpg`;
    const outputPath = new URL(relativePath, DIST);
    await mkdir(new URL(".", outputPath), { recursive: true });
    await writeFile(outputPath, output);

    return {
      url: `${ORIGIN}/${relativePath}`,
      type: "image/jpeg",
      width: 1200,
      height: 630,
      alt,
    };
  } catch (error) {
    console.warn(`Image de partage optimisée indisponible pour ${shop.slug}: ${error.message}`);
    return fallbackImageMetadata(fallbackImage, shop.name);
  }
}

async function loadProducts() {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) return [];
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/get_public_product_share_metadata`, {
      method: "POST",
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) {
      console.warn(`Public product share metadata RPC returned HTTP ${response.status}`);
      return [];
    }
    const value = await response.json();
    if (!Array.isArray(value)) return [];
    return value.filter((product) => product && /^[a-f0-9]{24}$/i.test(String(product.public_share_id ?? "")) && String(product.name ?? "").trim());
  } catch (error) {
    console.warn("Impossible de charger les métadonnées publiques des produits:", error.message);
    return [];
  }
}

async function createProductSocialImage(product, fallbackImage) {
  const source = String(product.image_url ?? "").trim();
  let sourceUrl;
  let supabaseOrigin;
  try {
    sourceUrl = new URL(source);
    supabaseOrigin = process.env.VITE_SUPABASE_URL ? new URL(process.env.VITE_SUPABASE_URL).origin : "";
  } catch {
    return fallbackImageMetadata(fallbackImage, product.name);
  }
  if (sourceUrl.protocol !== "https:" || !supabaseOrigin || sourceUrl.origin !== supabaseOrigin
      || !sourceUrl.pathname.startsWith("/storage/v1/object/public/products/")) {
    return fallbackImageMetadata(fallbackImage, product.name);
  }
  try {
    const response = await fetch(sourceUrl, { redirect: "error", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`image fetch returned HTTP ${response.status}`);
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_SOURCE_IMAGE_BYTES) throw new Error("source image exceeds build limit");
    if (!response.headers.get("content-type")?.toLowerCase().startsWith("image/")) throw new Error("source response is not an image");
    const input = await readImageWithLimit(response);
    if (input.length === 0) throw new Error("source image is empty");
    const output = await sharp(input, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize(1200, 630, { fit: "contain", background: "#ffffff" })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 84, mozjpeg: true })
      .toBuffer();
    const hash = createHash("sha256").update(output).digest("hex").slice(0, 16);
    const relativePath = `share/products/${product.public_share_id}-${hash}.jpg`;
    const outputPath = new URL(relativePath, DIST);
    await mkdir(new URL(".", outputPath), { recursive: true });
    await writeFile(outputPath, output);
    return { url: `${ORIGIN}/${relativePath}`, type: "image/jpeg", width: 1200, height: 630, alt: `Alliance Colis — ${product.name}` };
  } catch (error) {
    console.warn(`Image de partage optimisée indisponible pour ${product.public_share_id}: ${error.message}`);
    return fallbackImageMetadata(fallbackImage, product.name);
  }
}

function normalizeProduct(product) {
  if (!product || typeof product !== "object") return null;
  const publicShareId = String(product.public_share_id ?? "").trim().toLowerCase();
  const name = String(product.name ?? "").trim();
  if (!/^[a-f0-9]{24}$/.test(publicShareId) || !name) return null;
  return {
    public_share_id: publicShareId,
    name: name.slice(0, 160),
    description: String(product.description ?? "").trim().slice(0, 300),
    price: Number(product.price ?? 0),
    image_url: String(product.image_url ?? "").trim(),
    shop_name: String(product.shop_name ?? "Boutique partenaire").trim().slice(0, 120),
    available: product.available === true,
  };
}

async function generateProductPage(product) {
  const canonical = `${ORIGIN}/produit/${encodeURIComponent(product.public_share_id)}/`;
  const title = `${product.name} — ${product.shop_name} | Alliance Colis`;
  const stockText = product.available ? "Disponible" : "Actuellement indisponible";
  const description = `${product.description || product.name} · ${product.shop_name} · ${stockText} sur Alliance Colis.`.slice(0, 300);
  const image = await createProductSocialImage(product, `${ORIGIN}/icon-512.png`);
  const imageProperties = [
    `<meta property="og:image" content="${escapeHtml(image.url)}" />`,
    image.url.startsWith("https://") ? `<meta property="og:image:secure_url" content="${escapeHtml(image.url)}" />` : "",
    image.type ? `<meta property="og:image:type" content="${escapeHtml(image.type)}" />` : "",
    image.width ? `<meta property="og:image:width" content="${image.width}" />` : "",
    image.height ? `<meta property="og:image:height" content="${image.height}" />` : "",
    `<meta property="og:image:alt" content="${escapeHtml(image.alt)}" />`,
  ].filter(Boolean).join("\n    ");
  const replacements = {
    title: `<title>${escapeHtml(title)}</title>`,
    description: `<meta name="description" content="${escapeHtml(description)}" />`,
    ogTitle: `<meta property="og:title" content="${escapeHtml(title)}" />`,
    ogDescription: `<meta property="og:description" content="${escapeHtml(description)}" />`,
    ogUrl: `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    ogImage: imageProperties,
    canonical: `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
  };
  const html = source
    .replace(/<title>[^<]*<\/title>/, replacements.title)
    .replace(/<meta name="description"[^>]*>/, replacements.description)
    .replace(/<meta property="og:title"[^>]*>/, replacements.ogTitle)
    .replace(/<meta property="og:description"[^>]*>/, replacements.ogDescription)
    .replace(/<meta property="og:url"[^>]*>/, replacements.ogUrl)
    .replace(/<meta property="og:image"[^>]*>/, replacements.ogImage)
    .replace(/<link rel="canonical"[^>]*>/, replacements.canonical);
  const socialHtml = [
    ["twitter:card", '<meta name="twitter:card" content="summary_large_image" />'],
    ["twitter:title", `<meta name="twitter:title" content="${escapeHtml(title)}" />`],
    ["twitter:description", `<meta name="twitter:description" content="${escapeHtml(description)}" />`],
    ["twitter:image", `<meta name="twitter:image" content="${escapeHtml(image.url)}" />`],
  ].reduce((html, [name, tag]) => upsertTwitterMeta(html, name, tag), html);
  const output = new URL(`produit/${product.public_share_id}/index.html`, DIST);
  await mkdir(new URL(".", output), { recursive: true });
  await writeFile(output, socialHtml);
  console.log(`Product share metadata generated: /produit/${product.public_share_id}/ (${stockText})`);
}

const source = await readFile(new URL("index.html", DIST), "utf8");
const shops = await loadShops();
const fallbackImage = `${ORIGIN}/icon-512.png`;

async function generateShopPage(shop) {
  const canonical = `${ORIGIN}/boutique/${encodeURIComponent(shop.slug)}/`;
  const title = `${shop.name} — Boutique Alliance Colis`;
  const image = await createSocialImage(shop, fallbackImage);
  const description = shop.description || `Découvrez les produits de ${shop.name} sur Alliance Colis.`;
  const imageProperties = [
    `<meta property="og:image" content="${escapeHtml(image.url)}" />`,
    image.url.startsWith("https://") ? `<meta property="og:image:secure_url" content="${escapeHtml(image.url)}" />` : "",
    image.type ? `<meta property="og:image:type" content="${escapeHtml(image.type)}" />` : "",
    image.width ? `<meta property="og:image:width" content="${image.width}" />` : "",
    image.height ? `<meta property="og:image:height" content="${image.height}" />` : "",
    `<meta property="og:image:alt" content="${escapeHtml(image.alt)}" />`,
  ].filter(Boolean).join("\n    ");
  const replacements = {
    title: `<title>${escapeHtml(title)}</title>`,
    description: `<meta name="description" content="${escapeHtml(description)}" />`,
    ogTitle: `<meta property="og:title" content="${escapeHtml(title)}" />`,
    ogDescription: `<meta property="og:description" content="${escapeHtml(description)}" />`,
    ogUrl: `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    ogImage: imageProperties,
    canonical: `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
  };

  const html = source
    .replace(/<title>[^<]*<\/title>/, replacements.title)
    .replace(/<meta name="description"[^>]*>/, replacements.description)
    .replace(/<meta property="og:title"[^>]*>/, replacements.ogTitle)
    .replace(/<meta property="og:description"[^>]*>/, replacements.ogDescription)
    .replace(/<meta property="og:url"[^>]*>/, replacements.ogUrl)
    .replace(/<meta property="og:image"[^>]*>/, replacements.ogImage)
    .replace(/<link rel="canonical"[^>]*>/, replacements.canonical);
  const socialHtml = [
    ['twitter:card', '<meta name="twitter:card" content="summary_large_image" />'],
    ['twitter:title', `<meta name="twitter:title" content="${escapeHtml(title)}" />`],
    ['twitter:description', `<meta name="twitter:description" content="${escapeHtml(description)}" />`],
    ['twitter:image', `<meta name="twitter:image" content="${escapeHtml(image.url)}" />`],
  ].reduce((html, [name, tag]) => upsertTwitterMeta(html, name, tag), html);

  const output = new URL(`boutique/${shop.slug}/index.html`, DIST);
  await mkdir(new URL(".", output), { recursive: true });
  await writeFile(output, socialHtml);
  console.log(`Shop share metadata generated: /boutique/${shop.slug}/`);
}

await mapWithConcurrency(shops, 3, generateShopPage);
const products = (await loadProducts()).map(normalizeProduct).filter(Boolean);
await mapWithConcurrency(products, 3, generateProductPage);
console.log(`Public product share pages generated: ${products.length}`);
