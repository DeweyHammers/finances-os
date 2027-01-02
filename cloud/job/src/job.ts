/**
 * job.ts — the bank import's cloud job (plans/bank-import.md → "Proposed: how
 * it fits together", step 4 of its order of work).
 *
 *   bank ──▶ connector ──report──▶ THIS JOB (the user's own free account)
 *                                    1. ask the connector what changed
 *                                    2. match: already here? a rule? the inbox
 *                                    3. write the rows to the user's database
 *                                    4. tell the phone (push.ts, bank-notify.ts)
 *
 * It is the ONE importer: it runs while the PC is off and the phone is in a
 * pocket. The matching is not written here — it is the app's own module
 * (renderer/lib/bank-matching.ts), and the rows are written with the app's
 * own statements (shared/data), so the job, the desktop and the phone cannot
 * disagree about what a row looks like.
 *
 * A GENERIC PROGRAM: nothing of any user's is in this code or its config — no
 * key, no address, no time zone. Everything it needs is handed to it through
 * its doors by the desktop app's Settings and kept in its own private
 * storage (Workers KV, in the user's own cloud account):
 *
 *   job-key      the key the app proves itself with. Made by the job itself,
 *                shown ONCE on its own page (GET /, then "Show my key").
 *   connector    the bank connector's two keys (typed into Settings → Bank)
 *   database     the cloud database's address and token (handed over by the
 *                app, which already holds them for its sync)
 *   connections  per connected bank: the read-only bank token and what the
 *                job needs to put its row back if the database loses it
 *   link:…       a hosted login page that is still open
 *   settings     how often to ask for a read; whether rules only suggest
 *   push         the push project's key (picked in Settings → Bank): with it
 *                the job can send notifications. `push-token` is the hour-long
 *                access token made from it.
 *   balance-said per phone and account, the balance alert that was last sent,
 *                so "low" is said once per crossing and not at every check
 *                (and, inside `connections`, per bank: which trouble of the
 *                connection the phone has been told about — `said`)
 *   log:…        what each run did — COUNTS, TIMES AND CODES ONLY, never a
 *                merchant, an amount, an account number or a key
 *
 * THE DOORS
 *   GET  /                 the job's own page: its key, once
 *   GET  /whoami?nonce=…   proves this is the job WITHOUT a key being sent
 *   POST /app/<door>       the desktop app, each request signed (auth.ts)
 *   POST /hook             the connector's reports, each signed by the connector
 *
 * THE CLOCK IS THE JOB'S, THE REPORT IS THE MESSENGER (the spike's finding:
 * the connector did not read the bank by itself once in a week, and read it
 * within seconds whenever it was asked). Every ten minutes the scheduled run
 * may ask the connector for a read; what the read finds comes back to /hook,
 * and THAT run imports. Once an hour a run imports without waiting to be
 * told — the net for a report that never arrived.
 *
 * THE PHONE IS TOLD AFTER THE WRITE, and only by the run that wrote: of two
 * runs at once one writes and one notifies, so a purchase is announced once.
 * Where to send is read from the database (`PushDevice`, written by the phone
 * app's own Notifications switch), together with what each phone wants to
 * hear. A notification's TEXT names merchants and amounts; it goes to the
 * push service and nowhere else — the log keeps "sent 1", never a word of it.
 *
 * WHEN THE IMPORT ITSELF IS IN TROUBLE the phone is told too, once per
 * trouble: the bank wants a new login, or nothing could be checked for a day
 * (`noticeConnection`). What a job that is not running at all cannot say, the
 * apps say by themselves from the row's "last checked" time.
 *
 * THE BANK'S BALANCE IS NOTED BESIDE THE ROWS. Each answer of the connector
 * brings the balances of the accounts that have something new; they are
 * written into the connection's account list in the same request as the rows,
 * so the app can hold its own balance against the bank's (the balance check,
 * renderer/lib/bank-balance.ts). A number in the user's own database — never
 * in the log.
 *
 * THE CURSOR LIVES IN THE DATABASE, with the rows it filled (`BankSync`), and
 * moves in the same transaction as they are written. If the database's rows
 * are ever replaced by an older set (a sandbox kept, a backup restored), the
 * cursor goes back with them and the gap is fetched again; rows that are
 * already there are recognised by their bank id.
 *
 * Everything outside is passed in (`JobDeps`): the storage, `fetch`, the
 * clock, the way a database is opened. index.ts wires the real ones; the
 * tests wire stand-ins and call the same functions.
 */
import { SCHEMA_VERSION } from "../../../shared/data";
import {
  NOTHING_CHECKED_AFTER_MS,
  PUSH_CHANNELS,
  balanceNews,
  connectionNoticeText,
  notificationTapData,
  notificationText,
  parsePushSettings,
  transactionNotes,
  type BalanceLevel,
  type BalanceNote,
  type ConnectionTrouble,
} from "../../../renderer/lib/bank-notify";
import { dayKey, planBankSync, rowsToLoadFor, type AccountRow, type BankRuleRow, type BankSyncPlan, type ConnectorTransaction, type LedgerRow } from "../../../renderer/lib/bank-matching";
import { REQUEST_MAX_AGE_MS, newJobKey, requestSignature, sameSecret, verifyWebhook, webhookKeyId, whoamiProof } from "./auth";
import { ConnectorError, createPlaidConnector, type ChangesAnswer, type Connector, type ConnectorAccount, type ConnectorBalance, type ConnectorKeys, type LoginResult } from "./connector";
import { forgetDevices, patchConnection, readDevices, readRows, readState, readVersion, upsertConnection, writeImport, type DatabaseState, type DeviceRow, type JobDatabase, type Rec } from "./database";
import { PushError, forgetPushToken, pushAccessToken, readPushKey, sendPush, type PushUrls } from "./push";

/** How the job names itself in `whoami`, so the app can tell "not a job" from "another key". */
export const JOB_NAME = "finances-os-bank";
/**
 * Raised by hand when the doors change. "2" (0.23.0): the push key's two
 * doors and the notifications. An app tells an older job by `verify` not
 * saying whether it holds a push key. "3" (0.24.0): no new door — a
 * notification now says where a tap on it lands in the phone app and ends
 * with "Tap to assign" when something waits (bank-notify.ts). "4" (0.25.0):
 * no new door either — the phone is told when a bank wants a new login or
 * nothing could be checked for a day, and each import notes the bank's
 * balances in the connection's account list (the balance check). "5" (0.26.1):
 * the audit fixes. "6" (0.28.0): no new door — a move between the user's own
 * accounts is told, with a reminder that the Plan does not follow it.
 */
export const JOB_VERSION = "6";

// ── What is passed in ───────────────────────────────────────────────────────

export interface KvKey {
  name: string;
  metadata?: unknown;
}
/** The part of Workers KV the job uses. */
export interface Kv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { metadata?: unknown; expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{ keys: KvKey[]; list_complete: boolean; cursor?: string }>;
}

export interface JobDeps {
  kv: Kv;
  fetch: typeof fetch;
  now(): number;
  openDatabase(url: string, token: string): JobDatabase;
  /** The connector's address (connector.ts → connectorBaseUrl). */
  connectorUrl: string;
  /** The push service's addresses (push.ts → pushUrls); Google's own when left out. */
  pushUrls?: PushUrls;
  /** Work to finish after the answer has been sent (a Worker's `waitUntil`). Without it the work is awaited. */
  defer?(work: Promise<unknown>): void;
}

// ── What is stored ──────────────────────────────────────────────────────────

