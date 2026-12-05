/**
 * ConnectionProvider — the React side of connection.ts: ONE `Connection` for
 * the whole app, its status as a hook, and the timer that keeps the status
 * honest.
 *
 * The timer asks the database for its version every 30 seconds while the app
 * is on screen, at once when the phone comes back online or the app returns
 * to the foreground, and not at all while the app is in the background (a
 * WebView page is hidden then; `visibilitychange` fires on Android as it does
 * in a browser tab). The desktop's `GET /api/sync` has no counterpart here:
 * the phone asks the cloud itself.
 */
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Connection, type ConnectionStatus } from "./connection";
import { preferencesStorage } from "./settings-storage";
import { openTurso } from "./turso-executor";

/** How often the open app asks the database how it is. */
export const STATUS_CHECK_INTERVAL_MS = 30_000;

const ConnectionContext = createContext<Connection | null>(null);

export function ConnectionProvider({ children, connection }: { children: ReactNode; connection?: Connection }) {
  const queryClient = useQueryClient();
  // One connection for the app's lifetime (tests pass their own).
  const value = useMemo(
    () => connection ?? new Connection({ storage: preferencesStorage, open: openTurso }),
    [connection],
  );

  useEffect(() => {
    void value.start();

    const checkIfVisible = () => {
      if (document.visibilityState === "visible") void value.check();
    };
    const timer = window.setInterval(checkIfVisible, STATUS_CHECK_INTERVAL_MS);
    window.addEventListener("online", checkIfVisible);
    document.addEventListener("visibilitychange", checkIfVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", checkIfVisible);
      document.removeEventListener("visibilitychange", checkIfVisible);
    };
  }, [value]);

  // Whenever the phone gets (back) to "connected", every screen reloads its
  // data: after a cold start, after an offline spell, after Connect — and
  // whatever belonged to a database that was forgotten is thrown away.
  useEffect(() => {
    let previous = value.getStatus().state;
    return value.subscribe(() => {
      const state = value.getStatus().state;
      if (state === previous) return;
      if (state === "connected") void queryClient.invalidateQueries();
      if (state === "notSetUp" || state === "updateNeeded") queryClient.clear();
      previous = state;
    });
  }, [value, queryClient]);

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

/** The app's connection: `connect`, `forget`, `check`, `run`. */
export function useConnection(): Connection {
  const connection = useContext(ConnectionContext);
  if (!connection) throw new Error("useConnection must be used inside <ConnectionProvider>.");
  return connection;
}

/** The live status; the component re-renders when it changes. */
export function useConnectionStatus(): ConnectionStatus {
  const connection = useConnection();
  return useSyncExternalStore(connection.subscribe, connection.getStatus);
}
