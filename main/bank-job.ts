/**
 * bank-job.ts — the ONE place the desktop talks to the cloud job of the bank
 * import (plans/bank-import.md → "The Bank page", "Connections in Settings").
 *
 * The app never talks to the bank or to the bank connector itself. It talks
 * to the user's own small cloud job, which is the only holder of the
 * connector's secret and of the read-only bank tokens. Everything the Bank
 * page and Settings need from that job goes through the calls of
 * `BankJob` below, and nothing else in the app knows how the job is reached.
 *
 *   verify()               "is this address the job, and is this its key?"
 *   setConnectorKeys(keys) hand the connector's two keys to the job (typed
 *                          once in Settings; the app does not keep them)
 *   startConnection()      "Add a bank": the job asks the connector for its
 *                          hosted login page and hands back that address
 *   startReconnect(id)     "Log in again": the same page in its update form
 *   removeConnection(id)   "Remove": the connector forgets the connection,
 *                          the job deletes its token and marks the row
 *   setDatabase(db)        hand the job the cloud database it writes to (the
 *                          address and token this PC already holds for sync)
 *   setSettings(s)         how often the job asks for a read; whether rules
 *                          assign by themselves or only suggest
 *   checkConnections()     "look now": finish a login that is done, start a
 *                          bank's first import once its accounts have answers
 *   setPushKey(key)        hand the push project's key to the job (picked
 *                          once in Settings; the app does not keep it): with
 *                          it the job can notify the phone
 *   sendTestPush()         one test notification to every phone that has
 *                          notifications switched on
 *
 * WHAT A CALL DOES NOT DO. The job answers a start with an ADDRESS, not with
 * a bank: the login happens on the connector's and the bank's own pages, and
 * when it is done the job itself writes the connection (a `BankSync` row with
 * its accounts) into the database. The desktop sees that row arrive like any
 * other row — through the ordinary sync. So the Bank page never gets a bank
 * back from this module; it watches the `BankSync` list.
 *
 * ONE FUNCTION REACHES THE JOB. `BankJob` is built on a `BankJobTransport`:
 * a function that takes a door's name and a body and returns the job's
 * answer. There are two: the real one (main/bank-job-transport.ts — HTTPS,
 * the job PROVES it is the job before anything is sent to it, and the key
 * itself is never sent: the lesson of the spike's misdirected keys), and the
 * made-up stand-in (main/bank-job-standin.ts — no network, made-up banks, for
 * the tests and the demo app). `transportFor` below picks.
 *
 * No Electron imports. The one import below is the stand-in, which is only
 * ever CALLED when the environment switches it on (see `transportFor`). The
 * two files import each other; that is safe because neither uses the other
 * while it loads, only inside functions.
 */
import { standInTransport } from "./bank-job-standin";
import { httpsTransport } from "./bank-job-transport";

/** The doors of the cloud job the desktop knocks on (cloud/job/src/job.ts → DOORS, under these names). */
export type BankJobDoor =
  | "verify"
  | "connector-keys"
  | "database"
  | "settings"
  | "connections/start"
  | "connections/reconnect"
  | "connections/remove"
  | "connections/check"
  | "push-key"
  | "push/test";

/** One request to the job: the door and its body in, the job's JSON answer out. Throws `BankJobError` when the job says no. */
export type BankJobTransport = (door: BankJobDoor, body: Record<string, unknown>) => Promise<unknown>;

/**
 * Why a call to the job failed, as a code the app can word for the user:
 *
 *   UNREACHABLE       nothing answered at the address (offline, a typo)
 *   NOT_THE_JOB       something answered, but it could not prove it is the job
 *   WRONG_KEY         it is the job, and the key is not its key
 *   NOT_CLAIMED       it is a job nobody has asked for its key yet
 *   STALE             this PC's clock and the job's are more than five minutes apart
 *   NO_CONNECTOR_KEYS the job has no connector keys yet (or they were refused)
 *   NO_DATABASE       the job has not been handed the cloud database yet
 *   DATABASE_REFUSED  the cloud database did not answer the job
 *   CONNECTOR_REFUSED the connector said no (its code is in `detail`: a
 *                     wrong key, the plan's limit of connections, …)
 *   UNKNOWN_CONNECTION the job knows no connection with that id
 *   PUSH_REFUSED      the push service did not accept the push project's key
 *                     (its code is in `detail`)
 *   NO_PUSH_KEY       the job has no push key yet
 *   NO_PHONE          no phone has notifications switched on
 *   NOT_AVAILABLE     this build has no way to reach a job (see `transportFor`)
 *   FAILED            anything else
 */
