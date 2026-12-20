// clip-proof.mjs — ONE step of the picture tour as a moving clip (a proof).
//
// The user asked (Dec 2026) whether the tour could show each action live
// instead of as still pictures, and to try it on one step first. This records
// the "A lower price for a while" step — the Edit Bill dialog, typing a
// temporary amount, pressing Add — with the recorder in record.mjs.
//
//   1. run the tour first, so the demo database holds Alex's month:
//        DEMO_API_PORT=5859 node scripts/demo/tour.mjs
//   2. then, with the same two demo servers still running:
//        DEMO_API_PORT=5859 node scripts/demo/clip-proof.mjs
//
// It writes to scripts/demo/out/clip-proof/ (gitignored, like the tour's text
// dumps): the clip, a still of its last picture, and a small page that shows
// the two the way the tour page would — the clip for people who allow motion,
// the still for people who have asked their system to reduce it.
//
// NOTHING OF THE TOUR CHANGES: docs/ is not touched. Whether the tour's steps
// become clips is the user's decision after looking at this one.
//
// Like the tour it writes only to the demo database (it asks the API which
// database it serves before every write) and runs on a frozen clock.
import fs from "node:fs";
import path from "node:path";
import { launch } from "./cdp.mjs";
import { clickOn, installPointer, pointAt, startRecording, typeLikeAPerson, writeClip } from "./record.mjs";

const API = `http://127.0.0.1:${process.env.DEMO_API_PORT ?? 5859}/api`;
const OUT = path.join("scripts", "demo", "out", "clip-proof");
const BILL = "Internet";
const AMOUNT = "40";
// The clip is drawn at this size. Smaller than the tour's 1920×1080 stills on
// purpose: a clip is watched, not zoomed into, and its file grows with every
// pixel of every frame.
const SIZE = { width: 1280, height: 720 };

/** Stops unless the API serves the demo database (see tour.mjs → assertDemoApi). */
async function assertDemoApi() {
  const databasePath = String((await (await fetch(`${API}/meta`)).json()).databasePath ?? "");
  if (!databasePath.replace(/\\/g, "/").endsWith("/prisma/demo/demo.db")) {
    throw new Error(`REFUSING to write: ${API} is not the demo API (its database is "${databasePath}").`);
  }
}
async function api(method, resource) {
  if (method !== "GET") await assertDemoApi();
  const res = await fetch(`${API}/${resource}`, { method });
  if (!res.ok) throw new Error(`${method} ${resource} → ${res.status}`);
  return res.json();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll the page until its text matches. */
async function waitForText(page, re, maxMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (re.test(await page.text())) return;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${re}`);
}

// The JavaScript that finds each thing the pointer goes to, as text (it runs in the page).
const PENCIL = `[...document.querySelectorAll(".MuiDataGrid-row")].find(r => r.innerText.includes(${JSON.stringify(BILL)}))?.querySelector('button:has(svg[data-testid="EditIcon"])')`;
const FIELD = `document.querySelector('input[aria-label="Temporary amount"]')`;
const ADD = `[...document.querySelectorAll("[role=dialog] button")].find(b => b.innerText.trim() === "Add")`;
const CANCEL = `[...document.querySelectorAll("[role=dialog] button")].find(b => b.innerText.trim() === "Cancel")`;

await assertDemoApi();
// The tour has already given the bill its temporary amount. Take it off again,
// so the clip can show it being added.
const bill = (await api("GET", "Bill")).find((b) => b.name === BILL);
if (!bill) throw new Error(`no bill called ${BILL} in the demo database: run the tour first`);
for (const row of await api("GET", "BillOverride")) {
  if (row.billId === bill.id) await api("DELETE", `BillOverride/${row.id}`);
}

const page = await launch(SIZE);
try {
  await page.setClock("2026-10-30T18:00:00"); // the story's day, as in the tour
  await page.goto("/Bill");
  await installPointer(page);
  await sleep(600);

  const recording = await startRecording(page);
  await sleep(900); // the list, at rest

  await clickOn(page, PENCIL); // the pencil on the bill's row opens Edit Bill
  await waitForText(page, /TEMPORARY AMOUNT/);
  await sleep(900);

  await clickOn(page, FIELD); // the card at the bottom of the form
  await sleep(300);
  await typeLikeAPerson(page, AMOUNT);
  await sleep(1700); // read the sentence that spells the change out

  await clickOn(page, ADD);
  await waitForText(page, /Back to \$65\.00 in Feb 2027/); // the saved card
  await sleep(2000);

  // The still for people who asked for less motion: the saved state.
  fs.mkdirSync(OUT, { recursive: true });
  await page.shot(path.join(OUT, "lowerprice-still.png"));

  await clickOn(page, CANCEL); // nothing else to save: it was saved by Add
  await pointAt(page, `[...document.querySelectorAll(".MuiDataGrid-row")].find(r => r.innerText.includes(${JSON.stringify(BILL)}))`);
  await sleep(1500); // the list now carries the amount and its months

  const frames = await recording.stop();
  const clip = path.join(OUT, "lowerprice.webp");
  const made = await writeClip(frames, clip, { width: SIZE.width });
  console.log(`clip: ${clip} — ${made.frames} frames (from ${made.captured} captured), ${made.seconds.toFixed(1)} s, ${(made.bytes / 1024).toFixed(0)} KiB`);

  // How it would sit in the tour page: the clip where motion is welcome, the
  // still where the system asks for less of it (and while the clip loads).
  fs.writeFileSync(
    path.join(OUT, "index.html"),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Clip proof: a lower price for a while</title>
<style>body{margin:0;background:#0f172a;color:#f8fafc;font:16px/1.6 Inter,"Segoe UI",system-ui,sans-serif}main{max-width:980px;margin:0 auto;padding:40px 16px}
h1{font-size:1.5rem;font-weight:900;margin:0 0 6px}p{color:#94a3b8;margin:0 0 18px}img{max-width:100%;height:auto;display:block;border-radius:12px;border:1px solid rgba(255,255,255,.08);box-shadow:0 18px 50px rgba(0,0,0,.45)}
h2{font-size:1rem;margin:34px 0 10px}</style></head><body><main>
<h1>A lower price for a while</h1>
<p>One step of the tour as a moving clip (${made.seconds.toFixed(0)} seconds, ${(made.bytes / 1024).toFixed(0)} KiB, it loops). With "reduce motion" switched on in the system, this page shows the still below instead.</p>
<picture>
  <source srcset="lowerprice.webp" media="(prefers-reduced-motion: no-preference)" type="image/webp">
  <img src="lowerprice-still.png" width="${SIZE.width}" height="${SIZE.height}" alt="Edit Bill for Internet: a temporary amount of 40 dollars is typed in and added; the form then shows 40 dollars for Nov 2026 to Jan 2027, back to 65 dollars in Feb 2027.">
</picture>
<h2>The still, for comparison</h2>
<img src="lowerprice-still.png" width="${SIZE.width}" height="${SIZE.height}" alt="The same form after Add.">
</main></body></html>\n`,
  );
} finally {
  await page.close();
  if (page.problems.length) {
    console.log("\nProblems seen while recording:");
    for (const p of page.problems) console.log("  " + p);
  }
}
