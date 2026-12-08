#!/usr/bin/env node
// Bank import spike, check 1 of 3 (plans/bank-import.md → "Order of work").
//
// Question it answers: does a FREE connector plan reach the user's bank, do
// pending transactions come through, and how often does the connector look?
//
// Throwaway code: plain Node (global fetch), no dependencies, no schema
// change, nothing from the app imported. It talks to Plaid's API only.
//
//   node cloud/spike/bank-check.mjs connect      link the bank (opens nothing itself: prints a link)
//   node cloud/spike/bank-check.mjs check        fetch what changed, print COUNTS only
//   node cloud/spike/bank-check.mjs check --show the same, plus the rows — for the user's own eyes
//   node cloud/spike/bank-check.mjs watch [min]  run `check` every N minutes (default 30)
//   node cloud/spike/bank-check.mjs report       what the checks so far say
//   node cloud/spike/bank-check.mjs disconnect   remove the connection at Plaid and the local token
//
// PRIVACY RULES OF THIS SCRIPT (keep them when changing it):
//  - Keys, the bank token and every downloaded transaction live in
//    cloud/spike/.secrets/ only, which .gitignore covers. The repo is public.
//  - Nothing secret is ever printed: no key, no token, and — without
//    `--show` — no merchant name, amount, account name or account number.
//    The default output is counts and timestamps, so it can be pasted into a
//    chat or a commit message safely.
//  - Keys are only ever sent to plaid.com (or, for the fake used to test this
//    script, to this PC itself). A base URL pointing anywhere else is refused.

import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// BANK_SPIKE_DIR lets the fake-connector test run in a temp folder, so a test
// can never read or overwrite the real token.
const SECRETS_DIR = process.env.BANK_SPIKE_DIR
  ? path.resolve(process.env.BANK_SPIKE_DIR)
  : path.join(HERE, ".secrets");

const FILES = {
  config: path.join(SECRETS_DIR, "plaid.json"), // the user fills this in (see plaid.example.json)
  item: path.join(SECRETS_DIR, "item.json"), // access token + item id, written by `connect`
  state: path.join(SECRETS_DIR, "state.json"), // the sync cursor
  transactions: path.join(SECRETS_DIR, "transactions.json"), // every transaction seen, by id
  log: path.join(SECRETS_DIR, "checks.jsonl"), // one line per `check` (counts + times, nothing private)
};

const ENVIRONMENTS = {
  production: "https://production.plaid.com", // the free Trial plan uses real data here
  sandbox: "https://sandbox.plaid.com", // fake banks, for a dry run
};

// ---------------------------------------------------------------------------
// Small file helpers
// ---------------------------------------------------------------------------

function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
}

/** Stops the script with a message and no stack trace. */
function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Configuration + the one function that talks to the connector
// ---------------------------------------------------------------------------

function loadConfig() {
  const config = readJson(FILES.config, null);
  if (!config) {
    fail(
      `No keys yet. Copy cloud/spike/plaid.example.json to\n  ${FILES.config}\n` +
        `and fill in the client id and secret from the Plaid dashboard.`
    );
  }
  if (!config.clientId || !config.secret) {
    fail(`"clientId" and "secret" must both be filled in: ${FILES.config}`);
  }
  const environment = config.environment ?? "production";
  let baseUrl = ENVIRONMENTS[environment];
  if (!baseUrl) fail(`"environment" must be "production" or "sandbox", not "${environment}".`);

  // The override exists only for the fake connector on this PC.
  if (process.env.PLAID_BASE_URL) {
    const url = new URL(process.env.PLAID_BASE_URL);
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
      fail("PLAID_BASE_URL may only point at this PC (127.0.0.1 / localhost). Keys are never sent elsewhere.");
    }
    baseUrl = process.env.PLAID_BASE_URL.replace(/\/$/, "");
  }
  return { ...config, environment, baseUrl };
}

/**
 * One POST to the connector. Every Plaid endpoint is a JSON POST that takes
 * the client id and secret in the body. On an error Plaid answers with
 * `error_type` / `error_code` / `error_message` — those are printed (they
 * carry no secret) because the first real run is expected to hit one or two.
 */
