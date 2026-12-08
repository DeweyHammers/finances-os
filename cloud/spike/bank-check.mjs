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
// Check 2 of 3, the cloud job (cloud/spike/worker/, see cloud/spike/README.md):
//
//   node cloud/spike/bank-check.mjs worker-setup [--new-keys] write the job's config copy + secrets file
//   node cloud/spike/bank-check.mjs worker-webhook <address> point the connector's webhooks at the deployed job
//   node cloud/spike/bank-check.mjs worker-run [--heavy]     make the job ask the connector now
//   node cloud/spike/bank-check.mjs worker-report            the job's log: the freshness measurement
//
// Check 3 of 3, the ping on the phone (needs the Firebase key file in .secrets/):
//
//   node cloud/spike/bank-check.mjs worker-pair              a 6-digit code to type into the phone app
//   node cloud/spike/bank-check.mjs worker-push [text]       send a test notification to the paired phone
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

import { createHmac } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/**
 * Stops the script with a message and no stack trace. It THROWS instead of
 * calling process.exit(): on Windows, exiting while a finished fetch is
 * still closing its connection crashes Node with "Assertion failed:
 * !(handle->flags & UV_HANDLE_CLOSING)". The bottom of the file prints the
 * message and lets the process end by itself.
 */
class Stop extends Error {}
function fail(message) {
  throw new Stop(message);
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
      if (e instanceof Stop) throw e; // nothing to watch: no keys, no bank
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
// Spike check 2: the cloud job (cloud/spike/worker/). These four commands are
// the PC's side of it. The job itself is deployed with wrangler by the user.
// ---------------------------------------------------------------------------

const WORKER_FILES = {
  template: path.join(HERE, "worker", "wrangler.template.jsonc"),
  wranglerConfig: path.join(SECRETS_DIR, "wrangler.jsonc"), // the copy wrangler works on (it writes an account id into it)
  secrets: path.join(SECRETS_DIR, "worker-secrets.json"), // what is uploaded to the job's secret store
  turso: path.join(SECRETS_DIR, "turso.json"), // optional, filled in by the user: { "url": "", "token": "" }
  worker: path.join(SECRETS_DIR, "worker.json"), // the deployed job's address
};

/**
 * The Firebase service-account key the user downloaded (check 3), or null.
 * Firebase names the file "<project>-firebase-adminsdk-<id>.json"; it is
 * found under that name or as firebase-service-account.json, so nothing has
 * to be renamed.
 */
function loadFirebaseKey() {
  if (!existsSync(SECRETS_DIR)) return null;
  const name = readdirSync(SECRETS_DIR).find((f) => f === "firebase-service-account.json" || /firebase-adminsdk.*\.json$/.test(f));
  if (!name) return null;
  const key = readJson(path.join(SECRETS_DIR, name), {});
  if (!key.project_id || !key.client_email || !key.private_key) {
    fail(`${name} is not a Firebase service-account key (project_id / client_email / private_key missing).`);
  }
  return key;
}

/** A fresh random key (hex), for the job's two doors. */
function randomKey() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * worker-setup — prepare what `wrangler deploy` needs, all inside .secrets/:
 * the working copy of the config and ONE file with the job's secrets. Prints
 * no secret. Safe to run again: the two random keys are kept, so a deployed
 * job's webhook address and status key stay valid.
 *
 * `--new-keys` replaces both random keys (after one went somewhere it should
 * not have). The job must then be deployed again and `worker-webhook` run
 * again, because the webhook address contains one of them.
 */
function workerSetup({ newKeys = false } = {}) {
  const config = loadConfig();
  const item = loadItem();
  const state = readJson(FILES.state, { cursor: null });
  const before = readJson(WORKER_FILES.secrets, {});
  const turso = readJson(WORKER_FILES.turso, null);

  if (!existsSync(WORKER_FILES.wranglerConfig)) {
    mkdirSync(SECRETS_DIR, { recursive: true });
    writeFileSync(WORKER_FILES.wranglerConfig, readFileSync(WORKER_FILES.template, "utf8"));
  }

  const secrets = {
    PLAID_CLIENT_ID: config.clientId,
    PLAID_SECRET: config.secret,
    PLAID_ACCESS_TOKEN: item.accessToken,
    // Where this PC's checks stand today, so the job's first run does not
    // wade through the 90 days of history the connector hands a new reader.
    INITIAL_CURSOR: before.INITIAL_CURSOR ?? state.cursor ?? "",
    STATUS_KEY: (!newKeys && before.STATUS_KEY) || randomKey(),
    HOOK_KEY: (!newKeys && before.HOOK_KEY) || randomKey(),
  };
  // The remembered address belonged to the old keys' webhook.
  if (newKeys) rmSync(WORKER_FILES.worker, { force: true });
  if (turso?.url && turso?.token) {
    // libsql:// is the same address as https:// to the HTTP client.
    secrets.TURSO_URL = turso.url;
    secrets.TURSO_TOKEN = turso.token;
  }
  const firebase = loadFirebaseKey();
  if (firebase) {
    // What the job needs to sign in to Google's push service, nothing more.
    secrets.FCM_PROJECT_ID = firebase.project_id;
    secrets.FCM_CLIENT_EMAIL = firebase.client_email;
    secrets.FCM_PRIVATE_KEY = firebase.private_key;
  }
  writeJson(WORKER_FILES.secrets, secrets);

  if (newKeys) console.log("\nBoth random keys were replaced. The old ones stop working at the next deploy.");
  console.log("\nReady in cloud/spike/.secrets/ (never committed):");
  console.log("  wrangler.jsonc        the job's config (wrangler adds your account's storage id to it)");
  console.log("  worker-secrets.json   the connector's keys, the read-only bank token, two random keys");
  console.log(
    secrets.TURSO_URL
      ? "  The cloud database's address and token are included: each run will also read it."
      : "  No turso.json found: the job will skip the database read (see cloud/spike/README.md)."
  );
  console.log(
    secrets.FCM_PROJECT_ID
      ? "  The Firebase key is included: the job can send notifications."
      : "  No Firebase key file found: the job cannot send notifications yet (check 3, see the README)."
  );
  console.log("\nNext, in this order:");
  console.log("  npx wrangler@4.172.0 login");
  console.log(
    "  npx wrangler@4.172.0 deploy -c cloud/spike/.secrets/wrangler.jsonc --secrets-file cloud/spike/.secrets/worker-secrets.json"
  );
  console.log("  node cloud/spike/bank-check.mjs worker-webhook <the https://…workers.dev address deploy printed>\n");
}

/** The deployed job's address and its status key, or stop. */
function loadWorker() {
  const worker = readJson(WORKER_FILES.worker, null);
  const secrets = readJson(WORKER_FILES.secrets, null);
  if (!worker?.url || !secrets?.STATUS_KEY) {
    fail("The cloud job is not set up yet. Run worker-setup, deploy, then worker-webhook <address>.");
  }
  return { url: worker.url, statusKey: secrets.STATUS_KEY };
}

/** Only a workers.dev address (or this PC, for the local test) ever gets the keys. */
function checkWorkerUrl(raw) {
  const howTo = "Copy the https://….workers.dev address from the output of `wrangler deploy`.";
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail(`That is not an address. ${howTo}`);
  }
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (!local && !(url.protocol === "https:" && url.hostname.endsWith(".workers.dev"))) {
    fail(`That is not a workers.dev address. ${howTo}`);
  }
  // An example address pasted as it stood in the instructions.
  if (/your-name|example|<|>|…/i.test(url.hostname)) {
    fail(`That is the example address, not yours. ${howTo}`);
  }
  return url.origin;
}

