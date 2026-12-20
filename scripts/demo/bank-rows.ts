// bank-rows.ts — puts MADE-UP imported bank transactions into the DEMO
// database, so the bank inbox, the Bank / Pending badges and rule learning can
// be looked at without a bank, a connector or a cloud job
// (plans/bank-import.md, step 3 part 3).
//
//   npx tsx scripts/demo/serve.ts --port 5859        # the demo API (launch.json: demo-api-5859)
//   npx tsx scripts/demo/bank-rows.ts                # a made-up answer of the connector → rows
//   npx tsx scripts/demo/bank-rows.ts --extras       # … plus three more cases (see below)
//   npx tsx scripts/demo/bank-rows.ts --clear        # take everything this script added out again
//   npx tsx scripts/demo/bank-rows.ts --tour --today 2026-10-30T17:40:00
//                                                    # the picture tour's bank step (run by tour.mjs, see below)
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
// `--tour` is the picture tour's bank step (scripts/demo/tour.mjs): the same
// made-up bank, connected to the household the TOUR has built — Alex's one
// checking account, no rules yet. The bank's savings account is "not
// imported", two transactions Alex typed in already are recognised, three new
// ones wait in the inbox (bank-answer.ts → tourAnswer), and the bank's
// balance is noted on the account the way the cloud job notes it, so the Bank
// page's tile says "Balance matches your bank". It adds no account, Plan item
// or payee. `--today <local date-time>` is the day all of that happens on:
// the tour's pictures run on a frozen clock, so the rows must be dated by the
// story's day and not by the real one.
//
// EVERYTHING HERE IS FICTIONAL — the bank ("Example Bank"), the merchants,
// the amounts. The repo is public: never put a real merchant, bank, employer
// or amount in this file.
//
// The story itself (the bank, the merchants, the answer) lives in
// scripts/demo/bank-answer.ts, shared with the phone's mock
// (scripts/phone-fill-mock.ts --inbox), so both show the same made-up rows.
//
// IT ONLY EVER WRITES TO THE DEMO DATABASE. Like the tour (tour.mjs →
// assertDemoApi) it asks the API which database it serves before EVERY write
// and stops unless that is prisma/demo/demo.db. The default port is 5859;
// 5858 is the installed app's port (CLAUDE.md → "Run the tour on port 5859").
import { bankRuleValues, dayKey, planBankSync, type ConnectorChanges } from "../../renderer/lib/bank-matching";
import { normalizeMerchantKey } from "../../renderer/lib/bank-merchant-key";
import { ledgerBalances } from "../../renderer/lib/bank-balance";
import { BANK_ACCOUNTS, BANK_CHECKING, BANK_NAME, BANK_SAVINGS, CONNECTION_ID, HOTEL_MEMO, HOTEL_TXN_ID, MERCHANTS, TXN_PREFIX, day, madeUpAnswer, tourAnswer } from "./bank-answer";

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

// `--today 2026-10-30T17:40:00`: the moment the made-up import runs at (local
// time). The real moment when left out.
const todayIndex = args.indexOf("--today");
const today = todayIndex >= 0 ? new Date(args[todayIndex + 1]) : new Date();
if (Number.isNaN(today.getTime())) {
  console.error(`Invalid --today: ${args[todayIndex + 1]} (a local date-time such as 2026-10-30T17:40:00)`);
  process.exit(1);
}

// ── The made-up bank ────────────────────────────────────────────────────────

// The marks everything this script creates carries, and the merchants of the
// story, come from bank-answer.ts. Rules for those merchants are this script's:
// compared in the one form a rule key has, so this can never miss a rule the app made.
const merchantKeys = new Set(MERCHANTS.map((name) => normalizeMerchantKey(name)));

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

