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
import type { BatchOperation as StoreBatchOperation, DataStore, ListQuery, Model, Record_ } from "../../../shared/data";
import type { BatchOperation } from "../../../renderer/lib/batch-api";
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
 *
 * `options.enabled: false` holds the request back although the phone is
 * connected — for a list a screen only needs in one case (the bank rules,
 * which are read only while a transaction waits in the inbox).
 */
export function useList<T extends Record_ = Record_>(resource: string, query: ListQuery = {}, options: { enabled?: boolean } = {}): UseQueryResult<T[]> {
  const connection = useConnection();
  const { state } = useConnectionStatus();
  return useQuery({
    queryKey: ["list", resource, query],
    enabled: state === "connected" && options.enabled !== false,
    queryFn: async () => {
      const result = await connection.run((store) => store.list(modelOf(resource), query));
      return asApiRows<T>(result.items);
    },
  });
}

/** The writes a screen can make. Each one refreshes the lists of the resources it touched. */
export interface Writer {
  create(resource: string, values: Record_): Promise<Record_>;
  /**
   * Create a row under an id the caller chose — and when a row with that id is
   * already there, give it these values instead. For a form that may be saved
   * twice: the first save can have reached the database while its answer got
   * lost on the way back (transaction-form.ts → saveTransaction).
   */
  createOnce(resource: string, id: string, values: Record_): Promise<Record_>;
  update(resource: string, id: string, values: Record_): Promise<Record_>;
  remove(resource: string, id: string): Promise<void>;
  /**
   * Several writes as ONE transaction, all or nothing — what the desktop's
   * `POST /api/batch` is. Takes that route's own shape (a resource NAME per
   * operation), so a batch planned by the shared code in renderer/lib
   * (bank-inbox.ts → planAssign) is handed over as it is.
   */
  batch(operations: readonly BatchOperation[]): Promise<Record_[]>;
}

/**
 * A batch in the desktop API's shape → the data layer's: the model in place
 * of the resource's name. This is the translation `POST /api/batch` does in
 * main/api-server.ts, so the same operations become the same writes on both
 * devices. An unknown resource throws before anything is sent.
 */
export function toStoreOperations(operations: readonly BatchOperation[]): StoreBatchOperation[] {
  return operations.map((op): StoreBatchOperation => {
    const model = modelOf(op.resource);
    if (op.op === "create") return { op: "create", model, values: (op.values ?? {}) as Record_ };
    if (op.op === "update") return { op: "update", model, id: op.id, values: (op.values ?? {}) as Record_ };
    return { op: "delete", model, id: op.id };
  });
}

/**
 * Run a batch on a store: `DataStore.batch`, which is BEGIN … COMMIT around
 * all of it and ROLLBACK on the first failure. Over the phone's connection
 * that is one Hrana transaction kept open across its requests
 * (turso-executor.ts). Exported so the tests run the very code the app runs.
 */
export async function runBatch(store: DataStore, operations: readonly BatchOperation[]): Promise<Record_[]> {
  return (await store.batch(toStoreOperations(operations))) as Record_[];
}

/** `Writer.createOnce` on a store: the data layer's replay mode is exactly "this create may have happened before". */
export async function runCreateOnce(store: DataStore, resource: string, id: string, values: Record_): Promise<Record_> {
  return (await store.batch([{ op: "create", model: modelOf(resource), id, values }], { replay: true }))[0] as Record_;
}

/**
 * Writes through the shared data layer — the same `DataStore.create` /
 * `update` / `remove` / `batch` the desktop's API routes call, so validation,
 * ids, dates and the store's own rules are identical. A create or an update
 * is one request to the cloud; a remove is one short transaction; a batch is
 * one transaction however many rows it holds.
 *
 * The phone writes only transactions, the payees they name, its own
 * `PushDevice` row and — when a bank transaction is assigned from the inbox —
 * the `BankRule` that answer teaches (plans/phone-app.md → "Decisions",
 * plans/bank-import.md step 5); nothing here enforces that — the screens
 * simply offer nothing else.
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
      async createOnce(resource, id, values) {
        const row = await connection.run((store) => runCreateOnce(store, resource, id, values));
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
      async batch(operations) {
        const results = await connection.run((store) => runBatch(store, operations));
        // Every list the batch wrote to, once each.
        await Promise.all([...new Set(operations.map((op) => op.resource))].map(refresh));
        return asApiRows<Record_>(results);
      },
    };
  }, [connection, queryClient]);
}
