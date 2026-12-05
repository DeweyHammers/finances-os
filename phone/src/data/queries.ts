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
import { useMemo } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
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
 * Rows exactly as the desktop's pages get them. The desktop reads through its
 * local HTTP API, where every row passes through JSON: a DateTime arrives as
 * an ISO string ("2026-12-05T17:03:11.000Z"), never as a Date object. The
 * shared maths in renderer/lib (and `valuesToState`) was written against
 * those strings, so the phone puts its rows through the same round trip
 * instead of handing over the Date objects the data layer returns.
 */
export function asApiRows<T>(rows: unknown): T[] {
  return JSON.parse(JSON.stringify(rows)) as T[];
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
      return asApiRows<T>(result.items);
    },
  });
}

/** The three writes a screen can make. Each one refreshes the lists of the resource it touched. */
export interface Writer {
  create(resource: string, values: Record_): Promise<Record_>;
  update(resource: string, id: string, values: Record_): Promise<Record_>;
  remove(resource: string, id: string): Promise<void>;
}

/**
 * Writes through the shared data layer — the same `DataStore.create` /
 * `update` / `remove` the desktop's API routes call, so validation, ids,
 * dates and the store's own rules are identical. A create or an update is
 * one request to the cloud; a remove is one short transaction.
 *
 * The phone writes only transactions and the payees they name
 * (plans/phone-app.md → "Decisions"); nothing here enforces that — the
 * screens simply offer nothing else.
 *
 * A failed write throws (the form shows the sentence and stays open) and has
 * already told the status line through `connection.run`.
 */
export function useWriter(): Writer {
  const connection = useConnection();
  const queryClient = useQueryClient();
  return useMemo<Writer>(() => {
    const refresh = (resource: string) => queryClient.invalidateQueries({ queryKey: ["list", resource] });
    return {
      async create(resource, values) {
        const row = await connection.run((store) => store.create(modelOf(resource), values));
        await refresh(resource);
        return asApiRows<Record_>([row])[0];
      },
      async update(resource, id, values) {
        const row = await connection.run((store) => store.update(modelOf(resource), id, values));
        await refresh(resource);
        return asApiRows<Record_>([row])[0];
      },
      async remove(resource, id) {
        await connection.run((store) => store.remove(modelOf(resource), id));
        await refresh(resource);
      },
    };
  }, [connection, queryClient]);
}
