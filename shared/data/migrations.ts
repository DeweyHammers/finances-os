/**
 * migrations.ts — how a database made by an OLDER build is brought up to this
 * build's SCHEMA_VERSION.
 *
 * Until Nov 2026 there were no migrations: PROD got a new column by copying
 * dev.db over it (`npm run db:push`). That stopped being possible when the
 * installed app became a synced copy of the user's cloud database (local-first
 * sync, Oct 29 2026): the file the app reads is `replica.db`, and the cloud
 * has no file to overwrite at all. So schema changes now travel as ordinary
 * SQL, run by the app itself:
 *
 *   - LOCAL (a plain file, or the synced copy): `ensureSchemaVersion` in
 *     store.ts runs these statements on a store's first use, inside one
 *     transaction with the version stamp. On a synced copy they are normal
 *     local writes, so the next sync pushes them to the cloud like any save.
 *   - CLOUD, when the app is about to load a whole dump into it (Sandbox Keep,
 *     Import, "keep this PC's changes", the first upload onto an old cloud
 *     database): `main/sync.ts → replaceRemote` runs the same statements over
 *     Hrana first, because the dump's INSERTs name this build's columns.
 *
 * RULES for adding a version:
 *   1. The SQL here is FROZEN text, never derived from the current schema.sql:
 *      step N must keep producing the version-N shape after version N+1
 *      changes the same table. Copy the DDL `prisma migrate diff` printed.
 *   2. New columns go LAST in their Prisma model (ALTER TABLE appends), so a
 *      migrated file and a fresh one list the same columns in the same order.
 *   3. Every step is idempotent — it looks at `sqlite_master` and only emits
 *      what is missing. dev.db may already have the shape (`prisma db push`),
 *      and a database whose SchemaVersion table was lost re-runs every step.
 *   4. Only `sqlite_master` is read (no PRAGMA): it is the one catalogue query
 *      the cloud side is known to answer (main/sync.ts → probe uses it too).
 *   5. migrations.test.ts builds a version-1 database from its frozen
 *      schema, migrates it and compares it column by column with a fresh one.
 *      Keep that passing; add the previous version's schema.sql as a fixture.
 *   6. A column that must be UNIQUE is added plain and gets its index as a
 *      separate CREATE UNIQUE INDEX (SQLite refuses ADD COLUMN … UNIQUE) — see
 *      version 5.
 *   7. A column added to an EXISTING table is NULLABLE, even when it has a
 *      default. SQLite itself would accept NOT NULL DEFAULT …, but
 *      transfer.ts → dumpDatabase carries NULL for a column its source does
 *      not have (an export or a cloud database made by an older build), and
 *      loading that NULL into a NOT NULL column fails the whole load. Found
 *      with version 5's `needsReview` (migrations.test.ts → "dumps a
 *      version-4 source"). Columns of a NEW table may be NOT NULL: an older
 *      source has no rows for it.
 *
 * An OLDER app meeting a NEWER database is the other direction and is not
 * handled here: the schema gate (transfer.ts → schemaVersionGate, main/sync.ts)
 * makes it refuse to write and ask for an update.
 */
import type { SqlExecutor } from "./sql";

/** `name → CREATE statement` for every table and index in the database. */
async function readCatalogue(db: SqlExecutor): Promise<Map<string, string>> {
  const rows = await db.exec("SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'index')");
  return new Map(rows.map((r) => [String(r.name), String(r.sql ?? "")]));
}

// ── Version 2 (Nov 2026): per-week income ───────────────────────────────────
// Income.baseHours / baseTaxes / baseFlatDeductions (the hours behind the
// regular amount and what comes out of it — they turn "32 hours this week"
// into an estimated paycheck) and IncomeOverride (one paycheck that differs
// from the regular one). See CLAUDE.md → "Per-week income overrides".

/** Income's new columns, in the order they are appended (= schema.prisma order). */
const V2_INCOME_COLUMNS = ["baseHours", "baseTaxes", "baseFlatDeductions"];

const V2_CREATE_INCOME_OVERRIDE = `CREATE TABLE "IncomeOverride" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "incomeId" TEXT NOT NULL,
    "payDate" INTEGER NOT NULL,
    "amount" REAL NOT NULL,
    "hours" REAL,
    CONSTRAINT "IncomeOverride_incomeId_fkey" FOREIGN KEY ("incomeId") REFERENCES "Income" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`;

const V2_INDEX_NAME = "IncomeOverride_incomeId_payDate_key";
const V2_CREATE_INCOME_OVERRIDE_INDEX = `CREATE UNIQUE INDEX "${V2_INDEX_NAME}" ON "IncomeOverride"("incomeId", "payDate")`;

