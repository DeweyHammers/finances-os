#!/usr/bin/env node
/**
 * phone-assets.mjs — (re)generate the PHONE app's launcher icon and splash
 * pictures from the sources in phone/assets/ (plans/phone-app.md, piece 7).
 *
 *   npm run phone:assets
 *
 * Run it only when the logo or the canvas colour changes; its output — the
 * PNGs and two XML files under phone/android/app/src/main/res/ — is
 * committed, and `npm run phone:build` simply packs what is there.
 *
 * Two steps:
 *   1. `@capacitor/assets` (Capacitor's own tool) resizes the five source
 *      pictures into every density Android wants:
 *        icon-only        → mipmap-<density>/ic_launcher.png, ic_launcher_round.png
 *        icon-foreground  → mipmap-<density>/ic_launcher_foreground.png
 *        icon-background  → mipmap-<density>/ic_launcher_background.png
 *        splash           → drawable(-land|-port)-<density>/splash.png
 *      (No splash-dark source on purpose: the app has one look, and a second,
 *      identical set of pictures would only double the APK's size.)
 *   2. This script then rewrites the adaptive icon's XML. The tool insets the
 *      BACKGROUND picture by 16.7% like the foreground, which leaves the
 *      outer sixth of the icon's background layer transparent — and Android
 *      shows that part when a launcher moves or reshapes the icon. A solid
 *      colour fills the whole layer, so the background becomes
 *      `@color/ic_launcher_background` (res/values/ic_launcher_background.xml,
 *      the canvas colour) and the now unused background PNGs are removed.
 *      The foreground keeps the tool's inset: its picture fills the visible
 *      two thirds of the layer.
 *
 * Nothing here touches the signing key, the version or the web page.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assetPath = "phone/assets";
const androidProject = "phone/android";
const res = join(root, androidProject, "app", "src", "main", "res");

// ── 1. the pictures ──────────────────────────────────────────────────────────
// The tool's own entry file, run with this Node: no shell and no .cmd shim in
// between (Windows), and never a copy fetched by npx.
const tool = join(root, "node_modules", "@capacitor", "assets", "bin", "capacitor-assets");
if (!existsSync(tool)) {
  console.error("@capacitor/assets is not installed — run `npm ci` first.");
  process.exit(1);
}
// The tool also re-saves AndroidManifest.xml (it sets the two icon attributes,
// which already have those values) and reformats the whole file on the way.
// The manifest is hand-kept, so it is put back as it was.
const manifestPath = join(root, androidProject, "app", "src", "main", "AndroidManifest.xml");
const manifest = readFileSync(manifestPath);
const run = spawnSync(
  process.execPath,
  [tool, "generate", "--android", "--assetPath", assetPath, "--androidProject", androidProject],
  { cwd: root, stdio: "inherit" },
);
writeFileSync(manifestPath, manifest);
if (run.status !== 0) {
  console.error(`@capacitor/assets failed (exit ${run.status ?? run.signal}).`);
  process.exit(1);
}

// ── 2. the adaptive icon: a solid background, the foreground inset ───────────
const ADAPTIVE_ICON = `<?xml version="1.0" encoding="utf-8"?>
<!--
  The launcher icon on Android 8+: the logo over the app's canvas colour.
  Written by scripts/phone-assets.mjs (npm run phone:assets): edit there.
  The foreground PNG is drawn to fill the VISIBLE part of the layer, so it is
  inset by the sixth on each side that a launcher's mask may cut away.
-->
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground>
        <inset android:drawable="@mipmap/ic_launcher_foreground" android:inset="16.7%" />
    </foreground>
</adaptive-icon>
`;
for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
  writeFileSync(join(res, "mipmap-anydpi-v26", name), ADAPTIVE_ICON);
}
let removed = 0;
for (const dir of readdirSync(res)) {
  const png = join(res, dir, "ic_launcher_background.png");
  if (dir.startsWith("mipmap-") && existsSync(png)) {
    rmSync(png);
    removed += 1;
  }
}
console.log(`\nAdaptive icon: solid @color/ic_launcher_background behind the logo (${removed} background PNGs removed).`);
console.log("Look at the changed pictures (git status), then build: npm run phone:build");
