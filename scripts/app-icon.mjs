#!/usr/bin/env node
/**
 * app-icon.mjs — draw the app's icon ONCE and write every file made from it.
 *
 *   node scripts/app-icon.mjs
 *
 * The icon is the sidebar's mark (a shield with a rising line) in the app's
 * mint on its graphite ground — the "Graphite and mint" look of Dec 2026. It
 * replaced the neon-blue shield with the bar chart and the coins, which had a
 * glow and a gradient the app itself no longer has.
 *
 * Run it only when the icon changes. Everything it writes is committed:
 *
 *   resources/icon.svg                 the source picture, with its rounded tile
 *   resources/icon.png                 512px — the window's icon in `npm run dev`
 *   resources/icon.ico, icon.icns      Windows / macOS icon files
 *   resources/favicon.ico, favicon-N.png
 *   renderer/public/images/logo.png    the mark the app itself shows (phone-width
 *                                      top bar) and, from inside the bundle, the
 *                                      INSTALLED app's window icon (main/main.ts)
 *   docs/img/icon.png                  the tour page's icon
 *   phone/assets/*.svg                 the phone's icon and splash SOURCES; run
 *                                      `npm run phone:assets` afterwards to turn
 *                                      them into the Android pictures
 *
 * NOT written: the file electron-builder stamps into `Finances OS.exe`
 * (`win.icon` in electron-builder.yml, resources/icon-installed-exe.ico). The
 * installed app is updated by swapping its JavaScript bundle only
 * (`npm run deploy:prod`), and that script refuses a build whose exe differs
 * from the installed one — a new icon inside the exe is such a difference.
 * So the exe keeps the picture it was installed with until an installer is
 * possible again; see CLAUDE.md → "App icon".
 *
 * `sharp` (a devDependency, also used by the tour's clips) turns the SVG into
 * PNGs; the .ico and .icns containers are written here by hand — both are a
 * short header followed by PNG files.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const at = (...parts) => join(root, ...parts);

// The app's own colours (renderer/lib/ui.ts). The canvas colour is also
// written in the phone's four places — see phone/assets/README.md.
const CANVAS = "#15161a";
const TILE = "#1c1d22";
const TILE_EDGE = "#2a2b31";
const MINT = "#3ddc97";
const MINT_GROUND = "#12301f";

/**
 * The mark in a 512 × 512 box, centred on (256, 256): a shield, softly
 * filled, and a rising line inside it. `scale` shrinks it around the centre.
 */
const mark = (scale = 1) => `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)" fill="none" stroke="${MINT}" stroke-width="30" stroke-linejoin="round" stroke-linecap="round">
    <path d="M256 64 L400 118 V250 C400 358 256 448 256 448 C256 448 112 358 112 250 V118 Z" fill="${MINT_GROUND}" />
    <path d="M180 306 L232 238 L274 278 L334 190" />
  </g>`;

const svg = (comment, viewBox, size, body) =>
  `<!--\n${comment}\n-->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBox} ${viewBox}" width="${size}" height="${size}">${body}\n</svg>\n`;

const MADE_BY = "  Written by scripts/app-icon.mjs — change the drawing there, not here.";

// ── The sources ──────────────────────────────────────────────────────────────
const tileIcon = svg(
  `  The app's icon: the mark on its rounded graphite tile.\n${MADE_BY}`,
  512,
  512,
  `\n  <rect x="3" y="3" width="506" height="506" rx="112" fill="${TILE}" stroke="${TILE_EDGE}" stroke-width="6" />${mark(0.8)}`,
);

const phoneForeground = svg(
  `  The adaptive icon's foreground layer: the mark on nothing. The generated icon XML insets it into the visible two thirds of the layer, so the drawing may fill most of this box.\n  One of the phone app's icon / splash SOURCES (see phone/assets/README.md).\n${MADE_BY}`,
  512,
  1024,
  mark(0.86),
);

const phoneBackground = svg(
  `  The adaptive icon's background layer, as the generator wants a picture of it: the canvas colour. The finished icon uses the solid colour @color/ic_launcher_background instead (scripts/phone-assets.mjs).\n  One of the phone app's icon / splash SOURCES (see phone/assets/README.md).\n${MADE_BY}`,
  512,
  1024,
  `\n  <rect width="512" height="512" fill="${CANVAS}" />`,
);

const phoneIconOnly = svg(
  `  The plain (pre-adaptive) launcher icon: the mark on the canvas colour.\n  One of the phone app's icon / splash SOURCES (see phone/assets/README.md).\n${MADE_BY}`,
  512,
  1024,
  `\n  <rect width="512" height="512" fill="${CANVAS}" />${mark(0.72)}`,
);

const phoneSplash = svg(
  `  The splash picture for Android 11 and older (12+ draws the icon on the canvas colour itself): the mark, small, in the middle of the canvas colour. The generator crops it to every screen shape, so only the middle is safe.\n  One of the phone app's icon / splash SOURCES (see phone/assets/README.md).\n${MADE_BY}`,
  2732,
  2732,
  `\n  <rect width="2732" height="2732" fill="${CANVAS}" />\n  <g transform="translate(1366 1366) scale(1.5) translate(-256 -256)">${mark(1)}\n  </g>`,
);

const write = (file, data) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(`  ${file.slice(root.length + 1).replaceAll("\\", "/")}`);
};

console.log("Sources:");
write(at("resources", "icon.svg"), tileIcon);
write(at("phone", "assets", "icon-foreground.svg"), phoneForeground);
write(at("phone", "assets", "icon-background.svg"), phoneBackground);
write(at("phone", "assets", "icon-only.svg"), phoneIconOnly);
write(at("phone", "assets", "splash.svg"), phoneSplash);

// ── PNGs ─────────────────────────────────────────────────────────────────────
// Rendered from the SVG at each size (never one big picture scaled down), so a
// 16px icon gets its own, sharp rasterisation.
const png = (size) =>
  sharp(Buffer.from(tileIcon), { density: Math.max(72, Math.ceil((72 * size) / 512) * 2) })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toBuffer();

/** An .ico file: a directory of entries, each a whole PNG (Windows Vista+). */
const ico = (images) => {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // 0 stands for 256
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
};

/** An .icns file: "icns", the file's length, then typed PNG blocks. */
const icns = (images) => {
  const TYPES = { 128: "ic07", 256: "ic08", 512: "ic09", 1024: "ic10" };
  const blocks = images.map(({ size, data }) => {
    const head = Buffer.alloc(8);
    head.write(TYPES[size], 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(8 + blocks.reduce((n, b) => n + b.length, 0), 4);
  return Buffer.concat([head, ...blocks]);
};

const sized = async (sizes) => Promise.all(sizes.map(async (size) => ({ size, data: await png(size) })));

console.log("Pictures:");
write(at("resources", "icon.png"), await png(512));
write(at("renderer", "public", "images", "logo.png"), await png(512));
write(at("docs", "img", "icon.png"), await png(195));
for (const size of [32, 57, 72, 96, 120, 128, 144, 152, 195, 228]) {
  write(at("resources", `favicon-${size}.png`), await png(size));
}
write(at("resources", "icon.ico"), ico(await sized([16, 24, 32, 48, 64, 128, 256])));
write(at("resources", "favicon.ico"), ico(await sized([16, 24, 32, 48, 64])));
write(at("resources", "icon.icns"), icns(await sized([128, 256, 512, 1024])));

console.log("\nNow run `npm run phone:assets` for the phone's launcher icon and splash.");
