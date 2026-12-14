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
 *   cron, every 10 minutes  the net for a webhook that never arrived (hourly at first, 30 minutes for a day)
 *
 * Asking for a read (Dec 9 2026; only when REFRESH_HOURS + REFRESH_TZ are set):
 *   in those hours every scheduled run first asks the connector to read the bank
 *   now; what the read finds comes back through the webhook. `/run?ask=1`
 *   does the same by hand.
 *
 * PRIVACY: the log holds counts, times and the connector's status codes —
 * never a merchant, an amount, an account or a key. Since Dec 12 2026 the
 * NOTIFICATION does name the purchase (merchant and amount; user: "Yes, add
 * it" — with counts only nobody could tell what a ping was for): that text
 * goes to the push service and the phone, is never logged and never stored.
 * The one private thing in
 * storage is, for each pending transaction not yet seen posted, its amount
 * and the connector's own id of its account (to recognise the posted version
 * and to notice a tip changing it), kept in the user's own Workers KV and
 * never returned.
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
  /**
   * Optional: the hours of the day (0–23, comma-separated, e.g. "6,9,12,15,18,21")
   * in which every scheduled run first ASKS the connector to read the bank, and the
   * time zone those hours are meant in (e.g. the PC's own, written by
   * `worker-setup`). Unset or "off" = the job never asks. See askForRead().
   */
  REFRESH_HOURS?: string;
  REFRESH_TZ?: string;
  /**
   * "on" = testing (user, Dec 12 2026): every line of a notification says
   * whether the purchase is Pending or Posted, and a posting the user has
   * already been told of is announced too, so both stages can be watched.
   * Anything else = the final behaviour: no such words, and one
   * notification per purchase. Written by `worker-setup`.
   */
  PING_STAGES?: string;
  /**
   * Dollars. A checking account whose balance is at or under this is
   * announced once ("Low balance"), and again at or under zero. "off" or
   * unset = no balance alerts. Written by `worker-setup` (the number is
   * the user's own and stays out of the code).
   */
  LOW_BALANCE?: string;
}

/** One thing a run has to say. Never logged, never stored — it only becomes the notification's text. */
interface Note {
  /** pending / posted: first seen, in that state. known: the posted version of one already
   *  announced, same amount. changed: the same, at a different amount. low / zero / over: an
   *  account's balance crossed the user's limit, reached nothing, or went below it. */
  kind: "pending" | "posted" | "known" | "changed" | "low" | "zero" | "over";
  name: string;
  amount: number;
  /** A transaction that is more than a purchase (user, Dec 13 2026: the alerts the bank's own app sent). */
  tag?: Tag;
  /** changed only: the amount it had while pending. */
  before?: number;
}

// ── What is stored ──────────────────────────────────────────────────────────

type Tag = "deposit" | "fee" | "overdraft" | "returned";

/** KV key "state": where the connector's change feed was left. */
interface State {
  cursor: string | null;
  /** Account id → the balance alert already sent for it ("low", "zero" or "over"),
   *  so the same state is said once and not at every check. Gone again once the balance is back above the limit. */
  low?: Record<string, "low" | "zero" | "over">;
  /** transaction id → what is remembered of a pending one whose posted version
   *  has not been recognised yet. (A bare number is the amount alone: the
   *  shape this map had before Dec 10 2026.) */
  pending: Record<string, number | PendingSeen>;
}

/** A pending transaction the job has seen. Just enough to recognise its posted version. */
interface PendingSeen {
  /** Amount. */
  a: number;
  /** The connector's own id of the account, so the same amount in two accounts is not mixed up. */
  acc?: string;
  /** First seen (ms), to forget it one day. */
  at?: number;
  /** When the connector took it away (ms). From then on its posted version is expected. */
  gone?: number;
}

const seenOf = (value: number | PendingSeen): PendingSeen => (typeof value === "number" ? { a: value } : value);
const DAY_MS = 24 * 60 * 60 * 1000;
/** A removed pending one whose posted version never came (a released hold) is forgotten after this long… */
const FORGET_GONE_MS = 14 * DAY_MS;
/** …and one the connector never removed, after this long. An entry is only
 *  ever found by its id, so an old one does no harm; this just keeps the
 *  map from growing for ever. */
