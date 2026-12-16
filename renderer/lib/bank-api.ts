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
  /** Both steps done: "Add a bank" may be offered. */
  ready: boolean;
  /** The made-up stand-in answers instead of a real job (the demo app, tests). */
  standIn: boolean;
}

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
