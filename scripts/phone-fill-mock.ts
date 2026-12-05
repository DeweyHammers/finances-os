/**
 * phone-fill-mock.ts — give the local sync mock something for the phone's
 * browser check to connect to (plans/phone-app.md → "Checking it without a
 * phone").
 *
 *   npx tsx tests/helpers/libsql-sync-server-child.ts --port 18081   # the mock (launch.json → sync-mock)
 *   npx tsx scripts/phone-fill-mock.ts                               # schema + the demo tour's FAKE data
 *   npx tsx scripts/phone-fill-mock.ts --cash                        # …plus made-up rows for the Cash tab (see cashExtras)
 *   npx tsx scripts/phone-fill-mock.ts --cash --overview             # …and the Overview tab's made-up household instead of the tour's bills and income (see overviewRows)
 *   npx tsx scripts/phone-fill-mock.ts --stamp 5                     # …then stamp another schema version (the "Update needed" state)
 *   npm run phone:dev                                                # connect to http://127.0.0.1:18081, any token
 *
 * The rows come from prisma/demo/demo.db — the picture tour's made-up
 * household ("Alex"; `node scripts/demo/tour.mjs` fills it). dev.db and the
 * installed app's database are never opened.
 *
 * SAFETY: this script replaces every row of its target. It therefore refuses
 * any address that is not this PC itself (127.0.0.1 / localhost), so it can
 * never be pointed at a real database — not by a typo, not by an argument.
 * A restart of the mock empties it again.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { dumpDatabase, loadStatements } from "../shared/data";
import { openLibsql } from "../shared/data/backends/libsql";
import { FIXTURE_ROWS } from "../phone/src/data/overview.fixture";

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = argValue("--url") ?? "http://127.0.0.1:18081";
const stamp = argValue("--stamp");
const withCash = args.includes("--cash");
const withOverview = args.includes("--overview");
const source = path.resolve("prisma/demo/demo.db");
/** Statements per request: the same size the desktop uses for its own uploads. */
const BATCH_SIZE = 200;

function fail(message: string): never {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") {
  fail(`Refusing to fill ${url}: this script only ever writes to the local mock (127.0.0.1 / localhost).`);
}
if (!fs.existsSync(source)) {
  fail("prisma/demo/demo.db is missing. Create it with:  node scripts/demo/create-db.mjs   (and fill it with the tour: scripts/demo/tour.mjs)");
}
if (stamp !== undefined && !/^\d+$/.test(stamp)) fail("--stamp takes a whole number, e.g. --stamp 5");

/**
 * Made-up rows that give the Cash tab every case it has to draw (`--cash`).
 * The tour's household has one account and seven transactions; the phone's
 * screens also need: a second account and a closed one, payees, a Plan group
 * with a subsection, enough rows for the ledger to page ("Show older"), a
 * transfer pair, a balance adjustment, and a row whose category was deleted.
 * Everything is fictional and the ids start with "mock-".
 */
