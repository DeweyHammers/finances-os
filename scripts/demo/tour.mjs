// tour.mjs — builds the docs/ tour: starts from an EMPTY app and fills it,
// step by step, with a made-up person's finances, taking a 1920×1080
// screenshot at every step.
//
//   node scripts/demo/create-db.mjs                    # (re)start from an empty DB
//   npx tsx scripts/demo/serve.ts --port 5859          # demo API on prisma/demo/demo.db
//   NEXT_PUBLIC_API_URL=http://127.0.0.1:5859/api npx next dev -p 8888 renderer   # the app UI
//   DEMO_API_PORT=5859 node scripts/demo/tour.mjs      # → docs/img/tour/*.png
//
// Use 5859, not the default 5858: that is the INSTALLED app's port, and this
// script writes straight to the API (see assertDemoApi below).
//
// EVERYTHING here is fictional ("Alex", round numbers, generic payees). The
// repo is public: never put real names, amounts or employers in this file.
//
// The story runs on a frozen clock (October 2026, weekly Friday paydays) so
// the pictures are identical on every run. One item of each kind is entered
// through the real UI forms (so the tour shows the form); the rest go in
// through the same REST API the forms use.
//
// Optimize runs BY ITSELF since 0.5.0 (renderer/lib/auto-optimize.tsx): about
// a second after a save made in the UI, and on every page load whose plan is
// out of date — which is how rows this script posts straight to the API get
// planned. So the tour never clicks Optimize; it calls `waitForPlan()` and
// takes its picture once the plan matches the data.
import path from "node:path";
import fs from "node:fs";
import { execSync, spawn, spawnSync } from "node:child_process";
import { launch } from "./cdp.mjs";

const OUT = path.join("docs", "img", "tour");
// `DEMO_API_PORT` matches serve.ts: run the demo API on another port (and the
// renderer with NEXT_PUBLIC_API_URL) while the installed app still owns 5858.
const API = `http://127.0.0.1:${process.env.DEMO_API_PORT ?? 5858}/api`;

// The sync step connects the demo app to a MOCK of the cloud protocol
// (tests/helpers/libsql-sync-server-child.ts, the same one the sync tests
// run) on this port, so the tour never needs a real Turso account. The URL
// and token typed into the Settings form for the picture are fictional; the
// real connection is made through the API against the mock. The demo app
// keeps its sync.json and local copy in prisma/demo/, never beside dev.db.
const SYNC_MOCK_PORT = 18081;
const SYNC_MOCK_URL = `http://127.0.0.1:${SYNC_MOCK_PORT}`;
const SYNC_URL_SHOWN = "libsql://finances-alex.turso.io";
const SYNC_TOKEN_SHOWN = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.alex-demo-token";

// The bank step needs no bank, no connector and no cloud account either. The
// demo server answers the Bank page's "cloud job" with the made-up stand-in
// (main/bank-job-standin.ts, switched on by scripts/demo/serve.ts): it takes
// any address and any keys and sends nothing anywhere — Settings → Bank says
// so in a blue note, which is in the picture on purpose. The address below is
// fictional and only ever handed to that stand-in. The bank itself, its
// accounts and the transactions it "reports" come from
// scripts/demo/bank-rows.ts --tour, which hands a made-up answer to the real
// matching code (the function the cloud job runs) and posts what it plans.
const BANK_JOB_URL_SHOWN = "https://finances-os-bank.example.workers.dev";
const BANK_JOB_KEY = "alex-demo-job-key";
const BANK_CONNECTOR_KEYS = { clientId: "alex-demo-client-id", secret: "alex-demo-secret" };
// The moment the made-up import runs at, on the story's last day: twenty
// minutes before the page's frozen clock (Oct 30, 6:00 pm), so the bank's card
// reads "Last checked 5:40 pm".
const BANK_IMPORT_AT = "2026-10-30T17:40:00";
// The day Alex set the import up, two days before: what Settings → Bank shows
// as "Handed to your cloud job on …" (see `backdateBankSetup`).
const BANK_SETUP_AT = "2026-10-28T19:15:00";
// What Alex answers in the inbox: the bank's name for the shop, and the Plan
// item its purchases belong to from then on.
const BANK_ASSIGN = { merchant: "Corner Market", item: "Groceries" };

