// @vitest-environment node
/**
 * The bank import's matching (renderer/lib/bank-matching.ts): what happens to
 * each transaction the bank reports. One describe per step of the plan
 * (plans/bank-import.md → "Proposed: matching"), then the cases the spike
 * taught (the same small amount bought every day), then whole answers.
 *
 * ALL DATA IS MADE UP: "Alex" banks at no bank in particular, shops at Corner
 * Market, is paid by Acme Payroll and drinks a $4.50 juice every day. The
 * connector's transactions are in the shape its documentation gives, with
 * invented ids, names, lines and amounts.
 */
import { describe, it, expect } from "vitest";
import {
  INCOME_MEMO,
  bankRuleValues,
  closestBankRule,
  dayKey,
  findBankRule,
  isBankLinked,
  isDroppedByBank,
  isImportedRow,
  isPendingRow,
  matchBankTransaction,
  matchRemovedTransaction,
  memoIsBankLine,
  planBankSync,
  readConnectorTransaction,
  rowDirection,
  rowMerchantKey,
  rowsToLoadFor,
  type AccountRow,
  type BankMatchContext,
  type BankRuleRow,
  type BankSyncPlan,
  type ConnectorChanges,
  type ConnectorTransaction,
  type LedgerRow,
} from "./bank-matching";
import { hasPaycheckForPeriod } from "./budget-utils";

// ── The made-up household ───────────────────────────────────────────────────

/** The moment of every import in this file. */
const NOW = "2026-12-15T20:10:00.000Z";

const ACCOUNTS: AccountRow[] = [
  { id: "a-check", name: "Everyday", bankAccountId: "bank-check" },
  { id: "a-save", name: "Rainy Day", bankAccountId: "bank-save" },
  { id: "a-cash", name: "Wallet", bankAccountId: null }, // not fed by any bank
];