function cashExtras(checkingId: string): { sql: string; args: (string | number | null)[] }[] {
  const out: { sql: string; args: (string | number | null)[] }[] = [];
  const day = (n: number, hour = 12) => Date.UTC(2026, 10, 1 + n, hour, 7, 0); // Nov 1 2026 + n days
  const account = (id: string, name: string, closed: number, sortOrder: number) =>
    out.push({ sql: 'INSERT OR REPLACE INTO "Account" ("id", "name", "closed", "sortOrder") VALUES (?, ?, ?, ?)', args: [id, name, closed, sortOrder] });
  const txn = (id: string, accountId: string, date: number, row: { payeeId?: string; categoryItemId?: string; categoryName?: string; memo?: string; in?: number; out?: number; adjustment?: boolean }) =>
    out.push({
      sql: 'INSERT OR REPLACE INTO "AccountTransaction" ("id", "accountId", "date", "payeeId", "categoryItemId", "categoryName", "memo", "inflowCents", "outflowCents", "isAdjustment", "cleared") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      args: [id, accountId, date, row.payeeId ?? null, row.categoryItemId ?? null, row.categoryName ?? null, row.memo ?? null, row.in ?? 0, row.out ?? 0, row.adjustment ? 1 : 0],
    });

  account("mock-savings", "Savings", 0, 5);
  account("mock-closed", "Old credit card", 1, 6);

  const payees = ["Corner shop", "Farm stand", "Fuel stop", "Bakery", "Bike shop", "Pharmacy", "Book shop", "Coffee cart"];
  payees.forEach((name, i) => out.push({ sql: 'INSERT OR REPLACE INTO "Payee" ("id", "name") VALUES (?, ?)', args: [`mock-payee-${i}`, name] }));

  // A second Plan group: two direct items and a subsection with two more.
  out.push({ sql: 'INSERT OR REPLACE INTO "BudgetCategoryGroup" ("id", "name", "sortOrder") VALUES (?, ?, ?)', args: ["mock-group", "Everyday", 1] });
  out.push({ sql: 'INSERT OR REPLACE INTO "BudgetCategorySubsection" ("id", "groupId", "name", "sortOrder") VALUES (?, ?, ?, ?)', args: ["mock-sub", "mock-group", "Food", 1] });
  const item = (id: string, name: string, sortOrder: number, subsectionId: string | null, assigned: number) => {
    out.push({
      sql: 'INSERT OR REPLACE INTO "BudgetCategoryItem" ("id", "groupId", "subsectionId", "name", "sortOrder", "sourceType") VALUES (?, ?, ?, ?, ?, ?)',
      args: [id, "mock-group", subsectionId, name, sortOrder, "CUSTOM"],
    });
    for (const month of [Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)]) {
      out.push({
        sql: 'INSERT OR REPLACE INTO "BudgetMonth" ("id", "month", "categoryItemId", "assignedCents") VALUES (?, ?, ?, ?)',
        args: [`mock-month-${id}-${month}`, month, id, assigned],
      });
    }
  };
  item("mock-item-fuel", "Fuel", 0, null, 12000);
  item("mock-item-groceries", "Groceries", 0, "mock-sub", 30000);
  item("mock-item-lunch", "Lunch", 1, "mock-sub", 6000);
  item("mock-item-fun", "Fun money", 2, null, 2000);

  // 84 purchases over five weeks: enough for two pages of the ledger.
  const categories = ["mock-item-groceries", "mock-item-lunch", "mock-item-fuel", "mock-item-fun"];
  for (let i = 0; i < 84; i++) {
    txn(`mock-txn-${i}`, checkingId, day(Math.floor(i / 2.5), 9 + (i % 9)), {
      payeeId: `mock-payee-${i % payees.length}`,
      categoryItemId: categories[i % categories.length],
      memo: i % 5 === 0 ? "weekly shop" : undefined,
      out: 450 + ((i * 137) % 4200),
    });
  }
  // A transfer pair, written the way the desktop's Add Transaction dialog writes one.
  txn("mock-transfer-out", checkingId, day(20), { memo: "Transfer to Savings: rainy day", out: 15000 });
  txn("mock-transfer-in", "mock-savings", day(20), { memo: "Transfer from Checking: rainy day", in: 15000 });
  // A balance adjustment (what the desktop's account dialogs create).
  txn("mock-adjustment", "mock-savings", day(0), { memo: "Starting balance", in: 120000, adjustment: true });
  // A purchase whose category was deleted since: only the saved name is left.
  txn("mock-deleted-category", checkingId, day(3), { payeeId: "mock-payee-6", categoryName: "Hobbies", out: 1899 });
  // A row in the closed account (it must not show anywhere).
  txn("mock-closed-txn", "mock-closed", day(1), { in: 2500 });
  return out;
}

