/**
 * Bank import spike, check 2 of 3 (plans/bank-import.md → "Order of work"):
 * the cloud job. A Cloudflare Worker on the FREE plan.
 *
 * Questions it answers:
 *  1. Does the connector's webhook reach a free cloud function, and how often
 *     does it fire for the user's bank? (Every arrival is logged, so this is
 *     also the real "how fresh" measurement — the PC is off most of the day.)
 *  2. Can that function ask the connector what changed and read the user's
 *     cloud database through the app's own data layer (`DataStore`) inside
 *     the free plan's limits: 10 ms of CPU and 50 outgoing requests per run?
 *
 * Throwaway code. It WRITES NOTHING to the database (a read-only token is
 * enough) and imports nothing: it only counts.
 *
 *   POST /hook/<HOOK_KEY>   the connector's webhook (the key in the path keeps strangers out)
 *   POST /run               ask now (Authorization: Bearer <STATUS_KEY>); ?heavy=1 also reads the whole ledger
 *   GET  /status            the log (same key) — counts and times only
 *   GET  /whoami?nonce=…    proves this is the user's job WITHOUT a key being sent (see proofOf)
 *
 * Check 3 of 3, the ping (only when the Firebase secrets are set):
 *   POST /pair/start        (key) → a 6-digit code, valid 10 minutes, to type into the phone app
 *   POST /pair              the phone trades that code for "send my notifications here" (its push address)
 *   POST /push              (key) send a test notification now
 *   …and every run that finds new transactions sends "N new at your bank".
 *   The notification's text is COUNTS ONLY: it travels through Google's push
 *   service, and what may go that way is still an open question of the plan.
 *   cron, hourly            the net for a webhook that never arrived
 *
 * PRIVACY: the log holds counts, times and the connector's status codes —
 * never a merchant, an amount, an account or a key. The one private thing in
 * storage is the amount of each still-pending transaction (to notice a tip
 * changing it), kept in the user's own Workers KV and never returned.
 *
 * CPU time cannot be measured from inside a Worker (its clock only moves
 * while waiting on the network). Read it from Workers Logs in the dashboard
 * (`$workers.cpuTimeMs`, `$workers.outcome`) or from `wrangler tail`.
 */
import { DataStore, SCHEMA_VERSION, resolveModel } from "../../../shared/data";
import type { Row, SqlConnection, SqlValue } from "../../../shared/data";
// The phone's connection code is reused as it is: the same "look, never
// change the structure" rules the plan asks of the cloud job.
import { inspectDatabase, refuseStructureChanges } from "../../../phone/src/data/connection";
import { openTurso } from "../../../phone/src/data/turso-executor";

// ── The few Workers types this file uses (no extra package for a spike) ─────

interface KvList {
  keys: { name: string; metadata?: unknown }[];
  list_complete: boolean;
  cursor?: string;
}
interface Kv {
  get(key: string, type: "json"): Promise<unknown>;
  put(key: string, value: string, options?: { metadata?: unknown; expirationTtl?: number }): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<KvList>;
}
interface Env {
  SPIKE: Kv;
  PLAID_BASE_URL?: string;
  PLAID_CLIENT_ID: string;
  PLAID_SECRET: string;
  PLAID_ACCESS_TOKEN: string;
  /** The PC's cursor at set-up time, so the first run steps over the 90 days of history. */
  INITIAL_CURSOR?: string;
  STATUS_KEY: string;
  HOOK_KEY: string;
  /** Optional: with these the run also reads the cloud database. */
  TURSO_URL?: string;
  TURSO_TOKEN?: string;
  /** Optional: with these three (from the Firebase service-account key) the job can push. */
  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
  /** Local test only (loopback): stand-ins for Google's two addresses. */
  FCM_BASE_URL?: string;
  GOOGLE_TOKEN_URL?: string;
}

// ── What is stored ──────────────────────────────────────────────────────────