const RULES: BankRuleRow[] = [
  { id: "r-market", merchantKey: "corner market", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market", payeeId: "p-market", categoryItemId: "c-groceries" },
  { id: "r-juice", merchantKey: "juice bar", direction: "OUT", kind: "CATEGORY", merchantName: "Juice Bar", payeeId: "p-juice", categoryItemId: "c-fun" },
  { id: "r-pay", merchantKey: "acme payroll", direction: "IN", kind: "INCOME", merchantName: "Acme Payroll", payeeId: null, categoryItemId: null },
  { id: "r-mega", merchantKey: "megamart", direction: "OUT", kind: "ASK", merchantName: "Megamart", payeeId: "p-mega", categoryItemId: null },
  { id: "r-alex", merchantKey: "rivera alex", direction: "OUT", kind: "CATEGORY", merchantName: "Rivera Alex", payeeId: "p-alex", categoryItemId: "c-alex" },
];

/** A transaction as the connector reports it. Positive amount = money OUT. */
function txn(id: string, overrides: Partial<ConnectorTransaction> = {}): ConnectorTransaction {
  return {
    transaction_id: id,
    account_id: "bank-check",
    pending: false,
    pending_transaction_id: null,
    amount: 10,
    date: "2026-12-14",
    authorized_date: null,
    name: "CORNER MARKET",
    merchant_name: "Corner Market",
    original_description: "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #12 ANYTOWN CA S586274123456789 CARD 1234",
    counterparties: [{ name: "Corner Market", type: "merchant" }],
    personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_SUPERSTORES" },
    ...overrides,
  };
}

/** A $4.50 juice, the thing bought every day. */
const juice = (id: string, overrides: Partial<ConnectorTransaction> = {}) =>
  txn(id, { amount: 4.5, name: "JUICE BAR", merchant_name: "Juice Bar", original_description: "JUICE BAR ANYTOWN CA", counterparties: [], ...overrides });

/** A row of the app's ledger. Typed by hand unless the bank columns are given. */
function row(id: string, overrides: Partial<LedgerRow> = {}): LedgerRow {
  return {
    id,
    accountId: "a-check",
    date: "2026-12-14T17:00:00.000Z",
    payeeId: null,
    categoryItemId: null,
    memo: null,
    inflowCents: 0,
    outflowCents: 1000,
    isAdjustment: false,
    cleared: true,
    bankTransactionId: null,
    bankDescription: null,
    bankMerchant: null,
    importedAt: null,
    needsReview: false,
    ...overrides,
  };
}

/** A row the import created for a pending juice, waiting for nothing (the rule assigned it). */
const pendingJuiceRow = (id: string, bankId: string, day: string): LedgerRow =>
  row(id, {
    date: `${day}T18:00:00.000Z`,
    payeeId: "p-juice",
    categoryItemId: "c-fun",
    memo: "JUICE BAR ANYTOWN CA",
    outflowCents: 450,
    cleared: false,
    bankTransactionId: bankId,
    bankDescription: "JUICE BAR ANYTOWN CA",
    bankMerchant: "Juice Bar",
    importedAt: `${day}T18:00:00.000Z`,
  });

const context = (transactions: LedgerRow[] = [], extra: Partial<BankMatchContext> = {}): BankMatchContext => ({
  accounts: ACCOUNTS,
  transactions,
  rules: RULES,
  importFromDay: null,
  now: NOW,
  ...extra,
});

/**
 * Carry a plan out on a list of rows, the way the data layer's batch would:
 * creates get an id, updates change the named row, deletes remove it. Lets a
 * test feed one answer's result into the next.
 */
function applyPlan(rows: LedgerRow[], plan: BankSyncPlan, idPrefix: string): LedgerRow[] {
  let next = rows.map((r) => ({ ...r }));
  let made = 0;
  for (const op of plan.operations) {
    if (op.op === "delete") next = next.filter((r) => r.id !== op.id);
    if (op.op === "update") next = next.map((r) => (r.id === op.id ? { ...r, ...(op.values as Partial<LedgerRow>) } : r));
    if (op.op === "create") next.push({ id: `${idPrefix}-${++made}`, ...(op.values as Omit<LedgerRow, "id">) });
  }
  // The bank id is unique in the database: a plan must never produce two rows with one.
  const ids = next.map((r) => r.bankTransactionId).filter(Boolean);
  expect(new Set(ids).size).toBe(ids.length);
  return next;
}

// ── Reading the connector's transaction ─────────────────────────────────────

describe("readConnectorTransaction — the one place that knows the connector's fields", () => {
  it("reads the direction from the connector's sign: positive is money OUT", () => {
    expect(readConnectorTransaction(txn("t1", { amount: 42.1 }))).toMatchObject({ direction: "OUT", amountCents: 4210 });
    expect(readConnectorTransaction(txn("t2", { amount: -700 }))).toMatchObject({ direction: "IN", amountCents: 70000 });
    expect(readConnectorTransaction(txn("t3", { amount: 0 }))).toMatchObject({ direction: null, amountCents: 0 });
  });

  it("rounds to whole cents once (4.35 × 100 is 434.99999999999994)", () => {
    expect(readConnectorTransaction(txn("t1", { amount: 4.35 }))!.amountCents).toBe(435);
    expect(readConnectorTransaction(txn("t2", { amount: -19.99 }))!.amountCents).toBe(1999);
  });

  it("takes the purchase day from authorized_date when the connector gives one", () => {
    expect(readConnectorTransaction(txn("t1", { date: "2026-12-16", authorized_date: "2026-12-14" }))).toMatchObject({ day: "2026-12-14", reportedDay: "2026-12-16" });
    expect(readConnectorTransaction(txn("t2", { date: "2026-12-16", authorized_date: null }))).toMatchObject({ day: "2026-12-16", reportedDay: "2026-12-16" });
  });

  it("prefers the bank's own line over the connector's short name", () => {
    expect(readConnectorTransaction(txn("t1"))!.description).toBe("PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #12 ANYTOWN CA S586274123456789 CARD 1234");
    expect(readConnectorTransaction(txn("t2", { original_description: null }))!.description).toBe("CORNER MARKET");
  });

  it("is null for an entry nothing can be built on", () => {
    expect(readConnectorTransaction({ ...txn("t1"), transaction_id: "" })).toBeNull();
    expect(readConnectorTransaction({ ...txn("t1"), account_id: "" })).toBeNull();
    expect(readConnectorTransaction({ ...txn("t1"), amount: Number.NaN })).toBeNull();
    expect(readConnectorTransaction({ ...txn("t1"), date: "yesterday" })).toBeNull();
  });
});

// ── Not imported at all ─────────────────────────────────────────────────────

describe("what is not imported", () => {
  it("a bank account the user did not map (\"don't import\") is left alone", () => {
    const d = matchBankTransaction(txn("t1", { account_id: "bank-credit-card" }), context());
    expect(d).toMatchObject({ step: "ignored", detail: "account-not-imported", create: null, update: null, remove: false, announce: "none" });
  });

  it("a $0 entry", () => {
    expect(matchBankTransaction(txn("t1", { amount: 0 }), context())).toMatchObject({ step: "ignored", detail: "zero-amount", create: null });
  });

  it("an entry that cannot be read", () => {
    expect(matchBankTransaction({ ...txn("t1"), date: "" }, context())).toMatchObject({ step: "ignored", detail: "unreadable", create: null });
  });

  it("history: a transaction that POSTED before the day the import began", () => {
    const ctx = context([], { importFromDay: 20261215 });
    expect(matchBankTransaction(txn("t1", { date: "2026-12-14" }), ctx)).toMatchObject({ step: "ignored", detail: "before-import", create: null });
    // Posted on the day itself: imported.
    expect(matchBankTransaction(txn("t2", { date: "2026-12-15" }), ctx).create).not.toBeNull();
  });

  it("but a PENDING one is always taken, so that its posting finds its row", () => {
    const ctx = context([], { importFromDay: 20261215 });
    const d = matchBankTransaction(txn("t1", { pending: true, date: "2026-12-13" }), ctx);
    expect(d.step).toBe("rule");
    expect(d.create).toMatchObject({ bankTransactionId: "t1", cleared: false });
  });

  it("dayKey turns a day into the number importFromDay is stored as", () => {
    expect(dayKey("2026-12-15")).toBe(20261215);
    expect(dayKey("2027-01-02T08:00:00.000Z")).toBe(20270102);
  });
});

// ── Step 1 ──────────────────────────────────────────────────────────────────

describe("step 1 — gone: a pending transaction the bank dropped", () => {
  /** A $75 fuel hold the import put in the inbox. */
  const hold = (overrides: Partial<LedgerRow> = {}) =>
    row("h1", {
      memo: "FUEL STOP 0042 SPRINGFIELD IL",
      outflowCents: 7500,
      cleared: false,
      bankTransactionId: "hold-1",
      bankDescription: "FUEL STOP 0042 SPRINGFIELD IL",
      bankMerchant: "Fuel Stop",
      importedAt: "2026-12-14T17:00:00.000Z",
      needsReview: true,
      ...overrides,
    });

  it("a released hold nobody touched is deleted", () => {
    const d = matchRemovedTransaction({ transaction_id: "hold-1" }, context([hold()]));
    expect(d).toMatchObject({ step: "gone", detail: "deleted", rowId: "h1", remove: true, update: null, announce: "none" });
  });

  it("a row a rule assigned is as untouched as one in the inbox: the rule keeps what it knew", () => {
    const d = matchRemovedTransaction({ transaction_id: "j-pending" }, context([pendingJuiceRow("j1", "j-pending", "2026-12-14")]));
    expect(d).toMatchObject({ detail: "deleted", remove: true });
  });

  it("a row the user gave a Plan item by hand is flagged, not deleted", () => {
    const d = matchRemovedTransaction({ transaction_id: "hold-1" }, context([hold({ categoryItemId: "c-car", needsReview: false })]));
    expect(d).toMatchObject({ step: "gone", detail: "flagged", rowId: "h1", remove: false });
    // It loses its bank id and goes to the inbox; nothing the user set changes.
    expect(d.update).toEqual({ bankTransactionId: null, needsReview: true });
  });

  it("a row whose memo the user edited is flagged", () => {
    const d = matchRemovedTransaction({ transaction_id: "hold-1" }, context([hold({ memo: "fuel for the trip" })]));
    expect(d).toMatchObject({ detail: "flagged", remove: false });
  });

  it("a row assigned differently from its rule (\"just this once\") is flagged", () => {
    const once = { ...pendingJuiceRow("j1", "j-pending", "2026-12-14"), categoryItemId: "c-gifts" };
    expect(matchRemovedTransaction({ transaction_id: "j-pending" }, context([once]))).toMatchObject({ detail: "flagged", remove: false });
  });

  it("a row the user TYPED is never deleted: only the link and the pending mark go", () => {
    const typed = row("t-typed", { memo: "fuel", outflowCents: 7500, cleared: false, bankTransactionId: "hold-1", bankDescription: "FUEL STOP 0042", payeeId: "p-fuel", categoryItemId: "c-car" });
    const d = matchRemovedTransaction({ transaction_id: "hold-1" }, context([typed]));
    expect(d).toMatchObject({ step: "gone", detail: "unlinked", rowId: "t-typed", remove: false });
    expect(d.update).toEqual({ bankTransactionId: null, cleared: true });
  });

  it("an id the app does not have is nothing to do (the normal case: it posted)", () => {
    expect(matchRemovedTransaction({ transaction_id: "never-seen" }, context([hold()]))).toMatchObject({
      step: "gone",
      detail: "unknown",
      rowId: null,
      remove: false,
      update: null,
    });
  });

  it("a flagged row reads as \"dropped by the bank\" for the inbox", () => {
    const flagged = hold({ categoryItemId: "c-car", bankTransactionId: null, needsReview: true });
    expect(isDroppedByBank(flagged)).toBe(true);
    expect(isDroppedByBank(hold())).toBe(false); // still linked
    expect(isDroppedByBank(row("typed", { needsReview: true }))).toBe(false); // never imported
  });
});

// ── Step 2 ──────────────────────────────────────────────────────────────────

describe("a bank line longer than a memo", () => {
  it("still counts as the bank's own, not as something the user wrote", () => {
    const line = "PURCHASE CORNER MARKET ".padEnd(180, "X");
    expect(memoIsBankLine({ memo: line.slice(0, 140), bankDescription: line })).toBe(true);
    expect(memoIsBankLine({ memo: "for the party", bankDescription: line })).toBe(false);
    expect(memoIsBankLine({ memo: null, bankDescription: line })).toBe(false);
    expect(memoIsBankLine({ memo: null, bankDescription: null })).toBe(true);
  });
});

describe("step 2 — a bank id the app already has", () => {
  it("nothing changed at the bank: nothing to write", () => {
    const existing = pendingJuiceRow("j1", "j-pending", "2026-12-14");
    const d = matchBankTransaction(juice("j-pending", { pending: true }), context([existing]));
    expect(d).toMatchObject({ step: "known", detail: "unchanged", rowId: "j1", update: null, create: null, announce: "none" });
  });

  it("a changed amount follows the bank, and what the user set stays", () => {
    const existing = row("d1", {
      payeeId: "p-diner",
      categoryItemId: "c-eating-out",
      memo: "lunch with Sam",
      outflowCents: 3000,
      cleared: false,
      bankTransactionId: "d-pending",
      bankDescription: "DINER ANYTOWN CA",
      bankMerchant: "Diner",
      importedAt: "2026-12-14T17:00:00.000Z",
    });
    const d = matchBankTransaction(
      txn("d-pending", { pending: true, amount: 36, name: "DINER", merchant_name: "Diner", original_description: "DINER ANYTOWN CA", counterparties: [] }),
      context([existing]),
    );
    expect(d).toMatchObject({ step: "known", detail: "updated", rowId: "d1", announce: "amount-changed" });
    expect(d.amountChange).toEqual({ fromCents: -3000, toCents: -3600 });
    // Only the amount: no payee, category or memo in the change.
    expect(d.update).toEqual({ inflowCents: 0, outflowCents: 3600 });
  });

  it("the date moves only while the purchase is still pending, and keeps the row's time of day", () => {
    const existing = pendingJuiceRow("j1", "j-pending", "2026-12-14");
    const d = matchBankTransaction(juice("j-pending", { pending: true, date: "2026-12-13" }), context([existing]));
    expect(d.update).toEqual({ date: "2026-12-13T18:00:00.000Z" });
  });

  it("a posted record that is reported again never moves the date: its day is the POSTING day", () => {
    // The row was made from the pending purchase of Dec 12 and now carries
    // the posted id. The posted record says Dec 14.
    const existing = { ...pendingJuiceRow("j1", "j-posted", "2026-12-12"), cleared: true };
    const d = matchBankTransaction(juice("j-posted", { pending: false, date: "2026-12-14" }), context([existing]));
    expect(d).toMatchObject({ step: "known", detail: "unchanged", update: null });
  });

  it("the date of a row the user typed is never moved", () => {
    const typed = row("t1", { date: "2026-12-11T09:00:00.000Z", outflowCents: 450, cleared: false, bankTransactionId: "j-pending", bankDescription: "JUICE BAR ANYTOWN CA", bankMerchant: "Juice Bar" });
    const d = matchBankTransaction(juice("j-pending", { pending: true, date: "2026-12-13" }), context([typed]));
    expect(d.update).toBeNull();
  });

  it("a row still waiting untouched in the inbox is taken by a rule that exists now", () => {
    const waiting = row("w1", {
      memo: "CRNR MARKET 12",
      outflowCents: 1000,
      cleared: false,
      bankTransactionId: "m-pending",
      bankDescription: "CRNR MARKET 12",
      bankMerchant: "Crnr Market",
      importedAt: "2026-12-14T17:00:00.000Z",
      needsReview: true,
    });
    // Reported again, now with the name the rule knows.
    const d = matchBankTransaction(txn("m-pending", { pending: true }), context([waiting]));
    expect(d).toMatchObject({ step: "known", detail: "updated", ruleId: "r-market", announce: "none" });
    expect(d.update).toMatchObject({ payeeId: "p-market", categoryItemId: "c-groceries", needsReview: false, bankMerchant: "Corner Market" });
  });

  it("but not once the user has written on it", () => {
    const edited = row("w1", {
      memo: "ask Sam what this was",
      outflowCents: 1000,
      cleared: false,
      bankTransactionId: "m-pending",
      bankDescription: "CRNR MARKET 12",
      bankMerchant: "Crnr Market",
      importedAt: "2026-12-14T17:00:00.000Z",
      needsReview: true,
    });
    const d = matchBankTransaction(txn("m-pending", { pending: true }), context([edited]));
    expect(d.ruleId).toBeNull();
    expect(d.update).not.toHaveProperty("categoryItemId");
    expect(d.update).not.toHaveProperty("memo");
    expect(d.update).not.toHaveProperty("needsReview");
  });
});

// ── Step 3 ──────────────────────────────────────────────────────────────────

describe("step 3 — the posted version of a pending transaction the app has", () => {
  it("the SAME row takes the posted id; the date stays the purchase day; nothing is announced", () => {
    const existing = pendingJuiceRow("j1", "j-pending", "2026-12-12");
    // Posted two days later: both of the connector's dates say Dec 14.
    const d = matchBankTransaction(juice("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-14" }), context([existing]));
    expect(d).toMatchObject({ step: "posted", detail: "same-amount", rowId: "j1", create: null, announce: "none", amountChange: null });
    expect(d.update).toEqual({ bankTransactionId: "j-posted", cleared: true });
    expect(d.update).not.toHaveProperty("date");
  });

  it("a changed amount on posting (a tip) is written and announced quietly; the user's category stays", () => {
    const existing = row("d1", {
      date: "2026-12-12T19:30:00.000Z",
      payeeId: "p-diner",
      categoryItemId: "c-eating-out",
      memo: "DINER ANYTOWN CA",
      outflowCents: 3000,
      cleared: false,
      bankTransactionId: "d-pending",
      bankDescription: "DINER ANYTOWN CA",
      bankMerchant: "Diner",
      importedAt: "2026-12-12T19:30:00.000Z",
    });
    const d = matchBankTransaction(
      txn("d-posted", { pending_transaction_id: "d-pending", amount: 36, date: "2026-12-14", name: "DINER", merchant_name: "Diner", original_description: "DINER ANYTOWN CA", counterparties: [] }),
      context([existing]),
    );
    expect(d).toMatchObject({ step: "posted", detail: "amount-changed", rowId: "d1", announce: "amount-changed" });
    expect(d.amountChange).toEqual({ fromCents: -3000, toCents: -3600 });
    expect(d.update).toEqual({ bankTransactionId: "d-posted", inflowCents: 0, outflowCents: 3600, cleared: true });
  });

  it("the bank's line changes on posting: the memo follows only while it still is the bank's line", () => {
    const base = {
      outflowCents: 1000,
      cleared: false,
      bankTransactionId: "m-pending",
      bankDescription: "CORNER MARKET PENDING",
      bankMerchant: "Corner Market",
      importedAt: "2026-12-12T19:30:00.000Z",
      payeeId: "p-market",
      categoryItemId: "c-groceries",
    };
    const posted = txn("m-posted", { pending_transaction_id: "m-pending" });
    const line = "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #12 ANYTOWN CA S586274123456789 CARD 1234";

    const untouched = matchBankTransaction(posted, context([row("m1", { ...base, memo: "CORNER MARKET PENDING" })]));
    expect(untouched.update).toMatchObject({ bankDescription: line, memo: line });

    const edited = matchBankTransaction(posted, context([row("m1", { ...base, memo: "party supplies" })]));
    expect(edited.update).toMatchObject({ bankDescription: line });
    expect(edited.update).not.toHaveProperty("memo");
  });

  it("a pointer to a pending transaction the app never had makes a NEW row, and says so", () => {
    const d = matchBankTransaction(juice("j-posted", { pending_transaction_id: "pending-before-the-import-began" }), context());
    expect(d).toMatchObject({ step: "rule", pointerUnknown: true, announce: "new" });
    expect(d.create).toMatchObject({ bankTransactionId: "j-posted", cleared: true });
  });
});

// ── The spike's lesson ──────────────────────────────────────────────────────

