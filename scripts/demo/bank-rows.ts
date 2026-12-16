// bank-rows.ts — puts MADE-UP imported bank transactions into the DEMO
// database, so the bank inbox, the Bank / Pending badges and rule learning can
// be looked at without a bank, a connector or a cloud job
// (plans/bank-import.md, step 3 part 3).
//
//   npx tsx scripts/demo/serve.ts --port 5859        # the demo API (launch.json: demo-api-5859)
//   npx tsx scripts/demo/bank-rows.ts                # a made-up answer of the connector → rows
//   npx tsx scripts/demo/bank-rows.ts --extras       # … plus three more cases (see below)
//   npx tsx scripts/demo/bank-rows.ts --clear        # take everything this script added out again
//
// THE ROWS ARE EXACTLY WHAT THE REAL IMPORT WILL WRITE: the script builds an
// answer in the connector's shape and hands it to `planBankSync`
// (renderer/lib/bank-matching.ts) — the same function the cloud job will run —
// and posts the batch it returns. Nothing here decides what a row looks like.
//
// What the default run leaves in the checking account:
//   - assigned by rules: two Corner Market purchases (one still PENDING) →
//     Groceries, a City Diner meal → Dining Out;
//   - a paycheck from Acme Payroll, labelled Income by its rule;
//   - a transfer to Savings: one pair across the two accounts, no category;
//   - waiting in the inbox: Bright Pharmacy (plain: no rule), and a FUEL
//     purchase at Corner Market — the same merchant, a line that says more —
//     which arrives with the shop's rule as the suggestion.
// `--extras` adds: a second Bright Pharmacy purchase (so learning the rule
// answers both), a first deposit from "Side Gig Co" (money in, no rule: the
// dialog offers Income), and a hotel hold the "user" wrote a memo on and the
// bank then dropped (it reads as dropped in the inbox).
//
// EVERYTHING HERE IS FICTIONAL — the bank ("Example Bank"), the merchants,
// the amounts. The repo is public: never put a real merchant, bank, employer
// or amount in this file.
//
// IT ONLY EVER WRITES TO THE DEMO DATABASE. Like the tour (tour.mjs →
// assertDemoApi) it asks the API which database it serves before EVERY write
// and stops unless that is prisma/demo/demo.db. The default port is 5859;
// 5858 is the installed app's port (CLAUDE.md → "Run the tour on port 5859").
import { bankRuleValues, dayKey, planBankSync, type ConnectorChanges, type ConnectorTransaction } from "../../renderer/lib/bank-matching";
import { normalizeMerchantKey } from "../../renderer/lib/bank-merchant-key";

// ── Arguments ───────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const portIndex = args.indexOf("--port");
const port = Number(portIndex >= 0 ? args[portIndex + 1] : (process.env.DEMO_API_PORT ?? 5859));
if (!Number.isInteger(port) || port <= 0) {
  console.error(`Invalid port: ${portIndex >= 0 ? args[portIndex + 1] : process.env.DEMO_API_PORT}`);
  process.exit(1);
}
const API = `http://127.0.0.1:${port}/api`;

// ── The made-up bank ────────────────────────────────────────────────────────

/** Everything this script creates carries one of these marks, so `--clear` (and the next run) can find it again. */
const CONNECTION_ID = "demo-bank-rows";
const BANK_CHECKING = "demo-acct-checking";
const BANK_SAVINGS = "demo-acct-savings";
const TXN_PREFIX = "demo-txn-";
/** The merchants of this file. Rules for them are this script's. */
const MERCHANTS = ["Corner Market", "Corner Market Fuel", "City Diner", "Acme Payroll", "Bright Pharmacy", "Side Gig Co", "Night Owl Hotel"];
// Compared in the one form a rule key has, so this can never miss a rule the app made.
const merchantKeys = new Set(MERCHANTS.map((name) => normalizeMerchantKey(name)));
/** The bank's line of the one row that ends up WITHOUT a bank id (the dropped hold of --extras): how it is found again. */
const HOTEL_LINE = "NIGHT OWL HOTEL 0417";

// ── The API, guarded ────────────────────────────────────────────────────────

/** Stops unless the API at this port serves the demo database. Asked before every write. */
async function assertDemoApi(): Promise<void> {
  let databasePath = "";
  try {
    databasePath = String((await (await fetch(`${API}/meta`)).json()).databasePath ?? "");
  } catch (e: any) {
    throw new Error(`the demo API at ${API} does not answer (${e.message}). Start it: npx tsx scripts/demo/serve.ts --port ${port}`);
  }
  if (!databasePath.replace(/\\/g, "/").endsWith("/prisma/demo/demo.db")) {
    throw new Error(`REFUSING to write: ${API} is not the demo API (its database is "${databasePath}").`);
  }
}