function version2Statements(catalogue: Map<string, string>): string[] {
  const statements: string[] = [];
  const income = catalogue.get("Income");
  // ALTER TABLE rewrites the table's stored CREATE statement, so the column
  // name appearing there means it is already present.
  // Checked one by one, so a file that already has some of them gets the rest.
  if (income !== undefined) {
    for (const column of V2_INCOME_COLUMNS) {
      if (!income.includes(`"${column}"`)) statements.push(`ALTER TABLE "Income" ADD COLUMN "${column}" REAL`);
    }
  }
  if (!catalogue.has("IncomeOverride")) statements.push(V2_CREATE_INCOME_OVERRIDE);
  if (!catalogue.has(V2_INDEX_NAME)) statements.push(V2_CREATE_INCOME_OVERRIDE_INDEX);
  return statements;
}

// ── Version 3 (Nov 2026): work week + a bill payment that is not charged ────
// Income.workWeekStart (the weekday the work week starts on, when it is not
// the pay week — it only moves the "Worked …" dates on the Income page) and
// BillNoCharge (one payment of a bill the vendor is not charging, e.g. a free
// month; the Plan page treats it as settled). See CLAUDE.md → "Work week" and
// "A bill payment that is not charged".

const V3_CREATE_BILL_NO_CHARGE = `CREATE TABLE "BillNoCharge" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "billId" TEXT NOT NULL,
    "dueDateKey" INTEGER NOT NULL,
    CONSTRAINT "BillNoCharge_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`;

const V3_INDEX_NAME = "BillNoCharge_billId_dueDateKey_key";
const V3_CREATE_BILL_NO_CHARGE_INDEX = `CREATE UNIQUE INDEX "${V3_INDEX_NAME}" ON "BillNoCharge"("billId", "dueDateKey")`;

function version3Statements(catalogue: Map<string, string>): string[] {
  const statements: string[] = [];
  // After version 2's columns, so the order matches a fresh database's
  // (ALTER TABLE appends). `catalogue` is read before any step runs, so the
  // check is against the table as the old build left it.
  const income = catalogue.get("Income");
  if (income !== undefined && !income.includes('"workWeekStart"')) {
    statements.push('ALTER TABLE "Income" ADD COLUMN "workWeekStart" INTEGER');
  }
  if (!catalogue.has("BillNoCharge")) statements.push(V3_CREATE_BILL_NO_CHARGE);
  if (!catalogue.has(V3_INDEX_NAME)) statements.push(V3_CREATE_BILL_NO_CHARGE_INDEX);
  return statements;
}

// ── Version 4 (Nov 2026): a bill's temporary amount ─────────────────────────
// BillOverride (one month in which a bill costs something other than its
// regular amount — "$50 for three months", or $0 for a free month). A plan
// input: Optimize, the Overview and the Plan page read it. See CLAUDE.md →
// "Temporary bill amounts".

const V4_CREATE_BILL_OVERRIDE = `CREATE TABLE "BillOverride" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "billId" TEXT NOT NULL,
    "dueMonth" INTEGER NOT NULL,
    "amount" REAL NOT NULL,
    CONSTRAINT "BillOverride_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill" ("id") ON DELETE CASCADE ON UPDATE CASCADE
)`;

const V4_INDEX_NAME = "BillOverride_billId_dueMonth_key";
const V4_CREATE_BILL_OVERRIDE_INDEX = `CREATE UNIQUE INDEX "${V4_INDEX_NAME}" ON "BillOverride"("billId", "dueMonth")`;

function version4Statements(catalogue: Map<string, string>): string[] {
  const statements: string[] = [];
  if (!catalogue.has("BillOverride")) statements.push(V4_CREATE_BILL_OVERRIDE);
  if (!catalogue.has(V4_INDEX_NAME)) statements.push(V4_CREATE_BILL_OVERRIDE_INDEX);
  return statements;
}

// ── Version 5 (Dec 2026): bank import ───────────────────────────────────────
// Where an imported transaction came from at the bank, the rules learned from
// the user's assignments, one row per bank connection (with the import's
// cursor) and the phone's push address. See plans/bank-import.md → "data
// model (schema 5)". None of it is a plan input.
//
// The app's first columns with a UNIQUE index added to an EXISTING table:
// SQLite cannot ADD COLUMN … UNIQUE, so the column is appended plain and the
// index created after it — which is also exactly what a fresh database has
// (Prisma prints the index as its own statement).

/** Account's new column, as Prisma declares it in a fresh database. */
const V5_ACCOUNT_COLUMNS: Array<[name: string, ddl: string]> = [["bankAccountId", "TEXT"]];

