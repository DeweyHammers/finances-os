/**
 * bank-job.ts — the ONE place the desktop talks to the cloud job of the bank
 * import (plans/bank-import.md → "The Bank page", "Connections in Settings").
 *
 * The app never talks to the bank or to the bank connector itself. It talks
 * to the user's own small cloud job, which is the only holder of the
 * connector's secret and of the read-only bank tokens. Everything the Bank
 * page and Settings need from that job goes through the five calls of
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
 *
 * WHAT A CALL DOES NOT DO. The job answers a start with an ADDRESS, not with
 * a bank: the login happens on the connector's and the bank's own pages, and
 * when it is done the job itself writes the connection (a `BankSync` row with
 * its accounts) into the database. The desktop sees that row arrive like any
 * other row — through the ordinary sync. So the Bank page never gets a bank
 * back from this module; it watches the `BankSync` list.
 *
 * THE TRANSPORT IS THE ONLY THING PART 4 SWAPS. `BankJob` is built on a
 * `BankJobTransport`: one function that takes a door's name and a body and
 * returns the job's answer. Today the only transport is the made-up stand-in
 * (main/bank-job-standin.ts — no network, made-up banks, for the tests and
 * the browser check). The real one (HTTPS to the job's address, the key in a
 * header, and the job PROVING it is the job before anything secret is sent —
 * the lesson of the spike's misdirected keys) is written together with the
 * job's doors in part 4 and goes into `transportFor` below. No screen, route
 * or test changes for that.
 *
 * No Electron imports. The one import below is the stand-in, which is only
 * ever CALLED when the environment switches it on (see `transportFor`). The
 * two files import each other; that is safe because neither uses the other
 * while it loads, only inside functions.
 */
import { standInTransport } from "./bank-job-standin";

/** The doors of the cloud job the desktop knocks on. Part 4 builds them on the job under these names. */
export type BankJobDoor = "verify" | "connector-keys" | "connections/start" | "connections/reconnect" | "connections/remove";

/** One request to the job: the door and its body in, the job's JSON answer out. Throws `BankJobError` when the job says no. */
export type BankJobTransport = (door: BankJobDoor, body: Record<string, unknown>) => Promise<unknown>;

/**
 * Why a call to the job failed, as a code the app can word for the user:
 *
 *   UNREACHABLE       nothing answered at the address (offline, a typo)
 *   NOT_THE_JOB       something answered, but it could not prove it is the job
 *   WRONG_KEY         it is the job, and the key is not its key
 *   NO_CONNECTOR_KEYS the job has no connector keys yet (or they were refused)
 *   CONNECTOR_REFUSED the connector said no (its code is in `detail`: a
 *                     wrong key, the plan's limit of connections, …)
 *   UNKNOWN_CONNECTION the job knows no connection with that id
 *   NOT_AVAILABLE     this build has no way to reach a job (see `transportFor`)
 *   FAILED            anything else
 */
export type BankJobErrorCode =
  | "UNREACHABLE"
  | "NOT_THE_JOB"
  | "WRONG_KEY"
  | "NO_CONNECTOR_KEYS"
  | "CONNECTOR_REFUSED"
  | "UNKNOWN_CONNECTION"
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
  startConnection(): Promise<BankJobLink>;
  startReconnect(connectionId: string): Promise<BankJobLink>;
  removeConnection(connectionId: string): Promise<void>;
}

/** A link is only ever an https address (or nothing): never open what the job's answer does not clearly make one. */
function readLink(answer: unknown): BankJobLink {
  const url = (answer as { url?: unknown } | null)?.url;
  return { url: typeof url === "string" && /^https:\/\//i.test(url) ? url : null };
}

/** The five calls, on any transport. All knowledge of door names and answer shapes is here. */
export function createBankJob(transport: BankJobTransport): BankJob {
  return {
    async verify() {
      const answer = (await transport("verify", {})) as { jobVersion?: unknown; connectorKeys?: unknown } | null;
      return { jobVersion: typeof answer?.jobVersion === "string" ? answer.jobVersion : "unknown", connectorKeys: answer?.connectorKeys === true };
    },
    async setConnectorKeys(keys) {
      await transport("connector-keys", { clientId: keys.clientId, secret: keys.secret });
    },
    async startConnection() {
      return readLink(await transport("connections/start", {}));
    },
    async startReconnect(connectionId) {
      return readLink(await transport("connections/reconnect", { connectionId }));
    },
    async removeConnection(connectionId) {
      await transport("connections/remove", { connectionId });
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
 * The transport for a job at `address` with `key`.
 *
 * PART 4 PUTS THE REAL ONE HERE: an HTTPS transport that (1) makes the
 * address prove it is the job without being sent the key, then (2) signs each
 * request with the key. Until then a build without the stand-in says plainly
 * that it cannot reach a job, instead of pretending.
 */
function transportFor(address: string, key: string): BankJobTransport {
  if (transportOverride) return transportOverride(address, key);
  if (isBankStandInEnabled()) return standInTransport(address, key);
  return async () => {
    throw new BankJobError("NOT_AVAILABLE", "This version of the app cannot talk to a cloud job yet.");
  };
}

/** The job at `address`, reached with `key`. */
export async function bankJobAt(address: string, key: string): Promise<BankJob> {
  return createBankJob(transportFor(address, key));
}