/**
 * The Overview tab's made-up household (`--overview`): the rows of
 * phone/src/data/overview.fixture.ts — the same ones the Overview's tests
 * run on — INSTEAD of the tour's bills, incomes, personal items and plan
 * rows. It has one of every case the tab draws (a split bill, a slice saved
 * ahead, a skipped bill, a temporary amount and a temporary $0, a 32-hour
 * week, a second income, a week the income cannot cover) across Oct – Dec
 * 2026, so they can be looked at in the browser on the real clock.
 *
 * The tour's Plan items that were linked to its bills lose their bill here
 * (the Cash tab then shows the name stored on the item) — this is a mock.
 */
function overviewRows(): { sql: string; args: (string | number | null)[] }[] {
  const out: { sql: string; args: (string | number | null)[] }[] = [];
  // Children before their parents, for the deletes; parents first for the inserts.
  for (const table of ["BillSplit", "BillOverride", "BillNoCharge", "IncomeOverride", "Bill", "Income", "Personal", "YearlyCost"]) {
    out.push({ sql: `DELETE FROM "${table}"`, args: [] });
  }
  for (const table of ["Income", "IncomeOverride", "Bill", "BillOverride", "BillSplit", "Personal", "YearlyCost"]) {
    for (const row of FIXTURE_ROWS[table]) {
      const columns = Object.keys(row);
      out.push({
        sql: `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        // Stored as the data layer stores them: a Boolean is 0 / 1.
        args: columns.map((c) => {
          const value = row[c];
          return typeof value === "boolean" ? (value ? 1 : 0) : (value as string | number | null);
        }),
      });
    }
  }
  // The surplus target lives on the one settings row, which the tour's data may not have yet.
  const target = Number(FIXTURE_ROWS.AppSettings[0].wifeWeeklyTargetCents);
  out.push({ sql: 'INSERT OR IGNORE INTO "AppSettings" ("id") VALUES (?)', args: ["global"] });
  out.push({ sql: 'UPDATE "AppSettings" SET "wifeWeeklyTargetCents" = ? WHERE "id" = ?', args: [target, "global"] });
  return out;
}

async function main(): Promise<void> {
  // The demo database is only read (query_only): the dump is taken in memory.
  const demo = openLibsql(source, { readOnly: true });
  const dump = await dumpDatabase(demo);
  await demo.close();

  const client = createClient({ url, authToken: "mock" });
  try {
    const statements = loadStatements(dump);
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
      await client.batch(statements.slice(i, i + BATCH_SIZE), "write");
    }
    let extras = 0;
    let overview = 0;
    if (withCash) {
      const checking = await client.execute({ sql: 'SELECT "id" FROM "Account" WHERE lower("name") = ? LIMIT 1', args: ["checking"] });
      const checkingId = checking.rows[0]?.id;
      if (typeof checkingId !== "string") fail("--cash needs the demo data's Checking account, which this demo.db does not have. Run the tour first.");
      const rows = cashExtras(checkingId);
      for (let i = 0; i < rows.length; i += BATCH_SIZE) await client.batch(rows.slice(i, i + BATCH_SIZE), "write");
      extras = rows.length;
    }
    if (withOverview) {
      const rows = overviewRows();
      // One batch = one transaction: the household is swapped whole or not at all.
      await client.batch(rows, "write");
      overview = rows.length;
    }
    if (stamp !== undefined) {
      await client.execute({ sql: 'UPDATE "SchemaVersion" SET "version" = ?', args: [Number(stamp)] });
    }
    const version = await client.execute('SELECT max("version") AS v FROM "SchemaVersion"');
    const rows = dump.tables.reduce((sum, table) => sum + table.rows.length, 0);
    console.log(
      `✔ ${url} now holds the demo data: ${rows} rows in ${dump.tables.length} tables${extras ? ` + ${extras} made-up Cash rows` : ""}${overview ? "; bills, incomes and personal items replaced by the Overview's test household" : ""}, schema version ${version.rows[0]?.v}.`,
    );
  } finally {
    client.close();
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
