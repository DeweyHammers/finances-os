/**
 * bank.ts — the desktop's side of the bank import's set-up: what the routes
 * under /api/bank do (plans/bank-import.md → "The Bank page").
 *
 *   getBankStatus()        is the connection to the cloud job set up?
 *   setUpBankJob()         Settings → Bank: check the address and key, keep them
 *   saveConnectorKeys()    Settings → Bank: hand the connector's keys to the job
 *   forgetBankJob()        Settings → Bank: remove the address and key from this PC
 *   startBankConnection()  Bank page → "Add a bank"
 *   reconnectBank(id)      Bank page → "Log in again"
 *   removeBank(id)         Bank page → "Remove"
 *
 * It ties two things together and holds no logic of its own beyond that:
 * the saved set-up (main/bank-settings.ts — the job's address, its key
 * encrypted, when the connector's keys were handed over) and the job itself
 * (main/bank-job.ts — the one module that knows how the job is reached).
 *
 * WHAT NEVER LEAVES THIS FILE: the job's key and the connector's keys. The
 * status carries the address and two yes / no facts; the key is read from the
 * settings file only to make a call, and the connector's keys pass through
 * once, on their way to the job, and are kept nowhere on this PC.
 *
 * WHAT THIS FILE NEVER WRITES: the database. A connection (`BankSync`) is
 * written by the job; which app account a bank account feeds
 * (`Account.bankAccountId`) and the rules (`BankRule`) are ordinary rows the
 * Bank page saves through the ordinary API, like every other save.
 *
 * No Electron imports (bank-settings takes safeStorage through
 * sync-settings): runs in the app, the demo server and the tests alike.
 */
import { BankJobError, bankJobAt, isBankStandInEnabled, type BankJob } from "./bank-job";
import { clearBankSettings, loadBankSettings, saveBankSettings, type BankSettings } from "./bank-settings";
import { isSandboxActive } from "./sandbox";

/** An error for the renderer: a message in plain words, an HTTP status, a code. */
export class BankError extends Error {
  constructor(
    message: string,
    public readonly status = 409,
    public readonly code?: string,
    /** The connector's own error code, when it was the one that refused. */
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "BankError";
  }
}

/** What the Bank page and Settings may know. Never a key. */
export interface BankStatus {
  /** The job's address and key are saved on this PC. */
  configured: boolean;
  /** The job's address (not a secret), or null. */
  jobUrl: string | null;
  /** When the connector's keys were handed to the job (ISO), or null: not yet. */
  connectorKeysSavedAt: string | null;
  /** Both steps done: "Add a bank" may be offered. */
  ready: boolean;
  /** The made-up stand-in answers instead of a real job (demo server, tests). */
  standIn: boolean;
}

export function getBankStatus(): BankStatus {
  const settings = loadBankSettings();
  return {
    configured: !!settings,
    jobUrl: settings?.url ?? null,
    connectorKeysSavedAt: settings?.connectorKeysSavedAt ?? null,
    ready: !!settings?.connectorKeysSavedAt,
    standIn: isBankStandInEnabled(),
  };
}

// ── Wording the job's answers ───────────────────────────────────────────────

/** A failed call to the job, in words the user can act on. */
function wordJobError(error: unknown): BankError {
  if (error instanceof BankError) return error;
  if (error instanceof BankJobError) {
    switch (error.code) {
      case "UNREACHABLE":
        return new BankError("The cloud job could not be reached. Check the address and that this PC is online, then try again.", 502, error.code);
      case "NOT_THE_JOB":
        return new BankError("That address did not answer like your cloud job, so nothing was sent to it. Check the address.", 400, error.code);
      case "WRONG_KEY":
        return new BankError("The cloud job did not accept that key. Check the key and try again.", 400, error.code);
      case "NO_CONNECTOR_KEYS":
        return new BankError("The cloud job has no connector keys. Enter them again in Settings → Bank.", 409, error.code);
      case "CONNECTOR_REFUSED":
        return new BankError(
          `The bank connector said no${error.detail ? ` (${error.detail})` : ""}. Check the connector's two keys.`,
          409,
          error.code,
          error.detail,
        );
      case "UNKNOWN_CONNECTION":
        return new BankError("The cloud job no longer knows that bank connection.", 404, error.code);
      case "NOT_AVAILABLE":
        return new BankError(error.message, 501, error.code);
      default:
        return new BankError(error.message || "The cloud job could not do that.", 502, error.code);
    }
  }
  // Anything else is a bug or a network failure the transport did not name.
  return new BankError((error as Error)?.message || String(error), 502, "FAILED");
}

/**
 * The job's address as it is stored: https only (plain http is accepted for
 * this PC itself, which is how a job is tried locally), no path, no query, no
 * trailing slash. Throws a BankError the form can show.
 */
