// @vitest-environment node
/**
 * Schema migrations (shared/data/migrations.ts) on real libsql files in a temp
 * dir. Generic sample data only.
 *
 * The contract: a database made by an OLDER build, opened by this one, ends
 * up with exactly the shape a brand-new database has — same tables, same
 * columns in the same order with the same types / NOT NULL / defaults / keys,
 * same indexes — with every existing row untouched, and the step is safe to
 * repeat. `test-fixtures/schema-v1.sql` is the frozen version-1 schema.sql
 * (the shape of every database before Nov 2026); `schema-v2.sql` is version 2
 * (per-week income, the shape the installed app had until 0.7.0);
 * `schema-v3.sql` is version 3 (work week + "not charged", until 0.8.0);
 * `schema-v4.sql` is version 4 (temporary bill amounts, 0.8.0 – 0.17.0, the
 * shape before the bank import's columns and tables).
 */
import { describe, it, expect, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  DataStore,
  SCHEMA_VERSION,
  createDatabase,
  dumpDatabase,
  getModelByName,
  getSchemaVersion,
  loadDatabase,
  migrationStatements,
  splitStatements,
  type SqlExecutor,
} from "./index";
import { openLibsql } from "./backends/libsql";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-migrations-test-"));
const V1_SQL = fs.readFileSync(path.join(__dirname, "test-fixtures", "schema-v1.sql"), "utf8");
const V2_SQL = fs.readFileSync(path.join(__dirname, "test-fixtures", "schema-v2.sql"), "utf8");
const V3_SQL = fs.readFileSync(path.join(__dirname, "test-fixtures", "schema-v3.sql"), "utf8");
const V4_SQL = fs.readFileSync(path.join(__dirname, "test-fixtures", "schema-v4.sql"), "utf8");
let fileCounter = 0;
const newFile = () => path.join(tmpDir, `db-${++fileCounter}.db`);

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** A version-1 database with one income, as the installed app had it. */
async function createV1(db: SqlExecutor): Promise<void> {
  for (const statement of splitStatements(V1_SQL)) await db.exec(statement);
  await db.exec(
    'INSERT INTO "Income" ("id", "name", "amount", "paymentCycle", "payDay", "payWeekOffset", "isPrimary") VALUES (?, ?, ?, ?, ?, ?, ?)',
    ["inc1", "Paycheck", 700, "WEEKLY", 3, 0, 1],
  );
  await db.exec('INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, ?, ?)', ["b1", "Rent", 900, 1]);
}

/** A version-2 database (0.6.0) with an income, one changed paycheck and a bill. */
async function createV2(db: SqlExecutor): Promise<void> {
  for (const statement of splitStatements(V2_SQL)) await db.exec(statement);
  await db.exec(
    'INSERT INTO "Income" ("id", "name", "amount", "paymentCycle", "payDay", "payWeekOffset", "isPrimary", "baseHours") VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ["inc1", "Paycheck", 700, "WEEKLY", 3, 0, 1, 40],
  );
  await db.exec('INSERT INTO "IncomeOverride" ("id", "incomeId", "payDate", "amount", "hours") VALUES (?, ?, ?, ?, ?)', ["o1", "inc1", 20261118, 556, 32]);
  await db.exec('INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, ?, ?)', ["b1", "Game pass", 15, 20]);
}

/** A version-3 database (0.7.x) with an income, a bill and one payment marked not charged. */
async function createV3(db: SqlExecutor): Promise<void> {
  for (const statement of splitStatements(V3_SQL)) await db.exec(statement);
  await db.exec(
    'INSERT INTO "Income" ("id", "name", "amount", "paymentCycle", "payDay", "payWeekOffset", "isPrimary", "workWeekStart") VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ["inc1", "Paycheck", 700, "WEEKLY", 3, 0, 1, 0],
  );
  await db.exec('INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, ?, ?)', ["b1", "Car loan", 180, 5]);
  await db.exec('INSERT INTO "BillNoCharge" ("id", "billId", "dueDateKey") VALUES (?, ?, ?)', ["n1", "b1", 20261105]);
}

/**
 * A version-4 database (0.8.0 – 0.17.0): an account with two transactions
 * typed by hand (one with a payee and a Plan item), and a bill with a
 * temporary amount. Made-up data.
 */