// ── Fake data ────────────────────────────────────────────────────────────
const INCOME = { name: "Paycheck", amount: 1150, paymentCycle: "WEEKLY", payDay: 5 }; // Fridays
// The optional "When your hours change" numbers on the income, as if read off
// a regular pay stub: $1,375 gross − $210 taxes − $15 dues = the $1,150
// take-home above, for 40 hours. They let the short-week step enter a week
// by its hours. (Made up, like everything else here.)
const PAY_STUB = { hours: 40, taxes: 210, dues: 15 };
// The short week: Alex works 32 hours Nov 6 – Nov 12, paid on Friday Nov 13.
// 32 of 40 hours → $1,100 gross − $168 taxes − $15 dues = $917.
const SHORT_WEEK = { hours: 32, paycheck: "Nov 13 – Nov 19" };
// The free month: the gym waives Alex's November payment (due Nov 5, which the
// Plan saves for out of October's pay weeks). Alex spends that $35 on
// something else and marks the payment as not charged.
const FREE_MONTH = { bill: "Gym Membership", payment: "Due Nov 5", movedTo: "Fun Money", cents: 3500 };
// The lower price: Alex's internet provider gives three months at $40 instead
// of the regular $65 (November, December and January). Entered as a temporary
// amount on the bill, so the plan uses $40 for those three payments and goes
// back to $65 by itself in February.
// `saved` is text only the amber card shown AFTER Add has ("Back to $65.00 in
// Feb 2027"); the strip under the fields says "…then back to $65.00…" before
// it, in lower case, so it cannot be mistaken for the saved state.
const TEMPORARY_AMOUNT = { bill: "Internet", amount: 40, saved: /Back to \$65\.00 in Feb 2027/ };
const BILLS = [
  // [name, amount, due day] — the first one is typed into the UI form.
  ["Rent", 1400, 1],
  ["Gym Membership", 35, 5],
  ["Car Insurance", 128, 8],
  ["Electric", 95, 12],
  ["Car Payment", 310, 15],
  ["Internet", 65, 18],
  ["Phone", 55, 22],
  ["Streaming", 16, 27],
];
const PERSONALS = [
  // Every-pay-week allowances (repeatWeekly) — the first is typed into the UI.
  { name: "Groceries", amount: 125, repeatWeekly: true },
  { name: "Gas", amount: 45, repeatWeekly: true },
  { name: "Fun Money", amount: 40, repeatWeekly: true },
  // A monthly total spread across the pay weeks.
  { name: "Household", amount: 120, splitAcrossWeeks: true },
  // "Pay yourself first": a fixed weekly transfer to savings. Modeled as a
  // weekly personal (not a Custom Plan item): a no-cycle Custom item gets a
  // flat amount from every Auto-assign but the ⚠ badge expects it monthly,
  // so it would be flagged over-funded by week 2.
  { name: "Savings", amount: 100, repeatWeekly: true },
];
const YEARLY = [
  // [name, amount, month, day] — the first is typed into the UI.
  ["Car Registration", 180, 3, 10],
  ["Website & Domain", 120, 1, 5],
  ["Warehouse Club", 65, 5, 1],
  ["Holiday Gifts", 400, 12, 1],
];

// ── Helpers ──────────────────────────────────────────────────────────────
/**
 * Refuse to write to anything but the demo database.
 *
 * The tour posts most of its made-up rows straight to the API. On the default
 * port that is the INSTALLED app's port too: on Nov 25 2026 the installed app
 * was started in the middle of a run, the demo server on 5858 went away, the
 * app took the port — and the tour's next posts (fake bills, personals and
 * yearly costs) landed in the real database. So before every write the tour
 * asks the server which database it has open (`GET /api/meta` reports the
 * real file even in a sandbox or while synced) and stops unless it is
 * prisma/demo/demo.db. Run the tour on 5859 anyway (see CLAUDE.md → "Demo
 * tour"): the installed app never listens there.
 */
async function assertDemoApi() {
  let databasePath = "";
  try {
    databasePath = String((await (await fetch(`${API}/meta`)).json()).databasePath ?? "");
  } catch (e) {
    throw new Error(`the demo API at ${API} does not answer (${e.message})`);
  }
  if (!databasePath.replace(/\\/g, "/").endsWith("/prisma/demo/demo.db")) {
    throw new Error(
      `REFUSING to write: ${API} is not the demo API (its database is "${databasePath}"). ` +
        "Start scripts/demo/serve.ts on another port and pass DEMO_API_PORT.",
    );
  }
}

async function api(method, resource, body) {
  if (method !== "GET") await assertDemoApi();
  const res = await fetch(`${API}/${resource}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${resource} → ${res.status} ${await res.text()}`);
  return res.json();
}
const post = (r, b) => api("POST", r, b);

// "Today" on the story's frozen clock — kept beside page.setClock so
// waitForPlan knows which month the 36-month horizon ends in.
let storyNow = null;
async function setStoryClock(page, isoLocal) {
  storyNow = new Date(isoLocal);
  await page.setClock(isoLocal);
}