export function normalizeJobUrl(input: unknown): string {
  const text = typeof input === "string" ? input.trim() : "";
  if (!text) throw new BankError("Enter your cloud job's address.", 400, "URL_MISSING");
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new BankError("That does not look like an address. It starts with https://", 400, "URL_INVALID");
  }
  const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new BankError("The cloud job's address must start with https://", 400, "URL_INVALID");
  }
  // A user name or password in the address would be a secret in a place
  // that is shown and stored in plain text.
  if (url.username || url.password) throw new BankError("Leave user names and passwords out of the address.", 400, "URL_INVALID");
  return `${url.protocol}//${url.host}`;
}

/** The saved set-up, or a BankError that sends the user to Settings. */
function requireSettings(): BankSettings {
  const settings = loadBankSettings();
  if (!settings) throw new BankError("Set up the connection first: Settings → Bank.", 409, "NOT_SET_UP");
  return settings;
}

const jobOf = (settings: BankSettings): Promise<BankJob> => bankJobAt(settings.url, settings.key);

// ── Settings → Bank ─────────────────────────────────────────────────────────

/**
 * Save the job's address and key — but only after the job at that address
 * answered as the job AND accepted the key. A typo therefore never leaves a
 * half-working set-up behind, and (with the real transport) a key is never
 * sent to an address that could not prove it is the job.
 */
export async function setUpBankJob(input: { url?: unknown; key?: unknown }): Promise<BankStatus> {
  const url = normalizeJobUrl(input.url);
  const key = typeof input.key === "string" ? input.key.trim() : "";
  if (!key) throw new BankError("Enter your cloud job's key.", 400, "KEY_MISSING");
  try {
    const facts = await (await bankJobAt(url, key)).verify();
    saveBankSettings({
      url,
      key,
      // A job that already holds connector keys (set up from another PC, or a
      // reinstall of this one) does not need them typed again.
      connectorKeysSavedAt: facts.connectorKeys ? new Date().toISOString() : null,
    });
  } catch (error) {
    throw wordJobError(error);
  }
  return getBankStatus();
}

/** Hand the connector's two keys to the job. They are kept nowhere on this PC. */
export async function saveConnectorKeys(input: { clientId?: unknown; secret?: unknown }): Promise<BankStatus> {
  const settings = requireSettings();
  const clientId = typeof input.clientId === "string" ? input.clientId.trim() : "";
  const secret = typeof input.secret === "string" ? input.secret.trim() : "";
  if (!clientId || !secret) throw new BankError("Enter both of the connector's keys.", 400, "KEYS_MISSING");
  try {
    await (await jobOf(settings)).setConnectorKeys({ clientId, secret });
  } catch (error) {
    throw wordJobError(error);
  }
  saveBankSettings({ ...settings, connectorKeysSavedAt: new Date().toISOString() });
  return getBankStatus();
}

/**
 * Remove the address and key from this PC. Nothing at the job changes: banks
 * that are connected stay connected and keep importing — removing a BANK is
 * the Bank page's Remove.
 */
export function forgetBankJob(): BankStatus {
  clearBankSettings();
  return getBankStatus();
}

// ── The Bank page ───────────────────────────────────────────────────────────

/**
 * Adding, removing and re-logging a bank talk to the REAL cloud job, which
 * writes to the real cloud database. Inside a sandbox the app shows a copy
 * that is thrown away or kept later, so those three wait until it is closed.
 */
function refuseInSandbox(): void {
  if (isSandboxActive()) {
    throw new BankError("Banks cannot be added or removed inside a sandbox. Close the sandbox first.", 409, "SANDBOX_ACTIVE");
  }
}

/** The set-up with BOTH steps done, or a BankError that says which is missing. */
function requireReady(): BankSettings {
  const settings = requireSettings();
  if (!settings.connectorKeysSavedAt) {
    throw new BankError("The connector's keys are still missing: Settings → Bank.", 409, "NO_CONNECTOR_KEYS");
  }
  return settings;
}

/** "Add a bank": the address of the login page to open, or null when there is none to open. */
export async function startBankConnection(): Promise<{ url: string | null }> {
  refuseInSandbox();
  const settings = requireReady();
  try {
    return await (await jobOf(settings)).startConnection();
  } catch (error) {
    throw wordJobError(error);
  }
}

/** "Log in again" on an existing connection: nothing is imported twice and no rule is lost. */
export async function reconnectBank(connectionId: string): Promise<{ url: string | null }> {
  refuseInSandbox();
  const settings = requireReady();
  if (!connectionId) throw new BankError("Which bank?", 400, "CONNECTION_MISSING");
  try {
    return await (await jobOf(settings)).startReconnect(connectionId);
  } catch (error) {
    throw wordJobError(error);
  }
}

/**
 * "Remove": the connector forgets the connection and the job deletes its
 * token and marks the row. Everything already imported stays, and so do the
 * rules. (The page then clears which app accounts the bank's accounts fed —
 * ordinary rows, saved through the ordinary API.)
 */
export async function removeBank(connectionId: string): Promise<{ removed: true }> {
  refuseInSandbox();
  const settings = requireSettings();
  if (!connectionId) throw new BankError("Which bank?", 400, "CONNECTION_MISSING");
  try {
    await (await jobOf(settings)).removeConnection(connectionId);
  } catch (error) {
    throw wordJobError(error);
  }
  return { removed: true };
}
