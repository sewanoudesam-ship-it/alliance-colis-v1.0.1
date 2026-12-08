import { execFile } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const frontend = resolve(dirname(fileURLToPath(import.meta.url)), "../frontend");
const npx = process.platform === "win32" ? "npx.cmd" : "npx";

for (const variant of ["client", "pro"]) {
  console.log(`Synchronisation Android ${variant}…`);
  await execFileAsync("node", ["scripts/select-capacitor-config.mjs", variant], {
    cwd: frontend,
    stdio: "inherit",
  });
  // The selected Capacitor config points to the canonical variant directory
  // (android-client or android-pro). Passing an explicit "android" target
  // makes Capacitor 8 look for a directory literally named "android" and
  // fails before it can use the configured path.
  await execFileAsync(npx, ["cap", "sync"], {
    cwd: frontend,
    stdio: "inherit",
  });
}

console.log("Projets Android canoniques synchronisés dans frontend/android-client et frontend/android-pro.");
