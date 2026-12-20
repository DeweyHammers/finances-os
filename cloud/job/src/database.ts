/**
 * database.ts — the cloud job's access to the user's cloud database.
 *
 * THE SHAPE OF IT IS DICTATED BY THE FREE PLAN (plans/bank-import.md → "Check
 * 2, deployed"): every statement sent on its own is one outgoing request, and
 * CPU time is counted. So the job never opens a `DataStore` (its first use
 * alone is several statements) and never runs an interactive transaction.
 * Everything it does is one of three BATCH requests:
 *
 *   readState    the schema version, the connections, the accounts, the rules
 *                (and, for the notification: the phones and the Plan's names)
 *   readRows     the ledger rows one answer of the connector needs
 *   writeImport  the rows of an import AND the connection's new cursor
 *
 * WHAT A ROW LOOKS LIKE IS NOT DECIDED HERE: the write statements come from
 * the shared data layer (shared/data/statements.ts — the same code
 * `DataStore` runs), so an imported row is exactly the row the app itself
 * would have written.
 *
 * THE JOB NEVER CREATES OR MIGRATES A DATABASE (the phone's rule). It reads
 * the version first and writes nothing when it is not its own. No statement
 * in this file can change a table's structure.
 *
 * TWO RUNS AT ONCE (the connector often sends two reports for one change, and
 * a scheduled run may meet a reported one) both read the same cursor and plan
 * the same rows. `writeImport` lets exactly one of them write: its first
 * statement moves the cursor only if it is still the one the run started
 * from, and its second FAILS the whole batch when that changed nothing. The
 * loser's batch rolls back untouched.
 */
import { createClient } from "@libsql/client/web";
import { resolveModel, toRecord, toStorage, writeStatements, type Model, type Row, type SqlStatement, type SqlValue, type WriteOperation } from "../../../shared/data";
import { insertStatement, prepareCreate, selectList } from "../../../shared/data";

/** All the job needs of a database: several statements in ONE request, all or nothing. */
export interface JobDatabase {
  batch(statements: SqlStatement[], mode: "read" | "write"): Promise<Row[][]>;
  close(): void;
}

/** The user's Turso database over HTTPS (Hrana), through the client's browser build. */
export function openTursoDatabase(url: string, authToken: string): JobDatabase {
  const client = createClient({ url, authToken });
  return {
    async batch(statements, mode) {
      const results = await client.batch(
        statements.map((s) => ({ sql: s.sql, args: s.args as any[] })),
        mode,
      );
      return results.map((result) =>
        result.rows.map((row) => {
          const out: Row = {};
          result.columns.forEach((column, i) => {
            const v = row[i];
            out[column] = v instanceof ArrayBuffer ? new Uint8Array(v) : (v as SqlValue);
          });
          return out;
        }),
      );
    },
    close: () => client.close(),
  };
}

const model = (name: string): Model => {
  const found = resolveModel(name);
  if (!found) throw new Error(`no model ${name}`);
  return found;
};

export type Rec = Record<string, unknown>;

export interface DatabaseState {
  /** 0 = not a Finances OS database (no version table). */
  version: number;
  banks: Rec[];
  accounts: Rec[];
  rules: Rec[];
  /** The phones to notify (`PushDevice`): where to send, and what each wants to hear. */
  devices: DeviceRow[];
  /** A Plan item's id → the name the Plan shows for it, for "→ Groceries" in a notification. */
  itemNames: Map<string, string>;
}

export interface DeviceRow {
  id: string;
  /** The push service's address of that install. */
  address: string;
  /** JSON text (renderer/lib/bank-notify.ts → parsePushSettings). */
  settings: string | null;
}

/** One request: is this database the job's version, and what does an import need to know before asking the connector. */
export async function readState(db: JobDatabase): Promise<DatabaseState> {
  const bankSync = model("BankSync");
  const bankRule = model("BankRule");
  let results: Row[][];
  try {
    results = await db.batch(
      [
        { sql: 'SELECT max("version") AS v FROM "SchemaVersion"', args: [] },
        { sql: `SELECT ${selectList(bankSync)} FROM "BankSync"`, args: [] },
        { sql: 'SELECT "id", "name", "bankAccountId" FROM "Account"', args: [] },
        { sql: `SELECT ${selectList(bankRule)} FROM "BankRule"`, args: [] },
        { sql: 'SELECT "id", "address", "settings" FROM "PushDevice"', args: [] },
        // The name the Plan SHOWS: an item made from a bill or a personal
        // entry carries its source's live name, not the one stored on it.
        {
          sql:
            'SELECT i."id" AS "id", COALESCE(b."name", i."sourcePersonalName", i."name") AS "name" ' +
            'FROM "BudgetCategoryItem" i LEFT JOIN "Bill" b ON b."id" = i."sourceBillId"',
          args: [],
        },
      ],
      "read",
    );
  } catch (error) {
    // An older database has no BankSync table, an empty one no tables at all.
    // Both are "not this job's version"; anything else is a real failure.
    if (/no such table/i.test(String((error as Error)?.message ?? error))) return { version: await readVersion(db), banks: [], accounts: [], rules: [], devices: [], itemNames: new Map() };
    throw error;
  }
  return {
    version: Number(results[0][0]?.v ?? 0),
    banks: results[1].map((row) => toRecord(bankSync, row)),
    accounts: results[2].map((row) => ({ id: row.id, name: row.name, bankAccountId: row.bankAccountId })),
    rules: results[3].map((row) => toRecord(bankRule, row)),
    devices: results[4]
      .filter((row) => typeof row.address === "string" && row.address)
      .map((row) => ({ id: String(row.id), address: String(row.address), settings: typeof row.settings === "string" ? row.settings : null })),
    itemNames: new Map(results[5].filter((row) => typeof row.name === "string" && row.name).map((row) => [String(row.id), String(row.name)])),
  };
}

