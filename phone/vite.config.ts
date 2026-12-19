/**
 * Vite config for the phone app (plans/phone-app.md):
 *   npm run phone:dev     → http://localhost:8890 (look at it 412 px wide)
 *   npm run phone:build   → scripts/phone-build.mjs, which runs `vite build`
 *                           with this file and wraps phone/dist into the APK
 *
 * The phone has no package.json of its own: it uses the repo root's
 * node_modules and imports the shared code (`renderer/lib`, `shared/data`)
 * straight from the repo, so the dev server may read up to the root.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

// The desktop and the phone share ONE version: the root package.json's.
const { version } = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));

// Bank import spike, check 3 (plans/bank-import.md): the address of the user's
// own cloud job, written by `bank-check.mjs worker-webhook` into a gitignored
// file. On this PC it is built into the page so Settings can offer "Bank
// notifications"; on any other checkout the file is missing, the address is
// empty and that section does not exist.
function bankSpikeUrl(): string {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(repoRoot, "cloud/spike/.secrets/worker.json"), "utf8"));
    return typeof saved.url === "string" ? saved.url : "";
  } catch {
    return "";
  }
}

export default defineConfig({
  root: here,
  // Relative asset URLs: inside the APK the page is served from the app's own
  // files, not from a web server's root.
  base: "./",
  plugins: [react()],
  cacheDir: path.join(repoRoot, "node_modules/.vite-phone"),
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BANK_SPIKE_URL__: JSON.stringify(bankSpikeUrl()),
  },
  build: {
    outDir: path.join(here, "dist"),
    emptyOutDir: true,
  },
  server: {
    port: 8890,
    strictPort: true,
    host: "localhost",
    fs: { allow: [repoRoot] },
  },
});
