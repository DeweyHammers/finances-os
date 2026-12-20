/**
 * bank-settings.ts — where this PC keeps what it needs to talk to the cloud
 * job of the bank import (plans/bank-import.md → "The Bank page", point 17).
 *
 *   bank-job.json beside the database   { url, key: { kind, data }, savedAt, connectorKeysSavedAt, databaseFingerprint, pushKeySavedAt }
 *
 * Kept exactly like the cloud database's token (main/sync-settings.ts):
 *
 *   - the job's ADDRESS is plain text. It is not a secret: nothing answers
 *     there without the key;
 *   - the job's KEY is encrypted with Electron's `safeStorage` (DPAPI, bound
 *     to the Windows user) and stored base64. It never goes back to the
 *     renderer once saved, and it is NEVER written into the database — the
 *     database is the thing that is synced, exported and backed up;
 *   - the CONNECTOR's keys are not kept here at all. They are typed into
 *     Settings once and handed straight to the job, which keeps them in its
 *     own private storage (the job works while this PC is off). This file
 *     only remembers WHEN they were handed over, so the Bank page can say
 *     "Connection set up" without asking the job on every page load;
 *   - the CLOUD DATABASE's address and token are handed to the job too (it
 *     writes the imported rows there). They are not stored a second time:
 *     this file keeps a FINGERPRINT of what was handed over (a hash — it
 *     cannot be turned back into the token), so the app can tell when the
 *     sync settings changed and the job needs the new ones;
 *   - the PUSH PROJECT's key (for phone notifications) is handled like the
 *     connector's: picked once in Settings, handed straight to the job, and
 *     only the date is remembered here.
 *
 * Outside Electron (tests, scripts/demo/serve.ts) there is no safeStorage and
 * the key is stored in plain text with a loud warning, as for sync — those
 * contexts only ever hold the made-up key typed for the stand-in job.
 */
import fs from "fs";
import path from "path";
import { databaseUrlToPath, getRealDatabaseUrl } from "../shared/db";
import { decryptSecret, encryptSecret, type StoredToken } from "./sync-settings";

export const BANK_SETTINGS_FILENAME = "bank-job.json";

export interface BankSettings {
  /** The cloud job's address, without a trailing slash. */
  url: string;
  /** The key the app proves itself to the job with. */
  key: string;
  /** When the connector's keys were handed to the job (ISO), or null: not yet. */
  connectorKeysSavedAt: string | null;
  /** A hash of the cloud database's address and token as last handed to the job, or null: not yet. */
  databaseFingerprint?: string | null;
  /** When the push project's key was handed to the job (ISO), or null: not yet. */
  pushKeySavedAt?: string | null;
}

interface StoredBankSettings {
  url: string;
  key: StoredToken;
  savedAt: string;
  connectorKeysSavedAt: string | null;
  databaseFingerprint?: string | null;
  pushKeySavedAt?: string | null;
}

/** `bank-job.json` beside the real database (prisma/ in dev, %APPDATA% in PROD). */
export function bankSettingsPath(): string {
  return path.join(path.dirname(path.normalize(databaseUrlToPath(getRealDatabaseUrl()))), BANK_SETTINGS_FILENAME);
}

/** The saved set-up, or null when the bank import was never set up on this PC. */
export function loadBankSettings(): BankSettings | null {
  const file = bankSettingsPath();
  if (!fs.existsSync(file)) return null;
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StoredBankSettings>;
  if (typeof raw.url !== "string" || !raw.key || typeof raw.key.data !== "string") {
    throw new Error(`${file} is not a valid bank settings file.`);
  }
  return {
    url: raw.url,
    key: decryptSecret(raw.key as StoredToken, "cloud job key"),
    connectorKeysSavedAt: typeof raw.connectorKeysSavedAt === "string" ? raw.connectorKeysSavedAt : null,
    databaseFingerprint: typeof raw.databaseFingerprint === "string" ? raw.databaseFingerprint : null,
    pushKeySavedAt: typeof raw.pushKeySavedAt === "string" ? raw.pushKeySavedAt : null,
  };
}

export function saveBankSettings(settings: BankSettings): void {
  const file = bankSettingsPath();
  const stored: StoredBankSettings = {
    url: settings.url,
    key: encryptSecret(settings.key, "cloud job key", file),
    savedAt: new Date().toISOString(),
    connectorKeysSavedAt: settings.connectorKeysSavedAt,
    databaseFingerprint: settings.databaseFingerprint ?? null,
    pushKeySavedAt: settings.pushKeySavedAt ?? null,
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(stored, null, 2) + "\n", "utf8");
}

/** "Forget the cloud job": the address and the key are gone from this PC. Nothing at the job changes. */
export function clearBankSettings(): void {
  const file = bankSettingsPath();
  if (fs.existsSync(file)) fs.unlinkSync(file);
}