/**
 * Is the automatic re-plan done for the data as it is right now? True when
 * the baseline the last successful run saved (`AppSettings.optimizedInputsSig`)
 * equals the signature of the current inputs AND the last month of the
 * horizon has rows. The signature mirrors `computeInputSignatures` in
 * renderer/lib/optimize-run.ts (this file is plain .mjs and cannot import
 * it); if the two ever drift, `waitForPlan` times out loudly rather than
 * taking a picture of a half-planned Overview.
 */
async function planIsCurrent() {
  const [bills, billOverrides, incomes, overrides, personals, splits] = await Promise.all(
    ["Bill", "BillOverride", "Income", "IncomeOverride", "Personal", "BillSplit"].map((r) => api("GET", r)),
  );
  let settings = null;
  try {
    settings = await api("GET", "AppSettings/global");
  } catch {} // no settings row yet
  const incomeBase = incomes.map((i) => `${i.id}:${i.amount}:${i.payDay}:${i.paymentCycle}:${i.payWeekOffset ?? 0}`).sort().join(",");
  const billBase = bills.map((b) => `${b.id}:${b.amount}:${b.dueDate}:${b.neverSplit ? 1 : 0}`).sort().join(",");
  const expected = JSON.stringify({
    // Temporary bill amounts (BillOverride) are appended only when there are any.
    bills: billOverrides.length
      ? `${billBase}|${billOverrides.map((o) => `${o.billId}@${o.dueMonth}:${o.amount}`).sort().join(",")}`
      : billBase,
    incomes: overrides.length
      ? `${incomeBase}|${overrides.map((o) => `${o.incomeId}@${o.payDate}:${o.amount}`).sort().join(",")}`
      : incomeBase,
    personals: personals.map((p) => `${p.id}:${p.amount}:${p.dueDate}:${p.repeatWeekly ? 1 : 0}:${p.weekOfMonth ?? ""}`).sort().join(","),
    surplusTarget: Number(settings?.wifeWeeklyTargetCents ?? 30000),
  });
  if (settings?.optimizedInputsSig !== expected) return false;
  if (bills.length === 0) return true;
  const last = new Date(storyNow.getFullYear(), storyNow.getMonth() + 35, 1); // OPTIMIZE_HORIZON_MONTHS - 1
  const lastMonthKey = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}`;
  return splits.some((s) => s.monthKey === lastMonthKey);
}

/**
 * Wait until the app has re-planned by itself, then let the open page catch
 * up (the run refetches the BillSplit lists and the settings).
 */
async function waitForPlan(page, maxMs = 180000) {
  const start = Date.now();
  while (!(await planIsCurrent())) {
    if (Date.now() - start > maxMs) throw new Error("timed out waiting for the automatic re-plan");
    await page.sleep(500);
  }
  await page.settle();
  await waitForNoText(page, /were added or updated|re-plan failed|Optimize failed/, 30000);
  await page.sleep(1200);
}

let shotNo = 0;
async function shot(page, name) {
  shotNo++;
  const file = path.join(OUT, `${String(shotNo).padStart(2, "0")}-${name}.png`);
  await page.shot(file);
  // The page's text next to every picture (scripts/demo/out/ is gitignored):
  // docs/index.html quotes numbers from these shots, so this is where to read
  // them after a re-run instead of squinting at the PNGs.
  fs.mkdirSync(path.join("scripts", "demo", "out"), { recursive: true });
  fs.writeFileSync(path.join("scripts", "demo", "out", `${name}.txt`), await page.text());
  console.log(`  📸 ${file}`);
}

/** Poll the page text until it matches (e.g. Optimize's result toast). */
async function waitForText(page, re, maxMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (re.test(await page.text())) return;
    await page.sleep(500);
  }
  throw new Error(`timed out waiting for ${re}`);
}

/** Poll until the page text no longer matches. */
async function waitForNoText(page, re, maxMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (!re.test(await page.text())) return;
    await page.sleep(500);
  }
  throw new Error(`timed out waiting for ${re} to disappear`);
}

/** Scroll whichever element actually scrolls the page content. */
async function scrollMain(page, y) {
  await page.evaluate(`(() => {
    const els = [document.scrollingElement, ...document.querySelectorAll("main, main *")];
    const el = els.find(e => e && e.scrollHeight > e.clientHeight + 50 &&
      getComputedStyle(e).overflowY !== "visible") || document.scrollingElement;
    el.scrollTo(0, ${y});
  })()`);
  await page.sleep(500);
}

/** In the Auto-assign popover, click the (current) pay-week button. */
async function clickPeriodButton(page) {
  await page.evaluate(`(() => {
    const cap = [...document.querySelectorAll(".MuiPopover-paper span, .MuiPopover-paper p")]
      .find(e => e.textContent.trim().toLowerCase() === "auto-assign for pay week");
    const btn = cap.parentElement.querySelector("button");
    btn.click();
  })()`);
  await page.sleep(800);
  await page.settle();
  await page.sleep(500);
}

/**
 * Type into the input matching a CSS selector. For a field `page.fill` cannot
 * reach by its label: the Edit Bill dialog has the bill's own "Amount" field,
 * and the temporary amount's field (in the card at the bottom) has no
 * `<label>` at all — only a small caps "AMOUNT" above it and an aria-label.
 */
async function typeInto(page, selector, value) {
  const ok = await page.evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.offsetParent !== null);
    if (!el) return false;
    el.focus();
    el.select?.();
    return true;
  })()`);
  if (!ok) throw new Error(`typeInto: nothing matching ${selector}`);
  await page.send("Input.insertText", { text: String(value) });
  await page.sleep(150);
}