describe("the same small amount bought every day (the spike's lesson)", () => {
  // Two juices, bought on Dec 13 and Dec 14, both still pending — and both
  // exactly $4.50. This is the normal state, not a duplicate.
  const day13 = pendingJuiceRow("row-13", "pending-13", "2026-12-13");
  const day14 = pendingJuiceRow("row-14", "pending-14", "2026-12-14");

  it("a posted $4.50 that names a pending one from BEFORE the import does not use up either pending row", () => {
    const d = matchBankTransaction(juice("posted-11", { pending_transaction_id: "pending-11-never-seen", date: "2026-12-13" }), context([day13, day14]));
    // Not "typed", not "known", not "posted": a third purchase of its own.
    expect(d).toMatchObject({ step: "rule", pointerUnknown: true, rowId: null, update: null });
    expect(d.create).toMatchObject({ bankTransactionId: "posted-11", outflowCents: 450 });

    const plan = planBankSync(
      { added: [juice("posted-11", { pending_transaction_id: "pending-11-never-seen", date: "2026-12-13" })], removed: [{ transaction_id: "pending-11-never-seen" }] },
      context([day13, day14]),
    );
    // One row added; the two pending rows are not written to at all.
    expect(plan.operations).toEqual([{ op: "create", resource: "AccountTransaction", values: expect.objectContaining({ bankTransactionId: "posted-11" }) }]);
    const after = applyPlan([day13, day14], plan, "new");
    expect(after.filter((r) => r.cleared === false).map((r) => r.bankTransactionId)).toEqual(["pending-13", "pending-14"]);
    expect(after).toHaveLength(3);
  });

  it("each posting finds ITS day through the pointer, whatever order they arrive in", () => {
    // The 14th's purchase posts first.
    const first = planBankSync(
      { added: [juice("posted-14", { pending_transaction_id: "pending-14", date: "2026-12-16" })], removed: [{ transaction_id: "pending-14" }] },
      context([day13, day14]),
    );
    expect(first.decisions.map((d) => [d.step, d.rowId ?? d.detail])).toEqual([
      ["posted", "row-14"],
      ["gone", "unknown"],
    ]);
    expect(first.operations).toEqual([{ op: "update", resource: "AccountTransaction", id: "row-14", values: { bankTransactionId: "posted-14", cleared: true } }]);
    const afterFirst = applyPlan([day13, day14], first, "new");

    // Then the 13th's.
    const second = planBankSync(
      { added: [juice("posted-13", { pending_transaction_id: "pending-13", date: "2026-12-15" })], removed: [{ transaction_id: "pending-13" }] },
      context(afterFirst),
    );
    expect(second.operations).toEqual([{ op: "update", resource: "AccountTransaction", id: "row-13", values: { bankTransactionId: "posted-13", cleared: true } }]);
    const done = applyPlan(afterFirst, second, "new");

    // Two rows, each on the day its juice was bought — not on the posting days.
    expect(done.map((r) => [r.id, r.bankTransactionId, String(r.date).slice(0, 10), r.cleared])).toEqual([
      ["row-13", "posted-13", "2026-12-13", true],
      ["row-14", "posted-14", "2026-12-14", true],
    ]);
    // And nobody was told twice.
    expect([...first.decisions, ...second.decisions].every((d) => d.announce === "none")).toBe(true);
  });

  it("a third $4.50, pending today, is a new row beside the two — never matched to them by amount", () => {
    const d = matchBankTransaction(juice("pending-15", { pending: true, date: "2026-12-15" }), context([day13, day14]));
    expect(d).toMatchObject({ step: "rule", rowId: null, announce: "new" });
    expect(d.create).toMatchObject({ bankTransactionId: "pending-15", cleared: false, date: "2026-12-15T20:10:00.000Z" });
  });
});

// ── Step 4 ──────────────────────────────────────────────────────────────────

describe("step 4 — typed in by hand already", () => {
  const typedJuice = (id: string, day: string, overrides: Partial<LedgerRow> = {}) =>
    row(id, { date: `${day}T08:15:00.000Z`, payeeId: "p-juice", categoryItemId: "c-fun", memo: "morning juice", outflowCents: 450, ...overrides });

  it("links the typed row, adds nothing, and keeps everything that was typed", () => {
    const d = matchBankTransaction(juice("j-posted", { date: "2026-12-14" }), context([typedJuice("typed-1", "2026-12-14")]));
    expect(d).toMatchObject({ step: "typed", detail: "linked", rowId: "typed-1", create: null, announce: "none" });
    // Only the bank's columns: no date, payee, category, memo or amount.
    expect(d.update).toEqual({ bankTransactionId: "j-posted", bankDescription: "JUICE BAR ANYTOWN CA", bankMerchant: "Juice Bar" });
  });

  it("allows three days between the typed date and the bank's (posting lags the purchase)", () => {
    const typed = typedJuice("typed-1", "2026-12-11");
    expect(matchBankTransaction(juice("j1", { date: "2026-12-14" }), context([typed])).step).toBe("typed");
    expect(matchBankTransaction(juice("j2", { date: "2026-12-08" }), context([typed])).step).toBe("typed");
    // Four days is another purchase.
    expect(matchBankTransaction(juice("j3", { date: "2026-12-15" }), context([typed])).step).toBe("rule");
  });

  it("needs the same account, the same direction and the same amount", () => {
    const j = juice("j1", { date: "2026-12-14" });
    expect(matchBankTransaction(j, context([typedJuice("t", "2026-12-14", { accountId: "a-save" })])).step).not.toBe("typed");
    expect(matchBankTransaction(j, context([typedJuice("t", "2026-12-14", { outflowCents: 0, inflowCents: 450 })])).step).not.toBe("typed");
    expect(matchBankTransaction(j, context([typedJuice("t", "2026-12-14", { outflowCents: 451 })])).step).not.toBe("typed");
  });

  it("never links a balance adjustment, and never a row that already mirrors a bank transaction", () => {
    const j = juice("j1", { date: "2026-12-14" });
    expect(matchBankTransaction(j, context([typedJuice("t", "2026-12-14", { isAdjustment: true })])).step).not.toBe("typed");
    expect(matchBankTransaction(j, context([typedJuice("t", "2026-12-14", { bankTransactionId: "some-other-bank-id" })])).step).not.toBe("typed");
  });

  it("of several typed rows the one nearest in date is taken", () => {
    const rows = [typedJuice("typed-12", "2026-12-12"), typedJuice("typed-14", "2026-12-14"), typedJuice("typed-13", "2026-12-13")];
    expect(matchBankTransaction(juice("j1", { pending: true, date: "2026-12-14" }), context(rows)).rowId).toBe("typed-14");
    expect(matchBankTransaction(juice("j2", { pending: true, date: "2026-12-12" }), context(rows)).rowId).toBe("typed-12");
  });

  it("two identical purchases on one day link one to one", () => {
    const rows = [typedJuice("typed-a", "2026-12-14"), typedJuice("typed-b", "2026-12-14")];
    const plan = planBankSync({ added: [juice("j1", { date: "2026-12-14" }), juice("j2", { date: "2026-12-14" })] }, context(rows));
    expect(plan.decisions.map((d) => [d.step, d.rowId])).toEqual([
      ["typed", "typed-a"],
      ["typed", "typed-b"],
    ]);
    expect(plan.operations.map((o) => [o.op, o.id, (o.values as any).bankTransactionId])).toEqual([
      ["update", "typed-a", "j1"],
      ["update", "typed-b", "j2"],
    ]);
  });

  it("one typed row and two identical bank purchases: one is linked, the other is added", () => {
    const plan = planBankSync({ added: [juice("j1", { date: "2026-12-14" }), juice("j2", { date: "2026-12-14" })] }, context([typedJuice("typed-a", "2026-12-14")]));
    expect(plan.decisions.map((d) => d.step)).toEqual(["typed", "rule"]);
    expect(plan.operations.map((o) => o.op)).toEqual(["update", "create"]);
  });

  it("a typed row linked while the purchase is pending shows as pending, then posts — on the day the user typed", () => {
    const typed = typedJuice("typed-1", "2026-12-13");
    const pending = planBankSync({ added: [juice("j-pending", { pending: true, date: "2026-12-13" })] }, context([typed]));
    expect(pending.operations).toEqual([
      { op: "update", resource: "AccountTransaction", id: "typed-1", values: { bankTransactionId: "j-pending", bankDescription: "JUICE BAR ANYTOWN CA", bankMerchant: "Juice Bar", cleared: false } },
    ]);
    const whilePending = applyPlan([typed], pending, "new");
    expect(isPendingRow(whilePending[0])).toBe(true);

    const posted = planBankSync(
      { added: [juice("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-15" })], removed: [{ transaction_id: "j-pending" }] },
      context(whilePending),
    );
    const done = applyPlan(whilePending, posted, "new");
    expect(done).toEqual([
      { ...typed, bankTransactionId: "j-posted", bankDescription: "JUICE BAR ANYTOWN CA", bankMerchant: "Juice Bar", cleared: true },
    ]);
    // Typed by hand, so not "imported" — but it is linked.
    expect(isImportedRow(done[0])).toBe(false);
    expect(isBankLinked(done[0])).toBe(true);
  });

  it("a purchase the bank dropped and reports again finds the row the user had edited", () => {
    // Step 1 flagged it: no bank id, in the inbox, the user's category intact.
    const dropped = row("h1", {
      categoryItemId: "c-car",
      memo: "FUEL STOP 0042 SPRINGFIELD IL",
      outflowCents: 7500,
      cleared: false,
      bankDescription: "FUEL STOP 0042 SPRINGFIELD IL",
      bankMerchant: "Fuel Stop",
      importedAt: "2026-12-13T17:00:00.000Z",
      needsReview: true,
    });
    const d = matchBankTransaction(
      txn("fuel-posted", { amount: 75, date: "2026-12-15", name: "FUEL STOP", merchant_name: null, original_description: "FUEL STOP 0042 SPRINGFIELD IL", counterparties: [] }),
      context([dropped]),
    );
    expect(d).toMatchObject({ step: "typed", detail: "relinked", rowId: "h1", create: null });
    expect(d.update).toMatchObject({ bankTransactionId: "fuel-posted", cleared: true, needsReview: false });
    expect(d.update).not.toHaveProperty("categoryItemId");
  });
});

// ── Step 5 ──────────────────────────────────────────────────────────────────

