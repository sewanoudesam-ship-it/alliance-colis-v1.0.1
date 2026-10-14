const ADMIN_PATH = "/gestion-dash-services-respo-principe";

const NOT_FOUND_HTML = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>404 — Page introuvable</title></head><body style="min-height:100vh;margin:0;display:grid;place-items:center;background:#0f0b1c;color:#fff;font:16px system-ui,-apple-system,sans-serif"><main style="width:min(420px,calc(100% - 48px));padding:32px;text-align:center;border:1px solid #ffffff29;border-radius:20px;background:#171129"><strong style="display:block;margin-bottom:12px;font-size:44px">404</strong><h1 style="margin:0 0 12px;font-size:24px">Page introuvable</h1><p style="margin:0;color:#c8c2d9;line-height:1.55">La page demandée n’existe pas.</p></main></body></html>`;

export async function onRequest(context) {
  const pathname = new URL(context.request.url).pathname;
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath === ADMIN_PATH && context.env?.ASSETS?.fetch) {
    const indexUrl = new URL(context.request.url);
    indexUrl.pathname = "/index.html";
    return context.env.ASSETS.fetch(new Request(indexUrl, context.request));
  }
  if (/^\/admin(?:\/|$)/i.test(pathname)) {
    return new Response(NOT_FOUND_HTML, {
      status: 404,
      headers: {
        "content-type": "text/html; charset=UTF-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex, nofollow",
      },
    });
  }
  return context.next();
}