async function createV4(db: SqlExecutor): Promise<void> {
  for (const statement of splitStatements(V4_SQL)) await db.exec(statement);
  await db.exec('INSERT INTO "Account" ("id", "name") VALUES (?, ?)', ["a1", "Everyday"]);
  await db.exec('INSERT INTO "Account" ("id", "name") VALUES (?, ?)', ["a2", "Rainy Day"]);
  await db.exec('INSERT INTO "Payee" ("id", "name") VALUES (?, ?)', ["p1", "Corner Market"]);
  await db.exec('INSERT INTO "BudgetCategoryGroup" ("id", "name") VALUES (?, ?)', ["g1", "Everyday"]);
  await db.exec('INSERT INTO "BudgetCategoryItem" ("id", "groupId", "name", "sourceType") VALUES (?, ?, ?, ?)', ["c1", "g1", "Groceries", "CUSTOM"]);
  await db.exec(
    'INSERT INTO "AccountTransaction" ("id", "accountId", "date", "payeeId", "categoryItemId", "memo", "outflowCents") VALUES (?, ?, ?, ?, ?, ?, ?)',
    ["t1", "a1", Date.UTC(2026, 11, 1, 15, 30), "p1", "c1", "weekly shop", 4210],
  );
  await db.exec('INSERT INTO "AccountTransaction" ("id", "accountId", "date", "memo", "inflowCents") VALUES (?, ?, ?, ?, ?)', [
    "t2",
    "a1",
    Date.UTC(2026, 11, 2, 9, 0),
    "Income",
    70000,
  ]);
  await db.exec('INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, ?, ?)', ["b1", "Storage unit", 90, 1]);
  await db.exec('INSERT INTO "BillOverride" ("id", "billId", "dueMonth", "amount") VALUES (?, ?, ?, ?)', ["bo1", "b1", 202612, 50]);
}

/**
 * Version 5's steps in the order `migrationStatements` returns them for a
 * database that has none of them: the new columns, the three tables, then
 * every unique index (an index needs its column or table first).
 */
const V5_STEPS = [
  'ALTER TABLE "Account" ADD COLUMN "bankAccountId" TEXT',
  'ALTER TABLE "AccountTransaction" ADD COLUMN "bankTransactionId" TEXT',
  'ALTER TABLE "AccountTransaction" ADD COLUMN "bankDescription" TEXT',
  'ALTER TABLE "AccountTransaction" ADD COLUMN "bankMerchant" TEXT',
  'ALTER TABLE "AccountTransaction" ADD COLUMN "importedAt" DATETIME',
  'ALTER TABLE "AccountTransaction" ADD COLUMN "needsReview" BOOLEAN DEFAULT false',
  expect.stringContaining('CREATE TABLE "BankRule"'),
  expect.stringContaining('CREATE TABLE "BankSync"'),
  expect.stringContaining('CREATE TABLE "PushDevice"'),
  'CREATE UNIQUE INDEX "Account_bankAccountId_key" ON "Account"("bankAccountId")',
  'CREATE UNIQUE INDEX "AccountTransaction_bankTransactionId_key" ON "AccountTransaction"("bankTransactionId")',
  'CREATE UNIQUE INDEX "BankRule_merchantKey_direction_key" ON "BankRule"("merchantKey", "direction")',
  'CREATE UNIQUE INDEX "BankSync_connectionId_key" ON "BankSync"("connectionId")',
  'CREATE UNIQUE INDEX "PushDevice_address_key" ON "PushDevice"("address")',
];

/** Everything that defines a database's shape, in a comparable form. */
async function shapeOf(db: SqlExecutor) {
  const tables = (await db.exec(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  )).map((r) => String(r.name));
  const shape: Record<string, unknown> = {};
  for (const table of tables) {
    const columns = (await db.exec(`PRAGMA table_info("${table}")`)).map((c) => ({
      name: c.name,
      type: c.type,
      notnull: c.notnull,
      dflt: c.dflt_value,
      pk: c.pk,
    }));
    const foreignKeys = (await db.exec(`PRAGMA foreign_key_list("${table}")`)).map((f) => ({
      table: f.table,
      from: f.from,
      to: f.to,
      onDelete: f.on_delete,
      onUpdate: f.on_update,
    }));
    shape[table] = { columns, foreignKeys };
  }
  const indexes = (await db.exec(
    "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name",
  )).map((i) => ({ name: i.name, table: i.tbl_name, sql: i.sql }));
  return { tables, shape, indexes };
}