interface StoredConnection {
  /** The connector's read-only token for this bank. Never leaves the job. */
  accessToken: string;
  bankName: string;
  /** YYYYMMDD: nothing posted before this day is imported. */
  importFromDay: number;
  accounts: ConnectorAccount[];
  createdAt: string;
  /** The first import has run (every account had an answer). Until then every scheduled run looks. */
  started: boolean;
  /**
   * The accounts the user chose "don't import" for, as last seen in the
   * database — kept here too, so that a row the database loses comes back
   * with the user's answers and not with the question asked again.
   */
  skipped?: string[];
  /**
   * Which trouble of this connection the phone has been told about, so each
   * is said once and not at every run that meets it: `login` = how far the
   * login notice went ("soon" = it will lapse, "now" = it has), `stale` =
   * "nothing checked for a day" was said. Forgotten when the connection
   * works again, so the next trouble is news.
   */
  said?: { login?: "soon" | "now"; stale?: boolean };
}
type Connections = Record<string, StoredConnection>;

interface StoredLink {
  kind: "add" | "update";
  /** update: the connection being logged in again. */
  connectionId?: string;
  importFromDay: number;
  createdAt: number;
}

export interface JobSettings {
  /** Minutes between requests for a read: 10, 30, 60 or 180; 0 = never ask (the hourly run still imports). */
  askMinutes: number;
  /** Rules suggest and never assign (plan: the import's first week). */
  suggestOnly: boolean;
}
/** A fresh job is careful: it asks every half hour, and rules only suggest. */
export const DEFAULT_SETTINGS: JobSettings = { askMinutes: 30, suggestOnly: true };
export const ASK_MINUTES_CHOICES = [0, 10, 30, 60, 180];
/** The schedule in wrangler's config: the job is woken this often. */
export const TICK_MINUTES = 10;

/** One line of the job's log. Counts, times and codes — see the file comment. */
export interface LogEntry {
  at: string;
  kind: "tick" | "hook" | "door";
  /** hook: the connector's report code. door: which door. */
  code?: string;
  /** The first characters of the connection's id (to tell two banks apart). */
  conn?: string;
  /** "accepted" or the connector's refusal code. */
  ask?: string;
  added?: number;
  modified?: number;
  removed?: number;
  /** How the matching decided, e.g. "rule 2 · inbox 1 · posted 3". */
  steps?: string;
  writes?: number;
  /** Another run wrote first; this one wrote nothing. */
  raced?: number;
  /** Bank accounts that still wait for "where does it go" — nothing is imported until none does. */
  waiting?: number;
  /** The database is not this job's version: nothing read, nothing written. */
  db?: string;
  /** The connection's row was missing from the database and was put back. */
  restored?: number;
  links?: number;
  /**
   * What became of the notification: "sent 1", "sent 1 · gone 1" (a phone the
   * push service no longer knows was forgotten), "no phone", "not set up",
   * or the push service's own code. Never a word of the text.
   */
  push?: string;
  error?: string;
  ms?: number;
}

const LOG_TTL_SECONDS = 30 * 24 * 60 * 60;
/** A login page's results can be read for six hours after it ends. */
const LINK_TTL_SECONDS = 6 * 60 * 60;

// ── Errors, answers ─────────────────────────────────────────────────────────

/** The codes the desktop understands (main/bank-job.ts → BankJobErrorCode), plus the job's own. */
export class JobError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 409,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "JobError";
  }
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const failure = (error: JobError) => json({ error: { code: error.code, message: error.message, detail: error.detail } }, error.status);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const codeOf = (value: unknown): string | undefined => (typeof value === "string" && /^[A-Z0-9_]{1,60}$/.test(value) ? value : undefined);

/** A message that is safe and small enough for the log: the kind of error, never an address. */
function shortError(error: unknown): string {
  if (error instanceof ConnectorError) return error.code;
  if (error instanceof JobError) return error.code;
  if (error instanceof PushError) return error.code;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return message.replace(/(https?|libsql|wss?):\/\/\S+/g, "<address>").slice(0, 120);
}

// ── Storage helpers ─────────────────────────────────────────────────────────

async function getJson<T>(deps: JobDeps, key: string): Promise<T | null> {
  const raw = await deps.kv.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
const putJson = (deps: JobDeps, key: string, value: unknown, options?: { expirationTtl?: number }) => deps.kv.put(key, JSON.stringify(value), options);

const loadConnections = async (deps: JobDeps): Promise<Connections> => (await getJson<Connections>(deps, "connections")) ?? {};
const saveConnections = (deps: JobDeps, connections: Connections) => putJson(deps, "connections", connections);

export async function loadSettings(deps: JobDeps): Promise<JobSettings> {
  const stored = await getJson<Partial<JobSettings>>(deps, "settings");
  return {
    askMinutes: ASK_MINUTES_CHOICES.includes(Number(stored?.askMinutes)) ? Number(stored?.askMinutes) : DEFAULT_SETTINGS.askMinutes,
    suggestOnly: typeof stored?.suggestOnly === "boolean" ? stored.suggestOnly : DEFAULT_SETTINGS.suggestOnly,
  };
}

async function writeLog(deps: JobDeps, entry: LogEntry): Promise<void> {
  // Its own key per line: two runs at the same moment cannot overwrite each other's.
  const key = `log:${entry.at}:${Math.random().toString(36).slice(2, 6)}`;
  await deps.kv.put(key, "", { metadata: entry, expirationTtl: LOG_TTL_SECONDS }).catch(() => undefined);
}

async function connectorFor(deps: JobDeps): Promise<Connector> {
  const keys = await getJson<ConnectorKeys>(deps, "connector");
  if (!keys?.clientId || !keys?.secret) throw new JobError("NO_CONNECTOR_KEYS", "The job has no connector keys yet.");
  return createPlaidConnector(deps.connectorUrl, keys, deps.fetch);
}

async function databaseFor(deps: JobDeps): Promise<JobDatabase> {
  const saved = await getJson<{ url: string; token: string }>(deps, "database");
  if (!saved?.url || !saved?.token) throw new JobError("NO_DATABASE", "The job has not been given the cloud database yet.");
  return deps.openDatabase(saved.url, saved.token);
}

// ── The accounts of a connection, as the database lists them ────────────────

interface ListedAccount extends ConnectorAccount {
  /** The user chose "don't import" (written by the desktop). */
  skip: boolean;
  /** The bank's balances as last noted by an import (see `accountsWithBalances`), kept when the list is rewritten. */
  balance?: NotedBalance;
}

/** What an import notes about an account's balance: the bank's two numbers (cents, null = not given) and when. */
interface NotedBalance {
  availableCents: number | null;
  currentCents: number | null;
  balanceAt: string;
}

const centsOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);

/** The balance noted on an entry of the list, or undefined when there is none worth keeping. */
function notedBalanceOf(entry: any): NotedBalance | undefined {
  const availableCents = centsOrNull(entry?.availableCents);
  const currentCents = centsOrNull(entry?.currentCents);
  if (availableCents === null && currentCents === null) return undefined;
  return { availableCents, currentCents, balanceAt: text(entry?.balanceAt) };
}

/** `BankSync.accounts` — JSON text another program may have written: nothing about it is trusted. */
function readAccountList(value: unknown): ListedAccount[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text(value) || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((entry) => entry && typeof entry === "object" && typeof entry.id === "string" && entry.id)
    .map((entry) => ({ id: entry.id, name: text(entry.name) || "Account", mask: text(entry.mask), subtype: text(entry.subtype), skip: entry.skip === true, balance: notedBalanceOf(entry) }));
}

