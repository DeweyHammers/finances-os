// @vitest-environment node
/**
 * The bank import's matching, carried out on a REAL database through the data
 * layer (shared/data → DataStore.batch on a libsql file in a temp dir).
 *
 * bank-matching.test.ts proves the decisions; this file proves that what the
 * matching writes is something the data layer accepts and reads back — the
 * right keys, types and date encoding, strict validation included — and that
 * the database's own unique index on the bank id is the last line against a
 * double import. Made-up data only.
 */
import { describe, it, expect, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { DataStore, createDatabase, getModelByName, resolveModel, type BatchOperation } from "../../shared/data";
import { openLibsql } from "../../shared/data/backends/libsql";
import { planBankSync, type BankMatchContext, type BankSyncPlan, type ConnectorTransaction, type LedgerRow, type AccountRow, type BankRuleRow } from "./bank-matching";
import { bankRuleValues } from "./bank-matching";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-bank-matching-test-"));
afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const NOW = "2026-12-15T20:10:00.000Z";

function txn(id: string, overrides: Partial<ConnectorTransaction> = {}): ConnectorTransaction {
  return {
    transaction_id: id,
    account_id: "bank-check",
    pending: false,
    pending_transaction_id: null,
    amount: 4.5,
    date: "2026-12-14",
    name: "JUICE BAR",
    merchant_name: "Juice Bar",
    original_description: "JUICE BAR ANYTOWN CA",
    counterparties: [],
    personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_OTHER" },
    ...overrides,
  };
}

/** A new database with two connected accounts, a payee, a Plan item and one learned rule. */
async function household() {
  const db = openLibsql(path.join(tmpDir, `db-${Math.random().toString(36).slice(2)}.db`));
  await createDatabase(db);
  const store = new DataStore(db);
  const model = (name: string) => getModelByName(name);

  const checking = await store.create(model("Account"), { name: "Everyday", bankAccountId: "bank-check" });
  const savings = await store.create(model("Account"), { name: "Rainy Day", bankAccountId: "bank-save" });
  const payee = await store.create(model("Payee"), { name: "Juice Bar" });
  const group = await store.create(model("BudgetCategoryGroup"), { name: "Everyday" });
  const item = await store.create(model("BudgetCategoryItem"), { groupId: group.id, name: "Fun Money", sourceType: "CUSTOM" });
  // The rule as rule learning will write it.
  await store.create(
    model("BankRule"),
    bankRuleValues({ merchantName: "Juice Bar", direction: "OUT", kind: "CATEGORY", payeeId: String(payee.id), categoryItemId: String(item.id) }),
  );

  /** Read what the matching needs, the way the job will: through the data layer. */
  const read = async (): Promise<BankMatchContext> => ({
    accounts: (await store.list(model("Account"), {})).items as unknown as AccountRow[],
    transactions: (await store.list(model("AccountTransaction"), {})).items as unknown as LedgerRow[],
    rules: (await store.list(model("BankRule"), {})).items as unknown as BankRuleRow[],
    importFromDay: 20261201,
    now: NOW,
  });

  /** Carry a plan out as ONE batch (the plan names resources, the store wants their models). */
  const write = (plan: BankSyncPlan) =>
    store.batch(plan.operations.map((op) => ({ ...op, model: resolveModel(op.resource)! }) as unknown as BatchOperation));

  const ledger = async () => (await store.list(model("AccountTransaction"), { _sort: "date", _order: "asc" })).items;
  return { store, read, write, ledger, ids: { checking: String(checking.id), savings: String(savings.id), payee: String(payee.id), item: String(item.id) } };
}

describe("the matching's writes on a real database", () => {
  it("a pending purchase is stored exactly as planned, then posts on the same row", async () => {
    const h = await household();

    // Pending: a rule covers it.
    await h.write(planBankSync({ added: [txn("j-pending", { pending: true, date: "2026-12-13" })] }, await h.read()));
    const [pending] = await h.ledger();
    expect(pending).toMatchObject({
      accountId: h.ids.checking,
      date: new Date("2026-12-13T20:10:00.000Z"),
      payeeId: h.ids.payee,
      categoryItemId: h.ids.item,
      memo: "JUICE BAR ANYTOWN CA",
      inflowCents: 0,
      outflowCents: 450,
      isAdjustment: false,
      cleared: false,
      bankTransactionId: "j-pending",
      bankDescription: "JUICE BAR ANYTOWN CA",
      bankMerchant: "Juice Bar",
      importedAt: new Date(NOW),
      needsReview: false,
    });

    // Posted two days later, the pending one removed in the same answer.
    const posting = planBankSync(
      { added: [txn("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-15" })], removed: [{ transaction_id: "j-pending" }] },
      await h.read(),
    );
    await h.write(posting);
    const rows = await h.ledger();
    expect(rows).toHaveLength(1);
    // The same row (same id), the posted id, cleared — and still the purchase day.
    expect(rows[0]).toMatchObject({ id: pending.id, bankTransactionId: "j-posted", cleared: true, date: new Date("2026-12-13T20:10:00.000Z"), categoryItemId: h.ids.item });
    await h.store.close();
  });

  it("a row the data layer returns (Dates, not strings) is matched like one from the API", async () => {
    const h = await household();
    // Typed by hand on the 13th, through the data layer.
    const typed = await h.store.create(getModelByName("AccountTransaction"), {
      accountId: h.ids.checking,
      date: "2026-12-13T08:15:00.000Z",
      payeeId: h.ids.payee,
      categoryItemId: h.ids.item,
      memo: "morning juice",
      outflowCents: 450,
      cleared: true,
    });
    expect(typed.date).toBeInstanceOf(Date);

    const plan = planBankSync({ added: [txn("j-posted", { date: "2026-12-15" })] }, await h.read());
    expect(plan.decisions[0]).toMatchObject({ step: "typed", rowId: typed.id });
    await h.write(plan);
    expect(await h.ledger()).toEqual([
      { ...typed, bankTransactionId: "j-posted", bankDescription: "JUICE BAR ANYTOWN CA", bankMerchant: "Juice Bar" },
    ]);
    await h.store.close();
  });

  it("a transfer between the two accounts is written as the pair, and a released hold is deleted", async () => {
    const h = await household();
    const transfer = (id: string, account: string, amount: number, primary: string) =>
      txn(id, { account_id: account, amount, name: "ONLINE TRANSFER", merchant_name: null, original_description: "ONLINE TRANSFER REF #IB0ABC123", personal_finance_category: { primary, detailed: `${primary}_ACCOUNT_TRANSFER` } });
    const hold = txn("hold-1", { pending: true, amount: 75, name: "FUEL STOP", merchant_name: null, original_description: "FUEL STOP 0042 SPRINGFIELD IL" });

    await h.write(planBankSync({ added: [transfer("x-out", "bank-check", 150, "TRANSFER_OUT"), transfer("x-in", "bank-save", -150, "TRANSFER_IN"), hold] }, await h.read()));
    expect((await h.ledger()).map((r) => [r.accountId, r.memo, r.needsReview]).sort()).toEqual(
      [
        [h.ids.checking, "FUEL STOP 0042 SPRINGFIELD IL", true],
        [h.ids.checking, "Transfer to Rainy Day", false],
        [h.ids.savings, "Transfer from Everyday", false],
      ].sort(),
    );

    await h.write(planBankSync({ removed: [{ transaction_id: "hold-1" }] }, await h.read()));
    expect((await h.ledger()).map((r) => r.memo).sort()).toEqual(["Transfer from Everyday", "Transfer to Rainy Day"]);
    await h.store.close();
  });

  it("the database refuses the same bank transaction twice, and the refused batch leaves nothing behind", async () => {
    const h = await household();
    // Two runs of the job read the same empty ledger and plan the same answer.
    const answer = { added: [txn("j1", { pending: true }), txn("g1", { amount: 9, name: "GARDEN CENTRE", merchant_name: "Garden Centre", original_description: "GARDEN CENTRE ANYTOWN CA" })] };
    const first = planBankSync(answer, await h.read());
    const second = planBankSync(answer, await h.read());
    await h.write(first);
    // The second run's batch collides on the unique bank id: all or nothing.
    // (Only the message is kept: the error object itself holds on to libsql's
    // statement, and with it the file, until it is collected — which kept the
    // temp folder from being deleted when this was `rejects.toThrow()`.)
    const refused = await h.write(second).then(
      () => null,
      (e: unknown) => String((e as Error)?.message ?? e),
    );
    expect(refused).toMatch(/unique/i);
    const rows = await h.ledger();
    expect(rows.map((r) => r.bankTransactionId).sort()).toEqual(["g1", "j1"]);
    // Planned again from what is there now, the same answer is nothing to do.
    expect(planBankSync(answer, await h.read()).operations).toEqual([]);
    await h.store.close();
  });
});