describe("step 5 — a transfer between two connected accounts", () => {
  const out = (id: string, overrides: Partial<ConnectorTransaction> = {}) =>
    txn(id, {
      account_id: "bank-check",
      amount: 150,
      name: "ONLINE TRANSFER TO SAVINGS",
      merchant_name: null,
      original_description: "ONLINE TRANSFER TO RAINY DAY SAVINGS REF #IB0ABC123",
      counterparties: [],
      personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" },
      ...overrides,
    });
  const into = (id: string, overrides: Partial<ConnectorTransaction> = {}) =>
    txn(id, {
      account_id: "bank-save",
      amount: -150,
      name: "ONLINE TRANSFER FROM CHECKING",
      merchant_name: null,
      original_description: "ONLINE TRANSFER FROM EVERYDAY CHECKING REF #IB0ABC123",
      counterparties: [],
      personal_finance_category: { primary: "TRANSFER_IN", detailed: "TRANSFER_IN_ACCOUNT_TRANSFER" },
      ...overrides,
    });

  it("both sides in one answer become the app's transfer pair — not a purchase and a deposit", () => {
    const plan = planBankSync({ added: [out("x-out"), into("x-in")] }, context());
    expect(plan.decisions.map((d) => [d.transactionId, d.step, d.announce])).toEqual([
      ["x-out", "transfer", "none"],
      ["x-in", "transfer", "none"],
    ]);
    // Two rows, exactly as the desktop's own transfer form writes them.
    expect(plan.operations).toEqual([
      {
        op: "create",
        resource: "AccountTransaction",
        values: expect.objectContaining({ accountId: "a-check", memo: "Transfer to Rainy Day", outflowCents: 15000, inflowCents: 0, payeeId: null, categoryItemId: null, needsReview: false, bankTransactionId: "x-out" }),
      },
      {
        op: "create",
        resource: "AccountTransaction",
        values: expect.objectContaining({ accountId: "a-save", memo: "Transfer from Everyday", inflowCents: 15000, outflowCents: 0, payeeId: null, categoryItemId: null, needsReview: false, bankTransactionId: "x-in" }),
      },
    ]);
  });

  it("the order of the two sides does not matter", () => {
    const plan = planBankSync({ added: [into("x-in"), out("x-out")] }, context());
    expect(plan.decisions.every((d) => d.step === "transfer" && d.announce === "none")).toBe(true);
    expect(plan.operations.map((o) => (o.values as any).memo).sort()).toEqual(["Transfer from Everyday", "Transfer to Rainy Day"]);
  });

  it("the second side arriving in a LATER answer pairs with the first, which waits in the inbox", () => {
    const first = planBankSync({ added: [out("x-out")] }, context());
    expect(first.decisions[0]).toMatchObject({ step: "inbox", announce: "new" });
    const waiting = applyPlan([], first, "row");
    expect(waiting[0]).toMatchObject({ needsReview: true, memo: "ONLINE TRANSFER TO RAINY DAY SAVINGS REF #IB0ABC123" });

    const second = planBankSync({ added: [into("x-in", { date: "2026-12-15" })] }, context(waiting));
    expect(second.decisions[0]).toMatchObject({ step: "transfer", detail: "paired", announce: "none" });
    expect(second.operations).toEqual([
      { op: "update", resource: "AccountTransaction", id: "row-1", values: { memo: "Transfer to Rainy Day", needsReview: false } },
      { op: "create", resource: "AccountTransaction", values: expect.objectContaining({ accountId: "a-save", memo: "Transfer from Everyday", needsReview: false }) },
    ]);
  });

  it("a memo the user wrote on the waiting side is kept behind the transfer text", () => {
    const waiting = row("w1", {
      memo: "for the trip",
      outflowCents: 15000,
      bankTransactionId: "x-out",
      bankDescription: "ONLINE TRANSFER TO RAINY DAY SAVINGS REF #IB0ABC123",
      importedAt: "2026-12-14T17:00:00.000Z",
      needsReview: true,
    });
    const d = matchBankTransaction(into("x-in"), context([waiting]));
    expect(d.other).toEqual({ rowId: "w1", update: { payeeId: null, categoryItemId: null, memo: "Transfer to Rainy Day: for the trip", needsReview: false } });
  });

  it("a side the user already gave a Plan item is left as they decided", () => {
    const assigned = row("w1", {
      categoryItemId: "c-savings-goal",
      memo: "ONLINE TRANSFER TO RAINY DAY SAVINGS REF #IB0ABC123",
      outflowCents: 15000,
      bankTransactionId: "x-out",
      bankDescription: "ONLINE TRANSFER TO RAINY DAY SAVINGS REF #IB0ABC123",
      importedAt: "2026-12-14T17:00:00.000Z",
      needsReview: false,
    });
    const d = matchBankTransaction(into("x-in"), context([assigned]));
    expect(d.step).toBe("inbox");
    expect(d.other).toBeNull();
  });

  it("an equal amount going the other way is NOT a transfer unless the connector calls it one", () => {
    // $150 out of checking for a purchase at a store with no rule (so it
    // waits in the inbox, exactly like the first side of a transfer would),
    // and $150 into savings as a deposit. Everything about the two fits a
    // transfer except what they are.
    const purchase = txn("p1", { amount: 150, name: "GARDEN CENTRE", merchant_name: "Garden Centre", original_description: "GARDEN CENTRE ANYTOWN CA", counterparties: [] });
    const deposit = into("d1", { personal_finance_category: { primary: "INCOME", detailed: "INCOME_OTHER_INCOME" }, original_description: "MOBILE DEPOSIT", name: "MOBILE DEPOSIT" });
    const plan = planBankSync({ added: [purchase, deposit] }, context());
    expect(plan.decisions.map((d) => d.step)).toEqual(["inbox", "inbox"]);
    expect(plan.operations.map((o) => (o.values as any).memo)).toEqual(["GARDEN CENTRE ANYTOWN CA", "MOBILE DEPOSIT"]);
    // Without any category from the connector, the bank's own wording decides.
    const unlabelled = planBankSync({ added: [out("x-out", { personal_finance_category: null }), into("x-in", { personal_finance_category: null })] }, context());
    expect(unlabelled.decisions.map((d) => d.step)).toEqual(["transfer", "transfer"]);
  });

  it("needs the other side to be in a CONNECTED account, the same amount, and within three days", () => {
    const waiting = (overrides: Partial<LedgerRow>) =>
      row("w1", { outflowCents: 15000, bankTransactionId: "x-out", bankDescription: "ONLINE TRANSFER", memo: "ONLINE TRANSFER", importedAt: "2026-12-14T17:00:00.000Z", needsReview: true, ...overrides });
    expect(matchBankTransaction(into("x-in"), context([waiting({ accountId: "a-cash" })])).step).not.toBe("transfer");
    expect(matchBankTransaction(into("x-in"), context([waiting({ outflowCents: 15001 })])).step).not.toBe("transfer");
    expect(matchBankTransaction(into("x-in", { date: "2026-12-18" }), context([waiting({})])).step).not.toBe("transfer");
    expect(matchBankTransaction(into("x-in", { date: "2026-12-17" }), context([waiting({})])).step).toBe("transfer");
    // The same account is not "the other account".
    expect(matchBankTransaction(into("x-in"), context([waiting({ accountId: "a-save" })])).step).not.toBe("transfer");
  });

  it("a transfer the user typed as a pair is simply linked, side by side (step 4 comes first)", () => {
    const typedOut = row("typed-out", { memo: "Transfer to Rainy Day", outflowCents: 15000 });
    const typedIn = row("typed-in", { accountId: "a-save", memo: "Transfer from Everyday", outflowCents: 0, inflowCents: 15000 });
    const plan = planBankSync({ added: [out("x-out"), into("x-in")] }, context([typedOut, typedIn]));
    expect(plan.decisions.map((d) => [d.step, d.rowId])).toEqual([
      ["typed", "typed-out"],
      ["typed", "typed-in"],
    ]);
    expect(plan.operations.every((o) => o.op === "update" && !("memo" in (o.values as object)))).toBe(true);
  });
});

// ── Step 6 ──────────────────────────────────────────────────────────────────

describe("step 6 — a rule, by merchant key and direction", () => {
  it("category: the payee and the Plan item, the bank's line as the memo, the purchase day as the date", () => {
    const d = matchBankTransaction(txn("m1", { pending: true, amount: 42.1 }), context());
    expect(d).toMatchObject({ step: "rule", detail: "category", ruleId: "r-market", rowId: null, announce: "new", merchant: "Corner Market", direction: "OUT", amountCents: 4210, pending: true });
    expect(d.create).toEqual({
      accountId: "a-check",
      date: "2026-12-14T20:10:00.000Z", // the purchase's day, the import's time of day
      payeeId: "p-market",
      categoryItemId: "c-groceries",
      memo: "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #12 ANYTOWN CA S586274123456789 CARD 1234",
      inflowCents: 0,
      outflowCents: 4210,
      isAdjustment: false,
      cleared: false, // pending
      bankTransactionId: "m1",
      bankDescription: "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #12 ANYTOWN CA S586274123456789 CARD 1234",
      bankMerchant: "Corner Market",
      importedAt: NOW,
      needsReview: false,
    });
  });

  it("works from the bank's line alone when the connector names no merchant", () => {
    const d = matchBankTransaction(txn("m1", { merchant_name: null, counterparties: [], name: "CORNER MARKET #12" }), context());
    expect(d).toMatchObject({ step: "rule", ruleId: "r-market", merchant: "Corner Market" });
  });

  it("income: the paycheck gets no category and the memo the Plan recognises a paycheck by", () => {
    const paycheck = txn("pay1", {
      amount: -700,
      date: "2026-12-16",
      name: "ACME PAYROLL",
      merchant_name: null,
      counterparties: [],
      original_description: "ACME PAYROLL DIRECT DEP 121626 XXXXX1234 RIVERA ALEX",
      personal_finance_category: { primary: "INCOME", detailed: "INCOME_WAGES" },
    });
    const d = matchBankTransaction(paycheck, context());
    expect(d).toMatchObject({ step: "rule", detail: "income", ruleId: "r-pay", announce: "new" });
    expect(d.create).toMatchObject({ categoryItemId: null, memo: "Income", inflowCents: 70000, outflowCents: 0, needsReview: false, bankDescription: "ACME PAYROLL DIRECT DEP 121626 XXXXX1234 RIVERA ALEX" });
    expect(d.create!.memo).toBe(INCOME_MEMO);
    // The Plan page's own payday check accepts the imported row.
    expect(hasPaycheckForPeriod({ transactions: [d.create!], periodStartISO: "2026-12-16", todayISO: "2026-12-16" })).toBe(true);
  });

  it("always ask: straight to the inbox, with the rule's payee and no Plan item", () => {
    const d = matchBankTransaction(txn("mm1", { name: "MEGAMART", merchant_name: "Megamart", original_description: "MEGAMART #204 ANYTOWN CA", counterparties: [] }), context());
    expect(d).toMatchObject({ step: "rule", detail: "ask", ruleId: "r-mega", announce: "new", suggestion: null });
    expect(d.create).toMatchObject({ payeeId: "p-mega", categoryItemId: null, needsReview: true });
  });

  it("a refund is money IN from a merchant: back into that merchant's envelope, never Income", () => {
    const refund = txn("ref1", {
      amount: -12.5,
      original_description: "PURCHASE RETURN AUTHORIZED ON 12/14 CORNER MARKET #12 ANYTOWN CA S586274999999999 CARD 1234",
      personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_SUPERSTORES" },
    });
    const d = matchBankTransaction(refund, context());
    expect(d).toMatchObject({ step: "rule", detail: "refund", ruleId: "r-market", direction: "IN" });
    expect(d.create).toMatchObject({ payeeId: "p-market", categoryItemId: "c-groceries", inflowCents: 1250, outflowCents: 0, needsReview: false });
    expect(d.create!.memo).not.toBe(INCOME_MEMO);
    // And the Plan does not take it for a paycheck.
    expect(hasPaycheckForPeriod({ transactions: [d.create!], periodStartISO: "2026-12-14", todayISO: "2026-12-14" })).toBe(false);
  });

  it("a refund the connector files under income is still a refund", () => {
    const refund = txn("ref1", { amount: -12.5, personal_finance_category: { primary: "INCOME", detailed: "INCOME_OTHER_INCOME" } });
    const d = matchBankTransaction(refund, context());
    expect(d).toMatchObject({ detail: "refund", looksLikeIncome: false });
    expect(d.create).toMatchObject({ categoryItemId: "c-groceries" });
  });

  it("the merchant's own rule for money coming in wins over the refund fallback", () => {
    const rules: BankRuleRow[] = [...RULES, { id: "r-market-in", merchantKey: "corner market", direction: "IN", kind: "CATEGORY", merchantName: "Corner Market", payeeId: "p-market", categoryItemId: "c-returns" }];
    const d = matchBankTransaction(txn("ref1", { amount: -12.5 }), context([], { rules }));
    expect(d).toMatchObject({ detail: "category", ruleId: "r-market-in" });
    expect(d.create).toMatchObject({ categoryItemId: "c-returns" });
  });

  it("a refund from an \"always ask\" store asks", () => {
    const d = matchBankTransaction(txn("ref1", { amount: -20, name: "MEGAMART", merchant_name: "Megamart", original_description: "MEGAMART RETURN", counterparties: [] }), context());
    expect(d).toMatchObject({ step: "rule", detail: "ask" });
    expect(d.create).toMatchObject({ categoryItemId: null, needsReview: true });
  });

  it("the direction is part of the rule: money OUT to the employer's name is not income", () => {
    const d = matchBankTransaction(txn("out1", { amount: 25, name: "ACME PAYROLL", merchant_name: "Acme Payroll", original_description: "ACME PAYROLL REVERSAL", counterparties: [] }), context());
    expect(d.step).toBe("inbox");
    expect(d.create).toMatchObject({ categoryItemId: null, needsReview: true });
    expect(d.create!.memo).not.toBe(INCOME_MEMO);
  });

  it("an Income rule row written for money going out is ignored", () => {
    const rules: BankRuleRow[] = [{ id: "r-odd", merchantKey: "diner", direction: "OUT", kind: "INCOME", merchantName: "Diner", payeeId: null, categoryItemId: null }];
    const d = matchBankTransaction(txn("d1", { name: "DINER", merchant_name: "Diner", original_description: "DINER ANYTOWN CA", counterparties: [] }), context([], { rules }));
    expect(d.step).toBe("inbox");
    expect(d.create!.memo).toBe("DINER ANYTOWN CA");
  });

  it("a rule whose Plan item was deleted can no longer assign: the inbox, with its payee", () => {
    const rules: BankRuleRow[] = [{ ...RULES[0], categoryItemId: null }];
    const d = matchBankTransaction(txn("m1"), context([], { rules }));
    expect(d).toMatchObject({ step: "inbox", detail: "rule-without-item", ruleId: "r-market" });
    expect(d.create).toMatchObject({ payeeId: "p-market", categoryItemId: null, needsReview: true });
  });

  it("a payment to a person goes to THAT person's Plan item …", () => {
    const toAlex = txn("z1", {
      amount: 60,
      name: "PAYDASH TO RIVERA ALEX",
      merchant_name: "Paydash",
      original_description: "PAYDASH TO RIVERA ALEX ON 12/14 REF # PP0ABC12XYZ",
      counterparties: [{ name: "Paydash", type: "payment_app" }],
      personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" },
    });
    const d = matchBankTransaction(toAlex, context());
    expect(d).toMatchObject({ step: "rule", detail: "category", ruleId: "r-alex", merchant: "Rivera Alex" });
    expect(d.create).toMatchObject({ payeeId: "p-alex", categoryItemId: "c-alex", bankMerchant: "Rivera Alex" });
  });

  it("… and a first payment to someone new asks once, instead of landing in another person's item", () => {
    const toSam = txn("z2", {
      amount: 60,
      name: "PAYDASH TO OKAFOR SAM",
      merchant_name: "Paydash",
      original_description: "PAYDASH TO OKAFOR SAM ON 12/14 REF # PP0DEF34UVW",
      counterparties: [{ name: "Paydash", type: "payment_app" }],
      personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" },
    });
    const d = matchBankTransaction(toSam, context());
    expect(d).toMatchObject({ step: "inbox", detail: "no-rule", ruleId: null, suggestion: null });
    expect(d.create).toMatchObject({ categoryItemId: null, needsReview: true, bankMerchant: "Okafor Sam" });
  });
});