/**
 * The account list the job writes. The `skip` flags are the user's ("don't
 * import this one", set on the desktop's Bank page): whatever the connector
 * says about an account, the flag found in the database is kept. So is the
 * balance an import noted for it.
 */
function accountListJson(accounts: readonly ConnectorAccount[], existing: readonly ListedAccount[] = []): string {
  const before = new Map(existing.map((a) => [a.id, a]));
  return JSON.stringify(accounts.map((a) => ({ id: a.id, name: a.name, mask: a.mask, subtype: a.subtype, skip: before.get(a.id)?.skip === true, ...(before.get(a.id)?.balance ?? {}) })));
}

/**
 * The connection's account list with the balances an answer brought noted on
 * the accounts they belong to — the bank's side of the balance check. Null
 * when the answer brought none for a listed account, or the list cannot be
 * read (then it is left alone).
 *
 * Every entry is carried over AS IT IS, unknown keys included: the list is
 * also the desktop's (the "don't import" flags), and whatever a newer app
 * keeps there is not this function's to drop.
 */
function accountsWithBalances(listText: string, balances: readonly ConnectorBalance[], nowIso: string): string | null {
  if (balances.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(listText);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const byAccount = new Map(balances.map((balance) => [balance.accountId, balance]));
  let noted = false;
  const next = parsed.map((entry) => {
    const balance = entry && typeof entry === "object" ? byAccount.get((entry as any).id) : undefined;
    if (!balance) return entry;
    noted = true;
    return { ...(entry as object), availableCents: balance.availableCents, currentCents: balance.currentCents, balanceAt: nowIso };
  });
  return noted ? JSON.stringify(next) : null;
}

// ── Telling the phone ───────────────────────────────────────────────────────

/** `balance-said`: per phone (its PushDevice id) and bank account, the balance alert last sent. */
type BalanceSaid = Record<string, Record<string, BalanceLevel>>;

/** "sent 2 · gone 1 · INVALID_ARGUMENT 1" — how many phones each outcome was for. */
function pushSummary(outcomes: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const outcome of outcomes) counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
  return [...counts].map(([outcome, n]) => `${outcome} ${n}`).join(" · ");
}

/**
 * Tell every phone what an import brought — after its rows are written, and
 * only by the run that wrote them. Each phone gets ONE notification with what
 * its own switches ask for (bank-notify.ts). Never throws: a notification
 * that could not be sent must not undo or fail the import.
 *
 * Balance alerts are per phone, because each has its own limit: what was
 * last said is remembered only once the push service took the message, so an
 * alert that could not be sent is tried again at the next read.
 */
async function announce(deps: JobDeps, db: JobDatabase, entry: LogEntry, input: { plan: BankSyncPlan; answer: ChangesAnswer; state: DatabaseState; accounts: readonly AccountRow[] }): Promise<void> {
  try {
    const { plan, answer, state } = input;
    // The accounts go along so that each note knows which app account it is about (where a tap lands).
    const notes = transactionNotes(plan.decisions, [...answer.added, ...answer.modified], state.itemNames, input.accounts);
    // Checking accounts only: a savings account sitting near nothing is not
    // news. And only those that feed an app account — its name is what the
    // alert calls it.
    const balances = answer.balances
      .filter((balance) => balance.subtype === "checking")
      .map((balance) => {
        const account = input.accounts.find((a) => a.bankAccountId === balance.accountId);
        return { ...balance, name: account?.name, appAccountId: account?.id };
      })
      .filter((balance): balance is typeof balance & { name: string } => !!balance.name);
    if (notes.length === 0 && balances.length === 0) return;
    if (state.devices.length === 0) {
      if (notes.length > 0) entry.push = "no phone";
      return;
    }
    const key = readPushKey(await getJson(deps, "push"));
    if (!key) {
      if (notes.length > 0) entry.push = "not set up";
      return;
    }

    const said = balances.length > 0 ? ((await getJson<BalanceSaid>(deps, "balance-said")) ?? {}) : {};
    const saidBefore = JSON.stringify(said);
    const outcomes: string[] = [];
    const gone: string[] = [];
    for (const device of state.devices) {
      const settings = parsePushSettings(device.settings);
      const alerts: BalanceNote[] = [];
      const memory: Record<string, BalanceLevel> = { ...(said[device.id] ?? {}) };
      if (settings.balance) {
        for (const balance of balances) {
          const news = balanceNews(balance.cents, settings.lowBalanceCents, memory[balance.accountId]);
          if (news.said) memory[balance.accountId] = news.said;
          else delete memory[balance.accountId];
          if (news.announce) alerts.push({ kind: news.announce, name: balance.name, cents: balance.cents, accountId: balance.appAccountId });
        }
      }
      const message = notificationText(notes, alerts, settings);
      let delivered = true;
      if (message) {
        const outcome = await sendPush(deps, key, device.address, {
          title: message.title,
          body: message.body,
          channel: (message.quiet ? PUSH_CHANNELS.quiet : PUSH_CHANNELS.alerts).id,
          // Where a tap lands in the phone app: its Cash tab, or the one account all of this is about.
          data: notificationTapData(message.tap),
        });
        outcomes.push(outcome);
        if (outcome === "gone") gone.push(device.address);
        delivered = outcome === "sent";
      }
      // An alert that did not go out is not "said": the next read tries again.
      if (balances.length > 0 && (delivered || alerts.length === 0)) {
        if (settings.balance && Object.keys(memory).length > 0) said[device.id] = memory;
        else delete said[device.id];
      }
    }
    if (balances.length > 0) {
      // Phones that are no longer in the database are forgotten here too.
      for (const id of Object.keys(said)) if (!state.devices.some((device) => device.id === id)) delete said[id];
      if (JSON.stringify(said) !== saidBefore) await putJson(deps, "balance-said", said);
    }
    if (gone.length > 0) await forgetDevices(db, gone).catch(() => undefined);
    if (outcomes.length > 0) entry.push = pushSummary(outcomes);
  } catch (error) {
    entry.push = `failed: ${shortError(error)}`;
  }
}

// ── Telling the phone that the import itself is in trouble ──────────────────

/** How far a login notice went: nothing said, "it will lapse", "it has". Only further is news. */
const LOGIN_RANK = { none: 0, soon: 1, now: 2 } as const;

/** Has a bank gone a day without a successful check? (`lastCheckedAt` as the database gives it: a Date, or text.) */
function nothingCheckedForADay(lastCheckedAt: unknown, nowMs: number): boolean {
  if (!lastCheckedAt) return false;
  const at = lastCheckedAt instanceof Date ? lastCheckedAt.getTime() : new Date(String(lastCheckedAt)).getTime();
  return Number.isFinite(at) && nowMs - at > NOTHING_CHECKED_AFTER_MS;
}

/**
 * Tell every phone that wants to know ("Bank connection", bank-notify.ts)
 * that a bank's connection is in trouble: the bank wants a new login (or will
 * soon), or nothing could be checked for a day.
 *
 * ONCE PER TROUBLE. What was said is remembered with the connection (`said`)
 * and forgotten when it works again (`forgetSaid`), so a job that meets the
 * same refusal every ten minutes says it one time. It counts as said only
 * when the push service took it for at least one phone: with no phone, no
 * push key, or a service that is down, the next run that meets the trouble
 * tries again — and a phone that is switched on tomorrow still hears of it.
 *
 * Never throws: a notice that could not be sent must not fail the run it is
 * part of. `devices` is passed by a run that has read them already (saving a
 * request); without it they are read here.
 */
