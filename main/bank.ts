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
 *   checkBankConnections() Bank page, while it waits: "job, look now"
 *   getBankJobFacts() / saveBankJobSettings()   Settings → Bank: how the job imports
 *   handDatabaseToJob()    give the job the cloud database it writes to
 *   savePushKey()          Settings → Bank: hand the push project's key to the job
 *   sendTestPush()         Settings → Bank: one test notification to the phone
 *
 * It ties two things together and holds no logic of its own beyond that:
 * the saved set-up (main/bank-settings.ts — the job's address, its key
 * encrypted, when the connector's keys were handed over) and the job itself
 * (main/bank-job.ts — the one module that knows how the job is reached).
 *
 * WHAT NEVER LEAVES THIS FILE: the job's key, the connector's keys and the
 * push project's key. The status carries the address and a few yes / no
 * facts; the job's key is read from the settings file only to make a call,
 * and the other two pass through once, on their way to the job, and are kept
 * nowhere on this PC.
 *
 * THE CLOUD DATABASE. The job writes what it imports into the user's cloud
 * database, so it needs that database's address and token — which this PC
 * already holds for its own sync (sync.json). They are handed to the job at
 * set-up and again whenever they change; nothing new is typed. So the bank
 * import needs sync to be on (Settings → Phone & sync): without a cloud
 * database there is nowhere the job could write while this PC is off.
 *
 * WHAT THIS FILE NEVER WRITES: the database. A connection (`BankSync`) is
 * written by the job; which app account a bank account feeds
 * (`Account.bankAccountId`) and the rules (`BankRule`) are ordinary rows the
 * Bank page saves through the ordinary API, like every other save.
 *
 * No Electron imports (bank-settings takes safeStorage through
 * sync-settings): runs in the app, the demo server and the tests alike.
 */
import { createHash } from "crypto";
import { BankJobError, bankJobAt, isBankStandInEnabled, type BankJob, type BankJobFacts, type BankJobSettings, type BankPushTest } from "./bank-job";
import { clearBankSettings, loadBankSettings, saveBankSettings, type BankSettings } from "./bank-settings";
import { isSandboxActive } from "./sandbox";
import { loadSyncSettings, type SyncSettings } from "./sync-settings";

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
  /** This PC syncs with a cloud database — the one the job writes to. */
  syncConfigured: boolean;
  /** The job holds that database's CURRENT address and token. */
  databaseHandedOver: boolean;
  /** Everything is in place: "Add a bank" may be offered. */
  ready: boolean;
  /** When the push project's key was handed to the job (ISO), or null: the job cannot notify a phone yet. */
  pushKeySavedAt: string | null;
  /** The made-up stand-in answers instead of a real job (demo server, tests). */
  standIn: boolean;
}

/** The sync settings, or null when this PC is local only (or they cannot be read here). */
function currentSync(): SyncSettings | null {
  try {
    return loadSyncSettings();
  } catch {
    return null;
  }
}

/** What identifies a cloud database's address + token without being either. */
const fingerprintOf = (sync: SyncSettings) => createHash("sha256").update(`${sync.url}\n${sync.authToken}`).digest("hex");

