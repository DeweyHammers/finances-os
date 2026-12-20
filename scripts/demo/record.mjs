// record.mjs — moving clips of the demo app, for the picture tour.
//
// A PROOF (Dec 2026, plans/bank-import.md → step 6): the user asked whether
// the tour's steps could be shown as short clips of the action instead of
// still pictures. This file is the recorder; scripts/demo/clip-proof.mjs
// records ONE step with it. Nothing in the tour uses it yet.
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
//   THE FILE    Animated WebP, written with `sharp` (already in node_modules
//               as a dependency of other packages; there is no ffmpeg on the
//               dev PC, so no video file). The frames are resampled to a
//               steady rate, and frames that repeat become one long frame.
//
// The tour's frozen clock does not freeze animations: it only replaces `Date`
// (cdp.mjs → setClock), while transitions run on the browser's own timer.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── The pointer ─────────────────────────────────────────────────────────────

/**
 * Put the recording's pointer into the page. Call it after every navigation
 * (a new document has none). It starts near the middle of the window.
 */
export async function installPointer(page) {
  await page.evaluate(`(() => {
    if (document.getElementById("__clip_pointer")) return;
    const pointer = document.createElement("div");
    pointer.id = "__clip_pointer";
    // An arrow in the app's own light text colour, with a dark edge so it shows on any card.
    pointer.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 3l14 8.2-6.3 1.5L9.6 19z" fill="#f8fafc" stroke="#0f172a" stroke-width="1.4" stroke-linejoin="round"/></svg>'
      + '<span id="__clip_ring"></span>';
    const style = document.createElement("style");
    style.textContent = \`
      #__clip_pointer { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
        transform: translate(\${Math.round(innerWidth * 0.55)}px, \${Math.round(innerHeight * 0.5)}px);
        transition: transform 620ms cubic-bezier(.25,.8,.25,1); }
      #__clip_pointer svg { display: block; margin: -3px 0 0 -5px; filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)); }
      #__clip_ring { position: absolute; left: -14px; top: -14px; width: 28px; height: 28px; border-radius: 50%;
        border: 2px solid #818cf8; opacity: 0; transform: scale(.4); }
      #__clip_ring.on { animation: __clip_ring 420ms ease-out; }
      @keyframes __clip_ring { 0% { opacity: .9; transform: scale(.4); } 100% { opacity: 0; transform: scale(1.5); } }
    \`;
    document.head.appendChild(style);
    document.body.appendChild(pointer);
  })()`);
}

/**
 * The middle of an element, in window coordinates. `find` is a JavaScript
 * EXPRESSION (as text) that gives the element. It is scrolled into view first
 * when it cannot be seen there, smoothly, so the clip shows where it went.
 */
async function centerOf(page, find) {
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
  if (!point) throw new Error(`record: nothing found for ${find}`);
  return point;
}

/** Glide the pointer to an element and wait until it has arrived. */
export async function pointAt(page, find) {
  const { x, y } = await centerOf(page, find);
  await page.evaluate(`document.getElementById("__clip_pointer").style.transform = "translate(${x}px, ${y}px)"`);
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
export async function typeLikeAPerson(page, text, perKeyMs = 170) {
  for (const character of String(text)) {
    await page.send("Input.insertText", { text: character });
    await sleep(perKeyMs);
  }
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
 *   quality  WebP quality, 1–100.
 *
 * Returns what was written: the number of frames, the clip's length and size.
 */
export async function writeClip(frames, file, { fps = 12, width = 1280, holdMs = 2200, quality = 78 } = {}) {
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
  const images = await Promise.all(picked.map((p) => sharp(frames[p.index].data).resize({ width }).png().toBuffer()));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(images, { join: { animated: true } }).webp({ quality, effort: 5, delay, loop: 0 }).toFile(file);
  return { frames: images.length, captured: frames.length, seconds: delay.reduce((a, b) => a + b, 0) / 1000, bytes: fs.statSync(file).size };
}
