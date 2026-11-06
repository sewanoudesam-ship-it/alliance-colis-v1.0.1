import { mkdir, writeFile } from "node:fs/promises";

const branch = process.env.CF_PAGES_BRANCH || process.env.GITHUB_REF_NAME || "local";
const commit = process.env.CF_PAGES_COMMIT_SHA || process.env.GITHUB_SHA || "local-uncommitted";
const created = new Date().toISOString();

const marker = [
  "Alliance Colis V1 frontend deployment marker",
  `Source branch: ${branch}`,
  `Source commit: ${commit}`,
  `Created: ${created}`,
  "",
].join("\n");

await mkdir(new URL("../public/", import.meta.url), { recursive: true });
await writeFile(new URL("../public/deployment-marker.txt", import.meta.url), marker, "utf8");
console.log(`Deployment marker generated for ${branch}@${commit}.`);
