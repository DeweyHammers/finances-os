// record.mjs — the recorder behind the tour's moving clips.
//
// The picture tour (docs/index.html) shows some of its steps as a short clip
// of the action instead of a still. This file is the camera and the hand:
// scripts/demo/clips.mjs says what each clip does with them, and
// scripts/demo/tour.mjs (run with TOUR_CLIPS=1) decides when, in the story,
// each clip is recorded.
//
// How a clip is made, and why each part is here:
//
//   FRAMES      Chrome's own screencast (DevTools `Page.startScreencast`)
//               sends a frame whenever the page changes, with the time it was
//               drawn. So a pause costs no frames and an animation gets many.
//   A POINTER   Headless Chrome draws no mouse pointer. `installPointer` puts
//               one into the page (an arrow that glides to its target and
//               shows a ring on a click). It is part of the RECORDING only —
//               the app's code knows nothing of it.
//   REAL INPUT  A click is a real mouse press at the pointer's position
//               (`Input.dispatchMouseEvent`), so hover states, focus rings and
//               MUI's ripple are in the clip; typing goes in one character at
//               a time, at a person's pace.
//   THE FILE    Animated WebP, lossless, written with `sharp` (a root
//               devDependency for this; there is no ffmpeg on the dev PC, so
//               no video file). The frames are resampled to a steady rate,
//               and frames that repeat become one long frame.
//
// The tour's frozen clock does not freeze animations: it only replaces `Date`
// (cdp.mjs → setClock), while transitions run on the browser's own timer.
//
// Only the recording mode imports this file (and with it `sharp`): a plain
// tour run never loads it.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Finding things ──────────────────────────────────────────────────────────
// The pointer goes to an ELEMENT, and the element is found by JavaScript that
// runs in the page. Each helper below returns that JavaScript as text (an
// expression that gives the element, or nothing while it is not there yet).
// They find exactly what the tour's own helpers in cdp.mjs press, so a clip
// and the stills beside it act on the same things.