/** KV key "state": where the connector's change feed was left. */
interface State {
  cursor: string | null;
  /** transaction id → amount, for the pending ones not yet posted. */
  pending: Record<string, number>;
}

/** One log line. Stored as the METADATA of its own KV key, so `/status` is a
 *  single list call with no reads; metadata is capped at 1024 bytes, hence
 *  the short field names. */
interface Entry {
  at: string;
  kind: "webhook" | "cron" | "manual" | "push" | "pair";
  /** "sent", "no phone" (nothing paired yet) or the push service's error. */
  push?: string;
  /** Webhook only: the connector's type and code, e.g. TRANSACTIONS / SYNC_UPDATES_AVAILABLE. */
  type?: string;
  code?: string;
  /** When the connector itself last read the bank (ISO). */
  lastRead?: string | null;
  added?: number;
  pending?: number;
  modified?: number;
  removed?: number;
  /** Posted versions of a pending one seen earlier, and how many changed amount. */
  posted?: number;
  amountChanged?: number;
  /** Requests made to the connector, and the time spent waiting on them. */
  plaidCalls?: number;
  plaidMs?: number;
  db?: DbResult;
  /** Whole run, wall clock. */
  ms?: number;
  error?: string;
}

interface DbResult {
  ok: boolean;
  /** Why nothing was read: "empty", "mismatch" (schema versions differ) or an error. */
  reason?: string;
  /** Schema version found / the version this job was built for. */
  database?: number;
  job: number;
  /** SQL statements sent = outgoing requests to the database (the free plan allows 50 per run in total). */
  statements: number;
  ms: number;
  accounts?: number;
  payees?: number;
  transactions?: number;
  heavy?: boolean;
}

const LOG_TTL_SECONDS = 60 * 24 * 60 * 60; // the log cleans itself up after 60 days

// ── The connector ───────────────────────────────────────────────────────────

/** Keys are only ever sent to the connector itself (or to this PC in a local test). */
function plaidBaseUrl(env: Env): string {
  const url = (env.PLAID_BASE_URL ?? "https://production.plaid.com").replace(/\/$/, "");
  const host = new URL(url).hostname;
  const local = host === "127.0.0.1" || host === "localhost";
  if (!local && url !== "https://production.plaid.com" && url !== "https://sandbox.plaid.com") {
    throw new Error("PLAID_BASE_URL is not the connector's address");
  }
  return url;
}

class PlaidError extends Error {}