const FORGET_PENDING_MS = 45 * DAY_MS;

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
  // The next five say WHY the time above may stand still (added Dec 9 2026,
  // after a day in which it never moved while the bank had new transactions:
  // "did not try" and "tried and was refused" looked the same in this log).
  /** When the connector last TRIED to read the bank and failed (ISO). */
  lastFail?: string | null;
  /** The connection's own error, e.g. ITEM_LOGIN_REQUIRED (log in at the bank again). */
  itemErr?: string;
  /** "background", or "user_present_required": the bank only lets the connector in while the user is there. */
  upd?: string;
  /** The last webhook the connector SAYS it sent for this connection, and when —
   *  to compare with what actually arrived at the door. */
  hookAt?: string | null;
  hookCode?: string;
  /** This run asked the connector to read the bank: "accepted", or the connector's refusal code. */
  ask?: string;
  added?: number;
  pending?: number;
  modified?: number;
  removed?: number;
  /** Posted versions of a pending one seen earlier, and how many changed amount. */
  posted?: number;
  amountChanged?: number;
  /** Of `posted`: recognised by account + amount, because the connector did not say which pending one it replaces. */
  byAmt?: number;
  /** Why a posted one was or was not recognised (added Dec 11 2026): how many
   *  posted additions carried a pointer at all, and how many of the removed
   *  ids were pending ones this job knew. Shown as "pointers 1 of 2". */
  ptrs?: number;
  postedAdds?: number;
  rmKnown?: number;
  /** Pending ones still remembered after the run. */
  mem?: number;
  /** Accounts whose balance this run could read, balance alerts it raised, and
   *  transactions it gave a tag (deposit, fee, returned item). Counts only. */
  bal?: number;
  balAlerts?: number;
  tagged?: number;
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
async function readChanges(env: Env, state: State, entry: Entry): Promise<Note[]> {
  const notes: Note[] = [];
  /** The accounts as the connector last described them in this run, by id. */
  const accounts = new Map<string, any>();
  const started = Date.now();
  let calls = 0;
  let added = 0;
  let pending = 0;
  let modified = 0;
  let removed = 0;
  let posted = 0;
  let amountChanged = 0;
  let ptrs = 0;
  let postedAdds = 0;
  let rmKnown = 0;
  /** Pending ids the pointer linked in this run: their removal is a known one too. */
  const linkedIds = new Set<string>();
  const now = Date.now();

  // Housekeeping first: forget the stale ones.
  for (const [id, value] of Object.entries(state.pending)) {
    const seen = seenOf(value);
    // Nothing is ever dropped for looking old-fashioned. For one day
    // (Dec 11 2026) entries without an account id were: they were taken for
    // leftovers and were in fact purchases still pending, so their posted
    // versions could no longer be recognised and were announced again.
    if (seen.at === undefined) state.pending[id] = { ...seen, at: now };
    else if ((seen.gone !== undefined && now - seen.gone > FORGET_GONE_MS) || now - seen.at > FORGET_PENDING_MS) delete state.pending[id];
  }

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
      if (!t.pending) {
        postedAdds += 1;
        if (t.pending_transaction_id) ptrs += 1;
      }
      if (before !== undefined) {
        posted += 1;
        const was = seenOf(before).a;
        if (was !== t.amount) amountChanged += 1;
        notes.push(
          was !== t.amount
            ? { kind: "changed", name: nameOf(t), amount: t.amount, before: was, tag: tagOf(t) }
            : { kind: "known", name: nameOf(t), amount: t.amount, tag: tagOf(t) }
        );
        delete state.pending[t.pending_transaction_id];
        linkedIds.add(t.pending_transaction_id);
      } else {
        notes.push({ kind: t.pending ? "pending" : "posted", name: nameOf(t), amount: t.amount, tag: tagOf(t) });
      }
      if (t.pending) {
        pending += 1;
        state.pending[t.transaction_id] = { a: t.amount, acc: t.account_id, at: now };
      }
    }
    for (const t of result.modified ?? []) {
      modified += 1;
      if (t.pending) {
        const old = state.pending[t.transaction_id];
        state.pending[t.transaction_id] = { ...(old === undefined ? { at: now } : seenOf(old)), a: t.amount, acc: t.account_id };
      }
    }
    // A removed pending one stays in `state.pending`, marked as gone: its
    // posted version may arrive in a LATER run (the removal and the re-add
    // are not promised to come in the same answer) and still has to find it.
    for (const r of result.removed ?? []) {
      removed += 1;
      const old = state.pending[r.transaction_id];
      if (linkedIds.has(r.transaction_id)) rmKnown += 1;
      if (old !== undefined) {
        rmKnown += 1;
        state.pending[r.transaction_id] = { ...seenOf(old), gone: now };
      }
    }
    // The answer also describes the accounts its transactions belong to, balance included.
    for (const account of result.accounts ?? []) {
      if (typeof account?.account_id === "string") accounts.set(account.account_id, account);
    }
    state.cursor = result.next_cursor;
    if (!result.has_more) break;
  }

  const balance = checkBalances(env, state, [...accounts.values()], notes);
  if (accounts.size) Object.assign(entry, { bal: balance.read, balAlerts: balance.alerts || undefined });
  const tagged = notes.filter((note) => note.tag).length;
  if (tagged) entry.tagged = tagged;

  // A posted transaction is recognised by the connector's pointer and by
  // nothing else. Between Dec 10 and 12 2026 this job also guessed by
  // amount, then by amount and day, and for half a day by "whatever pending
  // one is left" — each time to explain a notification that looked like a
  // repeat. The bank's own page, read line by line with the user on Dec 12,
  // showed the connector had been right every time:
  //   · purchases at this bank post about two days after they are made, so
  //     "last night's posting" is never "yesterday's pending one";
  //   · the first nights' unknown pointers named purchases that were
  //     already pending BEFORE this job began to watch;
  //   · the later ones named entries this job itself had thrown away.
  // Guessing by amount did harm instead: with the same small purchase every
  // day it used up the entry of a different day. So: no pointer to an id in
  // memory → the transaction is new. That is wrong only for what was pending
  // before the job started, once.
  Object.assign(entry, { added, pending, modified, removed, posted, amountChanged });
  // Only when something posted or was removed: the quiet runs stay short.
  if (postedAdds || removed) Object.assign(entry, { ptrs, postedAdds, rmKnown });
  if (added || removed) entry.mem = Object.keys(state.pending).length;
  await readConnection(env, entry);
  entry.plaidCalls = (entry.plaidCalls ?? 0) + calls;
  entry.plaidMs = (entry.plaidMs ?? 0) + (Date.now() - started);
  return notes;
}