async function api(method: string, resource: string, body?: unknown): Promise<any> {
  if (method !== "GET") await assertDemoApi();
  const res = await fetch(`${API}/${resource}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${resource} → ${res.status} ${await res.text()}`);
  return res.json();
}
const list = (resource: string): Promise<any[]> => api("GET", resource);
const post = (resource: string, body: unknown) => api("POST", resource, body);
const patch = (resource: string, id: string, body: unknown) => api("PATCH", `${resource}/${id}`, body);
const remove = (resource: string, id: string) => api("DELETE", `${resource}/${id}`);

// ── Small helpers ───────────────────────────────────────────────────────────

/** The local calendar day `daysAgo` days back, "YYYY-MM-DD". */
function day(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** One transaction in the connector's shape. Positive amount = money OUT of the account. */
function txn(id: string, account: string, amount: number, daysAgo: number, rest: Partial<ConnectorTransaction>): ConnectorTransaction {
  return { transaction_id: TXN_PREFIX + id, account_id: account, amount, date: day(daysAgo), pending: false, ...rest };
}

/** Take out what an earlier run of this script left (rows, rules, the made-up bank). Payees and Plan items stay. */
async function clear(unmapAccounts: boolean): Promise<void> {
  const transactions = await list("AccountTransaction");
  for (const row of transactions) {
    const fromThisScript =
      String(row.bankTransactionId ?? "").startsWith(TXN_PREFIX) ||
      // The dropped hold has lost its bank id; it is still the import's row and carries the bank's line.
      (row.importedAt != null && !row.bankTransactionId && String(row.bankDescription ?? "").startsWith("NIGHT OWL HOTEL"));
    if (fromThisScript) await remove("AccountTransaction", row.id);
  }
  for (const rule of await list("BankRule")) {
    if (merchantKeys.has(String(rule.merchantKey))) await remove("BankRule", rule.id);
  }
  for (const bank of await list("BankSync")) {
    if (bank.connectionId === CONNECTION_ID) await remove("BankSync", bank.id);
  }
  if (unmapAccounts) {
    for (const account of await list("Account")) {
      if (account.bankAccountId === BANK_CHECKING || account.bankAccountId === BANK_SAVINGS) await patch("Account", account.id, { bankAccountId: null });
    }
  }
}

/** The row of `resource` with this name, made when it is missing. */
async function ensure(resource: string, name: string, values: Record<string, unknown> = {}, where: (row: any) => boolean = () => true): Promise<any> {
  const found = (await list(resource)).find((row) => row.name === name && where(row));
  return found ?? post(resource, { name, ...values });
}

// ── Run ─────────────────────────────────────────────────────────────────────

(async () => {
  await assertDemoApi();
  await clear(flag("--clear"));
  if (flag("--clear")) {
    console.log("Removed the made-up bank rows, their rules and the made-up bank from the demo database.");
    return;
  }

  // 1. The household the rows need: two accounts fed by the made-up bank, a
  //    few everyday Plan items, and the payees the rules name.
  const accounts = await list("Account");
  const checking = accounts.find((a) => !a.closed && a.name === "Checking") ?? accounts.find((a) => !a.closed) ?? (await post("Account", { name: "Checking", notes: null, sortOrder: 0 }));
  const savings = accounts.find((a) => !a.closed && a.name === "Savings") ?? (await post("Account", { name: "Savings", notes: null, sortOrder: accounts.length + 1 }));
  await patch("Account", checking.id, { bankAccountId: BANK_CHECKING });
  await patch("Account", savings.id, { bankAccountId: BANK_SAVINGS });

  const groups = await list("BudgetCategoryGroup");
  const everyday = groups.find((g) => g.name === "Everyday") ?? (await post("BudgetCategoryGroup", { name: "Everyday", sortOrder: groups.length }));
  const item: Record<string, any> = {};
  for (const [index, name] of ["Groceries", "Gas", "Dining Out"].entries()) {
    item[name] = await ensure("BudgetCategoryItem", name, { groupId: everyday.id, sortOrder: index, sourceType: "CUSTOM" }, (row) => row.groupId === everyday.id);
  }
  const payee: Record<string, any> = {};
  for (const name of ["Corner Market", "City Diner", "Acme Payroll"]) payee[name] = await ensure("Payee", name);

  // 2. The made-up bank, as the cloud job would have written it after a login
  //    a week ago (nothing posted before that day is imported).
  const nowIso = new Date().toISOString();
  const importFromDay = dayKey(day(7));
  await post("BankSync", {
    connectionId: CONNECTION_ID,
    bankName: "Example Bank",
    importFromDay,
    accounts: JSON.stringify([
      { id: BANK_CHECKING, name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false },
      { id: BANK_SAVINGS, name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false },
    ]),
    lastCheckedAt: nowIso,
    lastTransactionAt: nowIso,
    needsReconnect: false,
  });

  // 3. The rules the user is imagined to have taught already.
  await post("BankRule", bankRuleValues({ merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: payee["Corner Market"].id, categoryItemId: item.Groceries.id }));
  await post("BankRule", bankRuleValues({ merchantName: "City Diner", direction: "OUT", kind: "CATEGORY", payeeId: payee["City Diner"].id, categoryItemId: item["Dining Out"].id }));
  await post("BankRule", bankRuleValues({ merchantName: "Acme Payroll", direction: "IN", kind: "INCOME", payeeId: payee["Acme Payroll"].id }));

  // 4. One answer of the connector ("what changed since the cursor").
  const added: ConnectorTransaction[] = [
    // Covered by rules.
    txn("market-1", BANK_CHECKING, 23.4, 3, { merchant_name: "Corner Market", original_description: "CORNER MARKET #2409" }),
    txn("diner-1", BANK_CHECKING, 18.75, 2, { merchant_name: "City Diner", original_description: "CITY DINER 0031" }),
    txn("market-2", BANK_CHECKING, 7.1, 0, { pending: true, merchant_name: "Corner Market", original_description: "CORNER MARKET #2409" }),
    // The paycheck: money IN (a negative amount), filed under income by the connector.
    txn("pay-1", BANK_CHECKING, -700, 4, { merchant_name: "Acme Payroll", original_description: "ACME PAYROLL DIRECT DEP", personal_finance_category: { primary: "INCOME" } }),
    // A move between the two connected accounts: both sides, one answer.
    txn("xfer-out", BANK_CHECKING, 150, 1, { original_description: "ONLINE TRANSFER TO SAVINGS", personal_finance_category: { primary: "TRANSFER_OUT" } }),
    txn("xfer-in", BANK_SAVINGS, -150, 1, { original_description: "ONLINE TRANSFER FROM CHECKING", personal_finance_category: { primary: "TRANSFER_IN" } }),
    // No rule: the inbox, plain.
    txn("pharmacy-1", BANK_CHECKING, 12.49, 1, { merchant_name: "Bright Pharmacy", original_description: "BRIGHT PHARMACY #114" }),
    // The same merchant as the shop, a line that says more: the inbox, with the shop's rule as the suggestion.
    txn("fuel-1", BANK_CHECKING, 41.8, 0, { merchant_name: "Corner Market", original_description: "CORNER MARKET FUEL2409" }),
  ];
  if (flag("--extras")) {
    added.push(
      txn("pharmacy-2", BANK_CHECKING, 8.15, 0, { pending: true, merchant_name: "Bright Pharmacy", original_description: "BRIGHT PHARMACY #114" }),
      txn("gig-1", BANK_CHECKING, -120, 1, { merchant_name: "Side Gig Co", original_description: "SIDE GIG CO DIRECT DEP", personal_finance_category: { primary: "INCOME" } }),
      txn("hotel-1", BANK_CHECKING, 90, 2, { pending: true, merchant_name: "Night Owl Hotel", original_description: HOTEL_LINE }),
    );
  }

  /** Hand one answer to the real matching and post the batch it plans. */
  const importAnswer = async (answer: ConnectorChanges, label: string) => {
    const plan = planBankSync(answer, {
      accounts: await list("Account"),
      transactions: await list("AccountTransaction"),
      rules: await list("BankRule"),
      importFromDay,
      now: new Date().toISOString(),
    });
    console.log(`\n${label}`);
    for (const d of plan.decisions) {
      const amount = `${d.direction === "IN" ? "+" : "-"}$${(d.amountCents / 100).toFixed(2)}`;
      console.log(`  ${`${d.step} / ${d.detail}`.padEnd(26)} ${(d.merchant ?? "(no name)").padEnd(20)} ${amount.padStart(10)}${d.pending ? "  pending" : ""}`);
    }
    if (plan.operations.length > 0) await post("batch", { operations: plan.operations });
    console.log(`  → ${plan.operations.length} writes in one batch`);
  };
  await importAnswer({ added }, "The made-up answer, as the import decided it:");

  // 5. --extras: a hold the user wrote a memo on, which the bank then drops.
  //    The import keeps such a row for the user to decide (it is flagged, not
  //    deleted): it reads as "dropped" in the inbox.
  if (flag("--extras")) {
    const hold = (await list("AccountTransaction")).find((row) => row.bankTransactionId === `${TXN_PREFIX}hotel-1`);
    if (hold) {
      await patch("AccountTransaction", hold.id, { memo: "deposit for the trip" });
      await importAnswer({ removed: [{ transaction_id: `${TXN_PREFIX}hotel-1` }] }, "A second answer: the bank dropped the hotel hold:");
    }
  }

  console.log(`\nDone. Open the demo app (the UI on port 8888) → Cash → ${checking.name}.`);
})().catch((e) => {
  console.error(`bank-rows: ${e.message}`);
  process.exit(1);
});