async function plaid(env: Env, endpoint: string, body: Record<string, unknown>): Promise<any> {
  const response = await fetch(`${plaidBaseUrl(env)}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body }),
  });
  const json: any = await response.json().catch(() => ({}));
  if (!response.ok || json.error_code) {
    // The connector's own code (ITEM_LOGIN_REQUIRED, RATE_LIMIT_EXCEEDED, …): safe to log.
    throw new PlaidError(`${endpoint}: ${json.error_code ?? `HTTP ${response.status}`}`);
  }
  return json;
}

/** Ask the connector what changed since the stored cursor. Counts only. */
async function readChanges(env: Env, state: State, entry: Entry): Promise<void> {
  const started = Date.now();
  let calls = 0;
  let added = 0;
  let pending = 0;
  let modified = 0;
  let removed = 0;
  let posted = 0;
  let amountChanged = 0;

  // A page holds up to 500 changes. Ten pages is far more than a few hours of
  // one household's purchases, and keeps a runaway loop off the request limit.
  for (let page = 0; page < 10; page++) {
    const body: Record<string, unknown> = { access_token: env.PLAID_ACCESS_TOKEN, count: 500 };
    if (state.cursor) body.cursor = state.cursor;
    const result = await plaid(env, "/transactions/sync", body);
    calls += 1;

    for (const t of result.added ?? []) {
      added += 1;
      // The connector's rule: a pending transaction that posts is REMOVED and
      // ADDED again under a new id that points back at the pending one.
      const before = t.pending_transaction_id ? state.pending[t.pending_transaction_id] : undefined;
      if (before !== undefined) {
        posted += 1;
        if (before !== t.amount) amountChanged += 1;
        delete state.pending[t.pending_transaction_id];
      }
      if (t.pending) {
        pending += 1;
        state.pending[t.transaction_id] = t.amount;
      }
    }
    for (const t of result.modified ?? []) {
      modified += 1;
      if (t.pending) state.pending[t.transaction_id] = t.amount;
    }
    // A removed pending one stays in `state.pending`: its posted version may
    // arrive in a LATER run (the removal and the re-add are not promised to
    // come in the same answer) and still has to find it.
    removed += (result.removed ?? []).length;
    state.cursor = result.next_cursor;
    if (!result.has_more) break;
  }

  // When did the connector itself last look at the bank?
  const item = await plaid(env, "/item/get", { access_token: env.PLAID_ACCESS_TOKEN });
  calls += 1;

  Object.assign(entry, {
    lastRead: item.status?.transactions?.last_successful_update ?? null,
    added,
    pending,
    modified,
    removed,
    posted,
    amountChanged,
    plaidCalls: calls,
    plaidMs: Date.now() - started,
  });
}

// ── The cloud database, through the app's own data layer ────────────────────

function model(name: string) {
  const found = resolveModel(name);
  if (!found) throw new Error(`no model ${name}`);
  return found;
}

/**
 * Open the user's Turso database the way the phone does and read a little.
 * `heavy` reads EVERY transaction through `DataStore.list` — the worst case
 * for the 10 ms CPU limit; the real job would look rows up by bank id.
 */
async function readDatabase(env: Env, heavy: boolean): Promise<DbResult> {
  const started = Date.now();
  let statements = 0;
  const bare = openTurso(env.TURSO_URL!, env.TURSO_TOKEN!);
  // Count every statement: each one is an outgoing request.
  const counted: SqlConnection = {
    exec(sql: string, params?: SqlValue[]): Promise<Row[]> {
      statements += 1;
      return bare.exec(sql, params);
    },
    close: () => bare.close(),
  };
  const done = (rest: Partial<DbResult> & { ok: boolean }): DbResult => ({
    job: SCHEMA_VERSION,
    statements,
    ms: Date.now() - started,
    ...rest,
  });

  try {
    // The phone's rule, and the plan's: look at the version on the BARE
    // connection first. A `DataStore` on a database of another version would
    // try to create or migrate it on first use.
    const facts = await inspectDatabase(counted);
    if (facts.kind === "empty") return done({ ok: false, reason: "empty" });
    if (facts.kind === "mismatch") return done({ ok: false, reason: "mismatch", database: facts.database });

    const store = new DataStore(refuseStructureChanges(counted));
    const accounts = await store.count(model("Account"));
    const payees = (await store.list(model("Payee"))).items.length;
    const transactions = heavy
      ? (await store.list(model("AccountTransaction"))).items.length
      : await store.count(model("AccountTransaction"));
    return done({ ok: true, database: SCHEMA_VERSION, accounts, payees, transactions, heavy });
  } catch (e) {
    return done({ ok: false, reason: shortError(e) });
  } finally {
    await bare.close().catch(() => undefined);
  }
}

// ── The ping: Firebase Cloud Messaging, with nothing but fetch + WebCrypto ──

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_BASE_URL = "https://fcm.googleapis.com";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

const pushConfigured = (env: Env) => !!(env.FCM_PROJECT_ID && env.FCM_CLIENT_EMAIL && env.FCM_PRIVATE_KEY);

/** Google's address, or a stand-in on THIS machine for the local test — never anything else. */
function googleUrl(override: string | undefined, real: string): string {
  if (!override) return real;
  const host = new URL(override).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error("not Google's address");
  return override.replace(/\/$/, "");
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const base64urlText = (text: string) => base64url(new TextEncoder().encode(text));

/**
 * An access token for the push service. Google wants a JWT signed with the
 * service account's RSA key (RS256), traded at its token address for a token
 * that lasts an hour. That token is kept in KV, so the signing — the one
 * CPU-heavy step here — happens once an hour at most, not on every push.
 */
async function pushAccessToken(env: Env): Promise<string> {
  const cached = (await env.SPIKE.get("fcm-token", "json")) as { token: string; expires: number } | null;
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;

  // The key arrives as PEM text; a secrets file may carry its line breaks as "\n".
  const pem = env.FCM_PRIVATE_KEY!.replace(/\\n/g, "\n");
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);

  const now = Math.floor(Date.now() / 1000);
  const unsigned =
    base64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" })) +
    "." +
    // `aud` is always Google's real token address, also in the local test.
    base64urlText(JSON.stringify({ iss: env.FCM_CLIENT_EMAIL, scope: FCM_SCOPE, aud: GOOGLE_TOKEN_URL, iat: now, exp: now + 3600 }));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const jwt = unsigned + "." + base64url(new Uint8Array(signature));

  const response = await fetch(googleUrl(env.GOOGLE_TOKEN_URL, GOOGLE_TOKEN_URL), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw new Error(`push sign-in: ${codeOf(String(body.error ?? "").toUpperCase()) ?? `HTTP ${response.status}`}`);
  const expires = Date.now() + (Number(body.expires_in) || 3600) * 1000;
  await env.SPIKE.put("fcm-token", JSON.stringify({ token: body.access_token, expires }));
  return body.access_token;
}

/**
 * Send one notification to the paired phone. Returns what goes into the log:
 * "sent", "no phone", or the push service's own error code. Never throws —
 * a failed ping must not fail the run that found the transactions.
 */
async function sendPush(env: Env, title: string, text: string): Promise<string> {
  try {
    if (!pushConfigured(env)) return "not set up";
    const device = (await env.SPIKE.get("device", "json")) as { token: string } | null;
    if (!device?.token) return "no phone";
    const accessToken = await pushAccessToken(env);
    const response = await fetch(`${googleUrl(env.FCM_BASE_URL, FCM_BASE_URL)}/v1/projects/${env.FCM_PROJECT_ID}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token: device.token,
          // A "notification" message: Android itself shows it, app open or not.
          notification: { title, body: text },
          // High priority = delivered now even while the phone dozes.
          android: { priority: "high" },
        },
      }),
    });
    if (response.ok) return "sent";
    const body: any = await response.json().catch(() => ({}));
    // e.g. UNREGISTERED: the app was uninstalled or its push address changed.
    const code = codeOf(body.error?.details?.[0]?.errorCode) ?? codeOf(body.error?.status) ?? `HTTP ${response.status}`;
    return `failed: ${code}`;
  } catch (e) {
    return `failed: ${shortError(e)}`;
  }
}

