/**
 * phone-fill-mock.ts — give the local sync mock something for the phone's
 * browser check to connect to (plans/phone-app.md → "Checking it without a
 * phone").
 *
 *   npx tsx tests/helpers/libsql-sync-server-child.ts --port 18081   # the mock (launch.json → sync-mock)
 *   npx tsx scripts/phone-fill-mock.ts                               # schema + the demo tour's FAKE data
 *   npx tsx scripts/phone-fill-mock.ts --cash                        # …plus made-up rows for the Cash tab (see cashExtras)
 *   npx tsx scripts/phone-fill-mock.ts --cash --overview             # …and the Overview tab's made-up household instead of the tour's bills and income (see overviewRows)
 *   npx tsx scripts/phone-fill-mock.ts --plan                        # …or the Plan tab's made-up household: the Overview's plus envelopes, assignments and a ledger (see planRows)
 *   npx tsx scripts/phone-fill-mock.ts --inbox                       # …or the Cash rows plus a made-up BANK: imported transactions, some of them waiting in the inbox (see inboxRows)
 *   npx tsx scripts/phone-fill-mock.ts --stamp 6                     # …then stamp another schema version (the "Update needed" state)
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
import { DataStore, dumpDatabase, loadStatements, resolveModel } from "../shared/data";
import type { Record_ } from "../shared/data";
import { openLibsql } from "../shared/data/backends/libsql";
import { bankRuleValues, dayKey, planBankSync, type AccountRow, type BankRuleRow, type ConnectorChanges, type LedgerRow } from "../renderer/lib/bank-matching";
import { openTurso } from "../phone/src/data/turso-executor";
import { normalizeMerchantKey } from "../renderer/lib/bank-merchant-key";
import { BANK_ACCOUNTS, BANK_CHECKING, BANK_NAME, BANK_SAVINGS, CONNECTION_ID, HOTEL_LINE, HOTEL_MEMO, HOTEL_TXN_ID, MERCHANTS, TXN_PREFIX, day, madeUpAnswer } from "./demo/bank-answer";
import { FIXTURE_ROWS } from "../phone/src/data/overview.fixture";
import { PLAN_FIXTURE_ROWS } from "../phone/src/data/plan.fixture";

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = argValue("--url") ?? "http://127.0.0.1:18081";
const stamp = argValue("--stamp");
const withInbox = args.includes("--inbox");
// The bank's rows land in the Cash tab's made-up household (its accounts, Plan items and payees), so --inbox brings it along.
const withCash = args.includes("--cash") || withInbox;
const withPlan = args.includes("--plan");
// The Plan's household is the Overview's with a Plan on top, so --plan brings it along.
const withOverview = args.includes("--overview") || withPlan;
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
if (stamp !== undefined && !/^\d+$/.test(stamp)) fail("--stamp takes a whole number, e.g. --stamp 6");
if (withInbox && withPlan) fail("--inbox goes with the Cash tab's household; --plan replaces that household. Use one of the two.");

/**
 * Made-up rows that give the Cash tab every case it has to draw (`--cash`).
 * The tour's household has one account and seven transactions; the phone's
 * screens also need: a second account and a closed one, payees, a Plan group
 * with a subsection, enough rows for the ledger to page ("Show older"), a
 * transfer pair, a balance adjustment, and a row whose category was deleted.
 * Everything is fictional and the ids start with "mock-".
 */