/** Take out what an earlier run of this script left (rows, rules, the made-up bank). Payees and Plan items stay. */
async function clear(unmapAccounts: boolean): Promise<void> {
  const transactions = await list("AccountTransaction");
  for (const row of transactions) {
    const fromThisScript =
      String(row.bankTransactionId ?? "").startsWith(TXN_PREFIX) ||
      // The dropped hold has lost its bank id; it is still the import's row and carries the bank's line.
      (row.importedAt != null && !row.bankTransactionId && String(row.bankDescription ?? "").startsWith("NIGHT OWL HOTEL"));
    if (!fromThisScript) continue;
    // A row the "user" typed in and the import only LINKED (the tour's story)
    // was not made by this script: it loses the link and stays.
    if (row.importedAt == null) await patch("AccountTransaction", row.id, { bankTransactionId: null, bankDescription: null, bankMerchant: null, cleared: true });
    else await remove("AccountTransaction", row.id);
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

/** Hand one answer of the connector to the real matching and post the batch it plans. */
async function importAnswer(answer: ConnectorChanges, label: string, importFromDay: number, nowIso: string): Promise<void> {
  const plan = planBankSync(answer, {
    accounts: await list("Account"),
    transactions: await list("AccountTransaction"),
    rules: await list("BankRule"),
    importFromDay,
    now: nowIso,
  });
  console.log(`\n${label}`);
  for (const d of plan.decisions) {
    const amount = `${d.direction === "IN" ? "+" : "-"}$${(d.amountCents / 100).toFixed(2)}`;
    console.log(`  ${`${d.step} / ${d.detail}`.padEnd(26)} ${(d.merchant ?? "(no name)").padEnd(20)} ${amount.padStart(10)}${d.pending ? "  pending" : ""}`);
  }
  if (plan.operations.length > 0) await post("batch", { operations: plan.operations });
  console.log(`  → ${plan.operations.length} writes in one batch`);
}

/**
 * `--tour`: the made-up bank on the household the picture tour has built.
 * See the file comment. Everything is dated by `today` (the story's day).
 */
async function tourStory(): Promise<void> {
  const nowIso = today.toISOString();
  const checking = (await list("Account")).find((a) => !a.closed && a.name === "Checking");
  if (!checking) throw new Error('--tour needs the tour\'s "Checking" account (run it from scripts/demo/tour.mjs)');
  await patch("Account", checking.id, { bankAccountId: BANK_CHECKING });

  // Connected two days before the story's day; nothing posted earlier is imported.
  const importFromDay = dayKey(day(2, today));
  // Alex has one account in the app: the bank's savings account is "don't import".
  const accounts = BANK_ACCOUNTS.map((account) => (account.id === BANK_SAVINGS ? { ...account, skip: true } : account));
  const bank = await post("BankSync", {
    connectionId: CONNECTION_ID,
    bankName: BANK_NAME,
    importFromDay,
    accounts: JSON.stringify(accounts),
    lastCheckedAt: nowIso,
    lastTransactionAt: nowIso,
    needsReconnect: false,
  });

  await importAnswer({ added: tourAnswer(today) }, "The tour's answer, as the import decided it:", importFromDay, nowIso);

  // The bank's balance, noted on the account as the cloud job notes it with
  // an import (cloud/job/src/job.ts → accountsWithBalances): "current" is what
  // has posted, "available" also counts the two purchases still pending. The
  // made-up bank agrees with Alex's ledger to the cent, so the Bank page's
  // tile reads "Balance matches your bank".
  const rows = (await list("AccountTransaction")).filter((row) => row.accountId === checking.id);
  const { allCents, postedCents } = ledgerBalances(rows);
  const noted = accounts.map((account) => (account.id === BANK_CHECKING ? { ...account, currentCents: postedCents, availableCents: allCents, balanceAt: nowIso } : account));
  await patch("BankSync", bank.id, { accounts: JSON.stringify(noted) });

  console.log(`\nDone (the tour's bank step, dated ${day(0, today)}).`);
}

(async () => {
  await assertDemoApi();
  await clear(flag("--clear"));
  if (flag("--clear")) {
    console.log("Removed the made-up bank rows, their rules and the made-up bank from the demo database.");
    return;
  }
  if (flag("--tour")) return tourStory();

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
  const nowIso = today.toISOString();
  const importFromDay = dayKey(day(7, today));
  await post("BankSync", {
    connectionId: CONNECTION_ID,
    bankName: BANK_NAME,
    importFromDay,
    accounts: JSON.stringify(BANK_ACCOUNTS),
    lastCheckedAt: nowIso,
    lastTransactionAt: nowIso,
    needsReconnect: false,
  });

  // 3. The rules the user is imagined to have taught already.
  await post("BankRule", bankRuleValues({ merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: payee["Corner Market"].id, categoryItemId: item.Groceries.id }));
  await post("BankRule", bankRuleValues({ merchantName: "City Diner", direction: "OUT", kind: "CATEGORY", payeeId: payee["City Diner"].id, categoryItemId: item["Dining Out"].id }));
  await post("BankRule", bankRuleValues({ merchantName: "Acme Payroll", direction: "IN", kind: "INCOME", payeeId: payee["Acme Payroll"].id }));

  // 4. One answer of the connector ("what changed since the cursor") — the story of bank-answer.ts.
  const added = madeUpAnswer({ extras: flag("--extras"), today });
  await importAnswer({ added }, "The made-up answer, as the import decided it:", importFromDay, nowIso);

  // 5. --extras: a hold the user wrote a memo on, which the bank then drops.
  //    The import keeps such a row for the user to decide (it is flagged, not
  //    deleted): it reads as "dropped" in the inbox.
  if (flag("--extras")) {
    const hold = (await list("AccountTransaction")).find((row) => row.bankTransactionId === HOTEL_TXN_ID);
    if (hold) {
      await patch("AccountTransaction", hold.id, { memo: HOTEL_MEMO });
      await importAnswer({ removed: [{ transaction_id: HOTEL_TXN_ID }] }, "A second answer: the bank dropped the hotel hold:", importFromDay, nowIso);
    }
  }

  console.log(`\nDone. Open the demo app (the UI on port 8888) → Cash → ${checking.name}.`);
})().catch((e) => {
  console.error(`bank-rows: ${e.message}`);
  process.exit(1);
});