// ── Step 7 ──────────────────────────────────────────────────────────────────

describe("step 7 — close to a rule, not equal: a suggestion, NEVER an assignment", () => {
  const renamed = (name: string) => txn("m1", { name: name.toUpperCase(), merchant_name: name, original_description: `${name.toUpperCase()} ANYTOWN CA`, counterparties: [] });

  it.each(["Corner Mkt", "Corner Market Express", "CornerMarket", "Corner Markt"])("\"%s\" is offered as \"Same as Corner Market?\" and left unassigned", (name) => {
    const d = matchBankTransaction(renamed(name), context());
    expect(d).toMatchObject({ step: "suggestion", detail: "close-name", ruleId: null, announce: "new" });
    expect(d.suggestion).toMatchObject({ ruleId: "r-market", merchantName: "Corner Market" });
    // The whole point: nothing of the rule is written on the row.
    expect(d.create).toMatchObject({ payeeId: null, categoryItemId: null, needsReview: true, bankMerchant: name });
  });

  it("only a rule for the same direction is offered", () => {
    // Money IN from a name close to the payroll rule's is offered that rule …
    const closeToPay = txn("p1", { amount: -700, name: "ACME PAYROLL INC", merchant_name: "Acme Payroll Inc", original_description: "ACME PAYROLL INC", counterparties: [] });
    expect(matchBankTransaction(closeToPay, context()).suggestion).toMatchObject({ ruleId: "r-pay" });
    // … money OUT to it is not (the payroll rule is for money in).
    const out = txn("p2", { amount: 5, name: "ACME PAYROLL INC", merchant_name: "Acme Payroll Inc", original_description: "ACME PAYROLL INC", counterparties: [] });
    expect(matchBankTransaction(out, context())).toMatchObject({ step: "inbox", suggestion: null });
  });

  it("saying yes saves the new spelling as another row with the same target", () => {
    const d = matchBankTransaction(renamed("Corner Mkt"), context());
    const rule = RULES.find((r) => r.id === d.suggestion!.ruleId)!;
    const learned = bankRuleValues({ merchantName: d.create!.bankMerchant!, direction: "OUT", kind: "CATEGORY", payeeId: rule.payeeId, categoryItemId: rule.categoryItemId });
    expect(learned).toEqual({ merchantKey: "corner mkt", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Mkt", payeeId: "p-market", categoryItemId: "c-groceries" });
    // From then on the spelling is assigned by itself.
    const next = matchBankTransaction({ ...renamed("Corner Mkt"), transaction_id: "m2" }, context([], { rules: [...RULES, { id: "r-new", ...learned }] }));
    expect(next).toMatchObject({ step: "rule", detail: "category", ruleId: "r-new" });
  });

  it("closestBankRule gives nothing when an exact rule exists or nothing is close", () => {
    expect(closestBankRule(RULES, "corner market", "OUT")).toBeNull(); // exact: that is step 6
    expect(closestBankRule(RULES, "garden centre", "OUT")).toBeNull();
    expect(closestBankRule(RULES, null, "OUT")).toBeNull();
    expect(closestBankRule(RULES, "corner mkt", "OUT")).toMatchObject({ rule: { id: "r-market" } });
  });
});

// ── Step 8 ──────────────────────────────────────────────────────────────────

describe("step 8 — nothing known: the inbox", () => {
  it("a merchant seen for the first time waits uncategorised, with its name for the inbox", () => {
    const d = matchBankTransaction(txn("g1", { amount: 23.4, name: "GARDEN CENTRE", merchant_name: "Garden Centre", original_description: "GARDEN CENTRE ANYTOWN CA", counterparties: [] }), context());
    expect(d).toMatchObject({ step: "inbox", detail: "no-rule", ruleId: null, suggestion: null, announce: "new", merchant: "Garden Centre", amountCents: 2340 });
    expect(d.create).toMatchObject({ payeeId: null, categoryItemId: null, memo: "GARDEN CENTRE ANYTOWN CA", needsReview: true, bankMerchant: "Garden Centre", cleared: true });
  });

  it("a line with no stable name can never match or make a rule", () => {
    const d = matchBankTransaction(txn("n1", { name: "0001234 998877", merchant_name: null, original_description: "0001234 998877", counterparties: [] }), context());
    expect(d).toMatchObject({ step: "inbox", detail: "no-merchant", merchant: null });
    expect(d.create).toMatchObject({ bankMerchant: null, needsReview: true });
    expect(rowMerchantKey({ bankMerchant: d.create!.bankMerchant })).toBeNull();
  });

  it("a deposit the connector calls income, from a name with no rule, is NOT made Income silently — the inbox may ask", () => {
    const deposit = txn("i1", {
      amount: -700,
      name: "NEW EMPLOYER CO",
      merchant_name: null,
      counterparties: [],
      original_description: "NEW EMPLOYER CO DIRECT DEP 121626",
      personal_finance_category: { primary: "INCOME", detailed: "INCOME_WAGES" },
    });
    const d = matchBankTransaction(deposit, context());
    expect(d).toMatchObject({ step: "inbox", detail: "no-rule", looksLikeIncome: true });
    expect(d.create).toMatchObject({ categoryItemId: null, needsReview: true, memo: "NEW EMPLOYER CO DIRECT DEP 121626" });
  });
});

// ── Helpers for the inbox and rule learning ─────────────────────────────────

describe("reading rows and learning rules", () => {
  it("rowDirection and rowMerchantKey give what a rule for the row is found by", () => {
    const imported = row("r1", { outflowCents: 4210, bankMerchant: "Corner Market" });
    expect(rowDirection(imported)).toBe("OUT");
    expect(rowDirection(row("r2", { outflowCents: 0, inflowCents: 5 }))).toBe("IN");
    expect(rowDirection(row("r3", { outflowCents: 0 }))).toBeNull();
    expect(rowMerchantKey(imported)).toBe("corner market");
    expect(findBankRule(RULES, rowMerchantKey(imported), rowDirection(imported))).toMatchObject({ id: "r-market" });
    expect(findBankRule(RULES, rowMerchantKey(imported), "IN")).toBeNull();
  });

  it("the badges: imported, linked, pending", () => {
    const pending = pendingJuiceRow("j1", "j-pending", "2026-12-14");
    expect([isImportedRow(pending), isBankLinked(pending), isPendingRow(pending)]).toEqual([true, true, true]);
    const typed = row("t1");
    expect([isImportedRow(typed), isBankLinked(typed), isPendingRow(typed)]).toEqual([false, false, false]);
    // A row loaded from an older build's export has no value in the new columns.
    const old = row("o1", { needsReview: null, cleared: undefined });
    expect([isPendingRow(old), isDroppedByBank(old)]).toEqual([false, false]);
  });

  it("bankRuleValues always stores the key in its one form", () => {
    expect(bankRuleValues({ merchantName: "  CORNER   Market ", direction: "OUT", kind: "CATEGORY", payeeId: "p1", categoryItemId: "c1" })).toEqual({
      merchantKey: "corner market",
      direction: "OUT",
      kind: "CATEGORY",
      merchantName: "CORNER Market",
      payeeId: "p1",
      categoryItemId: "c1",
    });
    // "Always ask" and Income carry no Plan item, whatever is passed.
    expect(bankRuleValues({ merchantName: "Megamart", direction: "OUT", kind: "ASK", categoryItemId: "c1" }).categoryItemId).toBeNull();
    expect(bankRuleValues({ merchantName: "Acme Payroll", direction: "IN", kind: "INCOME", categoryItemId: "c1" })).toMatchObject({ kind: "INCOME", categoryItemId: null });
  });

  it("bankRuleValues refuses a rule that cannot work", () => {
    expect(() => bankRuleValues({ merchantName: " -- ", direction: "OUT", kind: "CATEGORY" })).toThrow(/merchant name/);
    expect(() => bankRuleValues({ merchantName: "Diner", direction: "OUT", kind: "INCOME" })).toThrow(/Income/);
  });
});

// ── Whole answers ───────────────────────────────────────────────────────────

describe("planBankSync — one whole answer of the connector", () => {
  it("takes the removed list LAST: the posted version finds its row before the pending id is taken away", () => {
    // The user had picked another Plan item for this purchase by hand.
    const edited = { ...pendingJuiceRow("row-1", "j-pending", "2026-12-12"), categoryItemId: "c-gifts", memo: "juice for Sam" };
    // The connector lists the removal and the posted version in one answer.
    const plan = planBankSync(
      { removed: [{ transaction_id: "j-pending" }], added: [juice("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-14" })] },
      context([edited]),
    );
    expect(plan.decisions.map((d) => [d.step, d.detail])).toEqual([
      ["posted", "same-amount"],
      ["gone", "unknown"],
    ]);
    // One update of the same row; nothing is deleted.
    expect(plan.operations).toEqual([{ op: "update", resource: "AccountTransaction", id: "row-1", values: { bankTransactionId: "j-posted", cleared: true } }]);
    // What the user set is still there.
    expect(applyPlan([edited], plan, "new")[0]).toMatchObject({ categoryItemId: "c-gifts", memo: "juice for Sam", date: "2026-12-12T18:00:00.000Z" });
  });

  it("a purchase that appears AND posts within one answer is one row, on its purchase day, announced once", () => {
    const plan = planBankSync(
      {
        // Posted listed first on purpose: the pending one is still worked through first.
        added: [juice("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-15" }), juice("j-pending", { pending: true, date: "2026-12-13" })],
        removed: [{ transaction_id: "j-pending" }],
      },
      context(),
    );
    expect(plan.operations).toEqual([
      { op: "create", resource: "AccountTransaction", values: expect.objectContaining({ bankTransactionId: "j-posted", cleared: true, date: "2026-12-13T20:10:00.000Z", categoryItemId: "c-fun" }) },
    ]);
    expect(plan.decisions.filter((d) => d.announce !== "none")).toHaveLength(1);
  });

  it("a hold that appears and is released within one answer leaves nothing and announces nothing", () => {
    const hold = txn("hold-1", { pending: true, amount: 75, name: "FUEL STOP", merchant_name: null, original_description: "FUEL STOP 0042 SPRINGFIELD IL", counterparties: [] });
    const plan = planBankSync({ added: [hold], removed: [{ transaction_id: "hold-1" }] }, context());
    expect(plan.operations).toEqual([]);
    expect(plan.decisions.map((d) => [d.step, d.detail, d.announce])).toEqual([
      ["inbox", "no-rule", "none"],
      ["gone", "deleted", "none"],
    ]);
  });

  it("a mark set and taken back within one answer is no write at all", () => {
    // A typed row is linked to a pending hold (which marks it pending) and
    // the hold is released in the same answer: the row ends as it began.
    const typed = row("typed-1", { memo: "fuel", outflowCents: 7500, payeeId: "p-fuel", categoryItemId: "c-car" });
    const hold = txn("hold-1", { pending: true, amount: 75, name: "FUEL STOP", merchant_name: null, original_description: null, counterparties: [] });
    const plan = planBankSync({ added: [hold], removed: [{ transaction_id: "hold-1" }] }, context([typed]));
    expect(plan.decisions.map((d) => [d.step, d.detail])).toEqual([
      ["typed", "linked"],
      ["gone", "unlinked"],
    ]);
    // Only what really differs from the stored row is written.
    expect(plan.operations).toEqual([{ op: "update", resource: "AccountTransaction", id: "typed-1", values: { bankDescription: "FUEL STOP", bankMerchant: "Fuel Stop" } }]);
  });

  it("orders the writes deletes, updates, creates", () => {
    const releasedHold = row("h1", {
      memo: "FUEL STOP 0042",
      outflowCents: 7500,
      cleared: false,
      bankTransactionId: "hold-1",
      bankDescription: "FUEL STOP 0042",
      bankMerchant: "Fuel Stop",
      importedAt: "2026-12-13T17:00:00.000Z",
      needsReview: true,
    });
    const pending = pendingJuiceRow("row-1", "j-pending", "2026-12-12");
    const plan = planBankSync(
      {
        added: [txn("m1", { amount: 42.1 }), juice("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-14" })],
        removed: [{ transaction_id: "j-pending" }, { transaction_id: "hold-1" }],
      },
      context([releasedHold, pending]),
    );
    expect(plan.operations.map((o) => [o.op, o.id])).toEqual([
      ["delete", "h1"],
      ["update", "row-1"],
      ["create", undefined],
    ]);
  });

  it("a modified transaction is brought up to date like a known one", () => {
    const existing = pendingJuiceRow("row-1", "j-pending", "2026-12-14");
    const plan = planBankSync({ modified: [juice("j-pending", { pending: true, amount: 5.25 })] }, context([existing]));
    expect(plan.operations).toEqual([{ op: "update", resource: "AccountTransaction", id: "row-1", values: { outflowCents: 525 } }]);
    expect(plan.decisions[0]).toMatchObject({ step: "known", announce: "amount-changed", amountChange: { fromCents: -450, toCents: -525 } });
  });

  it("the same answer delivered twice changes nothing the second time (the cursor went back)", () => {
    const answer: ConnectorChanges = {
      added: [txn("m1", { amount: 42.1 }), juice("j1", { pending: true }), txn("g1", { amount: 9, name: "GARDEN CENTRE", merchant_name: "Garden Centre", original_description: "GARDEN CENTRE ANYTOWN CA", counterparties: [] })],
    };
    const first = planBankSync(answer, context());
    const rows = applyPlan([], first, "row");
    expect(rows).toHaveLength(3);
    const again = planBankSync(answer, context(rows));
    expect(again.operations).toEqual([]);
    expect(again.decisions.every((d) => d.step === "known" && d.detail === "unchanged" && d.announce === "none")).toBe(true);
  });

  it("an empty answer is an empty plan", () => {
    expect(planBankSync({}, context())).toEqual({ decisions: [], operations: [] });
    expect(planBankSync({ added: [], modified: null, removed: [] }, context())).toEqual({ decisions: [], operations: [] });
  });

  it("does not change the rows or the context it was given", () => {
    const existing = pendingJuiceRow("row-1", "j-pending", "2026-12-12");
    const before = JSON.stringify(existing);
    const ctx = context([existing]);
    planBankSync({ added: [juice("j-posted", { pending_transaction_id: "j-pending" })], removed: [{ transaction_id: "j-pending" }] }, ctx);
    expect(JSON.stringify(existing)).toBe(before);
    expect(ctx.transactions).toHaveLength(1);
  });
});

