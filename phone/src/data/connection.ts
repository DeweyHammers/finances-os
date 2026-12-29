/**
 * connection.ts — the phone's link to the user's cloud database: the saved
 * URL + token, the schema check, the data store, and the status the bottom
 * line of the screen shows. No React in here (ConnectionProvider.tsx is the
 * React side), and every outside thing — the storage, the way a connection is
 * opened, the clock — is passed in, so the whole file is tested without a
 * phone, a browser or a network (connection.test.ts).
 *
 * The phone has NO local database (plans/phone-app.md → "Connectivity"): every
 * read and write is a request to the cloud. So its status is about the
 * connection, not about a sync:
 *
 *   notSetUp      no URL saved → the hint to open Settings
 *   connecting    the app just started (the saved URL is still being read) or
 *                 a first check is running (cold start, or the Connect button)
 *   connected     the last request succeeded
 *   offline       the last request failed → nothing can be written
 *   updateNeeded  the database's schema version is not this app's
 *
 * ── The schema rule (the one thing that must never go wrong) ──
 * The shared `DataStore` prepares a database on first use: it CREATES the
 * whole schema in an empty one and MIGRATES an older one. That is right for
 * the desktop's own file and wrong for a phone: it would build tables in a
 * mistyped database, or change the cloud's shape behind the desktop's back
 * (spike finding, Nov 2026). So here:
 *   1. the version is read on the BARE connection, before any store exists;
 *   2. a store is only built when the version equals this app's exactly;
 *   3. and the store gets a guarded connection that refuses every statement
 *      that would change the database's structure — so even a bug in step 1
 *      or 2 cannot make the phone create or migrate anything.
 */
import { DataError, DataStore, SCHEMA_VERSION, getSchemaVersion } from "../../../shared/data";
import type { Row, SqlConnection, SqlExecutor, SqlValue } from "../../../shared/data";

// ── Types ───────────────────────────────────────────────────────────────────

export type ConnectionState = "notSetUp" | "connecting" | "connected" | "offline" | "updateNeeded";

export interface ConnectionStatus {
  state: ConnectionState;
  /** A URL + token are saved on this phone (Settings shows the connection, not the form). */
  configured: boolean;
  /** The saved database's host name, for display. Never the token. */
  host: string | null;
  /** When a request last succeeded (ms since 1970). */
  lastOkAt: number | null;
  /** Why the last request failed, in words for the user. */
  lastError: string | null;
  /** Set while the database's version differs from this app's. */
  gate: { database: number; app: number } | null;
  /** A check is running right now (the status dot pulses). */
  checking: boolean;
}

export interface SavedSettings {
  url: string;
  token: string;
}

/** Where the URL + token are kept (settings-storage.ts on the phone). */
export interface SettingsStorage {
  load(): Promise<SavedSettings | null>;
  save(settings: SavedSettings): Promise<void>;
  clear(): Promise<void>;
}

export interface ConnectionDeps {
  storage: SettingsStorage;
  /** Open a connection (turso-executor.ts → openTurso). Sends nothing yet. */
  open(url: string, token: string): SqlConnection;
  now?: () => number;
}

/** A failure the user can do something about; `message` is shown as it is. */
export class ConnectError extends Error {}

// ── What a database is, from the phone's point of view ──────────────────────

export type DatabaseFacts =
  | { kind: "ok" }
  /** No tables at all: not a Finances OS database (yet). */
  | { kind: "empty" }
  /** Written by another schema version than this app's. */
  | { kind: "mismatch"; database: number };

/**
 * Look at a database WITHOUT changing it: two or three SELECTs on the bare
 * connection. Run before any `DataStore` exists, and again on every status
 * check, so a desktop update that migrates the cloud is noticed while the
 * phone app is open.
 */
export async function inspectDatabase(db: SqlExecutor): Promise<DatabaseFacts> {
  const version = await getSchemaVersion(db);
  if (version === SCHEMA_VERSION) return { kind: "ok" };
  if (version === 0) {
    const tables = await db.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' LIMIT 1");
    if (tables.length === 0) return { kind: "empty" };
  }
  return { kind: "mismatch", database: version };
}

/** Statements that change a database's structure or its version stamp. */
const STRUCTURE_CHANGE = /^\s*(CREATE|ALTER|DROP)\b|\bINTO\s+"?SchemaVersion"?/i;

/**
 * The connection a `DataStore` gets on the phone: everything passes through
 * except statements that would create, alter or drop anything, or stamp a
 * schema version. With matching versions the store never sends one; this is
 * the lock on the door in case it ever would.
 */