/**
 * AccountTransaction's new columns, in the order they are appended
 * (= schema.prisma order). `needsReview` has a default — existing rows read
 * as false (not in the inbox) — but is NOT declared NOT NULL: see rule 7.
 */
const V5_TRANSACTION_COLUMNS: Array<[name: string, ddl: string]> = [
  ["bankTransactionId", "TEXT"],
  ["bankDescription", "TEXT"],
  ["bankMerchant", "TEXT"],
  ["importedAt", "DATETIME"],
  ["needsReview", "BOOLEAN DEFAULT false"],
];

const V5_CREATE_BANK_RULE = `CREATE TABLE "BankRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "merchantKey" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'CATEGORY',
    "merchantName" TEXT NOT NULL,
    "payeeId" TEXT,
    "categoryItemId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BankRule_payeeId_fkey" FOREIGN KEY ("payeeId") REFERENCES "Payee" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "BankRule_categoryItemId_fkey" FOREIGN KEY ("categoryItemId") REFERENCES "BudgetCategoryItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
)`;

const V5_CREATE_BANK_SYNC = `CREATE TABLE "BankSync" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "connectionId" TEXT NOT NULL,
    "bankName" TEXT NOT NULL,
    "importFromDay" INTEGER,
    "cursor" TEXT,
    "accounts" TEXT,
    "lastCheckedAt" DATETIME,
    "lastTransactionAt" DATETIME,
    "lastError" TEXT,
    "needsReconnect" BOOLEAN NOT NULL DEFAULT false,
    "removedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`;

const V5_CREATE_PUSH_DEVICE = `CREATE TABLE "PushDevice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "address" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'android',
    "name" TEXT,
    "settings" TEXT,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
)`;

/** `index name → CREATE statement`, in the order a fresh schema.sql lists them. */
const V5_INDEXES: Array<[name: string, sql: string]> = [
  ["Account_bankAccountId_key", 'CREATE UNIQUE INDEX "Account_bankAccountId_key" ON "Account"("bankAccountId")'],
  [
    "AccountTransaction_bankTransactionId_key",
    'CREATE UNIQUE INDEX "AccountTransaction_bankTransactionId_key" ON "AccountTransaction"("bankTransactionId")',
  ],
  ["BankRule_merchantKey_direction_key", 'CREATE UNIQUE INDEX "BankRule_merchantKey_direction_key" ON "BankRule"("merchantKey", "direction")'],
  ["BankSync_connectionId_key", 'CREATE UNIQUE INDEX "BankSync_connectionId_key" ON "BankSync"("connectionId")'],
  ["PushDevice_address_key", 'CREATE UNIQUE INDEX "PushDevice_address_key" ON "PushDevice"("address")'],
];

function version5Statements(catalogue: Map<string, string>): string[] {
  const statements: string[] = [];
  // Columns first (one by one, so a file that has some of them gets the
  // rest), then the new tables, then every index — an index needs its column
  // or table to exist, and all of this runs in one transaction anyway.
  const addColumns = (table: string, columns: Array<[string, string]>) => {
    const sql = catalogue.get(table);
    if (sql === undefined) return;
    for (const [column, ddl] of columns) {
      if (!sql.includes(`"${column}"`)) statements.push(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${ddl}`);
    }
  };
  addColumns("Account", V5_ACCOUNT_COLUMNS);
  addColumns("AccountTransaction", V5_TRANSACTION_COLUMNS);
  if (!catalogue.has("BankRule")) statements.push(V5_CREATE_BANK_RULE);
  if (!catalogue.has("BankSync")) statements.push(V5_CREATE_BANK_SYNC);
  if (!catalogue.has("PushDevice")) statements.push(V5_CREATE_PUSH_DEVICE);
  for (const [name, sql] of V5_INDEXES) {
    if (!catalogue.has(name)) statements.push(sql);
  }
  return statements;
}

/**
 * The DDL that takes `db` — a database that already HAS the app's tables, at
 * any older version — to this build's shape. Empty when nothing is missing.
 * The version stamp is not included: the caller writes it (a local file in
 * the same transaction; a cloud database receives it with the dump's rows).
 */
export async function migrationStatements(db: SqlExecutor): Promise<string[]> {
  const catalogue = await readCatalogue(db);
  // No app tables at all (a brand-new file or cloud database): nothing to
  // migrate — it gets the whole current schema from schema.sql instead.
  if (!catalogue.has("Income")) return [];
  return [
    ...version2Statements(catalogue),
    ...version3Statements(catalogue),
    ...version4Statements(catalogue),
    ...version5Statements(catalogue),
  ];
}