/** The phones alone (the "send a test" door): one request. */
export async function readDevices(db: JobDatabase): Promise<DeviceRow[]> {
  const [rows] = await db.batch([{ sql: 'SELECT "id", "address", "settings" FROM "PushDevice"', args: [] }], "read");
  return rows
    .filter((row) => typeof row.address === "string" && row.address)
    .map((row) => ({ id: String(row.id), address: String(row.address), settings: typeof row.settings === "string" ? row.settings : null }));
}

/**
 * Forget phones the push service no longer knows (the app was uninstalled, or
 * its address changed — the app hands the new one over at its next start).
 * By ADDRESS: a row the phone re-used for a new address in the meantime stays.
 */
export async function forgetDevices(db: JobDatabase, addresses: readonly string[]): Promise<void> {
  if (addresses.length === 0) return;
  await db.batch(
    addresses.map((address) => ({ sql: 'DELETE FROM "PushDevice" WHERE "address" = ?', args: [address] })),
    "write",
  );
}

/** The schema version alone; 0 when the database has no version table. */
export async function readVersion(db: JobDatabase): Promise<number> {
  try {
    const [rows] = await db.batch([{ sql: 'SELECT max("version") AS v FROM "SchemaVersion"', args: [] }], "read");
    return Number(rows[0]?.v ?? 0);
  } catch (error) {
    if (/no such table/i.test(String((error as Error)?.message ?? error))) return 0;
    throw error;
  }
}

/** SQLite allows a few thousand parameters per statement; stay far below. */
const IN_CHUNK = 400;

/**
 * The ledger rows an answer needs (bank-matching.ts → rowsToLoadFor): every
 * row with one of these bank ids, plus the rows of the fed accounts dated in
 * the day range (the candidates for "typed in already" and for a transfer's
 * other side). One request however many statements.
 */
export async function readRows(db: JobDatabase, need: { bankTransactionIds: string[]; accountIds: string[]; fromDay: string | null; toDay: string | null }): Promise<Rec[]> {
  const txn = model("AccountTransaction");
  const columns = selectList(txn);
  const statements: SqlStatement[] = [];
  for (let i = 0; i < need.bankTransactionIds.length; i += IN_CHUNK) {
    const ids = need.bankTransactionIds.slice(i, i + IN_CHUNK);
    statements.push({ sql: `SELECT ${columns} FROM "AccountTransaction" WHERE "bankTransactionId" IN (${ids.map(() => "?").join(", ")})`, args: ids });
  }
  if (need.fromDay && need.toDay && need.accountIds.length > 0) {
    // Dates are stored as milliseconds; rows from the app's first year hold
    // ISO text instead. A day more on each side: the matching compares
    // calendar days itself, this only has to bring the candidates.
    const from = Date.parse(`${need.fromDay}T00:00:00.000Z`) - 86_400_000;
    const to = Date.parse(`${need.toDay}T23:59:59.999Z`) + 86_400_000;
    const fromText = new Date(from).toISOString().slice(0, 10);
    const toText = new Date(to).toISOString().slice(0, 10) + "U"; // after any time of that day
    for (let i = 0; i < need.accountIds.length; i += IN_CHUNK) {
      const ids = need.accountIds.slice(i, i + IN_CHUNK);
      statements.push({
        sql:
          `SELECT ${columns} FROM "AccountTransaction" WHERE "accountId" IN (${ids.map(() => "?").join(", ")}) AND (` +
          `(typeof("date") = 'integer' AND "date" BETWEEN ? AND ?) OR (typeof("date") = 'text' AND "date" BETWEEN ? AND ?))`,
        args: [...ids, from, to, fromText, toText],
      });
    }
  }
  if (statements.length === 0) return [];
  const seen = new Map<string, Rec>();
  for (const rows of await db.batch(statements, "read")) {
    for (const row of rows) {
      const record = toRecord(txn, row);
      // The matching reads dates as the API sends them: ISO strings.
      for (const key of Object.keys(record)) if (record[key] instanceof Date) record[key] = (record[key] as Date).toISOString();
      seen.set(String(record.id), record);
    }
  }
  return [...seen.values()];
}