/** The first visible element matching a CSS selector (what `page.click` presses). */
export const bySelector = (selector) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.offsetParent !== null)`;

/** The visible element with this text or aria-label (what `page.clickText` presses). */
export const byText = (text, selector = "button, [role=button], [role=tab], a, li") => `(() => {
  const want = ${JSON.stringify(text)};
  const els = [...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.offsetParent !== null);
  return els.find(e => (e.innerText || "").trim() === want)
    || els.find(e => e.getAttribute("aria-label") === want)
    || els.find(e => (e.innerText || "").trim().startsWith(want));
})()`;

/** The input of the MUI TextField whose label starts with `label` (what `page.fill` types into). */
export const byLabel = (label) => `(() => {
  const want = ${JSON.stringify(label)};
  const lab = [...document.querySelectorAll("label")]
    .filter(l => l.offsetParent !== null)
    .find(l => l.textContent.replace(/[*\\u2009\\s]+$/, "").trim().startsWith(want));
  return lab && (document.getElementById(lab.htmlFor) || lab.parentElement.querySelector("input,textarea"));
})()`;

// ── The pointer ─────────────────────────────────────────────────────────────

// Where the pointer is, kept in the tab's sessionStorage so a page that
// reloads in the middle of a clip (the sandbox does) draws it where it was.
const POINTER_AT = "__clip_pointer_at";

// Draws the pointer into the current document (once). The same text runs now
// (`installPointer`) and at the start of every later document of the tab.
const POINTER_SOURCE = `(() => {
  const draw = () => {
    if (!document.body || document.getElementById("__clip_pointer")) return;
    let at = null;
    try { at = JSON.parse(sessionStorage.getItem(${JSON.stringify(POINTER_AT)})); } catch {}
    const x = at?.x ?? Math.round(innerWidth * 0.55);
    const y = at?.y ?? Math.round(innerHeight * 0.5);
    const pointer = document.createElement("div");
    pointer.id = "__clip_pointer";
    // An arrow in the app's own light text colour, with a dark edge so it shows on any card.
    pointer.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 3l14 8.2-6.3 1.5L9.6 19z" fill="#f8fafc" stroke="#0f172a" stroke-width="1.4" stroke-linejoin="round"/></svg>'
      + '<span id="__clip_ring"></span>';
    pointer.style.transform = "translate(" + x + "px, " + y + "px)";
    const style = document.createElement("style");
    style.textContent = \`
      #__clip_pointer { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
        transition: transform 620ms cubic-bezier(.25,.8,.25,1); }
      #__clip_pointer svg { display: block; margin: -3px 0 0 -5px; filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)); }
      #__clip_ring { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%;
        border: 2px solid #818cf8; opacity: 0; transform: scale(.4); }
      #__clip_ring.on { animation: __clip_ring 420ms ease-out; }
      @keyframes __clip_ring { 0% { opacity: .9; transform: scale(.4); } 100% { opacity: 0; transform: scale(1.5); } }
    \`;
    document.head.appendChild(style);
    document.body.appendChild(pointer);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", draw);
  else draw();
})()`;

/**
 * Give a browser page the recording's pointer, for this document and every
 * later one. Call it once, on the page the clips are recorded in — never on
 * the page that takes the tour's stills.
 */
export async function installPointer(page) {
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: POINTER_SOURCE });
  await page.evaluate(POINTER_SOURCE);
}

/**
 * Put the pointer back to where every clip starts (a little right of the
 * middle), without a glide. Call it before a recording starts, on the page
 * the clip opens with.
 */
export async function resetPointer(page) {
  await page.evaluate(`(() => {
    sessionStorage.removeItem(${JSON.stringify(POINTER_AT)});
    const pointer = document.getElementById("__clip_pointer");
    if (!pointer) return;
    pointer.style.transition = "none";
    pointer.style.transform = "translate(" + Math.round(innerWidth * 0.55) + "px, " + Math.round(innerHeight * 0.5) + "px)";
    void pointer.offsetWidth; // apply it before the glide is switched back on
    pointer.style.transition = "";
  })()`);
  // The real mouse goes to the window's corner, where nothing reacts to it. It
  // would otherwise still hover what the last clip ended on — and under the
  // drawn pointer's own starting place there is often something with a
  // tooltip, which would then open before the clip has begun. The first
  // `pointAt` brings the two together.
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
}

/**
 * The middle of an element, in window coordinates. `find` is a JavaScript
 * EXPRESSION (as text, see "Finding things") that gives the element; pages
 * load their data after they open, so it is asked again until it gives one.
 * The element is scrolled into view first when it cannot be seen where it is,
 * smoothly, so the clip shows where it went.
 */
async function centerOf(page, find, maxMs = 15000) {
  const start = Date.now();
  for (;;) {
    const point = await page.evaluate(`(async () => {
      const el = ${find};
      if (!el) return null;
      let r = el.getBoundingClientRect();
      // Out of the window — or inside it but under something else: a row at the
      // bottom of a list that scrolls sits behind the list's footer, and a
      // click there would press the footer.
      const hidden = () => {
        if (r.top < 0 || r.bottom > innerHeight) return true;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !top || !(el.contains(top) || top.contains(el));
      };
      if (hidden()) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        await new Promise((done) => setTimeout(done, 650));
        r = el.getBoundingClientRect();
      }
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    if (point) return point;
    if (Date.now() - start > maxMs) throw new Error(`record: nothing found for ${find}`);
    await sleep(250);
  }
}

/** Glide the pointer to an element and wait until it has arrived. */
export async function pointAt(page, find) {
  const { x, y } = await centerOf(page, find);
  await page.evaluate(`(() => {
    document.getElementById("__clip_pointer").style.transform = "translate(${x}px, ${y}px)";
    sessionStorage.setItem(${JSON.stringify(POINTER_AT)}, ${JSON.stringify(JSON.stringify({ x, y }))});
  })()`);
  // The real mouse goes along, so the element shows its hover state.
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(700);
  return { x, y };
}

/** Point at an element, then press it with a real mouse click (a ring shows where). */
export async function clickOn(page, find) {
  const { x, y } = await pointAt(page, find);
  await page.evaluate(`(() => {
    const ring = document.getElementById("__clip_ring");
    ring.classList.remove("on");
    void ring.offsetWidth; // restart the animation
    ring.classList.add("on");
  })()`);
  await sleep(120);
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sleep(70);
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(350);
}

/** Type into the focused field, one character at a time. */
export async function typeLikeAPerson(page, text, perKeyMs = 130) {
  for (const character of String(text)) {
    await page.send("Input.insertText", { text: character });
    await sleep(perKeyMs);
  }
}

/**
 * Click a field and type into it. What the field held is replaced: everything
 * in it is selected first (Ctrl+A), as `page.fill` does, so the first
 * character typed takes its place.
 */
export async function typeInto(page, find, text) {
  await clickOn(page, find);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: 2, windowsVirtualKeyCode: 65 });
  await sleep(120);
  await typeLikeAPerson(page, text);
  await sleep(250);
}

// ── Recording ───────────────────────────────────────────────────────────────

/**
 * Start recording the page. Returns `stop()`, which gives the frames:
 * `{ at, data }` — the second each was drawn at, and its PNG bytes.
 */
export async function startRecording(page) {
  const frames = [];
  const off = page.on("Page.screencastFrame", (frame) => {
    frames.push({ at: frame.metadata.timestamp, data: Buffer.from(frame.data, "base64") });
    // Chrome sends the next frame only once this one is acknowledged.
    page.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
  });
  await page.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  return {
    async stop() {
      await page.send("Page.stopScreencast");
      off();
      return frames;
    },
  };
}

/**
 * Write frames as an animated WebP that loops.
 *
 *   fps      the clip's rate. The screencast's frames arrive unevenly (many
 *            during an animation, none during a pause); they are resampled
 *            to this rate, and a picture that stays the same for several
 *            ticks becomes ONE frame shown for that long.
 *   width    the clip's width in pixels (the height follows).
 *   holdMs   how long the last picture stays before the clip starts over.
 *
 * Returns what was written: the number of frames, the clip's length and size.
 */
export async function writeClip(frames, file, { fps = 12, width = 1280, holdMs = 2200 } = {}) {
  if (frames.length === 0) throw new Error("record: no frames were captured");
  const tick = 1 / fps;
  const start = frames[0].at;
  const end = frames[frames.length - 1].at;

  // Resample: at each tick, the latest frame drawn by then.
  const picked = []; // [{ index, ticks }]
  let index = 0;
  for (let t = start; t <= end + tick / 2; t += tick) {
    while (index + 1 < frames.length && frames[index + 1].at <= t) index++;
    const last = picked[picked.length - 1];
    if (last && last.index === index) last.ticks++;
    else picked.push({ index, ticks: 1 });
  }
  const delay = picked.map((p) => Math.round(p.ticks * tick * 1000));
  delay[delay.length - 1] += holdMs;

  // Each kept frame at the clip's size, then all of them as one animation.
  // Every frame is made exactly as large as the first (`fit: "fill"`): the
  // join needs frames of one size.
  const first = await sharp(frames[picked[0].index].data).metadata();
  const height = Math.round((width * first.height) / first.width);
  const images = await Promise.all(
    picked.map((p) => sharp(frames[p.index].data).resize(width, height, { fit: "fill" }).png().toBuffer()),
  );
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // TOUR_CLIP_FRAMES=<folder>: also keep the clip's frames as they were
  // recorded (PNG, with their delays), in <folder>/<clip>/. The file's
  // settings can then be tried on them with `encodeClip`, without the eight
  // minutes of a new recording run.
  if (process.env.TOUR_CLIP_FRAMES) {
    const kept = path.join(process.env.TOUR_CLIP_FRAMES, path.basename(file, path.extname(file)));
    fs.mkdirSync(kept, { recursive: true });
    images.forEach((png, i) => fs.writeFileSync(path.join(kept, `${String(i).padStart(3, "0")}.png`), png));
    fs.writeFileSync(path.join(kept, "delay.json"), JSON.stringify(delay));
  }
  await encodeClip(images, delay, file);
  return { frames: images.length, captured: frames.length, seconds: delay.reduce((a, b) => a + b, 0) / 1000, bytes: fs.statSync(file).size };
}

/**
 * Frames of one size (PNG bytes) and how long each stays (ms) → an animated
 * WebP that loops.
 *
 * LOSSLESS on purpose. The clips were first written lossy (quality 78), and
 * the app's dark, nearly flat surfaces came out with darker blotches and
 * streaks across rows and cards, different in every frame (user report, Dec
 * 23 2026: "odd background shadows striking that shows up in the moving
 * clips"). A screen recording of this app is flat colour and sharp text,
 * which lossless WebP packs well: tried on the same frames, the files grew
 * by about a third to two thirds (87 → 142 KiB for the payday clip) and
 * every pixel is the one Chrome drew.
 */
export async function encodeClip(images, delay, file) {
  // `sequentialRead: false`: read the frames with random access. With the
  // default (reading each PNG once, top to bottom) the join failed once in the
  // first full recording run — "pngload_buffer: out of order read at line 720"
  // — on a clip that wrote without trouble when recorded again, and not once
  // in 24 tries afterwards. A clip is recorded in the middle of a tour run, so
  // a failure here costs the whole run: it is also tried a second time.
  const write = () =>
    sharp(images, { join: { animated: true }, sequentialRead: false }).webp({ lossless: true, effort: 5, delay, loop: 0 }).toFile(file);
  try {
    await write();
  } catch (error) {
    console.warn(`  (writing ${file} failed once: ${error.message}; trying again)`);
    await write();
  }
}
