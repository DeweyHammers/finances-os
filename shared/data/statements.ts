/**
 * statements.ts — the SQL of one write, as a statement that can be sent later.
 *
 * `DataStore` (store.ts) runs every write itself, one `exec` at a time. The
 * bank import's cloud job (cloud/job, plans/bank-import.md) cannot work that
 * way: on its free plan every statement is an outgoing request and CPU time is
 * counted, so it sends a whole import — rows, the cursor, the guard against a
 * second run — as ONE batch request. For that it needs the statements, not
 * their execution.
 *
 * So the row-level SQL lives here, and the store calls it too: a row the job
 * writes is, column for column and value for value, the row the store would
 * have written (same coercion, same generated id and timestamps, same strict
 * validation). Nothing in this file talks to a database.
 */
import { cuid } from "./cuid";
import { fromStorage, toStorage, transformBody } from "./coerce";
import { DataError } from "./errors";
import type { Column, Model } from "./schema";
import { quoteIdent, type Row, type SqlValue } from "./sql";

/** One statement with its parameters. */
export interface SqlStatement {
  sql: string;
  args: SqlValue[];
}

/** A record as the app sees it: Dates, booleans, numbers, strings, nulls. */
export type Record_ = { [column: string]: unknown };

/** Body keys the routes always dropped (relation names + the id). */
const CREATE_STRIP = ["id", "client", "contracts"];
const UPDATE_STRIP = ["id", "client", "contracts", "entries"];

export function columnOf(model: Model, name: string): Column {
  const col = model.columns.find((c) => c.name === name);
  if (!col) {
    throw new DataError("VALIDATION", `Unknown argument \`${name}\` for ${model.name}.`);
  }
  return col;
}

/** Every column of a model, quoted, in schema order. */
export function selectList(model: Model): string {
  return model.columns.map((c) => quoteIdent(c.name)).join(", ");
}

/** A stored row as the app's record (0/1 → boolean, milliseconds → Date, …). */
export function toRecord(model: Model, row: Row): Record_ {
  const out: Record_ = {};
  for (const col of model.columns) out[col.name] = fromStorage(col.type, row[col.name]);
  return out;
}

/** A create's body, normalised: known numeric keys coerced, the id and legacy relation keys dropped. */
export function prepareCreate(body: Record_): Record_ {
  const data = transformBody(body ?? {});
  for (const key of CREATE_STRIP) delete data[key];
  return data;
}

/** The same for an update's body. */
export function prepareUpdate(body: Record_): Record_ {
  const data = transformBody(body ?? {});
  for (const key of UPDATE_STRIP) delete data[key];
  return data;
}

/**
 * INSERT one row from prepared data. Columns the data does not give and the
 * schema generates (a cuid id, a `now()` timestamp) are filled here; literal
 * defaults are left to the DDL. Returns every column of the stored row.
 */
export function insertStatement(model: Model, data: Record_): SqlStatement {
  const names: string[] = [];
  const values: SqlValue[] = [];
  const given = new Set<string>();
  for (const key of Object.keys(data)) {
    const value = data[key];
    if (value === undefined) continue;
    const col = columnOf(model, key);
    names.push(col.name);
    values.push(toStorage(col, value));
    given.add(col.name);
  }
  for (const col of model.columns) {
    if (given.has(col.name) || !col.generated) continue;
    names.push(col.name);
    values.push(col.generated === "cuid" ? cuid() : Date.now());
  }
  const table = quoteIdent(model.name);
  const columns = names.map(quoteIdent).join(", ");
  const placeholders = names.map(() => "?").join(", ");
  return {
    sql: names.length
      ? `INSERT INTO ${table} (${columns}) VALUES (${placeholders}) RETURNING ${selectList(model)}`
      : `INSERT INTO ${table} DEFAULT VALUES RETURNING ${selectList(model)}`,
    args: values,
  };
}

/**
 * UPDATE one row from prepared data, returning the stored row. With nothing
 * to set it is a plain SELECT of that row, so the caller still learns whether
 * the row exists.
 */
export function patchStatement(model: Model, id: string, data: Record_): SqlStatement {
  const sets: string[] = [];
  const values: SqlValue[] = [];
  for (const key of Object.keys(data)) {
    const value = data[key];
    if (value === undefined) continue;
    const col = columnOf(model, key);
    sets.push(`${quoteIdent(col.name)} = ?`);
    values.push(toStorage(col, value));
  }
  const table = quoteIdent(model.name);
  const idCol = quoteIdent(model.idColumn);
  return sets.length
    ? { sql: `UPDATE ${table} SET ${sets.join(", ")} WHERE ${idCol} = ? RETURNING ${selectList(model)}`, args: [...values, id] }
    : { sql: `SELECT ${selectList(model)} FROM ${table} WHERE ${idCol} = ?`, args: [id] };
}

/** DELETE one row, returning its id when it was there. */
export function deleteStatement(model: Model, id: string): SqlStatement {
  return {
    sql: `DELETE FROM ${quoteIdent(model.name)} WHERE ${quoteIdent(model.idColumn)} = ? RETURNING ${quoteIdent(model.idColumn)}`,
    args: [id],
  };
}

/** One write, in the shape `DataStore.batch` takes. */
export type WriteOperation =
  | { op: "create"; model: Model; values: Record_ }
  | { op: "update"; model: Model; id: string; values: Record_ }
  | { op: "delete"; model: Model; id: string };

/**
 * Models whose writes are more than one statement in the store (its rules:
 * Income single-primary, the AppSettings/global upsert, the
 * BudgetCategoryItem delete's name snapshot). `writeStatements` refuses them
 * rather than write a row the store would have written differently.
 */
const MODELS_WITH_RULES = new Set(["Income", "AppSettings", "BudgetCategoryItem"]);

/**
 * The statements of a list of plain writes, in order — what `DataStore.batch`
 * would run for the same operations, for a caller that sends them itself as
 * one batch. Unlike the store, an update or delete of a row that is no longer
 * there is NOT an error here: the statement simply changes nothing (the
 * caller cannot look at a result in the middle of its batch).
 */
export function writeStatements(operations: readonly WriteOperation[]): SqlStatement[] {
  return operations.map((op) => {
    if (MODELS_WITH_RULES.has(op.model.name)) {
      throw new DataError("VALIDATION", `${op.model.name} is written through the data store, which applies its rules.`);
    }
    switch (op.op) {
      case "create":
        return insertStatement(op.model, prepareCreate(op.values));
      case "update":
        return patchStatement(op.model, op.id, prepareUpdate(op.values));
      case "delete":
        return deleteStatement(op.model, op.id);
      default:
        throw new DataError("VALIDATION", `Unknown write operation "${String((op as { op: unknown }).op)}".`);
    }
  });
}
