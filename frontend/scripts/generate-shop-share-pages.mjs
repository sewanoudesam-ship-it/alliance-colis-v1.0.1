import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const DIST = new URL("../dist/", import.meta.url);
const ORIGIN = "https://www.alliancecolis.com";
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

const source = await readFile(new URL("index.html", DIST), "utf8");
const shops = await loadShops();
const fallbackImage = `${ORIGIN}/icon-512.png`;

for (const shop of shops) {
  // Les pages sont publiées sous boutique/<slug>/index.html. Le slash final
  // évite la redirection 308 ajoutée par l’hébergement static pour les liens partagés.
  const canonical = `${ORIGIN}/boutique/${encodeURIComponent(shop.slug)}/`;
  const title = `${shop.name} — Boutique Alliance Colis`;
  const image = shop.logo_url || shop.banner_url || fallbackImage;
  const description = shop.description || `Découvrez les produits de ${shop.name} sur Alliance Colis.`;
  const replacements = {
    title: `<title>${escapeHtml(title)}</title>`,
    description: `<meta name="description" content="${escapeHtml(description)}" />`,
    ogTitle: `<meta property="og:title" content="${escapeHtml(title)}" />`,
    ogDescription: `<meta property="og:description" content="${escapeHtml(description)}" />`,
    ogUrl: `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    ogImage: `<meta property="og:image" content="${escapeHtml(image)}" />`,
    canonical: `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    twitterTitle: `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    twitterDescription: `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    twitterImage: `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
  };

  const html = source
    .replace(/<title>[^<]*<\/title>/, replacements.title)
    .replace(/<meta name="description"[^>]*>/, replacements.description)
    .replace(/<meta property="og:title"[^>]*>/, replacements.ogTitle)
    .replace(/<meta property="og:description"[^>]*>/, replacements.ogDescription)
    .replace(/<meta property="og:url"[^>]*>/, replacements.ogUrl)
    .replace(/<meta property="og:image"[^>]*>/, replacements.ogImage)
    .replace(/<link rel="canonical"[^>]*>/, replacements.canonical)
    .replace(/<meta name="twitter:title"[^>]*>/, replacements.twitterTitle)
    .replace(/<meta name="twitter:description"[^>]*>/, replacements.twitterDescription)
    .replace(/<meta name="twitter:image"[^>]*>/, replacements.twitterImage);

  const output = new URL(`boutique/${shop.slug}/index.html`, DIST);
  await mkdir(new URL(".", output), { recursive: true });
  await writeFile(output, html);
  console.log(`Shop share metadata generated: /boutique/${shop.slug}/`);
}