/**
 * Is the job at `origin` really OURS? Asked before any key is sent there and
 * before the connector is told to send webhooks there. The job signs a random
 * number with the status key (worker/index.ts → proofOf); only a job holding
 * the same key can give the right answer, and the key itself never travels.
 */
async function verifyWorker(origin, statusKey) {
  const nonce = randomKey();
  let proof = null;
  try {
    const response = await fetch(`${origin}/whoami?nonce=${nonce}`);
    if (response.ok) proof = (await response.json()).proof;
  } catch {
    /* unreachable or not JSON: not our job */
  }
  if (proof !== createHmac("sha256", statusKey).update(nonce).digest("hex")) {
    fail(
      `${origin}\ndid not prove it is your cloud job, so nothing was sent to it.\n` +
        "Check the address against the output of `wrangler deploy`, and that the job was deployed\n" +
        "after the last worker-setup (the two must hold the same keys)."
    );
  }
}

/**
 * worker-webhook <address> — remember where the job lives and tell the
 * connector to send this bank's webhooks there. The connector answers a
 * changed address with a WEBHOOK_UPDATE_ACKNOWLEDGED webhook straight away,
 * which is the first proof that the door works.
 */
async function workerWebhook(rawUrl) {
  const config = loadConfig();
  const item = loadItem();
  const secrets = readJson(WORKER_FILES.secrets, null);
  if (!secrets?.HOOK_KEY) fail("Run worker-setup first.");
  const origin = checkWorkerUrl(rawUrl ?? "");
  await verifyWorker(origin, secrets.STATUS_KEY);

  await plaid(config, "/item/webhook/update", {
    access_token: item.accessToken,
    webhook: `${origin}/hook/${secrets.HOOK_KEY}`,
  });
  writeJson(WORKER_FILES.worker, { url: origin, webhookSetAt: new Date().toISOString() });
  console.log("\nThe connector now sends this bank's webhooks to the cloud job.");
  console.log("Give it a minute, then: node cloud/spike/bank-check.mjs worker-report\n");
}