export type BankJobErrorCode =
  | "UNREACHABLE"
  | "NOT_THE_JOB"
  | "WRONG_KEY"
  | "NOT_CLAIMED"
  | "STALE"
  | "NO_CONNECTOR_KEYS"
  | "NO_DATABASE"
  | "DATABASE_REFUSED"
  | "CONNECTOR_REFUSED"
  | "UNKNOWN_CONNECTION"
  | "PUSH_REFUSED"
  | "NO_PUSH_KEY"
  | "NO_PHONE"
  | "NOT_AVAILABLE"
  | "FAILED";

export class BankJobError extends Error {
  constructor(
    public readonly code: BankJobErrorCode,
    message: string,
    /** The connector's own error CODE when it was the one that refused (never its message text). */
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "BankJobError";
  }
}

/** What the job says about itself when the address and key are right. */
export interface BankJobFacts {
  /** The job's own version, for the Settings row ("stand-in" for the stand-in). */
  jobVersion: string;
  /** True when the job already holds the connector's keys. */
  connectorKeys: boolean;
  /** True when the job holds a cloud database to write to. */
  database: boolean;
  /** The schema version the job was built for; it writes to no other. Null when it did not say. */
  schemaVersion: number | null;
  /**
   * True when the job holds a push project's key and can notify the phone.
   * NULL when it did not say: a job deployed before it could send
   * notifications, which has to be deployed again first.
   */
  pushKey: boolean | null;
  settings: BankJobSettings;
}

