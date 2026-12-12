const CACHE_NAME = "alliance-colis-v9-static-precache";
const BUILD_ASSETS = [];
const CORE_ASSETS = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", ...BUILD_ASSETS];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(CORE_ASSETS.map(async (asset) => {
      const response = asset === "/"
        ? await fetch(asset, { cache: "no-store" })
        : await fetch(asset);
      if (!response.ok) throw new Error(`Unable to precache ${asset}: ${response.status}`);
      await cache.put(asset, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith("alliance-colis-") && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() ?? {};
  } catch {
    payload = { title: "Alliance Colis", body: event.data?.text() ?? "Vous avez une nouvelle notification." };
  }

  const title = typeof payload.title === "string" ? payload.title : "Alliance Colis";
  const body = typeof payload.body === "string" ? payload.body : "Vous avez une nouvelle notification.";
  const url = typeof payload.url === "string"
    && (payload.url.startsWith("/") || payload.url.startsWith("https://alliancecolis.com/"))
    ? payload.url
    : "https://alliancecolis.com/";

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url },
      tag: payload.reference_id ? `alliance-colis-${payload.reference_id}` : "alliance-colis-notification",
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => "focus" in client);
      if (existing) {
        existing.navigate(url);
        return existing.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const requestUrl = new URL(event.request.url);
  const isVersionedAsset = requestUrl.pathname.startsWith("/assets/")
    || requestUrl.pathname.startsWith("/visuals/")
    || requestUrl.pathname.endsWith(".webp");

  if (event.request.mode === "navigate") {
    const normalizedPathname = requestUrl.pathname.replace(/\/+$/, "") || "/";
    const isAdminRoute = normalizedPathname === "/alliancegerant" || normalizedPathname.startsWith("/alliancegerant/");
    if (isAdminRoute) {
      const networkResponse = fetch(event.request, { cache: "no-store" }).then((response) => {
        if (response.ok) {
          caches.open(CACHE_NAME).then((cache) => cache.put("/", response.clone())).catch(() => {});
        }
        return response;
      });
      event.waitUntil(networkResponse.then(() => undefined).catch(() => undefined));
      event.respondWith(
        networkResponse.catch(() => caches.open(CACHE_NAME).then((cache) => cache.match("/")).then((cached) => cached || Response.error()))
      );
      return;
    }
    const networkUpdate = fetch(event.request).then((response) => {
      if (response.ok) {
        caches.open(CACHE_NAME).then((cache) => cache.put("/", response.clone())).catch(() => {});
      }
      return response;
    });
    event.waitUntil(networkUpdate.then(() => undefined).catch(() => undefined));
    event.respondWith(
      caches.open(CACHE_NAME)
        .then((cache) => cache.match("/"))
        .then((cached) => cached || networkUpdate)
        .catch(() => networkUpdate)
    );
    return;
  }

  if (isVersionedAsset && requestUrl.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
        if (response.ok) {
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, response.clone())).catch(() => {});
        }
        return response;
      }))
    );
    return;
  }

  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
