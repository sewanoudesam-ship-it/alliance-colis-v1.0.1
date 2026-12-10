import { readFile, rm, writeFile } from "node:fs/promises";
import { extname } from "node:path";

const manifestUrl = new URL("../dist/.vite/manifest.json", import.meta.url);
const serviceWorkerUrl = new URL("../dist/sw.js", import.meta.url);
const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));
const chunks = Object.entries(manifest);
const entry = chunks.find(([key, chunk]) =>
  chunk.isEntry && (chunk.src === "index.html" || key === "index.html")
);

if (!entry) throw new Error("Vite manifest does not contain the index.html application entry.");

const visited = new Set();
const assets = new Set();
function visit(key) {
  if (visited.has(key)) return;
  const chunk = manifest[key];
  if (!chunk) throw new Error(`Vite manifest dependency is missing: ${key}`);
  visited.add(key);

  for (const file of [chunk.file, ...(chunk.css ?? [])]) {
    if ([".js", ".mjs", ".css"].includes(extname(file))) assets.add(`/${file.replace(/^\/+/, "")}`);
  }
  // Only cache chunks required to render the current entry. Dynamic imports
  // (admin, courier maps, reports, etc.) are fetched and cached on demand by
  // the service worker's versioned-asset handler below.
  for (const dependency of chunk.imports ?? []) visit(dependency);
}

visit(entry[0]);
const serviceWorker = await readFile(serviceWorkerUrl, "utf8");
const marker = "const BUILD_ASSETS = [];";
if (!serviceWorker.includes(marker)) throw new Error("Service-worker build asset marker not found.");
const compiledWorker = serviceWorker.replace(
  marker,
  `const BUILD_ASSETS = ${JSON.stringify([...assets].sort())};`
);
await writeFile(serviceWorkerUrl, compiledWorker, "utf8");
await rm(manifestUrl);
await rm(new URL("../dist/.vite/", import.meta.url), { recursive: true, force: true });
console.log(`PWA precache injected: ${assets.size} static JS/CSS assets; lazy screens load on demand.`);
