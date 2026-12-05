/**
 * queries.ts — how a screen reads the database: TanStack Query hooks over the
 * shared `DataStore` (the same class the desktop's API routes call, so the
 * rows, types and dates are identical on both devices).
 *
 * Refine is not used on the phone: its hooks and REST provider speak HTTP to
 * the desktop's local API, and the phone has no such server — it calls the
 * data layer in-process, which then talks to the cloud.
 *
 * Every hook goes through `connection.run`, so each request also updates the
 * status line, and nothing is asked while the phone is not connected (the
 * query waits and runs by itself once it is).
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { resolveModel } from "../../../shared/data";
import type { ListQuery, Model, Record_ } from "../../../shared/data";
import { useConnection, useConnectionStatus } from "./ConnectionProvider";

/** The data layer's model for a resource name ("Bill", "Account", …). */
export function modelOf(resource: string): Model {
  const model = resolveModel(resource);
  if (!model) throw new Error(`The data layer has no model "${resource}".`);
  return model;
}

/**
 * Every row of a resource, optionally filtered and sorted the way the
 * desktop's `GET /api/<resource>` is (`{ accountId: "…" }`, `{ name_like: "…" }`,
 * `{ _sort: "date", _order: "desc" }`).
 */
export function useList<T extends Record_ = Record_>(resource: string, query: ListQuery = {}): UseQueryResult<T[]> {
  const connection = useConnection();
  const { state } = useConnectionStatus();
  return useQuery({
    queryKey: ["list", resource, query],
    enabled: state === "connected",
    queryFn: async () => {
      const result = await connection.run((store) => store.list(modelOf(resource), query));
      return result.items as T[];
    },
  });
}