async function noticeConnection(deps: JobDeps, db: JobDatabase, connectionId: string, trouble: ConnectionTrouble, entry: LogEntry, devices?: readonly DeviceRow[]): Promise<void> {
  try {
    const connection = (await loadConnections(deps))[connectionId];
    if (!connection) return;
    const said = connection.said ?? {};
    const rank = trouble === "login" ? LOGIN_RANK.now : LOGIN_RANK.soon;
    if (trouble === "stale" ? said.stale === true : LOGIN_RANK[said.login ?? "none"] >= rank) return;

    const phones = devices ?? (await readDevices(db));
    if (phones.length === 0) {
      entry.push = "no phone";
      return;
    }
    const key = readPushKey(await getJson(deps, "push"));
    if (!key) {
      entry.push = "not set up";
      return;
    }
    const outcomes: string[] = [];
    const gone: string[] = [];
    for (const device of phones) {
      const message = connectionNoticeText(trouble, connection.bankName, parsePushSettings(device.settings));
      if (!message) continue; // this phone has the switch off
      // No `data`: the fix is on the desktop, so a tap just opens the app where it was.
      const outcome = await sendPush(deps, key, device.address, { title: message.title, body: message.body, channel: PUSH_CHANNELS.alerts.id });
      outcomes.push(outcome);
      if (outcome === "gone") gone.push(device.address);
    }
    if (gone.length > 0) await forgetDevices(db, gone).catch(() => undefined);
    if (outcomes.length > 0) entry.push = pushSummary(outcomes);
    // Said = at least one phone has it, or every phone chose not to hear it
    // (nothing to try again for either).
    if (outcomes.length === 0 || outcomes.includes("sent")) {
      // Read again: a door may have changed the list while the messages went out.
      const latest = await loadConnections(deps);
      if (latest[connectionId]) {
        const next = { ...(latest[connectionId].said ?? {}) };
        if (trouble === "stale") next.stale = true;
        else next.login = trouble === "login" ? "now" : "soon";
        latest[connectionId].said = next;
        await saveConnections(deps, latest);
      }
    }
  } catch (error) {
    entry.push = `failed: ${shortError(error)}`;
  }
}

/**
 * The connection works again: forget what the phone was told, so the next
 * trouble is news. `keepLogin` = the bank still warns that its login will
 * lapse (the import works meanwhile); that notice stays said.
 */
async function forgetSaid(deps: JobDeps, connectionId: string, connection: StoredConnection, options: { keepLogin?: boolean } = {}): Promise<void> {
  const said = connection.said;
  if (!said || (!said.stale && (options.keepLogin || !said.login))) return; // nothing to forget: no write
  const latest = await loadConnections(deps);
  if (!latest[connectionId]) return;
  if (options.keepLogin && said.login) latest[connectionId].said = { login: said.login };
  else delete latest[connectionId].said;
  await saveConnections(deps, latest);
}

// ── One import ──────────────────────────────────────────────────────────────

/** Errors of a connection that mean "the user has to log in at the bank again". */
const LOGIN_CODES = new Set(["ITEM_LOGIN_REQUIRED", "INVALID_CREDENTIALS", "ITEM_LOCKED", "USER_SETUP_REQUIRED", "INSUFFICIENT_CREDENTIALS", "ACCESS_NOT_GRANTED", "USER_PERMISSION_REVOKED"]);
/** Reports that the connection WILL stop working: it still imports, and the card already asks for the login. */
const WARNING_CODES = new Set(["PENDING_EXPIRATION", "PENDING_DISCONNECT"]);

/** "rule 2 · inbox 1 · posted 3" — how many transactions each step of the matching took. */
function tally(plan: BankSyncPlan): string | undefined {
  const counts = new Map<string, number>();
  for (const decision of plan.decisions) counts.set(decision.step, (counts.get(decision.step) ?? 0) + 1);
  const parts = [...counts].map(([step, n]) => `${step} ${n}`);
  return parts.length ? parts.join(" · ") : undefined;
}

/**
 * Ask the connector what changed for ONE connection and write it. `stamp`
 * also refreshes the connection's "last checked" time when nothing changed
 * (the hourly run) — not on every run, because every write to the database
 * is a change the desktop then pulls.
 */
