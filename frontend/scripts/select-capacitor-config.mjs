import { copyFile, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const variant = process.argv[2];
const sources = {
  client: resolve(root, "capacitor.client.config.ts"),
  pro: resolve(root, "capacitor.pro.config.ts"),
};

if (!(variant in sources)) {
  console.error("Usage: node scripts/select-capacitor-config.mjs <client|pro>");
  process.exit(1);
}

const selected = await readFile(sources[variant], "utf8");
await writeFile(resolve(root, "capacitor.config.ts"), selected, "utf8");
await copyFile(sources[variant], resolve(root, "capacitor.config.active.ts"));
console.log(`Capacitor configuration selected: ${variant}`);