describe("migrating a version-1 database", () => {
  it("the fixture really is the old shape (no baseHours, no IncomeOverride)", async () => {
    const db = openLibsql(newFile());
    await createV1(db);
    expect(await getSchemaVersion(db)).toBe(1);
    const { tables, shape } = await shapeOf(db);
    expect(tables).not.toContain("IncomeOverride");
    expect((shape.Income as any).columns.map((c: any) => c.name)).not.toContain("baseHours");
    await db.close();
  });

  it("first use brings it to exactly the shape of a brand-new database, rows untouched", async () => {
    const fresh = openLibsql(newFile());
    await createDatabase(fresh);

    const old = openLibsql(newFile());
    await createV1(old);
    const store = new DataStore(old);
    // Any call is a first use: the migration runs before it.
    const incomes = await store.list(getModelByName("Income"), {});

    expect(await shapeOf(old)).toEqual(await shapeOf(fresh));
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    // The old row is still there, with the new column empty.
    expect(incomes.items).toEqual([
      { id: "inc1", name: "Paycheck", amount: 700, paymentCycle: "WEEKLY", payDay: 3, payWeekOffset: 0, isPrimary: true, baseHours: null, baseTaxes: null, baseFlatDeductions: null, workWeekStart: null },
    ]);
    expect((await store.list(getModelByName("Bill"), {})).items.map((b) => b.name)).toEqual(["Rent"]);
    // Both stamps are kept: 1 from the old build, this build's on top.
    expect((await old.exec('SELECT "version" FROM "SchemaVersion" ORDER BY "version"')).map((r) => r.version)).toEqual([1, SCHEMA_VERSION]);

    await store.close();
    await fresh.close();
  });

  it("the new table works after the migration, cascade included", async () => {
    const old = openLibsql(newFile());
    await createV1(old);
    const store = new DataStore(old);
    const Override = getModelByName("IncomeOverride");

    const row = await store.create(Override, { incomeId: "inc1", payDate: 20261118, amount: 560, hours: 32 });
    expect(row).toMatchObject({ incomeId: "inc1", payDate: 20261118, amount: 560, hours: 32 });
    // One override per income + payday.
    await expect(store.create(Override, { incomeId: "inc1", payDate: 20261118, amount: 1 })).rejects.toThrow();
    // Deleting the income takes its overrides with it.
    await store.remove(getModelByName("Income"), "inc1");
    expect((await store.list(Override, {})).total).toBe(0);
    await store.close();
  });

  it("is idempotent: a second store on the same file changes nothing", async () => {
    const file = newFile();
    const first = openLibsql(file);
    await createV1(first);
    const store = new DataStore(first);
    await store.schemaVersion();
    const shape = await shapeOf(first);
    expect(await migrationStatements(first)).toEqual([]);
    await store.close();

    const second = openLibsql(file);
    const again = new DataStore(second);
    expect(await again.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await shapeOf(second)).toEqual(shape);
    expect((await second.exec('SELECT count(*) AS c FROM "SchemaVersion"'))[0].c).toBe(2);
    await again.close();
  });

  it("a file that already has the shape but an old stamp gets only the stamp", async () => {
    // dev.db after `prisma db push`: new column + table, SchemaVersion still 1.
    const db = openLibsql(newFile());
    await createDatabase(db);
    await db.exec('UPDATE "SchemaVersion" SET "version" = 1');
    const before = await shapeOf(db);
    expect(await migrationStatements(db)).toEqual([]);
    const store = new DataStore(db);
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await shapeOf(db)).toEqual(before);
    await store.close();
  });

  it("a file that has only part of the new shape gets the rest", async () => {
    // E.g. a database migrated by a build from the middle of this work.
    const db = openLibsql(newFile());
    await createV1(db);
    await db.exec('ALTER TABLE "Income" ADD COLUMN "baseHours" REAL');
    expect(await migrationStatements(db)).toEqual([
      'ALTER TABLE "Income" ADD COLUMN "baseTaxes" REAL',
      'ALTER TABLE "Income" ADD COLUMN "baseFlatDeductions" REAL',
      expect.stringContaining('CREATE TABLE "IncomeOverride"'),
      expect.stringContaining("CREATE UNIQUE INDEX"),
      // … followed by version 3's steps, in order.
      'ALTER TABLE "Income" ADD COLUMN "workWeekStart" INTEGER',
      expect.stringContaining('CREATE TABLE "BillNoCharge"'),
      expect.stringContaining("CREATE UNIQUE INDEX"),
      // … and version 4's.
      expect.stringContaining('CREATE TABLE "BillOverride"'),
      expect.stringContaining("CREATE UNIQUE INDEX"),
      // … and version 5's.
      ...V5_STEPS,
    ]);
    const fresh = openLibsql(newFile());
    await createDatabase(fresh);
    const store = new DataStore(db);
    await store.schemaVersion();
    expect(await shapeOf(db)).toEqual(await shapeOf(fresh));
    await store.close();
    await fresh.close();
  });

  it("is all or nothing: a failing step leaves the file at its old version", async () => {
    const db = openLibsql(newFile());
    await createV1(db);
    // A view already owns the new table's name, so the SECOND step of version
    // 2 fails — after the first (ALTER TABLE Income) has already run.
    await db.exec('CREATE VIEW "IncomeOverride" AS SELECT 1 AS x');
    const before = await shapeOf(db);
    const store = new DataStore(db);
    await expect(store.schemaVersion()).rejects.toThrow();
    // Rolled back: no half-migrated table, no new stamp.
    expect(await shapeOf(db)).toEqual(before);
    expect(await getSchemaVersion(db)).toBe(1);
    await db.close();
  });

  it("nothing to do on an empty database (it gets the whole schema instead)", async () => {
    const db = openLibsql(newFile());
    expect(await migrationStatements(db)).toEqual([]);
    await db.close();
  });
});