export async function syncConnection(deps: JobDeps, connectionId: string, entry: LogEntry, options: { stamp?: boolean } = {}): Promise<void> {
  const connections = await loadConnections(deps);
  const connection = connections[connectionId];
  if (!connection) return;
  entry.conn = connectionId.slice(0, 6);

  const connector = await connectorFor(deps);
  const db = await databaseFor(deps);
  try {
    let state = await readState(db);
    // The phone's rule, and the plan's: a database of another version is not touched.
    if (state.version !== SCHEMA_VERSION) {
      entry.db = `database ${state.version}, job ${SCHEMA_VERSION}`;
      // An app update that changed the database's shape, and the job was not
      // deployed again: nothing is imported until it is. After a day the
      // phone says so (the rows needed for that are still readable).
      const stuck = state.banks.find((b) => b.connectionId === connectionId);
      if (connection.started && stuck && !stuck.removedAt && nothingCheckedForADay(stuck.lastCheckedAt, deps.now())) {
        await noticeConnection(deps, db, connectionId, "stale", entry, state.devices);
      }
      return;
    }
    const nowIso = new Date(deps.now()).toISOString();
    let bank = state.banks.find((b) => b.connectionId === connectionId);
    if (!bank) {
      // The rows were replaced by a set from before this bank was connected.
      // The connection itself is fine: put its row back and start over from
      // its first day (rows that are still there are found by their bank id).
      const remembered = connection.accounts.map((a) => ({ ...a, skip: (connection.skipped ?? []).includes(a.id) }));
      await upsertConnection(db, { connectionId, bankName: connection.bankName, importFromDay: connection.importFromDay, accounts: accountListJson(connection.accounts, remembered), lastCheckedAt: nowIso });
      entry.restored = 1;
      state = await readState(db);
      bank = state.banks.find((b) => b.connectionId === connectionId);
      if (!bank) return;
    }
    if (bank.removedAt) return;
    if (readAccountList(bank.accounts).length === 0) {
      // Its accounts could not be read when the login finished: ask again.
      const described = await connector.describe(connection.accessToken).catch(() => null);
      if (described && described.accounts.length > 0) {
        const latest = await loadConnections(deps);
        const bankName = described.bankName ?? connection.bankName;
        if (latest[connectionId]) {
          Object.assign(latest[connectionId], { accounts: described.accounts, bankName });
          await saveConnections(deps, latest);
        }
        await patchConnection(db, connectionId, { accounts: accountListJson(described.accounts), bankName });
      }
      return; // every account still needs its answer from the Bank page
    }

    // Nothing is imported until EVERY bank account has its answer (an app
    // account, or "don't import"): the connector's cursor only moves forward,
    // so what passes while an account is undecided would be lost for it.
    const listed = readAccountList(bank.accounts);
    const skipped = new Set(listed.filter((a) => a.skip).map((a) => a.id));
    const accounts = (state.accounts as unknown as AccountRow[]).map((a) => (a.bankAccountId && skipped.has(a.bankAccountId) ? { ...a, bankAccountId: null } : a));
    const fed = new Set(accounts.map((a) => a.bankAccountId).filter(Boolean));
    const undecided = listed.filter((a) => !a.skip && !fed.has(a.id)).length;
    // Remember the user's "don't import" answers (see StoredConnection.skipped). Only when they changed.
    const skipList = [...skipped].sort();
    if (JSON.stringify(skipList) !== JSON.stringify(connection.skipped ?? [])) {
      const latest = await loadConnections(deps);
      if (latest[connectionId]) {
        latest[connectionId].skipped = skipList;
        await saveConnections(deps, latest);
      }
    }
    if (listed.length === 0 || undecided > 0) {
      entry.waiting = undecided;
      // A bank that WAS importing and now has an account without an answer
      // (its app account was deleted, say) imports nothing either. A bank
      // that was only just added is not nagged about.
      if (connection.started && nothingCheckedForADay(bank.lastCheckedAt, deps.now())) await noticeConnection(deps, db, connectionId, "stale", entry, state.devices);
      return;
    }

    const cursor = text(bank.cursor) || null;
    let answer;
    try {
      answer = await connector.changes(connection.accessToken, cursor);
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      entry.error = error.code;
      if (LOGIN_CODES.has(error.code)) {
        // The bank wants a new login: say so on the Bank page (once) …
        if (!(bank.needsReconnect === true && bank.lastError === error.code)) await patchConnection(db, connectionId, { needsReconnect: true, lastError: error.code });
        // … and on the phone (once: `said`). Nothing is imported until the login.
        await noticeConnection(deps, db, connectionId, "login", entry, state.devices);
      } else if (connection.started && nothingCheckedForADay(bank.lastCheckedAt, deps.now())) {
        // Any other refusal (the connector is down, its keys were withdrawn)
        // is tried again by itself — until a day has gone by without a check.
        await noticeConnection(deps, db, connectionId, "stale", entry, state.devices);
      }
      return;
    }
    // The connector answered: whatever the phone was told about this
    // connection is over (a warning that the login WILL lapse stands).
    await forgetSaid(deps, connectionId, connection, { keepLogin: WARNING_CODES.has(text(bank.lastError)) });
    Object.assign(entry, { added: answer.added.length || undefined, modified: answer.modified.length || undefined, removed: answer.removed.length || undefined });

    let plan: BankSyncPlan = { decisions: [], operations: [] };
    if (answer.added.length + answer.modified.length + answer.removed.length > 0) {
      const importFromDay = Number(bank.importFromDay) || null;
      // Connecting hands over months of history, which the matching steps
      // over (nothing posted before the first day is imported). Its bank ids
      // are still looked up — cheap, by index — but it must not widen the
      // day range of candidate rows to those months.
      const recent = (t: ConnectorTransaction) => t?.pending === true || !importFromDay || typeof t?.date !== "string" || dayKey(t.date) >= importFromDay;
      const ids = rowsToLoadFor(answer).bankTransactionIds;
      const days = rowsToLoadFor({ added: answer.added.filter(recent), modified: answer.modified.filter(recent) });
      const rows = await readRows(db, {
        bankTransactionIds: ids,
        accountIds: accounts.filter((a) => a.bankAccountId).map((a) => String(a.id)),
        fromDay: days.fromDay,
        toDay: days.toDay,
      });
      const settings = await loadSettings(deps);
      plan = planBankSync(answer, {
        accounts,
        transactions: rows as unknown as LedgerRow[],
        rules: state.rules as unknown as BankRuleRow[],
        importFromDay,
        now: nowIso,
        suggestOnly: settings.suggestOnly,
      });
      entry.steps = tally(plan);
    }

    // The connection's own row: the cursor, the times, and "it works again".
    const patch: Rec = {};
    const nextCursor = answer.cursor || null;
    if (nextCursor !== cursor) patch.cursor = nextCursor;
    if (plan.operations.length > 0 || options.stamp) patch.lastCheckedAt = nowIso;
    if (plan.operations.some((op) => op.op === "create")) patch.lastTransactionAt = nowIso;
    const lastError = text(bank.lastError);
    if (lastError && !WARNING_CODES.has(lastError)) {
      // The connector answered: whatever was wrong is over.
      patch.lastError = null;
      if (bank.needsReconnect === true) patch.needsReconnect = false;
    }

    // The bank's side of the balance check: the balances this answer brought,
    // noted on their accounts in the same request as the rows they go with.
    // (An answer only describes accounts that have something new, so this
    // never makes a write of its own.)
    const listText = text(bank.accounts);
    const accountsNow = Object.keys(patch).length > 0 ? accountsWithBalances(listText, answer.balances, nowIso) : null;
    if (accountsNow) patch.accounts = accountsNow;

    if (Object.keys(patch).length > 0) {
      // Rewriting the list is only safe while it is still the one read above (see writeImport).
      const outcome = await writeImport(db, { bankRowId: String(bank.id), expectCursor: cursor, expectAccounts: accountsNow ? listText : undefined, bank: patch, operations: plan.operations });
      if (outcome === "raced") entry.raced = 1;
      else {
        if (plan.operations.length > 0) entry.writes = plan.operations.length;
        // The rows are in the database: now the phone may hear of them. (A
        // run that lost the race says nothing — the one that wrote does.)
        await announce(deps, db, entry, { plan, answer, state, accounts });
      }
    }
    if (!connection.started) {
      // Read again: a door may have changed the list while this run worked.
      const latest = await loadConnections(deps);
      if (latest[connectionId]) {
        latest[connectionId].started = true;
        await saveConnections(deps, latest);
      }
    }
  } finally {
    db.close();
  }
}

// ── Bank logins ─────────────────────────────────────────────────────────────

/** A hosted login page for a NEW bank is done: keep the connection and write its row. */
async function finishNewBank(deps: JobDeps, link: StoredLink, results: readonly (Pick<LoginResult, "publicToken"> & Partial<LoginResult>)[]): Promise<number> {
  const connector = await connectorFor(deps);
  let added = 0;
  let failure: ConnectorError | null = null;
  for (const result of results) {
    let exchanged;
    try {
      exchanged = await connector.exchange(result.publicToken);
    } catch (error) {
      // The other messenger was faster (the report and the app's check can
      // both bring the same login): this token has been traded already.
      if (!(error instanceof ConnectorError)) throw error;
      // Any other refusal (the connector is down, too many requests) says
      // nothing about the token: it is tried again below, or the bank the
      // user just logged in to would be lost without a word — and with it one
      // of the few connections the connector's free plan ever gives.
      if (error.code !== "INVALID_PUBLIC_TOKEN") failure = error;
      continue;
    }
    let bankName = result.bankName ?? null;
    let accounts = result.accounts ?? [];
    if (!bankName || accounts.length === 0) {
      // The token just traded exists nowhere else: a question that fails here
      // must not cost it. The next run asks again (syncConnection).
      const described = await connector.describe(exchanged.accessToken).catch(() => null);
      bankName = bankName ?? described?.bankName ?? null;
      if (accounts.length === 0) accounts = described?.accounts ?? [];
    }
    const nowIso = new Date(deps.now()).toISOString();
    const connection: StoredConnection = { accessToken: exchanged.accessToken, bankName: bankName || "Your bank", importFromDay: link.importFromDay, accounts, createdAt: nowIso, started: false };
    const connections = await loadConnections(deps);
    connections[exchanged.connectionId] = connection;
    await saveConnections(deps, connections);
    const db = await databaseFor(deps);
    try {
      await upsertConnection(db, { connectionId: exchanged.connectionId, bankName: connection.bankName, importFromDay: connection.importFromDay, accounts: accountListJson(accounts), lastCheckedAt: nowIso });
    } finally {
      db.close();
    }
    added += 1;
  }
  // The login page is kept by whoever called, and looked at again while it lives.
  if (failure) throw failure;
  return added;
}

