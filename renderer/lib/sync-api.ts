/**
 * Renderer side of sync (main/sync.ts): status, connect / sync now / forget,
 * export and import. Like sandbox-api.ts and meta-api.ts these bypass Refine
 * because none of them is a resource. The token travels only in a POST body
 * and is never read back — the status carries the URL alone.
 */
import { API_URL } from "./api-url";

export type SyncState = "local" | "synced" | "syncing" | "offline" | "paused" | "blocked" | "conflict";

export interface SyncConflict {
  message: string;
  since: string;
  /** Why the app could not combine the two sides by itself, in words for the user. */
  reason?: string;
}

/** The last time this PC's changes were combined with another device's by the app itself (this run only). */
export interface SyncReplay {
  at: string;
  /** This PC's changes that were made again on top of the cloud's data. */
  applied: number;
  /** Changes left out because the row they belonged to had been deleted on another device. */
  skipped: number;
  /** This PC's data from just before, kept beside the database. */
  backupPath: string | null;
}

export interface SyncStatus {
  configured: boolean;
  url: string | null;
  state: SyncState;
  lastSyncedAt: string | null;
  lastError: string | null;
  syncing: boolean;
  pausedBy: "sandbox" | null;
  schemaGate: { app: number; database: number } | null;
  /** No local copy yet and the cloud can't be reached: the pre-sync data is shown read-only. */
  readOnly: boolean;
  /** Sync is set up but could not be opened at the start; the old data is shown read-only. */
  problem?: string | null;
  writesBlocked: string | null;
  /** Changes saved on this PC that have not reached the cloud yet. */
  pendingChanges: number;
  pendingPush: boolean;
  /**
   * The cloud changed while this PC had unpushed changes AND the app could
   * not combine the two by itself (Dec 2026: it usually can — `lastReplay`):
   * the user chooses a side.
   */
  conflict: SyncConflict | null;
  lastReplay?: SyncReplay | null;
  /**
   * Counts the times a sync brought in rows this PC did not write (another
   * device's changes). `SyncPullRefresh` reloads the page's data when it
   * moves; it stays put for this PC's own saves.
   */
  remoteChanges: number;
  replicaPath: string | null;
  appSchemaVersion: number;
}

export interface RemoteFacts {
  empty: boolean;
  schemaVersion: number;
  dataRows: number;
  tables: number;
}

export interface ImportResult {
  dataRows: number;
  schemaVersion: number;
  backupPath: string;
  target: "local" | "cloud";
}

/** An error answer from /api/sync/*, with the server's code when it sent one. */
export class SyncApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "SyncApiError";
  }
}

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    throw new SyncApiError(body?.error || `${res.status} ${res.statusText}`, res.status, body?.code, body?.details);
  }
  return body as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function fetchSyncStatus(signal?: AbortSignal): Promise<SyncStatus> {
  return parse<SyncStatus>(await fetch(`${API_URL}/sync`, { signal, cache: "no-store" }));
}

export async function probeRemote(url: string, token: string): Promise<RemoteFacts> {
  return parse<RemoteFacts>(await fetch(`${API_URL}/sync/probe`, json({ url, token })));
}

export async function connectSync(url: string, token: string, source?: "local" | "cloud"): Promise<SyncStatus> {
  return parse<SyncStatus>(await fetch(`${API_URL}/sync/connect`, json({ url, token, source })));
}

export async function syncNow(): Promise<SyncStatus> {
  return parse<SyncStatus>(await fetch(`${API_URL}/sync/now`, { method: "POST" }));
}

export async function disconnectSync(): Promise<SyncStatus & { backupPath: string | null }> {
  return parse(await fetch(`${API_URL}/sync/disconnect`, { method: "POST" }));
}

/**
 * Settle a sync conflict: "cloud" fetches the cloud's copy again (this PC's
 * unpushed changes go into a .bak first), "local" replaces the cloud with
 * this PC's data (the cloud's rows go into a .bak first).
 */
export async function resolveConflict(keep: "cloud" | "local"): Promise<SyncStatus & { backupPath: string }> {
  return parse(await fetch(`${API_URL}/sync/resolve`, json({ keep })));
}

/**
 * Export: fetch the database file and hand it to the browser as a download.
 * A blob + anchor works the same in the Electron window (which shows the
 * system "Save as" dialog) and in a plain browser tab.
 */
export async function downloadExport(): Promise<string> {
  const res = await fetch(`${API_URL}/sync/export`, { cache: "no-store" });
  if (!res.ok) await parse(res); // throws with the server's message
  const disposition = res.headers.get("content-disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "Finances OS export.db";
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
  return name;
}

/** Import: the file's bytes are the request body. */
export async function uploadImport(file: File): Promise<ImportResult> {
  const res = await fetch(`${API_URL}/sync/import`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: await file.arrayBuffer(),
  });
  return parse<ImportResult>(res);
}