describe("migrating a version-2 database", () => {
  it("the fixture really is the 0.6.0 shape (no workWeekStart, no BillNoCharge)", async () => {
    const db = openLibsql(newFile());
    await createV2(db);
    expect(await getSchemaVersion(db)).toBe(2);
    const { tables, shape } = await shapeOf(db);
    expect(tables).toContain("IncomeOverride");
    expect(tables).not.toContain("BillNoCharge");
    expect((shape.Income as any).columns.map((c: any) => c.name)).not.toContain("workWeekStart");
    await db.close();
  });

  it("first use brings it to exactly the shape of a brand-new database, rows untouched", async () => {
    const fresh = openLibsql(newFile());
    await createDatabase(fresh);

    const old = openLibsql(newFile());
    await createV2(old);
    // Only the steps of versions 3, 4 and 5 are needed.
    expect(await migrationStatements(old)).toEqual([
      'ALTER TABLE "Income" ADD COLUMN "workWeekStart" INTEGER',
      expect.stringContaining('CREATE TABLE "BillNoCharge"'),
      expect.stringContaining("CREATE UNIQUE INDEX"),
      expect.stringContaining('CREATE TABLE "BillOverride"'),
      expect.stringContaining("CREATE UNIQUE INDEX"),
      ...V5_STEPS,
    ]);
    const store = new DataStore(old);
    const incomes = await store.list(getModelByName("Income"), {});

    expect(await shapeOf(old)).toEqual(await shapeOf(fresh));
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(incomes.items).toEqual([
      { id: "inc1", name: "Paycheck", amount: 700, paymentCycle: "WEEKLY", payDay: 3, payWeekOffset: 0, isPrimary: true, baseHours: 40, baseTaxes: null, baseFlatDeductions: null, workWeekStart: null },
    ]);
    expect((await store.list(getModelByName("IncomeOverride"), {})).items).toEqual([
      { id: "o1", incomeId: "inc1", payDate: 20261118, amount: 556, hours: 32 },
    ]);
    expect((await old.exec('SELECT "version" FROM "SchemaVersion" ORDER BY "version"')).map((r) => r.version)).toEqual([2, SCHEMA_VERSION]);
    // A second look finds nothing left to do.
    expect(await migrationStatements(old)).toEqual([]);

    await store.close();
    await fresh.close();
  });

  it("the new column and table work after the migration, cascade included", async () => {
    const old = openLibsql(newFile());
    await createV2(old);
    const store = new DataStore(old);
    const NoCharge = getModelByName("BillNoCharge");

    // The work week: Sunday (0) is a real value, not "unset".
    const income = await store.update(getModelByName("Income"), "inc1", { workWeekStart: 0 });
    expect(income).toMatchObject({ workWeekStart: 0, baseHours: 40 });

    const row = await store.create(NoCharge, { billId: "b1", dueDateKey: 20261120 });
    expect(row).toMatchObject({ billId: "b1", dueDateKey: 20261120 });
    // One mark per bill + due date.
    await expect(store.create(NoCharge, { billId: "b1", dueDateKey: 20261120 })).rejects.toThrow();
    await store.create(NoCharge, { billId: "b1", dueDateKey: 20261220 });
    // Deleting the bill takes its marks with it.
    await store.remove(getModelByName("Bill"), "b1");
    expect((await store.list(NoCharge, {})).total).toBe(0);
    await store.close();
  });
});