/** One log line of the job, in words. Counts and times only. */
function describeEntry(e) {
  const what =
    e.kind === "webhook"
      ? `webhook ${e.code ?? "?"}`
      : e.kind === "pair"
        ? "phone paired"
        : e.kind === "push"
          ? "test notification"
          : e.kind;
  const parts = [`${localTime(e.at)}  ${what.padEnd(36)}`];
  if (e.lastRead !== undefined) parts.push(`bank read ${e.lastRead ? localTime(e.lastRead).slice(5) : "?"}`);
  if (e.added !== undefined) {
    parts.push(`new ${e.added} (${e.pending} pending), changed ${e.modified}, removed ${e.removed}`);
  }
  if (e.posted) parts.push(`posted ${e.posted} (${e.amountChanged} amount changed)`);
  if (e.db) {
    parts.push(
      e.db.ok
        ? `db ok: ${e.db.statements} statements, ${e.db.ms} ms${e.db.heavy ? ", whole ledger" : ""}`
        : `db NOT read: ${e.db.reason}`
    );
  }
  if (e.push) parts.push(`notification ${e.push}`);
  if (e.ms !== undefined) parts.push(`${e.ms} ms`);
  if (e.error) parts.push(`ERROR ${e.error}`);
  return parts.join(" · ");
}

/** worker-run [--heavy] — make the job ask the connector right now. */
async function workerRun(heavy) {
  const { url, statusKey } = loadWorker();
  const response = await fetch(`${url}/run${heavy ? "?heavy=1" : ""}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${statusKey}` },
  });
  // A run that went over the free plan's limits answers with an error page,
  // not JSON — which is itself the finding (Cloudflare's error 1102).
  const text = await response.text();
  let entry;
  try {
    entry = JSON.parse(text);
  } catch {
    // Cloudflare's own error pages are not JSON. 1102 in the page = the run
    // went over the free plan's CPU limit, which is itself the finding.
    fail(
      `The job answered HTTP ${response.status} without a result` +
        (text.includes("1102") ? ": Cloudflare error 1102, the run went over the CPU limit." : ".")
    );
  }
  if (!response.ok) fail(`The job answered HTTP ${response.status}: ${entry.error ?? "?"}`);
  console.log(`\n${describeEntry(entry)}\n`);
}

