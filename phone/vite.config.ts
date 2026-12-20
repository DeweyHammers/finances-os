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

// Notifications (plans/bank-import.md, point 16). The Android app can only
// ask the push service for an address when it was built with a push project's
// config file — which is the user's own, gitignored, and missing on any other
// checkout. The page is told at build time, so that a build without the file
// says "no push project" instead of asking (the plugin's `register()` takes
// the whole app down when there is none).
const hasPushProject = fs.existsSync(path.join(here, "android/app/google-services.json"));

export default defineConfig(({ command }) => ({
  root: here,
  // Relative asset URLs: inside the APK the page is served from the app's own
  // files, not from a web server's root.
  base: "./",
  plugins: [react()],
  cacheDir: path.join(repoRoot, "node_modules/.vite-phone"),
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __PUSH_PROJECT__: JSON.stringify(hasPushProject),
    // The dev PC only, and only at the dev server: a made-up push plugin in
    // the browser check (phone/src/data/push-plugin.ts). Never in a build.
    __PUSH_STANDIN__: JSON.stringify(command === "serve" && process.env.PHONE_PUSH_STANDIN === "1"),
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
}));