describe("migrating a version-3 database", () => {
  it("the fixture really is the 0.7.x shape (BillNoCharge, no BillOverride)", async () => {
    const db = openLibsql(newFile());
    await createV3(db);
    expect(await getSchemaVersion(db)).toBe(3);
    const { tables } = await shapeOf(db);
    expect(tables).toContain("BillNoCharge");
    expect(tables).not.toContain("BillOverride");
    await db.close();
  });

  it("first use brings it to exactly the shape of a brand-new database, rows untouched", async () => {
    const fresh = openLibsql(newFile());
    await createDatabase(fresh);

    const old = openLibsql(newFile());
    await createV3(old);
    // Only the steps of versions 4 and 5 are needed.
    expect(await migrationStatements(old)).toEqual([
      expect.stringContaining('CREATE TABLE "BillOverride"'),
      'CREATE UNIQUE INDEX "BillOverride_billId_dueMonth_key" ON "BillOverride"("billId", "dueMonth")',
      ...V5_STEPS,
    ]);
    const store = new DataStore(old);
    const bills = await store.list(getModelByName("Bill"), {});

    expect(await shapeOf(old)).toEqual(await shapeOf(fresh));
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(bills.items).toEqual([expect.objectContaining({ id: "b1", name: "Car loan", amount: 180, dueDate: 5 })]);
    expect((await store.list(getModelByName("BillNoCharge"), {})).items).toEqual([{ id: "n1", billId: "b1", dueDateKey: 20261105 }]);
    expect((await store.list(getModelByName("Income"), {})).items[0]).toMatchObject({ name: "Paycheck", workWeekStart: 0 });
    expect((await old.exec('SELECT "version" FROM "SchemaVersion" ORDER BY "version"')).map((r) => r.version)).toEqual([3, SCHEMA_VERSION]);
    // A second look finds nothing left to do.
    expect(await migrationStatements(old)).toEqual([]);

    await store.close();
    await fresh.close();
  });

  it("the new table works after the migration, cascade included", async () => {
    const old = openLibsql(newFile());
    await createV3(old);
    const store = new DataStore(old);
    const Override = getModelByName("BillOverride");

    // $50 in December; the month and the amount arrive as strings from a form.
    const row = await store.create(Override, { billId: "b1", dueMonth: "202612", amount: "50" });
    expect(row).toMatchObject({ billId: "b1", dueMonth: 202612, amount: 50 });
    // $0 is a real amount (a free month), not "unset".
    expect(await store.create(Override, { billId: "b1", dueMonth: 202701, amount: 0 })).toMatchObject({ amount: 0 });
    // One amount per bill + month.
    await expect(store.create(Override, { billId: "b1", dueMonth: 202612, amount: 60 })).rejects.toThrow();
    // Deleting the bill takes its temporary amounts with it.
    await store.remove(getModelByName("Bill"), "b1");
    expect((await store.list(Override, {})).total).toBe(0);
    await store.close();
  });
});