/** "Log in again" is done: the connection works, and its account list is read anew (the login may have changed it). */
async function finishRelogin(deps: JobDeps, connectionId: string): Promise<void> {
  const connections = await loadConnections(deps);
  const connection = connections[connectionId];
  if (!connection) return;
  const connector = await connectorFor(deps);
  const described = await connector.describe(connection.accessToken).catch(() => null);
  const db = await databaseFor(deps);
  try {
    const patch: Rec = { needsReconnect: false, lastError: null, lastCheckedAt: new Date(deps.now()).toISOString() };
    if (described && described.accounts.length > 0) {
      const state = await readState(db);
      const bank = state.banks.find((b) => b.connectionId === connectionId);
      patch.accounts = accountListJson(described.accounts, readAccountList(bank?.accounts));
      connection.accounts = described.accounts;
    }
    // Logged in again: whatever the phone was told about this bank is over.
    if (connection.said || (described && described.accounts.length > 0)) {
      delete connection.said;
      await saveConnections(deps, connections);
    }
    await patchConnection(db, connectionId, patch);
  } finally {
    db.close();
  }
}

/**
 * Look at every login page that is still open and finish the ones that are
 * done. The connector reports a finished page to /hook; this is the net for a
 * report that never arrived, and the only way a re-login is noticed at once
 * (the connector sends no report of its own for it). Returns how many are
 * still open.
 */
export async function checkLinks(deps: JobDeps): Promise<number> {
  const listed = await deps.kv.list({ prefix: "link:" });
  let open = 0;
  for (const key of listed.keys) {
    const token = key.name.slice("link:".length);
    const link = await getJson<StoredLink>(deps, key.name);
    if (!link) continue;
    try {
      const connector = await connectorFor(deps);
      const state = await connector.readLogin(token);
      if (link.kind === "add") {
        if (state.results.length === 0) {
          open += 1;
          continue;
        }
        await finishNewBank(deps, link, state.results);
      } else {
        const connection = link.connectionId ? (await loadConnections(deps))[link.connectionId] : undefined;
        // Done = the page was gone through (closing it is not a login: an
        // early "will want a new login soon" must stand) AND the connector
        // says the connection is fine.
        if (!connection || !state.completed || (await connector.connectionError(connection.accessToken))) {
          if (connection) open += 1;
          else await deps.kv.delete(key.name);
          continue;
        }
        await finishRelogin(deps, link.connectionId!);
      }
      await deps.kv.delete(key.name);
    } catch {
      open += 1; // tried again at the next look
    }
  }
  return open;
}

// ── The scheduled run ───────────────────────────────────────────────────────

/**
 * Every ten minutes. For each connected bank:
 *   - its first import, as soon as every account has an answer;
 *   - on the hour: an import without being told (the net), which also
 *     refreshes "last checked";
 *   - at the asking interval: a request to the connector to read the bank
 *     now. What it finds comes back to /hook, and that run imports.
 * Which run is which is read off the clock, so nothing has to be remembered.
 */
export async function tick(deps: JobDeps): Promise<void> {
  const started = deps.now();
  const at = new Date(started).toISOString();
  const minute = Math.floor(started / 60_000);
  const hourly = minute % 60 < TICK_MINUTES;
  try {
    await checkLinks(deps);
    const settings = await loadSettings(deps);
    const asking = settings.askMinutes > 0 && minute % settings.askMinutes < TICK_MINUTES;
    const connections = await loadConnections(deps);
    for (const [connectionId, connection] of Object.entries(connections)) {
      const entry: LogEntry = { at, kind: "tick", conn: connectionId.slice(0, 6) };
      try {
        let imported = false;
        if (!connection.started || hourly) {
          await syncConnection(deps, connectionId, entry, { stamp: hourly });
          imported = true;
        }
        if (asking && connection.started) {
          try {
            await (await connectorFor(deps)).askForRead(connection.accessToken);
            entry.ask = "accepted";
          } catch (error) {
            entry.ask = shortError(error);
            // Refused: this run is the net instead.
            if (!imported) await syncConnection(deps, connectionId, entry);
          }
        } else if (!imported) {
          continue; // a quiet run: nothing asked, nothing read, nothing logged
        }
      } catch (error) {
        entry.error = shortError(error);
      }
      entry.ms = deps.now() - started;
      await writeLog(deps, entry);
    }
  } catch (error) {
    await writeLog(deps, { at, kind: "tick", error: shortError(error), ms: deps.now() - started });
  }
}

// ── The connector's reports ─────────────────────────────────────────────────

async function handleReport(deps: JobDeps, body: any): Promise<void> {
  const started = deps.now();
  const type = codeOf(body?.webhook_type);
  const code = codeOf(body?.webhook_code);
  const entry: LogEntry = { at: new Date(started).toISOString(), kind: "hook", code };
  try {
    const connectionId = text(body?.item_id);
    if (type === "LINK" && code === "SESSION_FINISHED") {
      const token = text(body.link_token);
      const link = token ? await getJson<StoredLink>(deps, `link:${token}`) : null;
      const tokens: string[] = (Array.isArray(body.public_tokens) ? body.public_tokens : [body.public_token]).filter((t: unknown) => typeof t === "string" && t);
      if (link?.kind === "add" && body.status === "success" && tokens.length > 0) {
        entry.links = await finishNewBank(deps, link, tokens.map((publicToken) => ({ publicToken })));
        await deps.kv.delete(`link:${token}`);
      }
    } else if (type === "TRANSACTIONS" && code === "SYNC_UPDATES_AVAILABLE") {
      // The report's content is not trusted for anything: it only means "ask now".
      await syncConnection(deps, connectionId, entry);
    } else if (type === "ITEM" && (await loadConnections(deps))[connectionId]) {
      const reason = code === "ERROR" ? codeOf(body.error?.error_code) : code;
      if (code === "LOGIN_REPAIRED") {
        await finishRelogin(deps, connectionId);
      } else if (reason && (LOGIN_CODES.has(reason) || WARNING_CODES.has(reason))) {
        entry.error = reason;
        const db = await databaseFor(deps);
        try {
          await patchConnection(db, connectionId, { needsReconnect: true, lastError: reason });
          // The phone hears it too, once: "wants a new login", or "will want one soon".
          await noticeConnection(deps, db, connectionId, WARNING_CODES.has(reason) ? "login-soon" : "login", entry);
        } finally {
          db.close();
        }
      } else {
        return; // nothing the job acts on, nothing worth a log line
      }
    } else {
      return;
    }
  } catch (error) {
    entry.error = shortError(error);
  }
  entry.ms = deps.now() - started;
  await writeLog(deps, entry);
}

async function hook(deps: JobDeps, request: Request): Promise<Response> {
  const raw = await request.text();
  const jwt = request.headers.get("plaid-verification") ?? "";
  const keyId = webhookKeyId(jwt);
  if (!keyId) return json({ error: "unsigned" }, 401);
  try {
    // The connector's public key, by the id the signature names. Kept for a day.
    let jwk = await getJson<Record<string, unknown>>(deps, `whk:${keyId}`);
    if (!jwk) {
      jwk = await (await connectorFor(deps)).webhookKey(keyId);
      await putJson(deps, `whk:${keyId}`, jwk, { expirationTtl: 24 * 60 * 60 });
    }
    if (!(await verifyWebhook(jwt, raw, jwk, deps.now()))) return json({ error: "bad signature" }, 401);
  } catch {
    return json({ error: "cannot verify" }, 401);
  }
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "bad body" }, 400);
  }
  // Answer at once; the import goes on after the answer where the host allows it.
  const work = handleReport(deps, body);
  if (deps.defer) deps.defer(work);
  else await work;
  return json({ ok: true });
}