export function refuseStructureChanges(connection: SqlConnection): SqlConnection {
  return {
    exec(sql: string, params?: SqlValue[]): Promise<Row[]> {
      if (STRUCTURE_CHANGE.test(sql)) {
        return Promise.reject(new Error("The phone app never changes the database's structure. Update the desktop app first."));
      }
      return connection.exec(sql, params);
    },
    close: () => connection.close(),
  };
}

// ── Words ───────────────────────────────────────────────────────────────────

/** The URL forms Turso hands out, plus http for the local mock (same rule as the desktop's). */
export function isValidDatabaseUrl(url: string): boolean {
  return /^(libsql|https?):\/\/[^\s/?#]+(\/[^\s]*)?$/i.test(url.trim());
}

/** `libsql://my-db.turso.io` → `my-db.turso.io`; the text as typed when it is no URL. */
export function hostOf(url: string): string {
  try {
    return new URL(url.trim().replace(/^libsql:/i, "https:")).host;
  } catch {
    return url.trim();
  }
}

/**
 * Did the REQUEST fail (network, server, token), as opposed to the database
 * answering "no" (a rule of the data layer, a constraint)? Only the first
 * kind says anything about the connection.
 */
export function isConnectionFailure(error: unknown): boolean {
  if (error instanceof DataError) return false;
  const code = String((error as { code?: unknown })?.code ?? "");
  return !code.startsWith("SQLITE_");
}

/** A failed request in words the user can act on. Never contains the token. */
export function explainFailure(error: unknown): string {
  const err = error as { message?: string; cause?: { message?: string } };
  const text = `${err?.message ?? String(error)} ${err?.cause?.message ?? ""}`;
  if (/\b401\b|\b403\b|unauthori[sz]ed|forbidden|invalid.*token|token.*(invalid|expired)/i.test(text)) {
    return "The token was not accepted. Copy it again from Turso.";
  }
  if (/\b404\b|not found/i.test(text)) {
    return "There is no database at this address. Check the URL.";
  }
  if (/failed to fetch|fetch failed|networkerror|network error|load failed|timed? ?out|ENOTFOUND|ECONNREFUSED/i.test(text)) {
    return UNREACHABLE_TEXT;
  }
  return (err?.message ?? String(error)).slice(0, 200);
}

/** What explainFailure says when the request never got an answer (exported so a screen can recognise it). */
export const UNREACHABLE_TEXT = "Can't reach the database. Check the URL and your connection.";

const EMPTY_DATABASE =
  "This database has no Finances OS data yet. Connect the desktop app to it first (Settings → Phone & sync), then try again. Nothing was changed.";

// ── The connection ──────────────────────────────────────────────────────────

const NOT_SET_UP: ConnectionStatus = { state: "notSetUp", configured: false, host: null, lastOkAt: null, lastError: null, gate: null, checking: false };

/**
 * What the app shows until start() has read the phone's storage. That read
 * takes a moment on a cold start, and nobody knows yet whether a database is
 * set up: starting on NOT_SET_UP flashed "Connect to your database" at a user
 * who had connected long ago (user report, Dec 29 2026).
 */
const STARTING: ConnectionStatus = { ...NOT_SET_UP, state: "connecting" };

export class Connection {
  private readonly storage: SettingsStorage;
  private readonly open: ConnectionDeps["open"];
  private readonly now: () => number;

  private status: ConnectionStatus = STARTING;
  private readonly listeners = new Set<() => void>();

  private settings: SavedSettings | null = null;
  private connection: SqlConnection | null = null;
  private dataStore: DataStore | null = null;
  /** One check / connect / forget at a time, in the order they were asked for. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Raised by forget and connect: an answer from an older connection is dropped. */
  private epoch = 0;

  constructor(deps: ConnectionDeps) {
    this.storage = deps.storage;
    this.open = deps.open;
    this.now = deps.now ?? Date.now;
  }

  // ── For React (useSyncExternalStore) ──

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getStatus = (): ConnectionStatus => this.status;

  private set(patch: Partial<ConnectionStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of Array.from(this.listeners)) listener();
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  // ── Life cycle ──

  /** App start: read the saved settings and, when there are any, check the database. */
  start(): Promise<void> {
    return this.serial(async () => {
      // Storage that cannot be read counts as "nothing saved": the hint to open
      // Settings is something the user can act on, an endless "Connecting…" is not.
      const saved = await this.storage.load().catch(() => null);
      if (!saved) {
        this.set(NOT_SET_UP);
        return;
      }
      this.settings = saved;
      this.set({ state: "connecting", configured: true, host: hostOf(saved.url), lastError: null });
      await this.checkNow();
    });
  }

  /**
   * The Connect button. Looks at the database first and saves the two values
   * only when it is a Finances OS database that answered — a typo, a wrong
   * token or an empty database leaves the phone exactly as it was and throws
   * a `ConnectError` whose message says what to fix.
   */
  connect(url: string, token: string): Promise<void> {
    return this.serial(async () => {
      const candidate = { url: url.trim(), token: token.trim() };
      if (!isValidDatabaseUrl(candidate.url)) {
        throw new ConnectError("Enter the database URL as Turso shows it (libsql://… or https://…).");
      }
      if (!candidate.token) throw new ConnectError("Enter the database token.");

      const before = this.status;
      this.set({ state: "connecting", host: hostOf(candidate.url), lastError: null, checking: true });
      const probe = this.open(candidate.url, candidate.token);
      let facts: DatabaseFacts;
      try {
        facts = await inspectDatabase(probe);
      } catch (e) {
        await probe.close().catch(() => undefined);
        this.set({ ...before, checking: false });
        throw new ConnectError(explainFailure(e));
      }
      if (facts.kind === "empty") {
        await probe.close().catch(() => undefined);
        this.set({ ...before, checking: false });
        throw new ConnectError(EMPTY_DATABASE);
      }

      // It is the user's database: remember it and switch over.
      await this.storage.save(candidate);
      await this.dropConnection();
      this.epoch += 1;
      this.settings = candidate;
      this.connection = probe;
      this.set({ configured: true });
      this.applyFacts(facts);
    });
  }

  /** "Forget this device": the URL and token are removed from the phone. The database is not touched. */
  forget(): Promise<void> {
    return this.serial(async () => {
      this.epoch += 1;
      await this.storage.clear();
      await this.dropConnection();
      this.settings = null;
      this.set(NOT_SET_UP);
    });
  }

  /** Ask the database how it is (every 30 s while the app is open, and on a tap of the status line). */
  check(): Promise<void> {
    return this.serial(() => this.checkNow());
  }

  private async checkNow(): Promise<void> {
    const settings = this.settings;
    if (!settings) return;
    const epoch = this.epoch;
    this.set({ checking: true });
    try {
      this.connection ??= this.open(settings.url, settings.token);
      const facts = await inspectDatabase(this.connection);
      if (epoch !== this.epoch) return;
      this.applyFacts(facts);
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.set({ state: "offline", lastError: explainFailure(e), checking: false });
    }
  }

  /** Turn what the database said into the status, and build or drop the store. */
  private applyFacts(facts: DatabaseFacts): void {
    if (facts.kind === "ok") {
      if (!this.dataStore && this.connection) this.dataStore = new DataStore(refuseStructureChanges(this.connection));
      this.set({ state: "connected", lastOkAt: this.now(), lastError: null, gate: null, checking: false });
      return;
    }
    // Not this app's version (or emptied since): no store, so nothing can be
    // read wrongly or written at all until the two apps agree again.
    this.dataStore = null;
    const database = facts.kind === "mismatch" ? facts.database : 0;
    this.set({
      state: "updateNeeded",
      lastOkAt: this.now(),
      lastError: null,
      gate: { database, app: SCHEMA_VERSION },
      checking: false,
    });
  }

  private async dropConnection(): Promise<void> {
    const old = this.connection;
    this.connection = null;
    this.dataStore = null;
    if (old) await old.close().catch(() => undefined);
  }

  // ── Data ──

  /** May screens read and write right now? */
  get ready(): boolean {
    return this.dataStore !== null && this.status.state === "connected";
  }

  /**
   * Run one data-layer call. Every screen goes through here, so every request
   * also tells the status line whether the database answered: a success is a
   * "checked just now", a failed REQUEST turns the line to Offline at once
   * (a rule of the data layer or a constraint does not — the database
   * answered).
   */
  async run<T>(call: (store: DataStore) => Promise<T>): Promise<T> {
    const store = this.dataStore;
    if (!store) throw new ConnectError(this.status.lastError ?? "Not connected to your database.");
    const epoch = this.epoch;
    try {
      const result = await call(store);
      if (epoch === this.epoch && this.status.state !== "updateNeeded") {
        this.set({ state: "connected", lastOkAt: this.now(), lastError: null });
      }
      return result;
    } catch (e) {
      if (epoch === this.epoch && isConnectionFailure(e)) {
        this.set({ state: "offline", lastError: explainFailure(e) });
      }
      throw e;
    }
  }
}