describe("a week at the bank, answer by answer", () => {
  // The story the spike's stand-in connector tells, with rows instead of
  // counts: a purchase and a paycheck, a meal that posts with a tip, the
  // daily juice on two days, a posting from before the import, a hold that
  // is released, and a transfer between the two accounts.
  const diner = (id: string, o: Partial<ConnectorTransaction>) => txn(id, { name: "DINER", merchant_name: "Diner", original_description: "DINER ANYTOWN CA", counterparties: [], ...o });
  const ANSWERS: ConnectorChanges[] = [
    {
      added: [
        txn("t1", { amount: 42.1, date: "2026-12-08" }),
        txn("t2", { amount: -700, date: "2026-12-09", name: "ACME PAYROLL", merchant_name: null, counterparties: [], original_description: "ACME PAYROLL DIRECT DEP 120926 XXXXX1234 RIVERA ALEX", personal_finance_category: { primary: "INCOME", detailed: "INCOME_WAGES" } }),
        diner("t3-pending", { pending: true, amount: 30, date: "2026-12-09" }),
      ],
    },
    // The meal posts with the tip on top; juice on the 10th.
    { added: [diner("t3-posted", { pending_transaction_id: "t3-pending", amount: 36, date: "2026-12-11" }), juice("t7-pending", { pending: true, date: "2026-12-10" })], removed: [{ transaction_id: "t3-pending" }] },
    // Juice on the 11th: two pending ones of the same amount.
    { added: [juice("t8-pending", { pending: true, date: "2026-12-11" })] },
    // A juice from before the import posts (its pending one was never seen).
    { added: [juice("t0-posted", { pending_transaction_id: "t0-pending-before-start", date: "2026-12-11" })], removed: [{ transaction_id: "t0-pending-before-start" }] },
    // The 11th's juice posts before the 10th's.
    { added: [juice("t8-posted", { pending_transaction_id: "t8-pending", date: "2026-12-13" })], removed: [{ transaction_id: "t8-pending" }] },
    { added: [juice("t7-posted", { pending_transaction_id: "t7-pending", date: "2026-12-12" })], removed: [{ transaction_id: "t7-pending" }] },
    // A fuel hold …
    { added: [txn("t10-pending", { pending: true, amount: 75, date: "2026-12-13", name: "FUEL STOP", merchant_name: null, original_description: "FUEL STOP 0042 SPRINGFIELD IL", counterparties: [] })] },
    // … that is released, and a move to savings.
    {
      removed: [{ transaction_id: "t10-pending" }],
      added: [
        txn("t11", { amount: 150, date: "2026-12-14", name: "ONLINE TRANSFER", merchant_name: null, original_description: "ONLINE TRANSFER TO RAINY DAY SAVINGS REF #IB0ABC123", counterparties: [], personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" } }),
        txn("t12", { account_id: "bank-save", amount: -150, date: "2026-12-14", name: "ONLINE TRANSFER", merchant_name: null, original_description: "ONLINE TRANSFER FROM EVERYDAY CHECKING REF #IB0ABC123", counterparties: [], personal_finance_category: { primary: "TRANSFER_IN", detailed: "TRANSFER_IN_ACCOUNT_TRANSFER" } }),
      ],
    },
    {}, // nothing new
  ];

  it("ends with one row per real purchase, each on its own day, and one announcement per purchase", () => {
    let rows: LedgerRow[] = [];
    const announced: string[] = [];
    ANSWERS.forEach((answer, i) => {
      // Only the rows the answer needs would be loaded; here they are all there.
      const plan = planBankSync(answer, context(rows));
      for (const d of plan.decisions) if (d.announce !== "none") announced.push(`${d.announce}:${d.transactionId}`);
      rows = applyPlan(rows, plan, `answer${i + 1}`);
    });

    const summary = rows
      .map((r) => ({
        bank: r.bankTransactionId,
        account: r.accountId,
        day: String(r.date).slice(0, 10),
        cents: r.inflowCents - r.outflowCents,
        category: r.categoryItemId,
        memo: r.memo,
        pending: r.cleared === false,
        inbox: r.needsReview === true,
      }))
      .sort((a, b) => String(a.bank).localeCompare(String(b.bank)));
    expect(summary).toEqual([
      // A juice that was pending before the import began: its own row, on the day the bank gave.
      { bank: "t0-posted", account: "a-check", day: "2026-12-11", cents: -450, category: "c-fun", memo: "JUICE BAR ANYTOWN CA", pending: false, inbox: false },
      { bank: "t1", account: "a-check", day: "2026-12-08", cents: -4210, category: "c-groceries", memo: expect.stringContaining("CORNER MARKET"), pending: false, inbox: false },
      // The transfer pair.
      { bank: "t11", account: "a-check", day: "2026-12-14", cents: -15000, category: null, memo: "Transfer to Rainy Day", pending: false, inbox: false },
      { bank: "t12", account: "a-save", day: "2026-12-14", cents: 15000, category: null, memo: "Transfer from Everyday", pending: false, inbox: false },
      // The paycheck.
      { bank: "t2", account: "a-check", day: "2026-12-09", cents: 70000, category: null, memo: "Income", pending: false, inbox: false },
      // The meal: posted with the tip, still on the day it was eaten, waiting for a Plan item.
      { bank: "t3-posted", account: "a-check", day: "2026-12-09", cents: -3600, category: null, memo: "DINER ANYTOWN CA", pending: false, inbox: true },
      // The two daily juices: each on ITS day, although the 11th's posted first.
      { bank: "t7-posted", account: "a-check", day: "2026-12-10", cents: -450, category: "c-fun", memo: "JUICE BAR ANYTOWN CA", pending: false, inbox: false },
      { bank: "t8-posted", account: "a-check", day: "2026-12-11", cents: -450, category: "c-fun", memo: "JUICE BAR ANYTOWN CA", pending: false, inbox: false },
      // The fuel hold is gone.
    ]);

    // One announcement when each purchase was first seen; a second, quiet one
    // only for the tip; none for postings, the released hold's removal or the transfer.
    expect(announced).toEqual([
      "new:t3-pending",
      "new:t1",
      "new:t2",
      "new:t7-pending",
      "amount-changed:t3-posted",
      "new:t8-pending",
      "new:t0-posted",
      "new:t10-pending",
    ]);
  });
});

// ── What the job has to load ────────────────────────────────────────────────

describe("rowsToLoadFor — the rows an answer needs", () => {
  it("names every bank id of the answer and the days around its transactions", () => {
    const need = rowsToLoadFor({
      added: [juice("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-14", authorized_date: "2026-12-12" }), txn("m1", { date: "2026-12-10" })],
      modified: [juice("j-old", { pending: true, date: "2026-12-11" })],
      removed: [{ transaction_id: "j-pending" }, { transaction_id: "hold-1" }],
    });
    expect(need.bankTransactionIds.sort()).toEqual(["hold-1", "j-old", "j-pending", "j-posted", "m1"]);
    // Three days either side of the earliest and the latest day (steps 4 and 5).
    expect(need).toMatchObject({ fromDay: "2026-12-07", toDay: "2026-12-17" });
  });

  it("crosses a month and a year without tripping", () => {
    expect(rowsToLoadFor({ added: [txn("m1", { date: "2027-01-01" })] })).toMatchObject({ fromDay: "2026-12-29", toDay: "2027-01-04" });
  });

  it("has no day range for an answer with removals only", () => {
    expect(rowsToLoadFor({ removed: [{ transaction_id: "hold-1" }] })).toEqual({ bankTransactionIds: ["hold-1"], fromDay: null, toDay: null });
    expect(rowsToLoadFor({})).toEqual({ bankTransactionIds: [], fromDay: null, toDay: null });
  });
});

// ── One merchant, several envelopes (Dec 16 2026) ───────────────────────────
//
// Corner Market sells groceries and fuel. The connector calls both "Corner
// Market"; only the bank's line tells them apart ("… MARKET #2409" against
// "… MARKET FUEL2409"). A rule for the shop must never send the pumps to
// Groceries by itself.

describe("one merchant, several envelopes — the shop and the pumps of one chain", () => {
  const SHOP_LINE = "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET #2409 ANYTOWN CA S586274123456789 CARD 1234";
  const FUEL_LINE = "PURCHASE AUTHORIZED ON 12/14 CORNER MARKET FUEL2409 ANYTOWN CA S586281765432100 CARD 1234";
  const shop = (id: string, overrides: Partial<ConnectorTransaction> = {}) => txn(id, { amount: 23.4, original_description: SHOP_LINE, ...overrides });
  const fuel = (id: string, overrides: Partial<ConnectorTransaction> = {}) => txn(id, { amount: 41.07, original_description: FUEL_LINE, ...overrides });
  /** The same two, as a connector that names no merchant would report them. */
  const unnamed = { merchant_name: null, counterparties: [], name: "CORNER MARKET" };

  /** What the user saves when they pick ANOTHER Plan item for the pumps. */
  const FUEL_RULE: BankRuleRow = { id: "r-fuel", merchantKey: "corner market fuel", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market Fuel", payeeId: "p-market", categoryItemId: "c-gas" };

  it("the shop is assigned by the merchant's rule, as before", () => {
    const d = matchBankTransaction(shop("s1"), context());
    expect(d).toMatchObject({ step: "rule", detail: "category", ruleId: "r-market", merchant: "Corner Market" });
    expect(d.create).toMatchObject({ categoryItemId: "c-groceries", bankMerchant: "Corner Market", needsReview: false });
  });

  it("the pumps are NOT given the merchant's rule silently: the inbox, with that rule as the suggestion", () => {
    const d = matchBankTransaction(fuel("f1"), context());
    expect(d).toMatchObject({ step: "suggestion", detail: "general-rule", ruleId: null, announce: "new" });
    expect(d.suggestion).toMatchObject({ ruleId: "r-market", merchantName: "Corner Market" });
    // Nothing of the shop's rule is written on the row …
    expect(d.create).toMatchObject({ payeeId: null, categoryItemId: null, needsReview: true, memo: FUEL_LINE });
    // … and the row and the notification name the pumps, not just the chain.
    expect(d.create!.bankMerchant).toBe("Corner Market Fuel");
    expect(d.merchant).toBe("Corner Market Fuel");
  });

  it("the same without the connector's merchant name: the line alone keeps them apart", () => {
    const s = matchBankTransaction(shop("s1", unnamed), context());
    expect(s).toMatchObject({ step: "rule", ruleId: "r-market", merchant: "Corner Market" });
    const f = matchBankTransaction(fuel("f1", unnamed), context());
    // Here it is the "close to a rule" step that asks (the keys differ by a word).
    expect(f).toMatchObject({ step: "suggestion", detail: "close-name", ruleId: null, merchant: "Corner Market Fuel" });
    expect(f.suggestion).toMatchObject({ ruleId: "r-market" });
    expect(f.create).toMatchObject({ categoryItemId: null, needsReview: true, bankMerchant: "Corner Market Fuel" });
  });

  it("the inbox finds the same suggestion from the stored row alone", () => {
    const d = matchBankTransaction(fuel("f1"), context());
    const stored = row("x1", { ...d.create! });
    expect(rowMerchantKey(stored)).toBe("corner market fuel");
    expect(findBankRule(RULES, rowMerchantKey(stored), rowDirection(stored))).toBeNull();
    expect(closestBankRule(RULES, rowMerchantKey(stored), rowDirection(stored))).toMatchObject({ rule: { id: "r-market" } });
  });

  it("another Plan item for the pumps is saved under the SPECIFIC key, and from then on each goes its own way", () => {
    const first = matchBankTransaction(fuel("f1"), context());
    // Learned from the row, like every rule: its name is the specific one.
    const learned = bankRuleValues({ merchantName: first.create!.bankMerchant!, direction: "OUT", kind: "CATEGORY", payeeId: "p-market", categoryItemId: "c-gas" });
    expect(learned).toEqual({ merchantKey: "corner market fuel", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market Fuel", payeeId: "p-market", categoryItemId: "c-gas" });

    // Both rules live side by side: same merchant, two keys.
    const rules = [...RULES, { id: "r-fuel", ...learned }];
    expect(findBankRule(rules, "corner market", "OUT")).toMatchObject({ id: "r-market", categoryItemId: "c-groceries" });
    expect(findBankRule(rules, "corner market fuel", "OUT")).toMatchObject({ id: "r-fuel", categoryItemId: "c-gas" });

    const nextFuel = matchBankTransaction(fuel("f2", { date: "2026-12-20" }), context([], { rules }));
    expect(nextFuel).toMatchObject({ step: "rule", detail: "category", ruleId: "r-fuel", suggestion: null });
    expect(nextFuel.create).toMatchObject({ categoryItemId: "c-gas", needsReview: false, bankMerchant: "Corner Market Fuel" });
    const nextShop = matchBankTransaction(shop("s2", { date: "2026-12-20" }), context([], { rules }));
    expect(nextShop).toMatchObject({ step: "rule", detail: "category", ruleId: "r-market" });
    expect(nextShop.create).toMatchObject({ categoryItemId: "c-groceries", bankMerchant: "Corner Market" });

    // And the same two rules serve a connector that names no merchant.
    expect(matchBankTransaction(fuel("f3", unnamed), context([], { rules }))).toMatchObject({ step: "rule", ruleId: "r-fuel" });
    expect(matchBankTransaction(shop("s3", unnamed), context([], { rules }))).toMatchObject({ step: "rule", ruleId: "r-market" });
  });

  it("\"same as Corner Market\" saves the pumps' name with the shop's target: one envelope for both, asked once", () => {
    const first = matchBankTransaction(fuel("f1"), context());
    const general = RULES.find((r) => r.id === first.suggestion!.ruleId)!;
    const same = bankRuleValues({ merchantName: first.create!.bankMerchant!, direction: "OUT", kind: "CATEGORY", payeeId: general.payeeId, categoryItemId: general.categoryItemId });
    expect(same).toMatchObject({ merchantKey: "corner market fuel", categoryItemId: "c-groceries" });
    const next = matchBankTransaction(fuel("f2"), context([], { rules: [...RULES, { id: "r-same", ...same }] }));
    expect(next).toMatchObject({ step: "rule", detail: "category", ruleId: "r-same", suggestion: null });
    expect(next.create).toMatchObject({ categoryItemId: "c-groceries", needsReview: false });
  });

  it("a rule learned for the pumps FIRST never takes the shop along", () => {
    // No rule for the merchant itself yet: only the pumps were ever assigned.
    const rules = [...RULES.filter((r) => r.id !== "r-market"), FUEL_RULE];
    expect(matchBankTransaction(fuel("f1"), context([], { rules }))).toMatchObject({ step: "rule", ruleId: "r-fuel" });
    const s = matchBankTransaction(shop("s1"), context([], { rules }));
    expect(s).toMatchObject({ step: "suggestion", detail: "close-name", ruleId: null });
    expect(s.suggestion).toMatchObject({ ruleId: "r-fuel" });
    expect(s.create).toMatchObject({ categoryItemId: null, needsReview: true });
  });

  it("an \"always ask\" rule on the merchant still asks for a line that says more, with its payee", () => {
    const megaFuel = txn("g1", { amount: 38, name: "MEGAMART", merchant_name: "Megamart", original_description: "MEGAMART FUEL0077 ANYTOWN CA", counterparties: [] });
    const d = matchBankTransaction(megaFuel, context());
    expect(d).toMatchObject({ step: "rule", detail: "ask", ruleId: "r-mega", merchant: "Megamart Fuel", suggestion: null });
    expect(d.create).toMatchObject({ payeeId: "p-mega", categoryItemId: null, needsReview: true, bankMerchant: "Megamart Fuel" });
    // A fuel hold the bank releases is deleted like any untouched import.
    const held = row("x1", { ...d.create!, cleared: false });
    expect(matchRemovedTransaction({ transaction_id: "g1" }, context([held]))).toMatchObject({ step: "gone", detail: "deleted", remove: true });
  });

  it("a refund from the pumps goes back to the pumps' envelope; with only the shop's rule it asks", () => {
    const refund = fuel("f9", { amount: -41.07 });
    expect(matchBankTransaction(refund, context([], { rules: [...RULES, FUEL_RULE] })).create).toMatchObject({ categoryItemId: "c-gas", inflowCents: 4107 });
    const asked = matchBankTransaction(refund, context());
    expect(asked).toMatchObject({ step: "suggestion", detail: "general-rule" });
    expect(asked.create).toMatchObject({ categoryItemId: null, needsReview: true });
  });

  it("a fuel purchase waiting in the inbox is taken by ITS rule once there is one — never by the shop's", () => {
    const waiting = row("x1", {
      outflowCents: 4107,
      memo: FUEL_LINE,
      cleared: false,
      bankTransactionId: "f1",
      bankDescription: FUEL_LINE,
      bankMerchant: "Corner Market Fuel",
      importedAt: NOW,
      needsReview: true,
    });
    // Reported again while only the shop has a rule: nothing is assigned.
    const still = matchBankTransaction(fuel("f1", { pending: true }), context([waiting]));
    expect(still).toMatchObject({ step: "known", detail: "unchanged", update: null, ruleId: null });
    // Posted after the user made the pumps their own rule: assigned.
    const posted = matchBankTransaction(fuel("f1-posted", { pending_transaction_id: "f1" }), context([waiting], { rules: [...RULES, FUEL_RULE] }));
    expect(posted).toMatchObject({ step: "posted", ruleId: "r-fuel" });
    expect(posted.update).toMatchObject({ categoryItemId: "c-gas", payeeId: "p-market", needsReview: false, bankTransactionId: "f1-posted" });
  });

  it("the thing bought every day still matches its own rule, with the pumps' rule beside it", () => {
    const rules = [...RULES, FUEL_RULE];
    for (const [id, day] of [["j1", "2026-12-13"], ["j2", "2026-12-14"], ["j3", "2026-12-15"]]) {
      const d = matchBankTransaction(juice(id, { date: day, pending: true }), context([], { rules }));
      expect(d).toMatchObject({ step: "rule", detail: "category", ruleId: "r-juice", merchant: "Juice Bar" });
      expect(d.create).toMatchObject({ categoryItemId: "c-fun", outflowCents: 450 });
    }
  });

  it("one answer with both: one batch, the shop assigned, the pumps waiting under their own name", () => {
    const plan = planBankSync({ added: [shop("s1", { pending: true }), fuel("f1", { pending: true })] }, context());
    expect(plan.decisions.map((d) => [d.step, d.merchant])).toEqual([
      ["rule", "Corner Market"],
      ["suggestion", "Corner Market Fuel"],
    ]);
    const rows = applyPlan([], plan, "n");
    expect(rows.map((r) => [r.bankMerchant, r.categoryItemId, r.needsReview])).toEqual([
      ["Corner Market", "c-groceries", false],
      ["Corner Market Fuel", null, true],
    ]);
  });
});

describe("person-to-person payments are untouched by the specific key", () => {
  const paydash = (id: string, line: string, amount: number, day: string) =>
    txn(id, {
      amount,
      date: day,
      name: line.split(" ON ")[0],
      merchant_name: "Paydash",
      original_description: line,
      counterparties: [{ name: "Paydash", type: "payment_app" }],
      personal_finance_category: { primary: amount > 0 ? "TRANSFER_OUT" : "TRANSFER_IN", detailed: "TRANSFER_ACCOUNT_TRANSFER" },
    });

  it("payments to one person on different days, with different reference codes, all find that person's rule", () => {
    for (const [id, line, day] of [
      ["z1", "PAYDASH TO RIVERA ALEX ON 12/01 REF # PP0ABC12XYZ", "2026-12-01"],
      ["z2", "PAYDASH TO RIVERA ALEX ON 12/14 REF # PP0QRS56TUV", "2026-12-14"],
      ["z3", "PAYDASH TO RIVERA ALEX ON 12/20 REF # ABC123456", "2026-12-20"],
    ]) {
      const d = matchBankTransaction(paydash(id, line, 60, day), context());
      expect(d).toMatchObject({ step: "rule", detail: "category", ruleId: "r-alex", merchant: "Rivera Alex" });
      expect(d.create).toMatchObject({ categoryItemId: "c-alex", bankMerchant: "Rivera Alex" });
    }
  });

  it("money FROM that person never shares the rule for money sent TO them", () => {
    // Alex has a rule for money sent TO them (r-alex, money out). Money coming
    // FROM Alex is not a refund of a purchase: it asks once, like any first
    // payment, instead of landing in the envelope the payments come out of.
    const received = matchBankTransaction(paydash("z4", "PAYDASH FROM RIVERA ALEX ON 12/15 REF # PP0JKL78MNO", -25, "2026-12-15"), context());
    expect(received).toMatchObject({ step: "inbox", detail: "no-rule", ruleId: null, merchant: "Rivera Alex", direction: "IN" });
    expect(received.create).toMatchObject({ categoryItemId: null, payeeId: null, needsReview: true, inflowCents: 2500 });
    expect(findBankRule(RULES, "rivera alex", "IN")).toBeNull();

    // The rule the user then makes for money IN from Alex is its own row.
    const inRule: BankRuleRow = { id: "r-alex-in", merchantKey: "rivera alex", direction: "IN", kind: "CATEGORY", merchantName: "Rivera Alex", payeeId: "p-alex", categoryItemId: "c-shared" };
    const rules = [...RULES, inRule];
    const next = matchBankTransaction(paydash("z5", "PAYDASH FROM RIVERA ALEX ON 12/22 REF # PP0XYZ11ABC", -25, "2026-12-22"), context([], { rules }));
    expect(next).toMatchObject({ step: "rule", detail: "category", ruleId: "r-alex-in" });
    expect(next.create).toMatchObject({ categoryItemId: "c-shared", inflowCents: 2500 });
    // … and money sent TO Alex still goes where it always went.
    const sent = matchBankTransaction(paydash("z6", "PAYDASH TO RIVERA ALEX ON 12/23 REF # PP0LMN22DEF", 60, "2026-12-23"), context([], { rules }));
    expect(sent).toMatchObject({ step: "rule", ruleId: "r-alex" });
    expect(sent.create).toMatchObject({ categoryItemId: "c-alex" });
  });

  it("a MERCHANT's refund is still assigned by itself (the fallback is switched off for people only)", () => {
    const refund = matchBankTransaction(txn("r1", { amount: -12.5 }), context());
    expect(refund).toMatchObject({ step: "rule", detail: "refund", ruleId: "r-market" });
  });
});

// ── Suggest-only: the import's first week ───────────────────────────────────

describe("suggest-only — a rule suggests and never assigns", () => {
  const suggestOnly = (transactions: LedgerRow[] = []) => context(transactions, { suggestOnly: true });

  it("a Plan item rule: the row waits as imported, with the rule as its suggestion", () => {
    const d = matchBankTransaction(txn("m1", { amount: 42.1 }), suggestOnly());
    expect(d).toMatchObject({ step: "suggestion", detail: "suggest-only", ruleId: null, announce: "new", suggestion: { ruleId: "r-market", merchantName: "Corner Market", score: 1 } });
    expect(d.create).toMatchObject({ payeeId: null, categoryItemId: null, needsReview: true, bankMerchant: "Corner Market", outflowCents: 4210 });
    // The memo is the bank's own line: the row is "exactly as imported".
    expect(d.create!.memo).toBe(d.create!.bankDescription);
  });

  it("an Income rule: no Income memo yet — the Plan does not see a paycheck until the user says so", () => {
    const paycheck = txn("p1", { amount: -700, name: "ACME PAYROLL", merchant_name: "Acme Payroll", original_description: "ACME PAYROLL DIRECT DEP", counterparties: [], personal_finance_category: { primary: "INCOME" } });
    const d = matchBankTransaction(paycheck, suggestOnly());
    expect(d).toMatchObject({ step: "suggestion", detail: "suggest-only", suggestion: { ruleId: "r-pay" } });
    expect(d.create).toMatchObject({ categoryItemId: null, memo: "ACME PAYROLL DIRECT DEP", needsReview: true, inflowCents: 70000 });
    expect(d.create!.memo).not.toBe(INCOME_MEMO);
  });

  it("a refund is held back the same way", () => {
    const d = matchBankTransaction(txn("m1", { amount: -5 }), suggestOnly());
    expect(d).toMatchObject({ step: "suggestion", detail: "suggest-only", suggestion: { ruleId: "r-market" } });
    expect(d.create).toMatchObject({ categoryItemId: null, needsReview: true });
  });

  it("an 'always ask' rule is unchanged: it asks anyway", () => {
    const d = matchBankTransaction(txn("g1", { name: "MEGAMART", merchant_name: "Megamart", original_description: "MEGAMART", counterparties: [] }), suggestOnly());
    expect(d).toMatchObject({ step: "rule", detail: "ask", ruleId: "r-mega" });
  });

  it("a waiting row reported again is NOT given to its rule", () => {
    const waiting = row("w1", {
      memo: "JUICE BAR ANYTOWN CA",
      outflowCents: 450,
      cleared: false,
      bankTransactionId: "j-pending",
      bankDescription: "JUICE BAR ANYTOWN CA",
      bankMerchant: "Juice Bar",
      importedAt: "2026-12-14T18:00:00.000Z",
      needsReview: true,
    });
    const posted = juice("j-posted", { pending_transaction_id: "j-pending", date: "2026-12-16" });
    const held = matchBankTransaction(posted, suggestOnly([waiting]));
    expect(held).toMatchObject({ step: "posted", ruleId: null });
    expect(held.update).not.toHaveProperty("categoryItemId");
    expect(held.update).not.toHaveProperty("needsReview");
    // Without the switch the same report hands the row to the rule.
    expect(matchBankTransaction(posted, context([waiting]))).toMatchObject({ ruleId: "r-juice", update: { categoryItemId: "c-fun", needsReview: false } });
  });

  it("typed-in matches and transfers work as always", () => {
    const typed = row("t1", { outflowCents: 4210, date: "2026-12-14T09:00:00.000Z", categoryItemId: "c-groceries" });
    expect(matchBankTransaction(txn("m1", { amount: 42.1 }), suggestOnly([typed]))).toMatchObject({ step: "typed", detail: "linked", rowId: "t1" });
  });

  it("a whole answer: nothing is assigned, and a dropped hold that nobody touched is still deleted", () => {
    const first = planBankSync({ added: [txn("m1", { pending: true }), juice("j1", { pending: true })] }, suggestOnly());
    const rows = applyPlan([], first, "s");
    expect(rows.every((r) => r.needsReview === true && !r.categoryItemId && !r.payeeId)).toBe(true);
    const second = planBankSync({ removed: [{ transaction_id: "j1" }] }, suggestOnly(rows));
    expect(second.decisions[0]).toMatchObject({ step: "gone", detail: "deleted" });
  });
});