/** The three values of a push project's key file (a Firebase service account) the job needs. */
export interface BankPushKey {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** What "send a test" did. */
export interface BankPushTest {
  /** Phones that have notifications switched on. */
  devices: number;
  /** Of those, how many the push service took the test for. */
  sent: number;
  /** Phones the push service no longer knows (the job forgot them). */
  gone: number;
  /** The push service's code for another failure, or null. */
  failed: string | null;
}

/** How the job works, as far as the user decides it (cloud/job/src/job.ts → JobSettings). */
export interface BankJobSettings {
  /** Minutes between requests to the connector to read the bank; 0 = never ask. */
  askMinutes: number;
  /** Rules suggest and never assign: every imported transaction waits in the inbox. */
  suggestOnly: boolean;
}

/** What a job that says nothing about its settings is taken to do: the careful choice. */
export const DEFAULT_BANK_JOB_SETTINGS: BankJobSettings = { askMinutes: 30, suggestOnly: true };
/** The intervals the job accepts. */
export const BANK_ASK_MINUTES = [0, 10, 30, 60, 180] as const;

function readSettings(value: unknown): BankJobSettings {
  const raw = (value ?? {}) as { askMinutes?: unknown; suggestOnly?: unknown };
  return {
    askMinutes: (BANK_ASK_MINUTES as readonly number[]).includes(Number(raw.askMinutes)) ? Number(raw.askMinutes) : DEFAULT_BANK_JOB_SETTINGS.askMinutes,
    suggestOnly: typeof raw.suggestOnly === "boolean" ? raw.suggestOnly : DEFAULT_BANK_JOB_SETTINGS.suggestOnly,
  };
}

/** The answer to "Add a bank" / "Log in again". */
export interface BankJobLink {
  /**
   * The connector's hosted login page, to open in the system browser. Null
   * when there is nothing to open (the stand-in: its made-up login "happens"
   * by itself a moment later).
   */
  url: string | null;
}

export interface BankJob {
  verify(): Promise<BankJobFacts>;
  setConnectorKeys(keys: { clientId: string; secret: string }): Promise<void>;
  /** `today`: this PC's calendar day (YYYYMMDD) — the first day the new bank is imported from. */
  startConnection(today: number): Promise<BankJobLink>;
  startReconnect(connectionId: string): Promise<BankJobLink>;
  removeConnection(connectionId: string): Promise<void>;
  setDatabase(database: { url: string; token: string }): Promise<void>;
  setSettings(settings: Partial<BankJobSettings>): Promise<BankJobSettings>;
  /** How many login pages are still open, after the job looked. */
  checkConnections(): Promise<{ open: number }>;
  setPushKey(key: BankPushKey): Promise<void>;
  sendTestPush(): Promise<BankPushTest>;
}

/** A link is only ever an https address (or nothing): never open what the job's answer does not clearly make one. */
function readLink(answer: unknown): BankJobLink {
  const url = (answer as { url?: unknown } | null)?.url;
  return { url: typeof url === "string" && /^https:\/\//i.test(url) ? url : null };
}

/** The calls, on any transport. All knowledge of door names and answer shapes is here. */
export function createBankJob(transport: BankJobTransport): BankJob {
  return {
    async verify() {
      const answer = (await transport("verify", {})) as { jobVersion?: unknown; connectorKeys?: unknown; database?: unknown; schemaVersion?: unknown; pushKey?: unknown; settings?: unknown } | null;
      return {
        jobVersion: typeof answer?.jobVersion === "string" ? answer.jobVersion : "unknown",
        connectorKeys: answer?.connectorKeys === true,
        database: answer?.database === true,
        schemaVersion: Number.isInteger(answer?.schemaVersion) ? Number(answer?.schemaVersion) : null,
        pushKey: typeof answer?.pushKey === "boolean" ? answer.pushKey : null,
        settings: readSettings(answer?.settings),
      };
    },
    async setConnectorKeys(keys) {
      await transport("connector-keys", { clientId: keys.clientId, secret: keys.secret });
    },
    async startConnection(today) {
      return readLink(await transport("connections/start", { today }));
    },
    async startReconnect(connectionId) {
      return readLink(await transport("connections/reconnect", { connectionId }));
    },
    async removeConnection(connectionId) {
      await transport("connections/remove", { connectionId });
    },
    async setDatabase(database) {
      await transport("database", { url: database.url, token: database.token });
    },
    async setSettings(settings) {
      return readSettings(((await transport("settings", { ...settings })) as { settings?: unknown } | null)?.settings);
    },
    async checkConnections() {
      const answer = (await transport("connections/check", {})) as { open?: unknown } | null;
      return { open: Number(answer?.open) || 0 };
    },
    async setPushKey(key) {
      await transport("push-key", { projectId: key.projectId, clientEmail: key.clientEmail, privateKey: key.privateKey });
    },
    async sendTestPush() {
      const answer = (await transport("push/test", {})) as { devices?: unknown; sent?: unknown; gone?: unknown; failed?: unknown } | null;
      return { devices: Number(answer?.devices) || 0, sent: Number(answer?.sent) || 0, gone: Number(answer?.gone) || 0, failed: typeof answer?.failed === "string" ? answer.failed : null };
    },
  };
}

// ── Which transport ─────────────────────────────────────────────────────────

/**
 * True when the made-up stand-in answers instead of a real job. Switched on
 * by the environment only (scripts/demo/serve.ts and the tests set it), never
 * by anything the user types — the installed app can not end up on it.
 */
export function isBankStandInEnabled(): boolean {
  return process.env.FINANCES_OS_BANK_STANDIN === "1";
}

let transportOverride: ((address: string, key: string) => BankJobTransport) | null = null;

/** Tests: answer the job's doors with this instead (null = back to normal). */
export function __setBankJobTransportForTests(make: ((address: string, key: string) => BankJobTransport) | null): void {
  transportOverride = make;
}

/**
 * The transport for a job at `address` with `key`: the real one
 * (main/bank-job-transport.ts), unless the environment switched the made-up
 * stand-in on or a test put its own in.
 */
function transportFor(address: string, key: string): BankJobTransport {
  if (transportOverride) return transportOverride(address, key);
  if (isBankStandInEnabled()) return standInTransport(address, key);
  return httpsTransport(address, key);
}

/** The job at `address`, reached with `key`. */
export async function bankJobAt(address: string, key: string): Promise<BankJob> {
  return createBankJob(transportFor(address, key));
}