// ── Pairing the phone ───────────────────────────────────────────────────────

interface Pairing {
  code: string;
  expires: number;
  /** Wrong codes typed so far; a few and the code is dead (no guessing a 6-digit number). */
  wrong: number;
}
const PAIR_MINUTES = 10;
const PAIR_MAX_WRONG = 5;

/** Any origin may call /pair: the page inside the phone app is one (https://localhost). The code is the lock. */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

async function startPairing(env: Env): Promise<string> {
  const number = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const code = String(number).padStart(6, "0");
  const pairing: Pairing = { code, expires: Date.now() + PAIR_MINUTES * 60_000, wrong: 0 };
  await env.SPIKE.put("pair", JSON.stringify(pairing), { expirationTtl: PAIR_MINUTES * 60 });
  return code;
}

/** The phone's half: a right code stores its push address. Returns an HTTP status + a reason word. */
async function finishPairing(env: Env, body: any): Promise<{ status: number; reason: string }> {
  const code = typeof body?.code === "string" ? body.code.replace(/\D/g, "") : "";
  const token = typeof body?.token === "string" ? body.token : "";
  // A push address is a long string without spaces; anything else is not one.
  if (!/^\d{6}$/.test(code) || !/^[\w:.\-]{20,4096}$/.test(token)) return { status: 400, reason: "bad request" };

  const pairing = (await env.SPIKE.get("pair", "json")) as Pairing | null;
  if (!pairing || pairing.expires < Date.now() || pairing.wrong >= PAIR_MAX_WRONG) return { status: 410, reason: "no code waiting" };
  if (!sameSecret(code, pairing.code)) {
    pairing.wrong += 1;
    await env.SPIKE.put("pair", JSON.stringify(pairing), { expirationTtl: PAIR_MINUTES * 60 });
    return { status: 403, reason: "wrong code" };
  }
  // One use: the code dies with its first success.
  await env.SPIKE.put("pair", JSON.stringify({ ...pairing, expires: 0 }), { expirationTtl: 60 });
  await env.SPIKE.put("device", JSON.stringify({ token, pairedAt: new Date().toISOString() }));
  return { status: 200, reason: "paired" };
}

