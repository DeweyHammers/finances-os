"use client";

/**
 * useBankStatus — "is the bank import's connection set up?", for the Bank
 * page and for Settings → Bank (lib/bank-api.ts → GET /api/bank).
 *
 * The two can be on screen together: Settings is a popup OVER the page, and
 * the page's "Open Settings" button is how the user gets there. So the answer
 * lives in one small store that every mounted hook reads. When Settings saves
 * the job's address or the connector's keys it calls `apply(next)` with the
 * server's answer, and the page behind the popup changes in the same moment —
 * no polling, no reload.
 *
 * It is read from a file on this PC (no network), so one fetch on mount is
 * enough; `refresh()` asks again.
 */
import { useCallback, useEffect, useState } from "react";
import { fetchBankStatus, type BankStatus } from "./bank-api";

/** The last answer, shared by every mounted hook. Null until the first one. */
let latest: BankStatus | null = null;
const listeners = new Set<(status: BankStatus | null) => void>();

function publish(status: BankStatus | null): void {
  latest = status;
  for (const listener of listeners) listener(status);
}

/** Tests: start from "nothing known yet". */
export function __resetBankStatusForTests(): void {
  latest = null;
  listeners.clear();
}

export interface BankStatusState {
  /** The server's answer; null until the first one (or when it could not be read). */
  status: BankStatus | null;
  /** Why the status could not be read, in the server's words. */
  error: string | null;
  /** The first answer has not arrived yet. */
  loading: boolean;
  /** Ask the server again. */
  refresh: () => Promise<void>;
  /** Use an answer a form already has (the response of a save). */
  apply: (status: BankStatus) => void;
}

export function useBankStatus(): BankStatusState {
  const [status, setStatus] = useState<BankStatus | null>(latest);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(latest === null);

  const refresh = useCallback(async () => {
    try {
      publish(await fetchBankStatus());
      setError(null);
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    listeners.add(setStatus);
    // Always ask once on mount: the file may have changed since the last
    // answer (another window, a restart of the API).
    void refresh();
    return () => {
      listeners.delete(setStatus);
    };
  }, [refresh]);

  return { status, error, loading, refresh, apply: publish };
}