function cashExtras(checkingId: string, demoSavingsId: string | null): { sql: string; args: (string | number | null)[] }[] {
  const out: { sql: string; args: (string | number | null)[] }[] = [];
  const day = (n: number, hour = 12) => Date.UTC(2026, 10, 1 + n, hour, 7, 0); // Nov 1 2026 + n days
  const account = (id: string, name: string, closed: number, sortOrder: number) =>
    out.push({ sql: 'INSERT OR REPLACE INTO "Account" ("id", "name", "closed", "sortOrder") VALUES (?, ?, ?, ?)', args: [id, name, closed, sortOrder] });
  const txn = (id: string, accountId: string, date: number, row: { payeeId?: string; categoryItemId?: string; categoryName?: string; memo?: string; in?: number; out?: number; adjustment?: boolean }) =>
    out.push({
      sql: 'INSERT OR REPLACE INTO "AccountTransaction" ("id", "accountId", "date", "payeeId", "categoryItemId", "categoryName", "memo", "inflowCents", "outflowCents", "isAdjustment", "cleared") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      args: [id, accountId, date, row.payeeId ?? null, row.categoryItemId ?? null, row.categoryName ?? null, row.memo ?? null, row.in ?? 0, row.out ?? 0, row.adjustment ? 1 : 0],
    });

  // The second account. The demo data has a Savings account of its own once the desktop's bank demo
  // (scripts/demo/bank-rows.ts) has run; a second one of the same name would only confuse the screen.
  const savingsId = demoSavingsId ?? "mock-savings";
  if (!demoSavingsId) account(savingsId, "Savings", 0, 5);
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
  txn("mock-transfer-in", savingsId, day(20), { memo: "Transfer from Checking: rainy day", in: 15000 });
  // A balance adjustment (what the desktop's account dialogs create).
  txn("mock-adjustment", savingsId, day(0), { memo: "Starting balance", in: 120000, adjustment: true });
  // A purchase whose category was deleted since: only the saved name is left.
  txn("mock-deleted-category", checkingId, day(3), { payeeId: "mock-payee-6", categoryName: "Hobbies", out: 1899 });
  // A row in the closed account (it must not show anywhere).
  txn("mock-closed-txn", "mock-closed", day(1), { in: 2500 });
  return out;
}

type Statement = { sql: string; args: (string | number | null)[] };
const ISO_DATE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/**
 * One INSERT per row, values stored the way the data layer stores them: a
 * Boolean as 0 / 1, a DateTime (written in the fixtures as the ISO string the
 * API returns) as Unix milliseconds.
 */