// ── The app's doors ─────────────────────────────────────────────────────────

/** Today as YYYYMMDD by the job's clock (UTC). */
const utcDay = (ms: number) => Number(new Date(ms).toISOString().slice(0, 10).replace(/-/g, ""));

/**
 * The first day of an import. The app sends ITS calendar day (the job's
 * clock is UTC, which is already tomorrow on an American evening); a value
 * that is not a day within one of the job's own is not believed.
 */
function importFromDayOf(value: unknown, nowMs: number): number {
  const day = Number(value);
  const near = [utcDay(nowMs - 86_400_000), utcDay(nowMs), utcDay(nowMs + 86_400_000)];
  return Number.isInteger(day) && near.includes(day) ? day : utcDay(nowMs);
}

type Door = (deps: JobDeps, body: any, origin: string) => Promise<unknown>;

const DOORS: Record<string, Door> = {
  /** "Is this its key?" (answering at all says yes) — and what the job holds. */
  async verify(deps) {
    return {
      job: JOB_NAME,
      jobVersion: JOB_VERSION,
      schemaVersion: SCHEMA_VERSION,
      connectorKeys: !!(await getJson<ConnectorKeys>(deps, "connector"))?.secret,
      database: !!(await getJson<{ token: string }>(deps, "database"))?.token,
      pushKey: !!readPushKey(await getJson(deps, "push")),
      settings: await loadSettings(deps),
      connections: Object.keys(await loadConnections(deps)).length,
    };
  },

  /** The connector's two keys, kept only once the connector itself accepted them. */
  async "connector-keys"(deps, body) {
    const keys: ConnectorKeys = { clientId: text(body?.clientId).trim(), secret: text(body?.secret).trim() };
    if (!keys.clientId || !keys.secret) throw new JobError("FAILED", "Both connector keys are needed.", 400);
    try {
      await createPlaidConnector(deps.connectorUrl, keys, deps.fetch).checkKeys();
    } catch (error) {
      if (error instanceof ConnectorError && error.code !== "UNREACHABLE") throw new JobError("CONNECTOR_REFUSED", "The connector did not accept those keys.", 409, error.code);
      throw new JobError("FAILED", "The connector could not be reached.", 502);
    }
    await putJson(deps, "connector", { ...keys, savedAt: new Date(deps.now()).toISOString() });
    return { ok: true };
  },

  /** The cloud database the import writes to, kept only once it answered. */
  async database(deps, body) {
    const url = text(body?.url).trim();
    const token = text(body?.token).trim();
    if (!/^(libsql|https):\/\/[^\s/?#]+/i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(url)) throw new JobError("FAILED", "That is not a database address.", 400);
    if (!token) throw new JobError("FAILED", "The database's token is needed.", 400);
    let version: number;
    const db = deps.openDatabase(url, token);
    try {
      version = await readVersion(db);
    } catch {
      throw new JobError("DATABASE_REFUSED", "The database did not answer the job with that address and token.", 502);
    } finally {
      db.close();
    }
    await putJson(deps, "database", { url, token, savedAt: new Date(deps.now()).toISOString() });
    return { ok: true, databaseVersion: version, schemaVersion: SCHEMA_VERSION };
  },

  /**
   * The push project's key (a Firebase service-account file, picked in
   * Settings → Bank), kept only once the push service itself accepted it:
   * with it the job can send notifications to the phone.
   */
  async "push-key"(deps, body) {
    const key = readPushKey(body);
    if (!key) throw new JobError("FAILED", "That is not a push project's key.", 400);
    try {
      await pushAccessToken(deps, key, { fresh: true });
    } catch (error) {
      await forgetPushToken(deps);
      if (error instanceof PushError && error.code !== "UNREACHABLE") throw new JobError("PUSH_REFUSED", "The push service did not accept that key.", 409, error.code);
      throw new JobError("FAILED", "The push service could not be reached.", 502);
    }
    await putJson(deps, "push", { ...key, savedAt: new Date(deps.now()).toISOString() });
    return { ok: true };
  },

  /** "Send a test": one notification to every phone that has them switched on. */
  async "push/test"(deps) {
    const key = readPushKey(await getJson(deps, "push"));
    if (!key) throw new JobError("NO_PUSH_KEY", "The job has no push key yet.");
    const db = await databaseFor(deps);
    try {
      const devices = await readDevices(db).catch(() => []);
      if (devices.length === 0) throw new JobError("NO_PHONE", "No phone has notifications switched on.");
      const outcomes: string[] = [];
      const gone: string[] = [];
      for (const device of devices) {
        const outcome = await sendPush(deps, key, device.address, { title: "Finances OS", body: "Test: your cloud job can reach this phone.", channel: PUSH_CHANNELS.alerts.id });
        outcomes.push(outcome);
        if (outcome === "gone") gone.push(device.address);
      }
      await forgetDevices(db, gone).catch(() => undefined);
      await writeLog(deps, { at: new Date(deps.now()).toISOString(), kind: "door", code: "push-test", push: pushSummary(outcomes) });
      const sent = outcomes.filter((outcome) => outcome === "sent").length;
      return { devices: devices.length, sent, gone: gone.length, failed: outcomes.find((outcome) => outcome !== "sent" && outcome !== "gone") ?? null };
    } finally {
      db.close();
    }
  },

  async settings(deps, body) {
    const current = await loadSettings(deps);
    const next: JobSettings = {
      askMinutes: ASK_MINUTES_CHOICES.includes(Number(body?.askMinutes)) && body?.askMinutes !== undefined ? Number(body.askMinutes) : current.askMinutes,
      suggestOnly: typeof body?.suggestOnly === "boolean" ? body.suggestOnly : current.suggestOnly,
    };
    await putJson(deps, "settings", next);
    return { settings: next };
  },

  /** "Add a bank": the connector's hosted login page. The bank itself arrives later, in the database. */
  async "connections/start"(deps, body, origin) {
    const connector = await connectorFor(deps);
    (await databaseFor(deps)).close(); // refuse now, not after the login, when there is nowhere to write
    let userId = await deps.kv.get("user-id");
    if (!userId) {
      userId = `fos-${newJobKey().slice(0, 20)}`;
      await deps.kv.put("user-id", userId);
    }
    const login = await connector.startLogin({ userId, webhook: `${origin}/hook` }).catch(refused);
    const link: StoredLink = { kind: "add", importFromDay: importFromDayOf(body?.today, deps.now()), createdAt: deps.now() };
    await putJson(deps, `link:${login.token}`, link, { expirationTtl: LINK_TTL_SECONDS });
    return { url: login.url };
  },

  /** "Log in again": the same page in its update form, on the existing connection. */
  async "connections/reconnect"(deps, body, origin) {
    const connectionId = text(body?.connectionId);
    const connection = (await loadConnections(deps))[connectionId];
    if (!connection) throw new JobError("UNKNOWN_CONNECTION", "The job knows no such bank connection.", 404);
    const login = await (await connectorFor(deps)).startLogin({ userId: (await deps.kv.get("user-id")) ?? "fos-user", webhook: `${origin}/hook`, accessToken: connection.accessToken }).catch(refused);
    const link: StoredLink = { kind: "update", connectionId, importFromDay: connection.importFromDay, createdAt: deps.now() };
    await putJson(deps, `link:${login.token}`, link, { expirationTtl: LINK_TTL_SECONDS });
    return { url: login.url };
  },

  /** "Remove": the connector forgets the bank, the job deletes its token and marks the row. What was imported stays. */
  async "connections/remove"(deps, body) {
    const connectionId = text(body?.connectionId);
    const connections = await loadConnections(deps);
    const connection = connections[connectionId];
    if (!connection) throw new JobError("UNKNOWN_CONNECTION", "The job knows no such bank connection.", 404);
    try {
      await (await connectorFor(deps)).remove(connection.accessToken);
    } catch (error) {
      // Already gone at the connector is as good as removed. Anything else
      // stops here: deleting the token while the connector still holds the
      // connection would leave a bank nobody can disconnect.
      const gone = error instanceof ConnectorError && ["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"].includes(error.code);
      if (!gone) throw refusedError(error);
    }
    const db = await databaseFor(deps);
    try {
      await patchConnection(db, connectionId, { removedAt: new Date(deps.now()).toISOString(), needsReconnect: false, lastError: null });
    } finally {
      db.close();
    }
    delete connections[connectionId];
    await saveConnections(deps, connections);
    return { ok: true };
  },

  /**
   * The Bank page is waiting (a login is under way, or accounts were just
   * given their answers): finish the logins that are done, and run the first
   * import of any bank that is ready for it.
   */
  async "connections/check"(deps) {
    const open = await checkLinks(deps);
    let started = 0;
    for (const [connectionId, connection] of Object.entries(await loadConnections(deps))) {
      if (connection.started) continue;
      const entry: LogEntry = { at: new Date(deps.now()).toISOString(), kind: "door", code: "check" };
      await syncConnection(deps, connectionId, entry).catch((error) => {
        entry.error = shortError(error);
      });
      if (entry.waiting === undefined) started += 1;
      await writeLog(deps, entry);
    }
    return { open, started };
  },

  /** The last runs — counts, times and codes. */
  async log(deps) {
    const entries: LogEntry[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const listed = await deps.kv.list({ prefix: "log:", cursor });
      for (const key of listed.keys) if (key.metadata) entries.push(key.metadata as LogEntry);
      if (listed.list_complete || !listed.cursor) break;
      cursor = listed.cursor;
    }
    entries.sort((a, b) => a.at.localeCompare(b.at));
    return { now: new Date(deps.now()).toISOString(), entries: entries.slice(-200) };
  },
};

function refusedError(error: unknown): JobError {
  if (error instanceof JobError) return error;
  if (error instanceof ConnectorError && error.code !== "UNREACHABLE") return new JobError("CONNECTOR_REFUSED", "The connector said no.", 409, error.code);
  return new JobError("FAILED", "The connector could not be reached.", 502);
}
const refused = (error: unknown): never => {
  throw refusedError(error);
};

async function door(deps: JobDeps, request: Request, name: string, origin: string): Promise<Response> {
  const key = await deps.kv.get("job-key");
  if (!key) return failure(new JobError("NOT_CLAIMED", "This job has no key yet. Open its address in a browser first.", 409));
  const raw = await request.text();
  const time = request.headers.get("x-fos-time") ?? "";
  const signature = request.headers.get("x-fos-signature") ?? "";
  // The signature first: a stranger learns nothing about the job's clock.
  if (!sameSecret(signature, await requestSignature(key, time, name, raw))) return failure(new JobError("WRONG_KEY", "The request was not signed with this job's key.", 401));
  if (!/^\d{10,16}$/.test(time) || Math.abs(deps.now() - Number(time)) > REQUEST_MAX_AGE_MS) return failure(new JobError("STALE", "The request's time is more than five minutes from the job's clock.", 401));
  const handler = Object.prototype.hasOwnProperty.call(DOORS, name) ? DOORS[name] : undefined;
  if (!handler) return failure(new JobError("FAILED", "No such door.", 404));
  let body: unknown = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return failure(new JobError("FAILED", "The request's body is not JSON.", 400));
  }
  try {
    return json(await handler(deps, body, origin));
  } catch (error) {
    if (error instanceof JobError) return failure(error);
    // Never the raw message: it may quote an address or a token.
    return failure(new JobError("FAILED", `The job could not do that (${shortError(error)}).`, 500));
  }
}

// ── The job's own page ──────────────────────────────────────────────────────

const page = (body: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Finances OS bank job</title>` +
      `<style>body{font:16px/1.5 system-ui,sans-serif;background:#0f172a;color:#e2e8f0;max-width:34rem;margin:12vh auto;padding:0 1.25rem}h1{font-size:1.3rem}code{display:block;background:#1e293b;border:1px solid #334155;border-radius:8px;padding:.9rem;margin:1rem 0;font-size:.95rem;word-break:break-all;user-select:all}button{font:inherit;font-weight:700;background:#6366f1;color:#fff;border:0;border-radius:8px;padding:.6rem 1.1rem;cursor:pointer}p{color:#94a3b8}</style></head><body>${body}</body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );

/**
 * How the job's key comes to exist without a terminal: the job makes it and
 * shows it ONCE. Showing it takes a button (a POST), so a link preview or a
 * crawler that merely opens the address cannot take the key away.
 */
async function ownPage(deps: JobDeps, request: Request): Promise<Response> {
  const claimed = !!(await deps.kv.get("job-key"));
  if (request.method === "GET") {
    return claimed
      ? page(`<h1>Finances OS bank job</h1><p>This job is set up. Its key was shown once and cannot be shown again.</p><p>Lost it? Delete the entry <b>job-key</b> in this job's storage (your Cloudflare dashboard → Storage &amp; Databases → KV), then open this page again.</p>`)
      : page(`<h1>Finances OS bank job</h1><p>This job is running and has no key yet. The key is what lets your Finances OS app — and nothing else — talk to it.</p><form method="post" action="/claim"><button type="submit">Show my key</button></form><p>It is shown once. Have Finances OS open at Settings → Bank.</p>`);
  }
  if (claimed) return page(`<h1>Finances OS bank job</h1><p>This job already has a key. It was shown once and cannot be shown again.</p>`, 409);
  const key = newJobKey();
  await deps.kv.put("job-key", key);
  return page(`<h1>Your job's key</h1><p>Copy it into Finances OS → Settings → Bank, together with this page's address. <b>It will not be shown again.</b></p><code>${key}</code><p>Treat it like a password: do not paste it anywhere else.</p>`);
}

// ── Everything that arrives over HTTP ───────────────────────────────────────

export async function handleRequest(deps: JobDeps, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/" && request.method === "GET") return ownPage(deps, request);
  if (path === "/claim" && request.method === "POST") return ownPage(deps, request);

  if (path === "/whoami" && request.method === "GET") {
    const nonce = url.searchParams.get("nonce") ?? "";
    if (!/^[0-9a-f]{32,64}$/.test(nonce)) return json({ error: "bad nonce" }, 400);
    const key = await deps.kv.get("job-key");
    return json({ job: JOB_NAME, jobVersion: JOB_VERSION, proof: key ? await whoamiProof(key, nonce) : null });
  }

  if (path === "/hook" && request.method === "POST") return hook(deps, request);
  if (path.startsWith("/app/") && request.method === "POST") return door(deps, request, path.slice("/app/".length), url.origin);
  return json({ error: "not found" }, 404);
}