export function getBankStatus(): BankStatus {
  const settings = loadBankSettings();
  const sync = currentSync();
  const standIn = isBankStandInEnabled();
  const databaseHandedOver = !!settings && !!sync && settings.databaseFingerprint === fingerprintOf(sync);
  return {
    configured: !!settings,
    jobUrl: settings?.url ?? null,
    connectorKeysSavedAt: settings?.connectorKeysSavedAt ?? null,
    syncConfigured: !!sync,
    databaseHandedOver,
    // The stand-in writes into this PC's own database: it needs none handed over.
    ready: !!settings?.connectorKeysSavedAt && (standIn || databaseHandedOver),
    pushKeySavedAt: settings?.pushKeySavedAt ?? null,
    standIn,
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
      case "NOT_CLAIMED":
        return new BankError("That cloud job has no key yet. Open its address in your browser and press \"Show my key\" first.", 400, error.code);
      case "STALE":
        return new BankError("This PC's clock and the cloud job's are more than five minutes apart. Set this PC's clock, then try again.", 400, error.code);
      case "NO_DATABASE":
        return new BankError("The cloud job has not been given your cloud database yet. Settings → Bank hands it over.", 409, error.code);
      case "DATABASE_REFUSED":
        return new BankError("Your cloud database did not answer the cloud job. Check Settings → Phone & sync, then try again.", 502, error.code);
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
      case "PUSH_REFUSED":
        return new BankError(
          `The push service did not accept that key file${error.detail ? ` (${error.detail})` : ""}. Download a new key from your push project and pick that one.`,
          409,
          error.code,
          error.detail,
        );
      case "NO_PUSH_KEY":
        return new BankError("The cloud job has no push key yet. Pick your push project's key file first.", 409, error.code);
      case "NO_PHONE":
        return new BankError("No phone has notifications switched on yet. Turn them on in the phone app: Settings → Notifications.", 409, error.code);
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
      databaseFingerprint: null,
      // Likewise a job that can already notify.
      pushKeySavedAt: facts.pushKey ? new Date().toISOString() : null,
    });
  } catch (error) {
    throw wordJobError(error);
  }
  // The job is this PC's now: give it the cloud database it writes to. A
  // failure here does not undo the set-up — the status says the database is
  // still missing, and Settings offers to hand it over again.
  await handDatabaseToJob().catch(() => undefined);
  return getBankStatus();
}

/**
 * Give the job the cloud database's address and token (the ones this PC
 * syncs with). Does nothing when the job already has exactly these. Throws a
 * BankError when sync is off — there is no cloud database to hand over — or
 * when the job could not reach the database with them.
 */
export async function handDatabaseToJob(): Promise<BankStatus> {
  const settings = requireSettings();
  if (isBankStandInEnabled()) return getBankStatus();
  const sync = currentSync();
  if (!sync) {
    throw new BankError("The bank import writes into your cloud database, so sync has to be on first: Settings → Phone & sync.", 409, "NO_DATABASE");
  }
  const fingerprint = fingerprintOf(sync);
  if (settings.databaseFingerprint === fingerprint) return getBankStatus();
  try {
    await (await jobOf(settings)).setDatabase({ url: sync.url, token: sync.authToken });
  } catch (error) {
    throw wordJobError(error);
  }
  saveBankSettings({ ...settings, databaseFingerprint: fingerprint });
  return getBankStatus();
}

/**
 * Called after this PC's sync settings changed (a new cloud database, a new
 * token): the job needs the new ones. Never throws — sync must not fail
 * because the bank import could not be told.
 */
export async function refreshBankJobDatabase(): Promise<void> {
  try {
    if (loadBankSettings()) await handDatabaseToJob();
  } catch (error) {
    console.warn("[Bank] the cloud job could not be given the cloud database:", (error as Error)?.message ?? error);
  }
}

/** Settings → Bank: what the job says about itself, asked now. */
export async function getBankJobFacts(): Promise<BankJobFacts> {
  const settings = requireSettings();
  try {
    return await (await jobOf(settings)).verify();
  } catch (error) {
    throw wordJobError(error);
  }
}