/** One authorised POST to the job; its JSON answer, or stop with the job's own words. */
async function workerPost(pathname, body) {
  const { url, statusKey } = loadWorker();
  const response = await fetch(`${url}${pathname}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${statusKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) fail(`The job answered HTTP ${response.status}: ${json.error ?? "no reason given"}`);
  return json;
}

/**
 * worker-pair — ask the job for a 6-digit code. Typed into the phone app
 * (Settings → Bank notifications), it tells the job which phone to notify.
 * A code instead of a key: nobody types 64 characters on a phone, and the
 * code is worth nothing after ten minutes or one use.
 */
async function workerPair() {
  const { code, minutes } = await workerPost("/pair/start");
  console.log(`\nType this code in the phone app (Settings → Bank notifications):\n`);
  console.log(`    ${code.slice(0, 3)} ${code.slice(3)}\n`);
  console.log(`It works once, for ${minutes} minutes.\n`);
}

/** worker-push [text] — a test notification to the paired phone, right now. */
async function workerPush(text) {
  const entry = await workerPost("/push", text ? { text } : {});
  console.log(`\nNotification: ${entry.push}\n`);
  if (entry.push === "no phone") console.log("No phone is paired yet: run worker-pair and type the code in the phone app.\n");
  // The push service forgets a phone when the app is reinstalled or its data cleared.
  if (/UNREGISTERED/.test(entry.push ?? "")) {
    console.log("The push service no longer knows this phone (app reinstalled?). Pair it again: worker-pair.\n");
  }
}

/** worker-report — everything the job has logged: the freshness measurement. */
async function workerReport() {
  const { url, statusKey } = loadWorker();
  const response = await fetch(`${url}/status`, { headers: { Authorization: `Bearer ${statusKey}` } });
  if (!response.ok) fail(`The job answered HTTP ${response.status}.`);
  const { entries, jobSchemaVersion } = await response.json();
  if (!entries.length) {
    console.log("\nNothing logged yet.\n");
    return;
  }

  console.log(`\nCloud job log (${entries.length} lines, built for schema ${jobSchemaVersion}):\n`);
  for (const e of entries.slice(-40)) console.log(describeEntry(e));

  // The numbers the spike is after. Unlike the PC, the job is always awake,
  // so every visit the connector paid to the bank shows up here.
  const visitsByDay = new Map();
  for (const visit of new Set(entries.map((e) => e.lastRead).filter(Boolean))) {
    const [day, time] = localTime(visit).split(" ");
    visitsByDay.set(day, [...(visitsByDay.get(day) ?? []), time]);
  }
  const count = (test) => entries.filter(test).length;
  const total = (key) => entries.reduce((sum, e) => sum + (e[key] ?? 0), 0);
  console.log("\nTimes the connector read the bank (this PC's time):");
  for (const [day, times] of [...visitsByDay].sort()) {
    console.log(`  ${day}: ${times.length}× — ${times.sort().join(", ")}`);
  }
  const pings = entries.filter((e) => e.push);
  if (pings.length) {
    console.log(`\nNotifications: ${pings.filter((e) => e.push === "sent").length} of ${pings.length} sent`);
  }
  console.log(
    `\nWebhooks: ${count((e) => e.kind === "webhook")} ` +
      `(${count((e) => e.code === "SYNC_UPDATES_AVAILABLE")} "something changed") · ` +
      `hourly runs: ${count((e) => e.kind === "cron")} · runs with an error: ${count((e) => e.error)}`
  );
  console.log(
    `Transactions seen: ${total("added")} (${total("pending")} while pending) · ` +
      `pending → posted: ${total("posted")} (${total("amountChanged")} with a changed amount) · ` +
      `removed: ${total("removed")}`
  );
  const dbRuns = entries.filter((e) => e.db);
  if (dbRuns.length) {
    const ok = dbRuns.filter((e) => e.db.ok);
    const most = Math.max(...dbRuns.map((e) => e.db.statements));
    console.log(`Database reads: ${ok.length} of ${dbRuns.length} worked · most statements in one run: ${most} (limit 50 requests)`);
  }
  console.log("CPU time per run is not in this log: read it in the Cloudflare dashboard → the Worker → Logs.\n");
}

// ---------------------------------------------------------------------------

const [command, ...args] = process.argv.slice(2);
const commands = {
  connect,
  check: () => check({ show: args.includes("--show") }),
  watch: () => watch(args[0]),
  report,
  disconnect,
  "worker-setup": () => workerSetup({ newKeys: args.includes("--new-keys") }),
  "worker-webhook": () => workerWebhook(args[0]),
  "worker-run": () => workerRun(args.includes("--heavy")),
  "worker-report": workerReport,
  "worker-pair": workerPair,
  // Everything after the command is the text, so it needs no quotes.
  "worker-push": () => workerPush(args.join(" ").trim()),
};

try {
  if (!commands[command]) {
    fail(
      "Usage: node cloud/spike/bank-check.mjs <connect | check [--show] | watch [minutes] | report | disconnect |\n" +
        "         worker-setup [--new-keys] | worker-webhook <address> | worker-run [--heavy] | worker-report |\n" +
        "         worker-pair | worker-push [text]>"
    );
  }
  await commands[command]();
} catch (e) {
  // No process.exit() here on purpose — see fail().
  console.error(`\n${e.message}\n`);
  process.exitCode = 1;
}
