/**
 * Renderer side of the bank import's set-up (main/bank.ts): is the connection
 * to the cloud job set up, the two forms of Settings → Bank, and the Bank
 * page's Add / Log in again / Remove. Like sync-api.ts these bypass Refine,
 * because none of them is a resource.
 *
 * The keys travel only in a POST body and are never read back: every answer
 * is the status (the job's address and two yes / no facts) or the address of
 * a login page to open.
 *
 * What is NOT here: the banks themselves (`BankSync` rows, written by the
 * job), which app account a bank account feeds (`Account.bankAccountId`) and
 * the rules (`BankRule`). Those are ordinary rows read and saved through
 * Refine and `POST /api/batch` — see lib/bank-connections.ts.
 */
import { API_URL } from "./api-url";

/** What the page and Settings may know about the set-up. Never a key. */
export interface BankStatus {
  /** The cloud job's address and key are saved on this PC. */
  configured: boolean;
  /** The job's address (not a secret), or null. */
  jobUrl: string | null;
  /** When the connector's keys were handed to the job (ISO), or null: not yet. */
  connectorKeysSavedAt: string | null;
  /** This PC syncs with a cloud database — the one the job writes what it imports into. */
  syncConfigured: boolean;
  /** The job holds that database's current address and token. */
  databaseHandedOver: boolean;
  /** Everything is in place: "Add a bank" may be offered. */
  ready: boolean;
  /** When the push project's key was handed to the job (ISO), or null: the job cannot notify a phone yet. */
  pushKeySavedAt: string | null;
  /** The made-up stand-in answers instead of a real job (the demo app, tests). */
  standIn: boolean;
}

/** How the job imports, as far as the user decides it. */
export interface BankJobSettings {
  /** Minutes between requests to the connector to read the bank; 0 = never ask (it still looks once an hour). */
  askMinutes: number;
  /** Rules suggest and never assign: every imported transaction waits in the inbox. */
  suggestOnly: boolean;
}

/** What the job says about itself (asked now, over the network). */
export interface BankJobFacts {
  jobVersion: string;
  /** The database version the job was built for; null when it did not say. */
  schemaVersion: number | null;
  connectorKeys: boolean;
  database: boolean;
  /** The job holds a push key. Null = it did not say: a job from before notifications, to be deployed again. */
  pushKey: boolean | null;
  settings: BankJobSettings;
}

/** What "Send a test" did. */
export interface BankPushTest {
  /** Phones that have notifications switched on. */
  devices: number;
  /** Of those, how many the push service took the test for. */
  sent: number;
  /** Phones the push service no longer knows (forgotten by the job). */
  gone: number;
  /** The push service's code for another failure, or null. */
  failed: string | null;
}

/** The choices for "how often", in minutes, with the words the control shows. */
export const BANK_ASK_CHOICES: readonly { minutes: number; label: string }[] = [
  { minutes: 10, label: "10 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 180, label: "3 hours" },
  // 0 = the job never ASKS for a read. It was labelled "Hourly only" at first,
  // which read like a second "1 hour" (user report, Dec 2026): it is the off
  // position. The job still picks up, once an hour, whatever the connector
  // read by itself — which, for the one bank tried so far, was nothing.
  { minutes: 0, label: "Don't ask" },
];

/** An error answer from /api/bank…, with the server's code when it sent one. */
export class BankApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "BankApiError";
  }
}

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    throw new BankApiError(body?.error || `${res.status} ${res.statusText}`, res.status, body?.code, body?.details);
  }
  return body as T;
}

const post = (body: unknown = {}): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function fetchBankStatus(signal?: AbortSignal): Promise<BankStatus> {
  return parse<BankStatus>(await fetch(`${API_URL}/bank`, { signal, cache: "no-store" }));
}

/** Settings → Bank: check the job's address and key, and keep them on this PC. */
export async function setUpBankJob(url: string, key: string): Promise<BankStatus> {
  return parse<BankStatus>(await fetch(`${API_URL}/bank/setup`, post({ url, key })));
}

/** Settings → Bank: hand the connector's two keys to the job. */
export async function saveConnectorKeys(clientId: string, secret: string): Promise<BankStatus> {
  return parse<BankStatus>(await fetch(`${API_URL}/bank/connector-keys`, post({ clientId, secret })));
}

/** Settings → Bank: remove the job's address and key from this PC. */
export async function forgetBankJob(): Promise<BankStatus> {
  return parse<BankStatus>(await fetch(`${API_URL}/bank/forget`, post()));
}

/** Settings → Bank: ask the job what it holds and how it is set. */
export async function fetchBankJobFacts(signal?: AbortSignal): Promise<BankJobFacts> {
  return parse<BankJobFacts>(await fetch(`${API_URL}/bank/job`, { signal, cache: "no-store" }));
}

/** Settings → Bank: change how the job imports. Only the keys given change. */
export async function saveBankJobSettings(change: Partial<BankJobSettings>): Promise<{ settings: BankJobSettings }> {
  return parse(await fetch(`${API_URL}/bank/job/settings`, post(change)));
}

/** Settings → Bank: hand the job the cloud database this PC syncs with (nothing is typed: the app holds it already). */
export async function handDatabaseToJob(): Promise<BankStatus> {
  return parse<BankStatus>(await fetch(`${API_URL}/bank/database`, post()));
}

/**
 * Settings → Bank: hand the push project's key to the job. `keyFile` is the
 * TEXT of the key file the user picked; it is sent once and kept nowhere here.
 */
export async function savePushKey(keyFile: string): Promise<BankStatus> {
  return parse<BankStatus>(await fetch(`${API_URL}/bank/push-key`, post({ keyFile })));
}

/** Settings → Bank: one test notification to every phone that has notifications on. */
export async function sendTestPush(): Promise<BankPushTest> {
  return parse<BankPushTest>(await fetch(`${API_URL}/bank/push-test`, post()));
}

/** What a test's result reads as, for the toast. */
export function describePushTest(result: BankPushTest): string {
  const phones = (n: number) => `${n} phone${n === 1 ? "" : "s"}`;
  if (result.sent === result.devices) return `Test sent to ${phones(result.sent)}. It should show within a few seconds.`;
  const parts = [`Test sent to ${result.sent} of ${phones(result.devices)}.`];
  if (result.gone > 0) parts.push(`${result.gone === 1 ? "One is" : `${result.gone} are`} no longer reachable and was forgotten: open the phone app there to switch notifications back on.`);
  if (result.failed) parts.push(`The push service answered ${result.failed}.`);
  return parts.join(" ");
}

/** The Bank page, while it waits: ask the job to look now. `open` = login pages still open. */
export async function checkBankConnections(): Promise<{ open: number }> {
  return parse(await fetch(`${API_URL}/bank/connections/check`, post()));
}

/** "Add a bank": the login page to open, or `url: null` when there is none to open. */
export async function startBankConnection(): Promise<{ url: string | null }> {
  return parse(await fetch(`${API_URL}/bank/connections/start`, post()));
}

/** "Log in again" on an existing connection. */
export async function reconnectBank(connectionId: string): Promise<{ url: string | null }> {
  return parse(await fetch(`${API_URL}/bank/connections/reconnect`, post({ connectionId })));
}

/** "Remove": the job forgets the connection. What was imported stays. */
export async function removeBank(connectionId: string): Promise<{ removed: true }> {
  return parse(await fetch(`${API_URL}/bank/connections/remove`, post({ connectionId })));
}