function insertStatements(table: string, rows: Record<string, unknown>[]): Statement[] {
  return rows.map((row) => {
    const columns = Object.keys(row);
    return {
      sql: `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      args: columns.map((c) => {
        const value = row[c];
        if (typeof value === "boolean") return value ? 1 : 0;
        if (typeof value === "string" && ISO_DATE_TIME.test(value)) return Date.parse(value);
        return value as string | number | null;
      }),
    };
  });
}

/**
 * The Plan tab's made-up household (`--plan`): phone/src/data/plan.fixture.ts
 * — the rows the Plan's tests run on — INSTEAD of the tour's Plan, accounts
 * and transactions, on top of the Overview's household (which --plan brings
 * along). The fixture's story ends on Nov 18 2026; the rows added here carry
 * it into December, so that on the real clock (the first pay week of
 * December 2026 when this was written) the tab still has one of each thing
 * to look at:
 *
 *   Streaming   ⚠ short — $10 of the $15 due Dec 4 (the $6 saved in November counts);
 *   Vacation    ⚠ extra — November's leftover plus December's $30;
 *   Game pass   "Not charged · Dec 10";
 *   Fun money   overspent, a negative amount;
 *   Rent        paid on the 1st from what November saved: $0.00, no ⚠.
 */
function planRows(): Statement[] {
  const DEC = "2026-12-01T00:00:00.000Z";
  const noon = (date: string) => `${date}T18:00:00.000Z`;
  const txn = (id: string, date: string, fields: Record<string, unknown>) => ({
    id, accountId: "acc-check", date: noon(date), payeeId: null, categoryItemId: null, categoryName: null,
    memo: null, inflowCents: 0, outflowCents: 0, isAdjustment: false, cleared: true, ...fields,
  });

  // November, finished: the rent and the streaming pre-save fully funded, the Internet paid.
  const months = PLAN_FIXTURE_ROWS.BudgetMonth.map((row) =>
    row.id === "bm-05" ? { ...row, assignedCents: 90000 } : row.id === "bm-06" ? { ...row, assignedCents: 1600 } : row,
  ).concat([
    { id: "bm-d1", month: DEC, categoryItemId: "it-stream", assignedCents: 400 },
    { id: "bm-d2", month: DEC, categoryItemId: "it-vac", assignedCents: 3000 },
    { id: "bm-d3", month: DEC, categoryItemId: "it-gas", assignedCents: 4000 },
    { id: "bm-d4", month: DEC, categoryItemId: "it-fun", assignedCents: 3000 },
  ]);
  const transactions = PLAN_FIXTURE_ROWS.AccountTransaction.concat([
    txn("t-n1", "2026-11-20", { categoryItemId: "it-net", outflowCents: 4000 }),
    txn("t-pay-8", "2026-11-25", { memo: "Income", inflowCents: 70000 }),
    txn("t-pay-9", "2026-12-02", { memo: "Income", inflowCents: 70000 }),
    txn("t-d1", "2026-12-01", { categoryItemId: "it-rent", outflowCents: 90000 }),
    txn("t-d2", "2026-12-03", { categoryItemId: "it-gas", outflowCents: 3200 }),
    txn("t-d3", "2026-12-04", { categoryItemId: "it-fun", outflowCents: 4500 }),
  ]);
  const noCharges = PLAN_FIXTURE_ROWS.BillNoCharge.concat([{ id: "nc-2", billId: "bill-game", dueDateKey: 20261210 }]);
  // The one bill the Plan's household has on top of the Overview's.
  const extraBills = PLAN_FIXTURE_ROWS.Bill.filter((bill) => !FIXTURE_ROWS.Bill.some((known) => known.id === bill.id));

  const out: Statement[] = [];
  // Children before their parents, for the deletes; parents first for the inserts.
  for (const table of ["BudgetMonth", "AccountTransaction", "BudgetCategoryItem", "BudgetCategorySubsection", "BudgetCategoryGroup", "Account", "BillNoCharge"]) {
    out.push({ sql: `DELETE FROM "${table}"`, args: [] });
  }
  out.push(
    ...insertStatements("Bill", extraBills),
    ...insertStatements("BillNoCharge", noCharges),
    ...insertStatements("Account", PLAN_FIXTURE_ROWS.Account),
    ...insertStatements("BudgetCategoryGroup", PLAN_FIXTURE_ROWS.BudgetCategoryGroup),
    ...insertStatements("BudgetCategorySubsection", PLAN_FIXTURE_ROWS.BudgetCategorySubsection),
    ...insertStatements("BudgetCategoryItem", PLAN_FIXTURE_ROWS.BudgetCategoryItem),
    ...insertStatements("BudgetMonth", months),
    ...insertStatements("AccountTransaction", transactions),
  );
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
function overviewRows(): Statement[] {
  const out: Statement[] = [];
  // Children before their parents, for the deletes; parents first for the inserts.
  for (const table of ["BillSplit", "BillOverride", "BillNoCharge", "IncomeOverride", "Bill", "Income", "Personal", "YearlyCost"]) {
    out.push({ sql: `DELETE FROM "${table}"`, args: [] });
  }
  for (const table of ["Income", "IncomeOverride", "Bill", "BillOverride", "BillSplit", "Personal", "YearlyCost"]) {
    out.push(...insertStatements(table, FIXTURE_ROWS[table]));
  }
  // The surplus target lives on the one settings row, which the tour's data may not have yet.
  const target = Number(FIXTURE_ROWS.AppSettings[0].wifeWeeklyTargetCents);
  out.push({ sql: 'INSERT OR IGNORE INTO "AppSettings" ("id") VALUES (?)', args: ["global"] });
  out.push({ sql: 'UPDATE "AppSettings" SET "wifeWeeklyTargetCents" = ? WHERE "id" = ?', args: [target, "global"] });
  return out;
}

/**
 * A made-up BANK for the phone's inbox (`--inbox`), on top of the Cash tab's
 * rows: "Example Bank" feeds Checking and Savings, the user is imagined to
 * have taught three rules already, and one answer of the connector — the
 * story of scripts/demo/bank-answer.ts, the same one the desktop's demo shows
 * — is imported. What ends up on the phone:
 *
 *   assigned by rules   two Corner Market purchases (one PENDING) → Groceries,
 *                       a City Diner meal → Lunch, the Acme Payroll paycheck →
 *                       Income, a transfer between the two accounts;
 *   waiting             Bright Pharmacy twice (one answer covers both), fuel
 *                       at Corner Market (the shop's rule as the one-tap
 *                       suggestion), a first deposit from Side Gig Co (money
 *                       in: "Income" is offered), Harbor Books in SAVINGS (so
 *                       two accounts have something waiting), and a hotel hold
 *                       the "user" wrote a memo on and the bank then dropped
 *                       (Keep / Delete).
 *
 * THE ROWS ARE EXACTLY WHAT THE REAL IMPORT WRITES: the answer goes through
 * `planBankSync` (renderer/lib/bank-matching.ts) — the function the cloud job
 * runs — and the batch it plans is written through the shared `DataStore`,
 * over the same Hrana connection the phone app uses (turso-executor.ts).
 * Returns how many rows the import wrote.
 */
async function inboxRows(): Promise<number> {
  const connection = openTurso(url, "mock");
  // The mock holds this build's schema already (the demo data was just loaded), so the store prepares nothing.
  const store = new DataStore(connection);
  const model = (name: string) => resolveModel(name)!;
  const rowsOf = async <T>(name: string) => JSON.parse(JSON.stringify((await store.list(model(name))).items)) as T[];
  try {
    // 0. The demo data may already hold this story from the desktop's bank demo (bank-rows.ts writes
    //    it into demo.db, which was just copied here). Take it out of the MOCK, so every run starts
    //    from the same rows with today's dates: its imported rows, its rules, its bank.
    const storyKeys = new Set(MERCHANTS.map((name) => normalizeMerchantKey(name)));
    for (const row of await rowsOf<LedgerRow>("AccountTransaction")) {
      const ofTheStory =
        String(row.bankTransactionId ?? "").startsWith(TXN_PREFIX) ||
        // The dropped hold has lost its bank id; it is still the import's row and carries the bank's line.
        (row.importedAt != null && !row.bankTransactionId && String(row.bankDescription ?? "") === HOTEL_LINE);
      if (ofTheStory) await store.remove(model("AccountTransaction"), row.id);
    }
    for (const rule of await rowsOf<BankRuleRow>("BankRule")) if (storyKeys.has(rule.merchantKey)) await store.remove(model("BankRule"), rule.id);
    for (const bank of await rowsOf<{ id: string; connectionId: string }>("BankSync")) if (bank.connectionId === CONNECTION_ID) await store.remove(model("BankSync"), bank.id);

    // 1. Which of the app's accounts the made-up bank feeds.
    const accounts = await rowsOf<AccountRow & { closed?: boolean }>("Account");
    const checking = accounts.find((account) => !account.closed && account.name.toLowerCase() === "checking");
    const savings = accounts.find((account) => !account.closed && account.name.toLowerCase() === "savings");
    if (!checking || !savings) fail("--inbox needs the Cash rows' Checking and Savings accounts, which the mock does not have.");
    await store.update(model("Account"), checking.id, { bankAccountId: BANK_CHECKING });
    await store.update(model("Account"), savings.id, { bankAccountId: BANK_SAVINGS });

    // 2. The made-up bank, as the cloud job writes it after a login a week ago.
    const nowIso = new Date().toISOString();
    const importFromDay = dayKey(day(7));
    await store.create(model("BankSync"), {
      connectionId: CONNECTION_ID,
      bankName: BANK_NAME,
      importFromDay,
      accounts: JSON.stringify(BANK_ACCOUNTS),
      lastCheckedAt: nowIso,
      lastTransactionAt: nowIso,
      needsReconnect: false,
    });

    // 3. The rules the user is imagined to have taught already, with their payees.
    const payees = await rowsOf<{ id: string; name: string }>("Payee");
    const payee = async (name: string) => payees.find((known) => known.name === name)?.id ?? String((await store.create(model("Payee"), { name })).id);
    await store.create(model("BankRule"), bankRuleValues({ merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: await payee("Corner Market"), categoryItemId: "mock-item-groceries" }) as Record_);
    await store.create(model("BankRule"), bankRuleValues({ merchantName: "City Diner", direction: "OUT", kind: "CATEGORY", payeeId: await payee("City Diner"), categoryItemId: "mock-item-lunch" }) as Record_);
    await store.create(model("BankRule"), bankRuleValues({ merchantName: "Acme Payroll", direction: "IN", kind: "INCOME", payeeId: await payee("Acme Payroll") }) as Record_);

    /** Hand one answer to the real matching and write the batch it plans, as one transaction. */
    const importAnswer = async (answer: ConnectorChanges): Promise<number> => {
      const plan = planBankSync(answer, {
        accounts: await rowsOf<AccountRow>("Account"),
        transactions: await rowsOf<LedgerRow>("AccountTransaction"),
        rules: await rowsOf<BankRuleRow>("BankRule"),
        importFromDay,
        now: new Date().toISOString(),
      });
      await store.batch(
        plan.operations.map((op) =>
          op.op === "create"
            ? { op: "create" as const, model: model(op.resource), values: (op.values ?? {}) as Record_ }
            : op.op === "update"
              ? { op: "update" as const, model: model(op.resource), id: String(op.id), values: (op.values ?? {}) as Record_ }
              : { op: "delete" as const, model: model(op.resource), id: String(op.id) },
        ),
      );
      return plan.operations.length;
    };

    // 4. One answer of the connector…
    let written = await importAnswer({ added: madeUpAnswer({ extras: true, savings: true }) });

    // 5. …then a second one: the "user" wrote a memo on the hotel hold, and the bank dropped it.
    //    The import keeps such a row for the user to decide: it reads as dropped in the inbox.
    const hold = (await rowsOf<LedgerRow>("AccountTransaction")).find((row) => row.bankTransactionId === HOTEL_TXN_ID);
    if (hold) {
      await store.update(model("AccountTransaction"), hold.id, { memo: HOTEL_MEMO });
      written += await importAnswer({ removed: [{ transaction_id: HOTEL_TXN_ID }] });
    }
    return written;
  } finally {
    await connection.close();
  }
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
      const savings = await client.execute({ sql: 'SELECT "id" FROM "Account" WHERE lower("name") = ? AND "closed" = 0 LIMIT 1', args: ["savings"] });
      const rows = cashExtras(checkingId, typeof savings.rows[0]?.id === "string" ? savings.rows[0].id : null);
      for (let i = 0; i < rows.length; i += BATCH_SIZE) await client.batch(rows.slice(i, i + BATCH_SIZE), "write");
      extras = rows.length;
    }
    if (withOverview) {
      const rows = overviewRows();
      // One batch = one transaction: the household is swapped whole or not at all.
      await client.batch(rows, "write");
      overview = rows.length;
    }
    let plan = 0;
    if (withPlan) {
      const rows = planRows();
      await client.batch(rows, "write");
      plan = rows.length;
    }
    // The bank's rows are imported last, through the data layer, on top of everything loaded above.
    const inbox = withInbox ? await inboxRows() : 0;
    if (stamp !== undefined) {
      await client.execute({ sql: 'UPDATE "SchemaVersion" SET "version" = ?', args: [Number(stamp)] });
    }
    const version = await client.execute('SELECT max("version") AS v FROM "SchemaVersion"');
    const rows = dump.tables.reduce((sum, table) => sum + table.rows.length, 0);
    console.log(
      `✔ ${url} now holds the demo data: ${rows} rows in ${dump.tables.length} tables${extras ? ` + ${extras} made-up Cash rows` : ""}${overview ? "; bills, incomes and personal items replaced by the Overview's test household" : ""}${plan ? "; Plan, accounts and transactions replaced by the Plan's test household" : ""}${inbox ? `; a made-up bank with ${inbox} imported rows, some waiting in the inbox` : ""}, schema version ${version.rows[0]?.v}.`,
    );
  } finally {
    client.close();
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