describe("migrating a version-4 database (to the bank import's shape)", () => {
  /** A typed-by-hand transaction as this build reads it: the bank columns empty, not in the inbox. */
  const NOT_FROM_THE_BANK = { bankTransactionId: null, bankDescription: null, bankMerchant: null, importedAt: null, needsReview: false };

  it("the fixture really is the 0.8 – 0.17 shape (BillOverride, nothing of the bank import)", async () => {
    const db = openLibsql(newFile());
    await createV4(db);
    expect(await getSchemaVersion(db)).toBe(4);
    const { tables, shape, indexes } = await shapeOf(db);
    expect(tables).toContain("BillOverride");
    for (const table of ["BankRule", "BankSync", "PushDevice"]) expect(tables).not.toContain(table);
    expect((shape.Account as any).columns.map((c: any) => c.name)).not.toContain("bankAccountId");
    const transactionColumns = (shape.AccountTransaction as any).columns.map((c: any) => c.name);
    for (const column of ["bankTransactionId", "bankDescription", "bankMerchant", "importedAt", "needsReview"]) {
      expect(transactionColumns).not.toContain(column);
    }
    expect(indexes.map((i) => i.name)).not.toContain("AccountTransaction_bankTransactionId_key");
    await db.close();
  });

  it("first use brings it to exactly the shape of a brand-new database, rows untouched", async () => {
    const fresh = openLibsql(newFile());
    await createDatabase(fresh);

    const old = openLibsql(newFile());
    await createV4(old);
    // Only version 5's steps are needed.
    expect(await migrationStatements(old)).toEqual(V5_STEPS);
    const store = new DataStore(old);
    const transactions = await store.list(getModelByName("AccountTransaction"), { _sort: "id", _order: "asc" });

    // Same tables, same columns in the same order with the same types,
    // NOT NULL, defaults and keys, same foreign keys, same indexes.
    expect(await shapeOf(old)).toEqual(await shapeOf(fresh));
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    // What the user typed is exactly as it was; the new columns are empty and
    // nothing landed in the inbox.
    expect(transactions.items).toEqual([
      {
        id: "t1",
        accountId: "a1",
        date: new Date(Date.UTC(2026, 11, 1, 15, 30)),
        payeeId: "p1",
        categoryItemId: "c1",
        categoryName: null,
        memo: "weekly shop",
        inflowCents: 0,
        outflowCents: 4210,
        isAdjustment: false,
        cleared: true,
        ...NOT_FROM_THE_BANK,
      },
      {
        id: "t2",
        accountId: "a1",
        date: new Date(Date.UTC(2026, 11, 2, 9, 0)),
        payeeId: null,
        categoryItemId: null,
        categoryName: null,
        memo: "Income",
        inflowCents: 70000,
        outflowCents: 0,
        isAdjustment: false,
        cleared: true,
        ...NOT_FROM_THE_BANK,
      },
    ]);
    expect((await store.list(getModelByName("Account"), { _sort: "id", _order: "asc" })).items).toEqual([
      { id: "a1", name: "Everyday", notes: null, closed: false, sortOrder: 0, bankAccountId: null },
      { id: "a2", name: "Rainy Day", notes: null, closed: false, sortOrder: 0, bankAccountId: null },
    ]);
    expect((await store.list(getModelByName("BillOverride"), {})).items).toEqual([{ id: "bo1", billId: "b1", dueMonth: 202612, amount: 50 }]);
    for (const name of ["BankRule", "BankSync", "PushDevice"]) expect((await store.list(getModelByName(name), {})).total).toBe(0);
    expect((await old.exec('SELECT "version" FROM "SchemaVersion" ORDER BY "version"')).map((r) => r.version)).toEqual([4, SCHEMA_VERSION]);
    // A second look finds nothing left to do.
    expect(await migrationStatements(old)).toEqual([]);

    await store.close();
    await fresh.close();
  });

  it("is idempotent: a second store on the same file changes nothing", async () => {
    const file = newFile();
    const first = openLibsql(file);
    await createV4(first);
    const store = new DataStore(first);
    await store.schemaVersion();
    const shape = await shapeOf(first);
    await store.close();

    const second = openLibsql(file);
    const again = new DataStore(second);
    expect(await again.schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await shapeOf(second)).toEqual(shape);
    expect(await migrationStatements(second)).toEqual([]);
    expect((await second.exec('SELECT count(*) AS c FROM "SchemaVersion"'))[0].c).toBe(2);
    expect((await second.exec('SELECT count(*) AS c FROM "AccountTransaction"'))[0].c).toBe(2);
    await again.close();
  });

  it("a transaction can be linked to the bank, and one bank transaction lands only once", async () => {
    const old = openLibsql(newFile());
    await createV4(old);
    const store = new DataStore(old);
    const Txn = getModelByName("AccountTransaction");

    // A pending purchase as the import writes it.
    const imported = await store.create(Txn, {
      accountId: "a1",
      date: "2026-12-14T18:05:00.000Z",
      memo: "CORNER MARKET #12 ANYTOWN",
      outflowCents: 450,
      cleared: false,
      bankTransactionId: "bank-pending-1",
      bankDescription: "CORNER MARKET #12 ANYTOWN",
      bankMerchant: "Corner Market",
      importedAt: "2026-12-14T18:05:00.000Z",
      needsReview: true,
    });
    expect(imported).toMatchObject({
      cleared: false,
      bankTransactionId: "bank-pending-1",
      bankMerchant: "Corner Market",
      importedAt: new Date("2026-12-14T18:05:00.000Z"),
      needsReview: true,
    });
    // The same bank transaction a second time is refused by the database
    // itself (two runs of the job at once must not double a purchase) …
    await expect(store.create(Txn, { accountId: "a1", outflowCents: 450, bankTransactionId: "bank-pending-1" })).rejects.toThrow();
    // … while any number of rows may have NO bank id (t1 and t2 already do).
    await expect(store.create(Txn, { accountId: "a1", outflowCents: 100 })).resolves.toMatchObject({ bankTransactionId: null, needsReview: false });
    // It posts: the SAME row takes the posted id, and the pending id is free again.
    const posted = await store.update(Txn, String(imported.id), { bankTransactionId: "bank-posted-1", cleared: true, needsReview: false });
    expect(posted).toMatchObject({ id: imported.id, bankTransactionId: "bank-posted-1", cleared: true, needsReview: false });
    // A typed row is linked to its bank transaction without losing what was typed.
    expect(await store.update(Txn, "t1", { bankTransactionId: "bank-posted-2", bankDescription: "CORNER MARKET #12 ANYTOWN" })).toMatchObject({
      memo: "weekly shop",
      payeeId: "p1",
      categoryItemId: "c1",
      importedAt: null,
      bankTransactionId: "bank-posted-2",
    });

    // One bank account feeds one app account.
    const Account = getModelByName("Account");
    expect(await store.update(Account, "a1", { bankAccountId: "bank-acc-checking" })).toMatchObject({ bankAccountId: "bank-acc-checking" });
    await expect(store.update(Account, "a2", { bankAccountId: "bank-acc-checking" })).rejects.toThrow();
    expect(await store.update(Account, "a2", { bankAccountId: "bank-acc-savings" })).toMatchObject({ bankAccountId: "bank-acc-savings" });
    await store.close();
  });

  it("the three new tables work after the migration: defaults, unique keys, and what a deleted Plan item leaves", async () => {
    const old = openLibsql(newFile());
    await createV4(old);
    const store = new DataStore(old);
    const Rule = getModelByName("BankRule");

    // A rule is one merchant key + one direction.
    const rule = await store.create(Rule, { merchantKey: "corner market", direction: "OUT", merchantName: "Corner Market", payeeId: "p1", categoryItemId: "c1" });
    expect(rule).toMatchObject({ kind: "CATEGORY", merchantKey: "corner market", direction: "OUT", payeeId: "p1", categoryItemId: "c1" });
    expect(rule.createdAt).toBeInstanceOf(Date);
    await expect(store.create(Rule, { merchantKey: "corner market", direction: "OUT", merchantName: "Corner Market" })).rejects.toThrow();
    // Money coming back from the same store (a refund) is its own rule …
    await store.create(Rule, { merchantKey: "corner market", direction: "IN", merchantName: "Corner Market", kind: "ASK" });
    // … and so is another spelling of it.
    await store.create(Rule, { merchantKey: "corner mkt", direction: "OUT", merchantName: "Corner Mkt", payeeId: "p1", categoryItemId: "c1" });
    await store.create(Rule, { merchantKey: "acme payroll", direction: "IN", merchantName: "Acme Payroll", kind: "INCOME" });
    expect((await store.list(Rule, {})).total).toBe(4);
    // Deleting the Plan item or the payee keeps the rule and empties the
    // pointer (the matching then sends such a transaction to the inbox).
    await store.remove(getModelByName("BudgetCategoryItem"), "c1");
    await store.remove(getModelByName("Payee"), "p1");
    expect((await store.list(Rule, { id: String(rule.id) })).items[0]).toMatchObject({ merchantKey: "corner market", payeeId: null, categoryItemId: null });

    // One row per bank connection.
    const Sync = getModelByName("BankSync");
    const sync = await store.create(Sync, { connectionId: "conn-1", bankName: "Example Bank", importFromDay: "20261215" });
    expect(sync).toMatchObject({
      connectionId: "conn-1",
      bankName: "Example Bank",
      importFromDay: 20261215, // a form's string becomes the number, like the other date keys
      cursor: null,
      accounts: null,
      lastCheckedAt: null,
      lastTransactionAt: null,
      lastError: null,
      needsReconnect: false,
      removedAt: null,
    });
    await expect(store.create(Sync, { connectionId: "conn-1", bankName: "Example Bank" })).rejects.toThrow();
    const accounts = JSON.stringify([{ id: "bank-acc-checking", name: "Everyday", mask: "0000", subtype: "checking", skip: false }]);
    expect(await store.update(Sync, String(sync.id), { cursor: "cursor-2", accounts, lastCheckedAt: "2026-12-15T20:10:00.000Z", needsReconnect: true })).toMatchObject({
      cursor: "cursor-2",
      accounts,
      lastCheckedAt: new Date("2026-12-15T20:10:00.000Z"),
      needsReconnect: true,
    });

    // The phone's push address: one row per address.
    const Device = getModelByName("PushDevice");
    const device = await store.create(Device, { address: "push-address-made-up-1" });
    expect(device).toMatchObject({ address: "push-address-made-up-1", platform: "android", name: null, settings: null });
    expect(device.updatedAt).toBeInstanceOf(Date);
    await expect(store.create(Device, { address: "push-address-made-up-1" })).rejects.toThrow();
    await store.close();
  });

  it("a file that has only part of version 5 gets the rest", async () => {
    // E.g. dev.db after a `prisma db push` from the middle of this work: one
    // column and one table are there, their indexes and everything else not.
    const db = openLibsql(newFile());
    await createV4(db);
    await db.exec('ALTER TABLE "AccountTransaction" ADD COLUMN "bankTransactionId" TEXT');
    await db.exec('CREATE TABLE "PushDevice" ("id" TEXT NOT NULL PRIMARY KEY, "address" TEXT NOT NULL, "platform" TEXT NOT NULL DEFAULT \'android\', "name" TEXT, "settings" TEXT, "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP)');
    const statements = await migrationStatements(db);
    expect(statements).toEqual(
      V5_STEPS.filter((step) => step !== 'ALTER TABLE "AccountTransaction" ADD COLUMN "bankTransactionId" TEXT' && !(typeof step !== "string" && step.sample === 'CREATE TABLE "PushDevice"')),
    );
    expect(statements).toHaveLength(V5_STEPS.length - 2);
    const fresh = openLibsql(newFile());
    await createDatabase(fresh);
    const store = new DataStore(db);
    await store.schemaVersion();
    expect((await shapeOf(db)).indexes).toEqual((await shapeOf(fresh)).indexes);
    expect(((await shapeOf(db)).shape as any).AccountTransaction).toEqual(((await shapeOf(fresh)).shape as any).AccountTransaction);
    await store.close();
    await fresh.close();
  });

  it("is all or nothing: a failing step leaves the file at version 4, columns included", async () => {
    const db = openLibsql(newFile());
    await createV4(db);
    // A view already owns one of the new tables' names, so CREATE TABLE
    // "BankSync" fails — AFTER the six ALTER TABLE steps and CREATE TABLE
    // "BankRule" have already run.
    await db.exec('CREATE VIEW "BankSync" AS SELECT 1 AS x');
    const before = await shapeOf(db);
    const store = new DataStore(db);
    await expect(store.schemaVersion()).rejects.toThrow();
    // Rolled back: no new column, no new table, no new stamp, rows as they were.
    expect(await shapeOf(db)).toEqual(before);
    expect(await getSchemaVersion(db)).toBe(4);
    expect((await db.exec('SELECT "id", "memo", "outflowCents" FROM "AccountTransaction" ORDER BY "id"'))).toEqual([
      { id: "t1", memo: "weekly shop", outflowCents: 4210 },
      { id: "t2", memo: "Income", outflowCents: 0 },
    ]);
    await db.close();
  });
});

