/**
 * status-words.ts — what the status line says for each connection state.
 *
 * Same colour language as the desktop's sync line
 * (renderer/components/layout/ConnectionStatus.tsx): green = fine, amber =
 * working on it, red = needs attention, plus grey for "nothing set up", a
 * state the desktop never shows. The words are about a CONNECTION, not a
 * sync: the phone holds no copy of the data.
 *
 * Pure, so the wording is pinned by a test.
 */
import { UI } from "../../../renderer/lib/ui";
import type { ConnectionStatus } from "./connection";

// The shared tokens (renderer/lib/ui.ts), under the names the states use.
export const STATUS_GREEN = UI.positive;
export const STATUS_AMBER = UI.warning;
export const STATUS_RED = UI.negative;
export const STATUS_GREY = UI.textMuted;

export interface StatusWords {
  color: string;
  label: string;
  detail: string;
}

/** "just now", "20 s ago", "3 min ago", "2 h ago" — coarse on purpose, it is a status line. */
export function agoWords(then: number | null, now: number): string {
  if (then === null) return "not yet";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${Math.floor(seconds / 10) * 10} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  return `${Math.floor(seconds / 3600)} h ago`;
}

export function describeStatus(status: ConnectionStatus, now: number): StatusWords {
  switch (status.state) {
    case "notSetUp":
      return { color: STATUS_GREY, label: "Not set up", detail: "Open Settings to connect" };
    case "connecting":
      return { color: STATUS_AMBER, label: "Connecting…", detail: "Reaching your database" };
    case "connected":
      return { color: STATUS_GREEN, label: "Connected", detail: `Checked ${agoWords(status.lastOkAt, now)}` };
    case "offline":
      return { color: STATUS_RED, label: "Offline", detail: "Can't reach your database" };
    case "updateNeeded": {
      // Which side is behind? The database is the desktop's to migrate, so a
      // database OLDER than this app means the desktop has not been updated.
      const database = status.gate?.database ?? 0;
      const phoneIsBehind = database > (status.gate?.app ?? 0);
      // Version 0 = no Finances OS tables (any more): there is nothing to update.
      if (database === 0) return { color: STATUS_RED, label: "No data", detail: "The database is empty" };
      return {
        color: STATUS_RED,
        label: "Update needed",
        detail: phoneIsBehind ? "Update the phone app" : "Update the desktop app",
      };
    }
  }
}

/** The longer explanation Settings shows under the status. */
export function explainStatus(status: ConnectionStatus): string {
  switch (status.state) {
    case "notSetUp":
      return "This phone is not connected to a database yet.";
    case "connecting":
      return "Asking your database for its version.";
    case "connected":
      return "The phone reads and writes your cloud database directly. The desktop app picks up what you add here on its next sync.";
    case "offline":
      return `${status.lastError ?? "The database did not answer."} Nothing can be added until it is back; the app tries again every 30 seconds.`;
    case "updateNeeded": {
      const { database = 0, app = 0 } = status.gate ?? {};
      if (database === 0) {
        return "This database holds no Finances OS data (any more). Connect the desktop app to it under Settings → Phone & sync, or forget this device and connect to the right database. Nothing was changed.";
      }
      return database > app
        ? `Your database was updated by a newer desktop app (schema ${database}; this phone app knows ${app}). Install the newest phone app. Until then nothing is shown or changed.`
        : `This phone app is newer than your database (schema ${database}; this app needs ${app}). Update the desktop app and let it sync. Until then nothing is shown or changed.`;
    }
  }
}