/**
 * Is this transaction one of the things the user wants told apart (Dec 13
 * 2026)? The connector's own category decides, as far as it goes; a returned
 * item has no category of its own, so the bank's line is read for it.
 * Checked on the real connection: every transaction carries a category and
 * deposits are told apart from transfers in. A bank fee and a returned item
 * had not occurred there yet — those two rest on the connector's documented
 * categories and on wording banks commonly use, not on a real example.
 */
function tagOf(t: any): Tag | undefined {
  const primary = typeof t?.personal_finance_category?.primary === "string" ? t.personal_finance_category.primary : "";
  const detailed = typeof t?.personal_finance_category?.detailed === "string" ? t.personal_finance_category.detailed : "";
  const line = `${typeof t?.name === "string" ? t.name : ""} ${typeof t?.original_description === "string" ? t.original_description : ""}`;
  if (/\bRETURN(ED)?\b.*\b(ITEM|CHECK|DEPOSIT)\b|\b(ITEM|CHECK|DEPOSIT)\b.*\bRETURN(ED)?\b|\bCHARGEBACK\b/i.test(line)) return "returned";
  if (detailed === "BANK_FEES_OVERDRAFT_FEES" || /\bOVERDRAFT\b/i.test(line)) return "overdraft";
  if (primary === "BANK_FEES") return "fee";
  if (t?.amount < 0 && primary === "INCOME") return "deposit";
  return undefined;
}

/**
 * Balance alerts: a checking account at or under the user's limit, at
 * nothing, or below it. Said once per crossing — `state.low` remembers what
 * was said, and forgets it when the balance is back above the limit. A
 * recovery is never announced, and neither is "still low".
 *
 * The balance is the one that came with this read's transactions ("available"
 * when the bank gives it: that counts pending purchases; else "current"), so
 * it is as fresh as the read — and an account with no new transactions is not
 * in the answer at all, which is fine: its balance has not moved.
 */