describe("moving data between versions (transfer.ts)", () => {
  it("dumps a version-1 source with this build's columns (new ones NULL) and loads it into a new file", async () => {
    const old = openLibsql(newFile());
    await createV1(old);
    const dump = await dumpDatabase(old);
    expect(dump.schemaVersion).toBe(1);
    const income = dump.tables.find((t) => t.table === "Income")!;
    expect(income.columns).toContain("baseHours");
    expect(income.columns.slice(-4)).toEqual(["baseHours", "baseTaxes", "baseFlatDeductions", "workWeekStart"]);
    expect(income.rows).toEqual([["inc1", "Paycheck", 700, "WEEKLY", 3, 0, 1, null, null, null, null]]);
    expect(dump.tables.find((t) => t.table === "IncomeOverride")!.rows).toEqual([]);
    expect(dump.tables.find((t) => t.table === "BillNoCharge")!.rows).toEqual([]);
    expect(dump.tables.find((t) => t.table === "BillOverride")!.rows).toEqual([]);
    for (const table of ["BankRule", "BankSync", "PushDevice"]) expect(dump.tables.find((t) => t.table === table)!.rows).toEqual([]);

    // An old export imported by this build: the target gets this build's
    // tables, the old rows, and — on first use — this build's stamp.
    const target = openLibsql(newFile());
    await loadDatabase(target, dump);
    const store = new DataStore(target);
    expect((await store.list(getModelByName("Income"), {})).items[0]).toMatchObject({ name: "Paycheck", baseHours: null });
    expect(await store.schemaVersion()).toBe(SCHEMA_VERSION);
    await store.close();
    await old.close();
  });

  it("dumps a version-4 source with the bank columns NULL, and that loads (needsReview is nullable for exactly this)", async () => {
    const old = openLibsql(newFile());
    await createV4(old);
    const dump = await dumpDatabase(old);
    expect(dump.schemaVersion).toBe(4);
    const txn = dump.tables.find((t) => t.table === "AccountTransaction")!;
    expect(txn.columns.slice(-5)).toEqual(["bankTransactionId", "bankDescription", "bankMerchant", "importedAt", "needsReview"]);
    expect(txn.rows.map((row) => row.slice(-5))).toEqual([
      [null, null, null, null, null],
      [null, null, null, null, null],
    ]);
    expect(dump.tables.find((t) => t.table === "Account")!.columns.slice(-1)).toEqual(["bankAccountId"]);

    // An export made by 0.17 imported by this build. The old file has no
    // `needsReview` column, so the dump carries NULL for it — which is why
    // the column may not be NOT NULL (migrations.ts, rule 7: with NOT NULL
    // DEFAULT false this load failed). NULL reads as "not in the inbox".
    const target = openLibsql(newFile());
    await loadDatabase(target, dump);
    const store = new DataStore(target);
    const rows = (await store.list(getModelByName("AccountTransaction"), { _sort: "id", _order: "asc" })).items;
    expect(rows.map((r) => [r.id, r.memo, r.needsReview, r.bankTransactionId])).toEqual([
      ["t1", "weekly shop", null, null],
      ["t2", "Income", null, null],
    ]);
    // A row made after the load gets the default.
    expect(await store.create(getModelByName("AccountTransaction"), { accountId: "a1", outflowCents: 100 })).toMatchObject({ needsReview: false });
    await store.close();
    await old.close();
  });
});