/** `UPDATE <model> SET … WHERE <where>`, with the data layer's value coercion. */
function updateWhere(m: Model, values: Rec, where: string, whereArgs: SqlValue[]): SqlStatement {
  const sets: string[] = [];
  const args: SqlValue[] = [];
  for (const [key, value] of Object.entries(values)) {
    const column = m.columns.find((c) => c.name === key);
    if (!column) throw new Error(`no column ${m.name}.${key}`);
    sets.push(`"${column.name}" = ?`);
    args.push(toStorage(column, value));
  }
  return { sql: `UPDATE "${m.name}" SET ${sets.join(", ")} WHERE ${where}`, args: [...args, ...whereArgs] };
}

/**
 * Fails the batch it is in when the statement before it changed no row.
 * SQLite has no "raise" outside a trigger; taking the absolute value of the
 * smallest integer is the documented way to make an expression fail
 * ("integer overflow"), and it is only evaluated when `changes()` is 0.
 */
const FAIL_IF_NOTHING_CHANGED: SqlStatement = { sql: "SELECT CASE WHEN changes() = 0 THEN abs(-9223372036854775808) END", args: [] };

export type WriteOutcome = "written" | "raced";

/**
 * Write one import: the connection's row first (cursor, times, state) — but
 * only if its cursor is still `expectCursor` — then the ledger rows. One
 * request, all or nothing. "raced" = another run moved the cursor first, and
 * this one wrote nothing.
 *
 * `expectAccounts` (given when the run rewrites the row's `accounts` list, to
 * note the bank's balances in it): the list must still be the text this run
 * read. The desktop writes into that list too — an account's "don't import"
 * flag — and a list rewritten from an older reading would take a flag set a
 * second ago back out. So a list that changed meanwhile is "raced" as well:
 * nothing is written, and the next run starts from what is there now.
 */
export async function writeImport(
  db: JobDatabase,
  input: { bankRowId: string; expectCursor: string | null; expectAccounts?: string | null; bank: Rec; operations: { op: "create" | "update" | "delete"; id?: string; values?: Rec }[] },
): Promise<WriteOutcome> {
  const txn = model("AccountTransaction");
  const operations: WriteOperation[] = input.operations.map((op) =>
    op.op === "create" ? { op: "create", model: txn, values: op.values ?? {} } : op.op === "update" ? { op: "update", model: txn, id: String(op.id), values: op.values ?? {} } : { op: "delete", model: txn, id: String(op.id) },
  );
  const statements: SqlStatement[] = [
    // `IS` compares NULL with NULL as equal: a connection that was never read has no cursor.
    input.expectAccounts === undefined
      ? updateWhere(model("BankSync"), input.bank, '"id" = ? AND "cursor" IS ?', [input.bankRowId, input.expectCursor])
      : updateWhere(model("BankSync"), input.bank, '"id" = ? AND "cursor" IS ? AND "accounts" IS ?', [input.bankRowId, input.expectCursor, input.expectAccounts]),
    FAIL_IF_NOTHING_CHANGED,
    ...writeStatements(operations),
  ];
  try {
    await db.batch(statements, "write");
    return "written";
  } catch (error) {
    if (/integer overflow/i.test(String((error as Error)?.message ?? error))) return "raced";
    throw error;
  }
}

/** Change a connection's row by the connector's id of it. Nothing happens when the row is not there. */
export async function patchConnection(db: JobDatabase, connectionId: string, values: Rec): Promise<void> {
  await db.batch([updateWhere(model("BankSync"), values, '"connectionId" = ?', [connectionId])], "write");
}

/**
 * Write a connection's row after a bank login. A row that is already there
 * (the same connection connected again) starts over: no cursor, not removed.
 */
export async function upsertConnection(db: JobDatabase, values: { connectionId: string; bankName: string; importFromDay: number; accounts: string; lastCheckedAt: string }): Promise<void> {
  const insert = insertStatement(model("BankSync"), prepareCreate({ ...values, cursor: null, lastTransactionAt: null, lastError: null, needsReconnect: false, removedAt: null }));
  const onConflict =
    ' ON CONFLICT("connectionId") DO UPDATE SET "bankName" = excluded."bankName", "importFromDay" = excluded."importFromDay", "cursor" = NULL, ' +
    '"accounts" = excluded."accounts", "lastCheckedAt" = excluded."lastCheckedAt", "lastError" = NULL, "needsReconnect" = 0, "removedAt" = NULL';
  await db.batch([{ sql: insert.sql.replace(" RETURNING ", `${onConflict} RETURNING `), args: insert.args }], "write");
}