// ── One run ─────────────────────────────────────────────────────────────────

/** A message that is safe and small enough for the log. */
function shortError(e: unknown): string {
  if (e instanceof PlaidError) return e.message;
  // Other errors may quote a URL; keep the kind of error, drop the detail.
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return text.replace(/https?:\/\/\S+/g, "<url>").slice(0, 120);
}

async function writeLog(env: Env, entry: Entry): Promise<void> {
  // Its own key per line: two runs at the same moment (the connector often
  // sends two webhooks for one change) cannot overwrite each other's line.
  const key = `log:${entry.at}:${Math.random().toString(36).slice(2, 6)}`;
  await env.SPIKE.put(key, "", { metadata: entry, expirationTtl: LOG_TTL_SECONDS });
}

/**
 * Ask the connector, read the database, log. Two overlapping runs would both
 * start from the same cursor and count the same changes twice — accepted in
 * a spike; the real job keeps its cursor in the database, inside the same
 * transaction as the rows.
 */
async function run(env: Env, entry: Entry, options: { heavy?: boolean } = {}): Promise<Entry> {
  const started = Date.now();
  try {
    const stored = (await env.SPIKE.get("state", "json")) as State | null;
    const state: State = stored ?? { cursor: env.INITIAL_CURSOR || null, pending: {} };
    await readChanges(env, state, entry);
    await env.SPIKE.put("state", JSON.stringify(state));
    if (env.TURSO_URL && env.TURSO_TOKEN) entry.db = await readDatabase(env, options.heavy === true);
    // The ping. Counts only — see the header.
    if (pushConfigured(env) && (entry.added ?? 0) > 0) {
      const n = entry.added!;
      const text = `${n} new transaction${n === 1 ? "" : "s"} at your bank${entry.pending ? ` (${entry.pending} pending)` : ""}`;
      entry.push = await sendPush(env, "Finances OS", text);
    }
  } catch (e) {
    entry.error = shortError(e);
  }
  entry.ms = Date.now() - started;
  await writeLog(env, entry);
  return entry;
}

// ── HTTP ────────────────────────────────────────────────────────────────────