/** Settings → Bank: how often the job asks for a read, and whether rules assign by themselves. */
export async function saveBankJobSettings(input: { askMinutes?: unknown; suggestOnly?: unknown }): Promise<{ settings: BankJobSettings }> {
  const settings = requireSettings();
  const change: Partial<BankJobSettings> = {};
  if (input.askMinutes !== undefined) {
    if (!Number.isInteger(input.askMinutes)) throw new BankError("That is not a number of minutes.", 400, "SETTINGS_INVALID");
    change.askMinutes = Number(input.askMinutes);
  }
  if (input.suggestOnly !== undefined) {
    if (typeof input.suggestOnly !== "boolean") throw new BankError("Rules either assign by themselves or they do not.", 400, "SETTINGS_INVALID");
    change.suggestOnly = input.suggestOnly;
  }
  try {
    return { settings: await (await jobOf(settings)).setSettings(change) };
  } catch (error) {
    throw wordJobError(error);
  }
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

// ── Phone notifications ─────────────────────────────────────────────────────

const PUSH_KEY_HELP = "In your push project: Project settings → Service accounts → Generate new private key. Pick the file it downloads.";

/**
 * Hand the push project's key to the job, so it can notify the phone. What
 * arrives is the CONTENT of the key file the user picked (a Firebase service
 * account, JSON): three of its values go to the job, which keeps them only
 * once the push service accepted them. Nothing of it is kept on this PC.
 */
export async function savePushKey(input: { keyFile?: unknown }): Promise<BankStatus> {
  const settings = requireSettings();
  let file: Record<string, unknown> | null = null;
  try {
    const parsed = typeof input.keyFile === "string" ? JSON.parse(input.keyFile) : input.keyFile;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) file = parsed as Record<string, unknown>;
  } catch {
    // not JSON: said below
  }
  if (!file) throw new BankError(`That file is not a push project's key file. ${PUSH_KEY_HELP}`, 400, "PUSH_KEY_INVALID");
  // The file a phone build needs has a similar name and is the more likely one to be picked by mistake.
  if (file.project_info || file.client) {
    throw new BankError(`That is the phone app's config file (google-services.json), not the key file. ${PUSH_KEY_HELP}`, 400, "PUSH_KEY_INVALID");
  }
  const projectId = typeof file.project_id === "string" ? file.project_id.trim() : "";
  const clientEmail = typeof file.client_email === "string" ? file.client_email.trim() : "";
  const privateKey = typeof file.private_key === "string" ? file.private_key.trim() : "";
  if (file.type !== "service_account" || !projectId || !clientEmail || !privateKey.startsWith("-----BEGIN")) {
    throw new BankError(`That file is not a push project's key file. ${PUSH_KEY_HELP}`, 400, "PUSH_KEY_INVALID");
  }
  try {
    await (await jobOf(settings)).setPushKey({ projectId, clientEmail, privateKey });
  } catch (error) {
    // A job from before notifications has no such door.
    if (error instanceof BankJobError && error.code === "FAILED" && /no such door/i.test(error.message)) {
      throw new BankError("Your cloud job is from before it could send notifications. Deploy it again (npm run bank-job:deploy), then pick the file again.", 409, "JOB_TOO_OLD");
    }
    throw wordJobError(error);
  }
  saveBankSettings({ ...settings, pushKeySavedAt: new Date().toISOString() });
  return getBankStatus();
}

/** One test notification to every phone that has notifications switched on. */
export async function sendTestPush(): Promise<BankPushTest> {
  const settings = requireSettings();
  try {
    return await (await jobOf(settings)).sendTestPush();
  } catch (error) {
    throw wordJobError(error);
  }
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

/** This PC's calendar day as YYYYMMDD: the first day a newly added bank is imported from. */
const localDayKey = (now = new Date()) => now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();

/** "Add a bank": the address of the login page to open, or null when there is none to open. */
export async function startBankConnection(): Promise<{ url: string | null }> {
  refuseInSandbox();
  const settings = requireReady();
  // The job must be able to write the new bank down: make sure it holds the
  // database this PC syncs with NOW (a no-op when nothing changed).
  await handDatabaseToJob();
  try {
    return await (await jobOf(settings)).startConnection(localDayKey());
  } catch (error) {
    throw wordJobError(error);
  }
}

/**
 * The Bank page is waiting for something only the job can do — a login to be
 * finished, a first import to start now that the accounts have their answers.
 * Ask it to look. Quietly nothing when the connection is not set up.
 */
export async function checkBankConnections(): Promise<{ open: number }> {
  const settings = loadBankSettings();
  if (!settings || isSandboxActive()) return { open: 0 };
  try {
    return await (await jobOf(settings)).checkConnections();
  } catch (error) {
    throw wordJobError(error);
  }
}

/** "Log in again" on an existing connection: nothing is imported twice and no rule is lost. */
export async function reconnectBank(connectionId: string): Promise<{ url: string | null }> {
  refuseInSandbox();
  const settings = requireReady();
  if (!connectionId) throw new BankError("Which bank?", 400, "CONNECTION_MISSING");
  await handDatabaseToJob();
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