function checkBalances(env: Env, state: State, accounts: any[], notes: Note[]): { read: number; alerts: number } {
  const limit = Number(env.LOW_BALANCE);
  let read = 0;
  let alerts = 0;
  if (!env.LOW_BALANCE || env.LOW_BALANCE === "off" || !Number.isFinite(limit) || limit < 0) return { read, alerts };
  const said = (state.low ??= {});
  const rank = { low: 1, zero: 2, over: 3 } as const;
  for (const account of accounts) {
    // Checking accounts only: a savings account sitting near nothing is not news.
    if (account.type !== "depository" || account.subtype !== "checking") continue;
    const amount = typeof account.balances?.available === "number" ? account.balances.available : account.balances?.current;
    if (typeof amount !== "number") continue;
    read += 1;
    const level = amount < 0 ? "over" : amount === 0 ? "zero" : amount <= limit ? "low" : undefined;
    const before = said[account.account_id];
    if (!level) {
      delete said[account.account_id];
      continue;
    }
    // Only a WORSE state is news; "over" back up to "low" is remembered quietly.
    if (!before || rank[level] > rank[before]) {
      const name = typeof account.name === "string" && account.name.trim() ? account.name.replace(/\s+/g, " ").trim().slice(0, 30) : "Checking";
      notes.unshift({ kind: level, name, amount });
      alerts += 1;
    }
    said[account.account_id] = level;
  }
  return { read, alerts };
}

/** What to call a transaction in a notification: the connector's tidy merchant name when it has one, else the bank's line. */
function nameOf(t: any): string {
  const raw = typeof t?.merchant_name === "string" && t.merchant_name.trim() ? t.merchant_name : typeof t?.name === "string" ? t.name : "";
  return raw.replace(/\s+/g, " ").trim().slice(0, 40) || "Transaction";
}