/** Compare two secrets without stopping at the first different character. */
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * HMAC-SHA256(STATUS_KEY, nonce) as hex. The PC sends a random nonce and
 * checks the answer against its own copy of the key, so it can tell that an
 * address really is this job BEFORE it sends that address a key or hands it
 * to the connector. (Added after a placeholder address was used by mistake:
 * the keys went to a stranger's host.) Signing a caller's nonce gives nothing
 * away: the doors compare the key itself, never a signature.
 */
async function proofOf(key: string, nonce: string): Promise<string> {
  const encoder = new TextEncoder();
  const hmacKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = await crypto.subtle.sign("HMAC", hmacKey, encoder.encode(nonce));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function authorized(request: Request, env: Env): boolean {
  const header = request.headers.get("Authorization") ?? "";
  return sameSecret(header.replace(/^Bearer\s+/i, ""), env.STATUS_KEY);
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

/** Only the connector's own UPPER_CASE codes are kept from a webhook's body. */
const codeOf = (value: unknown) => (typeof value === "string" && /^[A-Z0-9_]{1,60}$/.test(value) ? value : undefined);

async function allEntries(env: Env): Promise<Entry[]> {
  const entries: Entry[] = [];
  let cursor: string | undefined;
  // 1000 keys per page; a few pages cover weeks of hourly runs.
  for (let page = 0; page < 5; page++) {
    const listed = await env.SPIKE.list({ prefix: "log:", cursor });
    for (const key of listed.keys) if (key.metadata) entries.push(key.metadata as Entry);
    if (listed.list_complete || !listed.cursor) break;
    cursor = listed.cursor;
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const at = new Date().toISOString();

    // The connector's webhook. Its body is NOT trusted for anything: it only
    // means "something changed — go and ask". The codes are logged.
    if (request.method === "POST" && url.pathname.startsWith("/hook/")) {
      if (!sameSecret(url.pathname.slice("/hook/".length), env.HOOK_KEY)) return json({ error: "not found" }, 404);
      const body: any = await request.json().catch(() => ({}));
      const entry: Entry = { at, kind: "webhook", type: codeOf(body.webhook_type), code: codeOf(body.webhook_code) };
      // An item error names its reason (ITEM_LOGIN_REQUIRED = log in at the bank again).
      const itemError = codeOf(body.error?.error_code);
      if (itemError) entry.error = itemError;
      // One webhook per change is enough to act on; the others are only logged.
      if (entry.code === "SYNC_UPDATES_AVAILABLE") await run(env, entry);
      else await writeLog(env, entry);
      return json({ ok: true });
    }

    if (url.pathname === "/whoami" && request.method === "GET") {
      const nonce = url.searchParams.get("nonce") ?? "";
      if (!/^[0-9a-f]{32,64}$/.test(nonce)) return json({ error: "bad nonce" }, 400);
      return json({ proof: await proofOf(env.STATUS_KEY, nonce) });
    }

    // ── Check 3: pairing + a test ping ──
    if (url.pathname === "/pair" && request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/pair" && request.method === "POST") {
      const result = await finishPairing(env, await request.json().catch(() => null));
      if (result.status === 200) await writeLog(env, { at, kind: "pair" });
      return new Response(JSON.stringify({ ok: result.status === 200, reason: result.reason }), {
        status: result.status,
        headers: { "Content-Type": "application/json", ...CORS },
      });
    }
    if (url.pathname === "/pair/start" && request.method === "POST") {
      if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
      if (!pushConfigured(env)) return json({ error: "The Firebase secrets are not set on this job." }, 409);
      return json({ code: await startPairing(env), minutes: PAIR_MINUTES });
    }
    if (url.pathname === "/push" && request.method === "POST") {
      if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
      const body: any = await request.json().catch(() => ({}));
      const text = typeof body.text === "string" && body.text.trim() ? body.text.trim().slice(0, 200) : "Test from your cloud job";
      const entry: Entry = { at, kind: "push", push: await sendPush(env, "Finances OS", text) };
      await writeLog(env, entry);
      return json(entry);
    }

    if (url.pathname === "/run" && request.method === "POST") {
      if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
      return json(await run(env, { at, kind: "manual" }, { heavy: url.searchParams.get("heavy") === "1" }));
    }

    if (url.pathname === "/status" && request.method === "GET") {
      if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
      return json({ now: at, jobSchemaVersion: SCHEMA_VERSION, entries: await allEntries(env) });
    }

    return json({ error: "not found" }, 404);
  },

  /** The hourly net: the same run as a webhook's, with nothing to trust. */
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    await run(env, { at: new Date().toISOString(), kind: "cron" });
  },
};
