const APK_VERSION = "__APK_VERSION__";
const APK_CONTENT_TYPE = "application/vnd.android.package-archive";
const APK_FILES = new Set([
  "Alliance-Colis-release.apk",
  "Alliance-Colis-Partners-release.apk",
]);

export async function onRequest(context: any): Promise<Response> {
  const request = context.request as Request;
  const requestUrl = new URL(request.url);
  const filename = requestUrl.pathname.slice(1);

  // Internal immutable copies are reached only through context.next() below.
  if (requestUrl.pathname.startsWith(`/origin/${APK_VERSION}/`)) {
    return context.next();
  }
  if (!APK_FILES.has(filename)) return context.next();

  const rangeHeader = request.headers.get("Range");
  if (!rangeHeader || request.method === "HEAD") {
    const originUrl = new URL(`/origin/${APK_VERSION}/${filename}`, requestUrl);
    const headers = new Headers(request.headers);
    headers.delete("Range");
    headers.delete("If-Range");
    return context.next(new Request(originUrl, {
      method: request.method,
      headers,
      redirect: "follow",
    }));
  }

  const originUrl = new URL(`/origin/${APK_VERSION}/${filename}`, requestUrl);
  const cacheKey = new Request(new URL(`/__apk_cache/${APK_VERSION}/${filename}`, requestUrl));
  let fullResponse: Response | undefined;
  try {
    fullResponse = await caches.default.match(cacheKey);
  } catch {
    fullResponse = undefined;
  }

  if (!fullResponse) {
    const upstream = await context.next(new Request(originUrl, {
      method: "GET",
      headers: { "Accept-Encoding": "identity" },
      redirect: "follow",
    }));
    if (!upstream.ok) return upstream;
    const bytes = await upstream.arrayBuffer();
    const headers = new Headers(upstream.headers);
    headers.set("Content-Type", APK_CONTENT_TYPE);
    headers.set("Content-Length", String(bytes.byteLength));
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    fullResponse = new Response(bytes, { status: 200, headers });
    try {
      context.waitUntil(caches.default.put(cacheKey, fullResponse.clone()));
    } catch {
      // The response remains usable even when edge caching is unavailable.
    }
  }

  const fullBytes = await fullResponse.arrayBuffer();
  const total = fullBytes.byteLength;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || total === 0) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${total}`, "Accept-Ranges": "bytes" },
    });
  }

  let start: number;
  let end: number;
  if (match[1] === "") {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${total}`, "Accept-Ranges": "bytes" },
      });
    }
    start = Math.max(0, total - suffixLength);
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? total - 1 : Math.min(Number(match[2]), total - 1);
  }

  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= total || end < start) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${total}`, "Accept-Ranges": "bytes" },
    });
  }

  const partialBytes = fullBytes.slice(start, end + 1);
  return new Response(partialBytes, {
    status: 206,
    headers: {
      "Content-Type": APK_CONTENT_TYPE,
      "Content-Length": String(partialBytes.byteLength),
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=60",
      "ETag": fullResponse.headers.get("ETag") ?? `"apk-${APK_VERSION}-${filename}"`,
    },
  });
}