/** "$42.10" for money out, "+$150.00" for money in (the connector counts money out as positive). */
function money(amount: number): string {
  const text = Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${amount < 0 ? "+" : ""}$${text}`;
}

/** What the connector says about the connection itself: when it last looked at the bank, and why not. */
async function readConnection(env: Env, entry: Entry): Promise<void> {
  const item = await plaid(env, "/item/get", { access_token: env.PLAID_ACCESS_TOKEN });
  Object.assign(entry, {
    lastRead: timeOf(item.status?.transactions?.last_successful_update),
    // Only the connector's own codes and times are kept — never its free text.
    lastFail: timeOf(item.status?.transactions?.last_failed_update),
    itemErr: codeOf(item.item?.error?.error_code),
    upd: wordOf(item.item?.update_type),
    hookAt: timeOf(item.status?.last_webhook?.sent_at),
    hookCode: codeOf(item.status?.last_webhook?.code_sent),
    plaidCalls: (entry.plaidCalls ?? 0) + 1,
  });
}

// ── Asking for a read ───────────────────────────────────────────────────────
//
// Dec 9 2026: a day after connecting, the connector had not read the bank
// once on its own, while one request by hand (/transactions/refresh) was
// accepted on the free plan, read the bank within seconds and set off the
// whole chain (webhook → run → notification). So the job asks itself, at a
// few set hours of the day. Still unknown and therefore logged on every ask:
// whether the connector starts refusing (a limit, a charge), and whether it
// ever reads without being asked.

/** The hour of the day (0–23) in a time zone, or null when the zone's name is not one. */
function hourIn(timeZone: string, now: Date): number | null {
  try {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
  } catch {
    return null;
  }
}

/** Is this one of the hours at which the job asks? Off unless both settings are there. */
function isAskingHour(env: Env, now: Date): boolean {
  if (!env.REFRESH_HOURS || !env.REFRESH_TZ) return false;
  const hours = env.REFRESH_HOURS.split(",")
    .map((part) => Number(part.trim()))
    .filter((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23);
  const hour = hourIn(env.REFRESH_TZ, now);
  return hour !== null && hours.includes(hour);
}

/**
 * Ask the connector to read the bank now. Returns "accepted" or the
 * connector's own refusal code; never throws, so a refusal cannot cost the
 * hourly run. The call answers when the read is done (seconds, sometimes
 * half a minute) — wall-clock time, which a Worker has plenty of.
 */
async function askForRead(env: Env): Promise<string> {
  try {
    await plaid(env, "/transactions/refresh", { access_token: env.PLAID_ACCESS_TOKEN });
    return "accepted";
  } catch (e) {
    // "/transactions/refresh: RATE_LIMIT_EXCEEDED" → the code alone.
    return e instanceof PlaidError ? e.message.replace(/^.*: /, "") : shortError(e);
  }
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

/**
 * What a run has to tell the phone, or null when there is nothing to say.
 * One line per transaction, at most three, then "and N more".
 *
 * Final behaviour: a purchase is announced once, when first seen ("Corner
 * Market $42.10"); its posting is silent unless the amount changed
 * ("Diner $24.00 (was $20.00)").
 * While testing (`stages`): each line starts with Pending or Posted, and
 * a posting already announced is said too, so both stages can be watched.
 */
function pingText(notes: Note[], stages: boolean): string | null {
  const lines: string[] = [];
  const labels: Record<Tag, string> = { deposit: "Deposit: ", fee: "Bank fee: ", overdraft: "Overdraft fee: ", returned: "Returned item: " };
  // Balance alerts first, then the transactions that are more than a purchase: only three lines are shown.
  const weight = (note: Note) => (note.kind === "low" || note.kind === "zero" || note.kind === "over" ? 0 : note.tag ? 1 : 2);
  for (const note of [...notes].sort((x, y) => weight(x) - weight(y))) {
    if (note.kind === "low" || note.kind === "zero" || note.kind === "over") {
      const head = note.kind === "low" ? "Low balance" : note.kind === "zero" ? "Balance at zero" : "Overdrawn";
      lines.push(`${head}: ${note.name} ${note.amount < 0 ? "-" : ""}$${Math.abs(note.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
      continue;
    }
    const what = `${note.tag ? labels[note.tag] : ""}${note.name} ${money(note.amount)}`;
    if (note.kind === "pending") lines.push(stages ? `Pending: ${what}` : what);
    else if (note.kind === "posted") lines.push(stages ? `Posted: ${what}` : what);
    else if (note.kind === "changed") lines.push(stages ? `Posted: ${what} (was ${money(note.before!)} pending)` : `${what} (was ${money(note.before!)})`);
    else if (stages) lines.push(`Posted: ${what} (already announced)`);
  }
  if (!lines.length) return null;
  const shown = lines.slice(0, 3);
  if (lines.length > shown.length) shown.push(`and ${lines.length - shown.length} more`);
  return shown.join("\n");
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
async function run(env: Env, entry: Entry, options: { heavy?: boolean; ask?: boolean } = {}): Promise<Entry> {
  const started = Date.now();
  try {
    if (options.ask) entry.ask = await askForRead(env);
    if (entry.ask === "accepted") {
      // The read that was just asked for reports what it found through the
      // webhook, and THAT run counts it and sends the notification. Counting
      // here as well would be two runs from the same cursor: the same
      // transactions counted twice and the phone pinged twice. So this run
      // only notes what the connector now says about the connection; if the
      // webhook never comes, the next hourly run is the net, as always.
      await readConnection(env, entry);
      entry.ms = Date.now() - started;
      await writeLog(env, entry);
      return entry;
    }
    const stored = (await env.SPIKE.get("state", "json")) as State | null;
    const state: State = stored ?? { cursor: env.INITIAL_CURSOR || null, pending: {} };
    const notes = await readChanges(env, state, entry);
    await env.SPIKE.put("state", JSON.stringify(state));
    if (env.TURSO_URL && env.TURSO_TOKEN) entry.db = await readDatabase(env, options.heavy === true);
    // The ping: it names each purchase. In the final behaviour a
    // transaction is announced ONCE, when it is first seen (usually while
    // pending); its posted version at the same amount is silent (user,
    // Dec 10 2026, after getting both); posting at a different amount — a
    // tip, a fuel hold — is worth a second word. While testing, both stages
    // are announced and labelled. The text is not logged.
    const text = pingText(notes, env.PING_STAGES === "on");
    if (pushConfigured(env) && text) entry.push = await sendPush(env, "Finances OS", text);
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
/** The same for the connector's lower-case words (update_type: "background" / "user_present_required"). */
const wordOf = (value: unknown) => (typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : undefined);
/** An ISO time from the connector, or null — nothing else is let into the log under a time's name. */
const timeOf = (value: unknown) => (typeof value === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(value) ? value : null);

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
      return json(
        await run(
          env,
          { at, kind: "manual" },
          // ?ask=1: ask the connector for a read first, whatever the hour (the PC's `worker-run --ask`).
          { heavy: url.searchParams.get("heavy") === "1", ask: url.searchParams.get("ask") === "1" }
        )
      );
    }

    if (url.pathname === "/status" && request.method === "GET") {
      if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
      return json({ now: at, jobSchemaVersion: SCHEMA_VERSION, entries: await allEntries(env) });
    }

    return json({ error: "not found" }, 404);
  },

  /** The scheduled net (every 10 minutes): the same run as a webhook's, with
   *  nothing to trust. In the asking hours it first asks the connector to
   *  read the bank — so with every hour listed, that is 144 requests a day. */
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    const now = new Date();
    await run(env, { at: now.toISOString(), kind: "cron" }, { ask: isAskingHour(env, now) });
  },
};
