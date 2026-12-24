/**
 * query-client-config — how the desktop's TanStack Query client treats "no
 * internet" (handed to Refine in app/providers.tsx → options.reactQuery).
 *
 * TanStack's default network mode is "online": while the browser reports no
 * internet, every query and every mutation is PAUSED until it comes back. For
 * this app that is wrong twice over: the API it talks to runs on this very PC
 * (127.0.0.1), so a save would have worked, and a paused save is not an error
 * — "Add transaction" span forever and could not be closed, and an optimistic
 * edit showed on the page but existed nowhere else. "always" sends every
 * request at once; whether the CLOUD can be reached is the sync's business
 * (main/sync.ts), not a save's.
 *
 * The phone app keeps the default on purpose: it has no local API, its data
 * is on the other end of the network (phone/src/main.tsx).
 *
 * Refine lays its own query defaults (no refetch on focus, keep the previous
 * data) under these.
 */
import type { QueryClientConfig } from "@tanstack/react-query";

export const LOCAL_API_QUERY_CONFIG: QueryClientConfig = {
  defaultOptions: {
    queries: { networkMode: "always" },
    mutations: { networkMode: "always" },
  },
};