async function plaid(config, endpoint, body = {}) {
  let response;
  try {
    response = await fetch(`${config.baseUrl}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: config.clientId, secret: config.secret, ...body }),
    });
  } catch (e) {
    throw new Error(`Could not reach the connector (${endpoint}): ${e.message}`);
  }
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${endpoint} answered HTTP ${response.status} with something that is not JSON.`);
  }
  if (!response.ok || json.error_code) {
    const error = new Error(
      `${endpoint} failed: ${json.error_type ?? "?"} / ${json.error_code ?? response.status} — ${json.error_message ?? "no message"}`
    );
    error.plaidCode = json.error_code;
    throw error;
  }
  return json;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * An ISO timestamp as "2026-12-08 14:05" in this PC's time zone. The
 * connector reports UTC; "how many times a day" only reads right in local
 * time (the Swedish locale is just a way to get year-month-day order).
 */
function localTime(iso) {
  return new Date(iso).toLocaleString("sv-SE").slice(0, 16);
}

// ---------------------------------------------------------------------------
// connect — Hosted Link: Plaid's own page does the whole bank login
// ---------------------------------------------------------------------------

async function connect() {
  const config = loadConfig();
  if (existsSync(FILES.item)) {
    fail("A bank is already connected. Run `disconnect` first to start over.");
  }

  // `hosted_link: {}` is what makes Plaid return a URL to its own page, so
  // this script never shows a login form and never sees a bank password.
  const request = {
    client_name: "Finances OS",
    language: "en",
    country_codes: ["US"],
    user: { client_user_id: "finances-os-spike" },
    products: ["transactions"],
    hosted_link: {},
  };
  // Both optional: a webhook is the cloud job's address (spike check 2), and
  // some bank logins may insist on a registered redirect address.
  if (config.webhookUrl) request.webhook = config.webhookUrl;
  if (config.redirectUri) request.redirect_uri = config.redirectUri;

  const created = await plaid(config, "/link/token/create", request);
  if (!created.hosted_link_url) {
    fail("The connector returned no hosted link. Hosted Link may not be enabled for this account.");
  }

  console.log("\nOpen this link in your browser and connect your bank there:\n");
  console.log(`  ${created.hosted_link_url}\n`);
  console.log("The login happens on the connector's and the bank's own pages.");
  console.log("Waiting for you to finish (up to 30 minutes; Ctrl+C to give up)...");

  // Without a webhook the result is fetched by asking. The public token is
  // under link_sessions[].results.item_add_results[] once the session ended.
  const deadline = Date.now() + 30 * 60 * 1000;
  const pollMs = Number(process.env.BANK_SPIKE_POLL_MS ?? 3000);
  let publicToken = null;
  while (Date.now() < deadline && !publicToken) {
    await sleep(pollMs);
    const session = await plaid(config, "/link/token/get", { link_token: created.link_token });
    for (const s of session.link_sessions ?? []) {
      const token = s.results?.item_add_results?.[0]?.public_token;
      if (token) publicToken = token;
      else if (s.finished_at) {
        fail("The page was closed before a bank was connected. Run `connect` again when ready.");
      }
    }
  }
  if (!publicToken) fail("Timed out waiting. Run `connect` again when ready.");

  // The public token lasts 30 minutes; the access token it is traded for is
  // the long-lived, read-only key to this one bank connection.
  const exchanged = await plaid(config, "/item/public_token/exchange", { public_token: publicToken });
  writeJson(FILES.item, {
    accessToken: exchanged.access_token,
    itemId: exchanged.item_id,
    connectedAt: new Date().toISOString(),
  });
  console.log("\nConnected. The read-only token is saved in cloud/spike/.secrets/ (never committed).");
  console.log("Next: node cloud/spike/bank-check.mjs check");
}

// ---------------------------------------------------------------------------
// check — ask what changed since the last time, record it, print counts
// ---------------------------------------------------------------------------

function loadItem() {
  const item = readJson(FILES.item, null);
  if (!item) fail("No bank connected yet. Run: node cloud/spike/bank-check.mjs connect");
  return item;
}

/** Share of `rows` for which `test` holds, as "12 of 20". */
function share(rows, test) {
  return `${rows.filter(test).length} of ${rows.length}`;
}

async function check({ show = false } = {}) {
  const config = loadConfig();
  const item = loadItem();
  const state = readJson(FILES.state, { cursor: null });
  const known = readJson(FILES.transactions, {});
  const now = new Date().toISOString();

  // /transactions/sync hands out changes from a cursor, a page at a time.
  // `added` / `modified` are whole transactions, `removed` only ids.
  let cursor = state.cursor;
  const added = [];
  const modified = [];
  const removed = [];
  let accounts = [];
  let updateStatus = null;
  for (let page = 0; page < 50; page++) {
    const body = {
      access_token: item.accessToken,
      count: 500,
      // The bank's own, uncleaned text: what the matching rules will have to
      // normalise when the connector gives no merchant name.
      options: { include_original_description: true },
    };
    if (cursor) body.cursor = cursor;
    const result = await plaid(config, "/transactions/sync", body);
    added.push(...(result.added ?? []));
    modified.push(...(result.modified ?? []));
    removed.push(...(result.removed ?? []));
    accounts = result.accounts ?? accounts;
    updateStatus = result.transactions_update_status ?? updateStatus;
    cursor = result.next_cursor;
    if (!result.has_more) break;
  }

  // When did the connector itself last look at the bank? This is the number
  // the whole "how fresh" question hangs on.
  const itemInfo = await plaid(config, "/item/get", { access_token: item.accessToken });
  const lastSuccessfulUpdate = itemInfo.status?.transactions?.last_successful_update ?? null;

  // --- Bookkeeping: what the pending → posted hand-over looks like ---------
  // Plaid's rule: when a pending transaction posts, the pending one is
  // REMOVED and a new one ADDED whose pending_transaction_id points back.
  let postedLinkedToKnownPending = 0;
  let postedAmountChanged = 0;
  for (const t of added) {
    const before = t.pending_transaction_id ? known[t.pending_transaction_id] : null;
    if (before) {
      postedLinkedToKnownPending += 1;
      if (before.amount !== t.amount) postedAmountChanged += 1;
    }
    known[t.transaction_id] = { ...t, firstSeenAt: now };
  }
  for (const t of modified) {
    known[t.transaction_id] = { ...t, firstSeenAt: known[t.transaction_id]?.firstSeenAt ?? now };
  }
  for (const r of removed) {
    if (known[r.transaction_id]) known[r.transaction_id].removedAt = now;
  }

  writeJson(FILES.transactions, known);
  writeJson(FILES.state, { cursor });

  // One line per check; counts and times only, so the log itself is safe.
  const entry = {
    at: now,
    lastSuccessfulUpdate,
    updateStatus,
    added: added.length,
    addedPending: added.filter((t) => t.pending).length,
    modified: modified.length,
    removed: removed.length,
    postedLinkedToKnownPending,
    postedAmountChanged,
  };
  mkdirSync(SECRETS_DIR, { recursive: true });
  appendFileSync(FILES.log, JSON.stringify(entry) + "\n");

  // --- Output: counts only -------------------------------------------------
  console.log(`\nChecked at ${localTime(now)}`);
  console.log(
    `Connector last read the bank: ${lastSuccessfulUpdate ? localTime(lastSuccessfulUpdate) : "not reported"}`
  );
  if (updateStatus && updateStatus !== "HISTORICAL_UPDATE_COMPLETE") {
    console.log(`History is still loading (${updateStatus}); run check again in a minute.`);
  }
  console.log(`Accounts: ${accounts.length} (${accounts.map((a) => a.subtype ?? a.type).join(", ") || "none"})`);
  console.log(
    `New: ${entry.added} (${entry.addedPending} pending) · changed: ${entry.modified} · removed: ${entry.removed}`
  );
  if (postedLinkedToKnownPending) {
    console.log(
      `Posted versions of a pending one seen earlier: ${postedLinkedToKnownPending} ` +
        `(${postedAmountChanged} with a different amount)`
    );
  }
  if (added.length) {
    // Which fields the matching rules can rely on for THIS bank.
    console.log("Of the new ones:");
    console.log(`  cleaned merchant name:   ${share(added, (t) => !!t.merchant_name)}`);
    console.log(`  counterparty named:      ${share(added, (t) => (t.counterparties ?? []).length > 0)}`);
    console.log(`  bank's own description:  ${share(added, (t) => !!t.original_description)}`);
    console.log(`  purchase date:           ${share(added, (t) => !!t.authorized_date)}`);
    console.log(`  purchase time of day:    ${share(added, (t) => !!t.authorized_datetime)}`);
    console.log(`  money in (vs out):       ${share(added, (t) => t.amount < 0)}`);
  }

  if (show) {
    // For the user's own eyes: real names and amounts. Never paste this.
    console.log("\n--- rows (private) ---");
    for (const t of [...added, ...modified]) {
      const flag = t.pending ? "pending" : "posted ";
      // Plaid's sign: positive = money OUT of the account.
      const amount = `${t.amount < 0 ? "+" : "-"}$${Math.abs(t.amount).toFixed(2)}`;
      console.log(
        `${t.authorized_date ?? t.date}  ${flag}  ${amount.padStart(11)}  ${t.merchant_name ?? t.name ?? ""}` +
          (t.original_description ? `   [${t.original_description}]` : "")
      );
    }
    for (const r of removed) console.log(`removed: ${known[r.transaction_id]?.name ?? r.transaction_id}`);
  }
  console.log("");
}

// ---------------------------------------------------------------------------
// watch — keep checking while the PC is on
// ---------------------------------------------------------------------------

async function watch(minutesArg) {
  const minutes = Math.max(1, Number(minutesArg) || 30);
  console.log(`Checking every ${minutes} minutes. Ctrl+C to stop.`);
  // A failed check (PC offline for a moment) must not end the watch.
  for (;;) {
    try {
      await check();
    } catch (e) {
      console.error(`Check failed: ${e.message}`);
    }
    await sleep(minutes * 60 * 1000);
  }
}

// ---------------------------------------------------------------------------
// report — what the checks so far say about freshness
// ---------------------------------------------------------------------------

function report() {
  if (!existsSync(FILES.log)) fail("No checks recorded yet. Run `check` first.");
  const entries = readFileSync(FILES.log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  // Every DIFFERENT "last read the bank" time is one visit the connector paid
  // to the bank. The PC only sees the latest one per check, so with the PC
  // off for hours this is a lower bound — the cloud job's webhook log
  // (spike check 2) gives the full picture.
  const visitsByDay = new Map();
  for (const visit of new Set(entries.map((e) => e.lastSuccessfulUpdate).filter(Boolean))) {
    const [day, time] = localTime(visit).split(" ");
    visitsByDay.set(day, [...(visitsByDay.get(day) ?? []), time]);
  }

  const total = (key) => entries.reduce((sum, e) => sum + (e[key] ?? 0), 0);
  console.log(
    `\nChecks recorded: ${entries.length} (${localTime(entries[0].at)} → ${localTime(entries.at(-1).at)})`
  );
  console.log("\nTimes the connector read the bank (this PC's time), at least:");
  for (const [day, times] of [...visitsByDay].sort()) {
    console.log(`  ${day}: ${times.length}× — ${times.sort().join(", ")}`);
  }
  console.log(`\nTransactions seen: ${total("added")} (${total("addedPending")} arrived while pending)`);
  console.log(
    `Pending → posted hand-overs: ${total("postedLinkedToKnownPending")} ` +
      `(${total("postedAmountChanged")} with a changed amount)`
  );
  console.log(`Removed by the bank: ${total("removed")}\n`);
}

// ---------------------------------------------------------------------------
// disconnect — end the connection at the connector, forget the token
// ---------------------------------------------------------------------------

async function disconnect() {
  const config = loadConfig();
  const item = loadItem();
  await plaid(config, "/item/remove", { access_token: item.accessToken });
  rmSync(FILES.item, { force: true });
  rmSync(FILES.state, { force: true });
  console.log("Disconnected. The downloaded transactions and the check log are still in cloud/spike/.secrets/.");
}

// ---------------------------------------------------------------------------

const [command, ...args] = process.argv.slice(2);
const commands = {
  connect,
  check: () => check({ show: args.includes("--show") }),
  watch: () => watch(args[0]),
  report,
  disconnect,
};

if (!commands[command]) {
  fail("Usage: node cloud/spike/bank-check.mjs <connect | check [--show] | watch [minutes] | report | disconnect>");
}

try {
  await commands[command]();
} catch (e) {
  fail(e.message);
}