/** Start the sync mock in its own process and wait until it answers. */
async function startSyncMock() {
  const proc = spawn("npx", ["tsx", "tests/helpers/libsql-sync-server-child.ts", "--port", String(SYNC_MOCK_PORT)], {
    stdio: "ignore",
    shell: true,
  });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${SYNC_MOCK_URL}/info`);
      return proc;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  killTree(proc);
  throw new Error("the sync mock never came up");
}

/** Kill a `shell: true` child and everything it spawned (Windows: the whole tree). */
function killTree(proc) {
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
  else proc.kill();
}

/**
 * Take the bank set-up of an earlier run out of the demo app (the job's
 * address and key in prisma/demo/bank-job.json). The made-up bank, its rows
 * and its rules are in the database, which every run rebuilds.
 */
async function forgetBank() {
  const status = await api("GET", "bank");
  if (status.configured) await post("bank/forget");
}

/**
 * Settings → Bank says WHEN the connector's keys were handed to the job, and
 * the demo server stamps that with its own clock — the real day the tour is
 * run on, weeks after the story's October. So the date is put back to the
 * story's day in the demo app's own settings file (prisma/demo/bank-job.json,
 * beside the demo database; the server reads it afresh for every answer).
 * Without this the picture would show a different date on every run.
 */
async function backdateBankSetup() {
  await assertDemoApi();
  const { databasePath } = await api("GET", "meta");
  const file = path.join(path.dirname(databasePath), "bank-job.json");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  const at = new Date(BANK_SETUP_AT).toISOString();
  fs.writeFileSync(file, JSON.stringify({ ...saved, savedAt: at, connectorKeysSavedAt: at }, null, 2) + "\n");
}

/**
 * Open an MUI Select inside the open dialog and pick the option with this
 * text. A Select opens on mouse-DOWN, not on a click, so `page.click` cannot
 * do it.
 */
async function pickInDialogSelect(page, optionText) {
  await page.evaluate(`(() => {
    const box = document.querySelector('[role=dialog] [role=combobox]');
    box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  })()`);
  await page.sleep(400);
  await page.clickText(optionText, "li[role=option], li.MuiMenuItem-root");
  await page.sleep(300);
}

/**
 * "Forget this device" if the demo API is synced — at the start (a previous
 * run that died mid-step would otherwise leave the API on a copy of a cloud
 * that no longer exists) and at the end (so the demo DB is local again).
 */
async function forgetSync() {
  const status = await api("GET", "sync");
  if (status.configured) await post("sync/disconnect");
}

// ── The tour ─────────────────────────────────────────────────────────────
await forgetSync();
await forgetBank();
execSync("node scripts/demo/create-db.mjs", { stdio: "ignore" });
const page = await launch({ width: 1920, height: 1080 });
let syncMock = null;
try {
  // Day 0: Thursday Oct 1 2026, the day Alex installs the app.
  await setStoryClock(page, "2026-10-01T09:00:00");

  console.log("Step 1 · a brand-new, empty app");
  await page.goto("/Overview");
  await shot(page, "empty-overview");

  console.log("Step 2 · add income");
  await page.goto("/Income");
  await page.clickText("Add Your First Income");
  await page.fill("Name", INCOME.name);
  await page.fill("Amount per period", INCOME.amount);
  await page.clickText("Weekly", "[role=dialog] button");
  await page.clickText("Fri", "[role=dialog] button");
  // Optional, from a pay stub: lets a single week be entered by its hours
  // later on (the short-week step).
  await page.fill("Regular hours", PAY_STUB.hours);
  await page.fill("Taxes taken out", PAY_STUB.taxes);
  await page.fill("Dues & fixed deductions", PAY_STUB.dues);
  await shot(page, "income-form");
  await page.click(".MuiDialogActions-root button:last-child");
  await shot(page, "income-list");

  console.log("Step 3 · add bills");
  await page.goto("/Bill");
  await shot(page, "bills-empty");
  await page.clickText("Create New Bill");
  await page.fill("Bill Name", BILLS[0][0]);
  await page.fill("Amount", BILLS[0][1]);
  await page.fill("Due Day", BILLS[0][2]);
  await shot(page, "bill-form");
  await page.click(".MuiDialogActions-root button:last-child");
  for (const [name, amount, dueDate] of BILLS.slice(1)) {
    await post("Bill", { name, amount, dueDate });
  }
  await page.goto("/Bill");
  await shot(page, "bills-list");

  console.log("Step 4 · add personal expenses");
  await page.goto("/Personal");
  await page.clickText("Create New Personal");
  await page.fill("Personal Bill Name", PERSONALS[0].name);
  await page.fill("Amount", PERSONALS[0].amount);
  await page.clickText("Every Pay Week", "[role=dialog] button");
  await shot(page, "personal-form");
  await page.click(".MuiDialogActions-root button:last-child");
  for (const p of PERSONALS.slice(1)) await post("Personal", p);
  await page.goto("/Personal");
  await shot(page, "personal-list");

  console.log("Step 5 · add yearly costs");
  await page.goto("/YearlyCosts");
  for (const [name, amount, month, day] of YEARLY) {
    await post("YearlyCost", { name, amount, month, day });
  }
  await page.goto("/YearlyCosts");
  await shot(page, "yearly-list");

  console.log("Step 6 · the Overview, planned by itself");
  // Nothing to click: the app re-plans the next 36 months on its own after
  // the data changes. (Until 0.5.0 this step showed an un-optimized Overview
  // first and then clicked Optimize; that state no longer exists.)
  await page.goto("/Overview");
  await waitForPlan(page);
  await shot(page, "overview-optimized");
  await scrollMain(page, 1000);
  await shot(page, "overview-bills");

  console.log("Step 7 · add a cash account");
  await page.clickText("Add Account");
  await page.fill("Account Nickname", "Checking");
  await page.fill("Starting Balance", 1800);
  await shot(page, "account-form");
  await page.click(".MuiDialogActions-root button:last-child");
  const [checking] = await api("GET", "Account");

  console.log("Step 8 · build the Plan");
  await page.goto("/Plan");
  await page.clickText("Create your first group");
  await page.fill("Group Name", "Bills");
  await shot(page, "plan-group-form");
  await page.click(".MuiDialogActions-root button:last-child");
  const groups = { Bills: (await api("GET", "BudgetCategoryGroup"))[0] };
  groups.Everyday = await post("BudgetCategoryGroup", { name: "Everyday", sortOrder: 1 });
  groups.Goals = await post("BudgetCategoryGroup", { name: "Goals", sortOrder: 2 });
  const items = {};
  let order = 0;
  for (const b of await api("GET", "Bill?_sort=dueDate&_order=asc")) {
    items[b.name] = await post("BudgetCategoryItem", {
      groupId: groups.Bills.id, name: b.name, sortOrder: order++,
      sourceType: "BILL", sourceBillId: b.id,
    });
  }
  for (const p of PERSONALS) {
    items[p.name] = await post("BudgetCategoryItem", {
      groupId: (p.name === "Savings" ? groups.Goals : groups.Everyday).id,
      name: p.name, sortOrder: order++,
      sourceType: "PERSONAL_NAME", sourcePersonalName: p.name,
    });
  }
  await page.goto("/Plan");
  await shot(page, "plan-empty-envelopes");

  // ── October: five Friday paydays, spending in between ──
  const payee = {};
  const payeeId = async (name) => (payee[name] ??= (await post("Payee", { name })).id);
  const txn = async (date, payeeName, itemName, dollars) =>
    post("AccountTransaction", {
      accountId: checking.id, date, payeeId: await payeeId(payeeName),
      categoryItemId: items[itemName].id, outflowCents: Math.round(dollars * 100),
    });
  const SPENDING = {
    // spending that happens BEFORE each payday (keyed by that payday)
    "2026-10-09": [["2026-10-03", "FreshMart", "Groceries", 96.4], ["2026-10-04", "Fuel Stop", "Gas", 41.2],
                   ["2026-10-05", "City Gym", "Gym Membership", 35], ["2026-10-08", "SafeDrive Insurance", "Car Insurance", 128]],
    "2026-10-16": [["2026-10-10", "FreshMart", "Groceries", 112.75], ["2026-10-11", "Movie Theater", "Fun Money", 28],
                   ["2026-10-12", "Power & Light Co", "Electric", 91.37], ["2026-10-14", "Fuel Stop", "Gas", 44.1],
                   ["2026-10-15", "Auto Lender", "Car Payment", 310]],
    "2026-10-23": [["2026-10-17", "FreshMart", "Groceries", 104.9], ["2026-10-18", "FiberNet", "Internet", 65],
                   ["2026-10-19", "Home Goods", "Household", 46.8], ["2026-10-22", "Mobile Co", "Phone", 55]],
    "2026-10-30": [["2026-10-24", "FreshMart", "Groceries", 121.05], ["2026-10-25", "Fuel Stop", "Gas", 39.6],
                   ["2026-10-26", "Pizza Place", "Fun Money", 32.5], ["2026-10-27", "StreamBox", "Streaming", 16],
                   ["2026-10-29", "Home Goods", "Household", 38.25]],
  };
  for (const payday of ["2026-10-02", "2026-10-09", "2026-10-16", "2026-10-23", "2026-10-30"]) {
    console.log(`Step 9 · payday ${payday}`);
    for (const t of SPENDING[payday] ?? []) await txn(...t);
    await setStoryClock(page, `${payday}T09:00:00`);
    const first = payday === "2026-10-02";
    if (first) {
      // The first paycheck goes in through the real Cash form so the tour can
      // show HOW a paycheck is recorded: an inflow with the memo "Income" and
      // no category (the memo is what tells the app a paycheck has arrived —
      // see "Payday gating" in CLAUDE.md). The Date field already defaults to
      // "today", which the frozen clock has set to this payday.
      await page.goto(`/Cash?id=${checking.id}`);
      await page.clickText("Add Transaction");
      await page.fill("Payee", "Employer Payroll");
      // Enter commits the typed name (a new payee gets POSTed). Wait for that
      // before typing anything else: the form merges the new payee id into a
      // snapshot of its state taken when Enter was pressed, so a memo typed in
      // the meantime would be wiped (and the Save button is disabled until
      // the payee exists).
      await page.press("Enter");
      await page.settle();
      await page.fill("Memo", "Income");
      await page.fill("Inflow", INCOME.amount);
      await shot(page, "paycheck-form");
      await page.click(".MuiDialogActions-root button:last-child");
      // Remember the payee the form just created, so the later paydays
      // (posted through the API) reuse it instead of making a duplicate.
      payee["Employer Payroll"] = (await api("GET", "Payee")).find((p) => p.name === "Employer Payroll").id;
    } else {
      await post("AccountTransaction", {
        accountId: checking.id, date: payday, payeeId: await payeeId("Employer Payroll"),
        memo: "Income", inflowCents: INCOME.amount * 100,
      });
    }
    await page.goto("/Plan");
    if (first) await shot(page, "plan-payday");
    await page.clickText("Assign");
    await page.clickText("Auto", ".MuiPopover-paper div");
    if (first) await shot(page, "plan-auto-assign");
    await clickPeriodButton(page);
    if (first) await shot(page, "plan-funded");
  }

  console.log("Step 10 · end of the month");
  await setStoryClock(page, "2026-10-30T18:00:00");
  await page.goto("/Plan");
  await shot(page, "plan-month-end");
  await page.goto(`/Cash?id=${checking.id}`);
  await shot(page, "cash-ledger");
  await page.goto("/Overview");
  await shot(page, "overview-month-end");

  console.log("Step 11 · a short week");
  // Alex is told the week of Nov 6 – Nov 12 will be 32 hours. That work week
  // is paid on Friday Nov 13, so it is the "Nov 13 – Nov 19" paycheck on the
  // Income page. Typing the hours fills in the take-home from the pay-stub
  // numbers entered in step 2; saving re-plans that one week by itself.
  await page.goto("/Income");
  await page.clickText(`Change the paycheck for ${SHORT_WEEK.paycheck}`);
  await page.fill("Hours worked", SHORT_WEEK.hours);
  await shot(page, "short-week-form");
  await page.click(".MuiDialogActions-root button:last-child");
  await waitForPlan(page);
  await shot(page, "income-paychecks");
  // November is where it shows: Pay Week 2 has the smaller paycheck and
  // fewer bills, every other week is as it was.
  await page.goto("/Overview");
  await page.click('button:has(svg[data-testid="NavigateNextIcon"])');
  await page.sleep(800);
  await page.settle();
  await shot(page, "overview-short-week");

  console.log("Step 12 · a free month");
  // The gym gives Alex November for free. The $35 saved for that payment is
  // moved to Fun Money (through the API: Plan → Available → Move money does
  // the same two writes), which leaves the gym's envelope short of the plan —
  // the amber ⚠ beside its name. Then, on the Plan page, the crossed-out
  // dollar button on that row lists the bill's payments in this view; ticking
  // "Due Nov 5" marks that one payment as not charged, so the Plan stops
  // expecting money for it and the warning goes away. Plan page only: the
  // Overview keeps showing the bill, so no later picture changes.
  {
    const october = "2026-10-01T00:00:00.000Z";
    const months = await api("GET", "BudgetMonth");
    const rowOf = (name) => months.find((m) => m.categoryItemId === items[name].id && new Date(m.month).toISOString() === october);
    const from = rowOf(FREE_MONTH.bill);
    const to = rowOf(FREE_MONTH.movedTo);
    await api("PATCH", `BudgetMonth/${from.id}`, { assignedCents: from.assignedCents - FREE_MONTH.cents });
    await api("PATCH", `BudgetMonth/${to.id}`, { assignedCents: to.assignedCents + FREE_MONTH.cents });
  }
  await page.goto("/Plan");
  await page.click(`button[aria-label^="Payments of ${FREE_MONTH.bill}"]`);
  await page.sleep(500);
  await shot(page, "plan-not-charged-menu");
  await page.clickText(FREE_MONTH.payment);
  await waitForText(page, /marked as not charged/);
  await page.sleep(800);
  await shot(page, "plan-not-charged");

  console.log("Step 13 · a lower price for a while");
  // The internet provider gives Alex three months at $40 instead of $65. On
  // the Bills page, the pencil on the bill's row opens Edit Bill; the
  // "Temporary amount" card at the bottom takes the amount, the month it
  // starts in and how long it lasts. The two steppers already say what Alex
  // wants — "Starting" ‹ Nov 2026 › (October's payment was on the 18th, so
  // the next one is November's) and "For" − 3 months + — so Alex only types
  // the amount (the strip under the fields then spells the change out) and
  // presses Add. It is saved right away (no "Update Bill"): the fields are
  // replaced by one amber card with Remove (a bill has one temporary amount
  // at a time), and the app re-plans the three months by itself.
  await page.goto("/Bill");
  await page.evaluate(`(() => {
    const row = [...document.querySelectorAll(".MuiDataGrid-row")]
      .find(r => r.innerText.includes(${JSON.stringify(TEMPORARY_AMOUNT.bill)}));
    row.querySelector('button:has(svg[data-testid="EditIcon"])').click();
  })()`);
  await waitForText(page, /TEMPORARY AMOUNT/);
  await page.sleep(500);
  await typeInto(page, 'input[aria-label="Temporary amount"]', TEMPORARY_AMOUNT.amount);
  await shot(page, "bill-temporary-form");
  await page.clickText("Add", "[role=dialog] button");
  await waitForText(page, TEMPORARY_AMOUNT.saved);
  await waitForPlan(page);
  await shot(page, "bill-temporary-added");
  await page.clickText("Cancel", "[role=dialog] button"); // nothing else to save
  // November is the first month at the lower price: the bill's card shows $40
  // with "Usually $65.00" under the due date, and the Bills total at the top
  // of the page is $25 lower than in step 11.
  await page.goto("/Overview");
  await page.click('button:has(svg[data-testid="NavigateNextIcon"])');
  await page.sleep(800);
  await page.settle();
  // A small scroll: the Bills total stays in the picture at the top and the
  // bill cards of all four pay weeks come into it at the bottom.
  await scrollMain(page, 140);
  await shot(page, "overview-temporary-amount");

  console.log("Step 14 · what if? (sandbox)");
  // Alex wonders what cancelling the gym would do to next month. Try it on a
  // COPY of the data: "Try a sandbox" (Settings -> Data) copies the database
  // and reloads the page with the amber banner; the real data is untouched
  // until Keep.
  // The /Settings URL is the page form of Settings on every width (in-app it
  // is a popup on desktop), so the tour can land on the Data tab directly.
  await page.goto("/Settings?tab=data");
  await page.clickText("Try a sandbox");
  await page.sleep(1500);
  await page.settle();
  await waitForText(page, /You're working on a copy/);
  const gym = (await api("GET", "Bill")).find((b) => b.name === "Gym Membership");
  await api("DELETE", `Bill/${gym.id}`);
  // Loading the Overview is enough: the plan no longer matches the data, so
  // the app re-plans the copy by itself.
  await page.goto("/Overview");
  await waitForPlan(page);
  // Flip to November (October's weeks are all locked). The pay-week cards
  // barely move there — the gym's next payment is on Dec 5 — so the visible
  // change is the Bills total at the top, which docs/index.html quotes.
  await page.click('button:has(svg[data-testid="NavigateNextIcon"])');
  await page.sleep(800);
  await page.settle();
  await shot(page, "sandbox-whatif");
  await page.clickText("Discard");
  await page.sleep(600);
  await page.settle();
  await shot(page, "sandbox-discard");
  await page.clickText("Discard changes");
  await page.sleep(1500);
  await page.settle();
  await page.goto("/Overview");
  await waitForNoText(page, /You're working on a copy/);

  console.log("Step 15 · look back");
  await page.goto("/Statistics");
  await page.clickText("Month-to-Month");
  await shot(page, "statistics-month");
  await page.clickText("Yearly Overview");
  await shot(page, "statistics-year");

  console.log("Step 16 · sync across devices");
  // The Settings form, filled with a made-up Turso URL and token (not
  // submitted: the picture is what matters).
  await page.goto("/Settings?tab=sync");
  await page.fill("Database URL", SYNC_URL_SHOWN);
  await page.fill("Token", SYNC_TOKEN_SHOWN);
  await shot(page, "sync-settings");
  // The real thing, against the mock: the data is uploaded and the green
  // "Synced" status appears at the bottom of the sidebar.
  syncMock = await startSyncMock();
  await post("sync/connect", { url: SYNC_MOCK_URL, token: "alex-demo-token" });
  await page.goto("/Overview");
  await waitForText(page, /Synced/);
  await shot(page, "sync-status");

  console.log("Step 17 · the bank import");
  // The last step, with sync still on (the import writes to the cloud
  // database, so it needs one). Nothing in it is real: see BANK_JOB_URL_SHOWN.
  //
  // 1. Settings → Bank, set up. The two forms are filled through the API —
  //    the picture shows the finished state: the job connected, the
  //    connector's keys handed over, and the three settings under them.
  await post("bank/setup", { url: BANK_JOB_URL_SHOWN, key: BANK_JOB_KEY });
  await post("bank/connector-keys", BANK_CONNECTOR_KEYS);
  await backdateBankSetup();
  await page.goto("/Settings?tab=bank");
  await waitForText(page, /Rules assign by themselves/);
  await page.sleep(600);
  await shot(page, "bank-settings");

  // 2. The made-up bank, as the cloud job would have written it: connected
  //    two days ago, its checking account feeding Alex's Checking, its savings
  //    account not imported — and one answer of the connector, decided by the
  //    real matching code. Alex's paycheck and one purchase were typed in
  //    already and are only linked; three new transactions wait.
  execSync(`npx tsx scripts/demo/bank-rows.ts --tour --today ${BANK_IMPORT_AT} --port ${new URL(API).port}`, { stdio: "ignore" });
  await page.goto("/Bank");
  await waitForText(page, /Balance matches your bank/);
  await shot(page, "bank-page");

  // 3. The inbox above the account's ledger: the three that wait, and under
  //    it the ledger with the BANK and PENDING marks.
  await page.goto(`/Cash?id=${checking.id}`);
  await waitForText(page, /Needs a category/i);
  await page.sleep(500);
  await shot(page, "bank-inbox");

  // 4. Assign: Alex picks Groceries for the first Corner Market purchase and
  //    leaves "From now on" switched on (it is on by default).
  await page.click(`button[aria-label^="Assign ${BANK_ASSIGN.merchant} "]`);
  await waitForText(page, /FROM NOW ON/);
  await pickInDialogSelect(page, BANK_ASSIGN.item);
  await page.sleep(400);
  await shot(page, "bank-assign");

  // 5. One answer: both Corner Market purchases are assigned (the toast says
  //    "1 more waiting transaction assigned"), and only the diner still waits.
  await page.clickText("Assign", ".MuiDialogActions-root button");
  await waitForText(page, new RegExp(`From now on: ${BANK_ASSIGN.merchant} → ${BANK_ASSIGN.item}`));
  await page.sleep(400);
  await shot(page, "bank-assigned");

  // 6. Back on the Bank page: the rule that answer taught, under the bank.
  await page.goto("/Bank");
  await waitForText(page, new RegExp(BANK_ASSIGN.merchant));
  await shot(page, "bank-rules");
} finally {
  await page.close();
  // Back to local only, whatever happened above; then stop the mock.
  try {
    await forgetBank();
  } catch (e) {
    console.warn(`(could not forget the bank setup: ${e.message})`);
  }
  try {
    await forgetSync();
  } catch (e) {
    console.warn(`(could not forget the sync setup: ${e.message})`);
  }
  if (syncMock) killTree(syncMock);
  if (page.problems.length) {
    console.log("\nProblems seen during the tour:");
    for (const p of page.problems) console.log("  " + p);
  }
}
