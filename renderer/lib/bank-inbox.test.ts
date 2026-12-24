// @vitest-environment node
/**
 * The inbox's logic (renderer/lib/bank-inbox.ts): which rows wait, what the
 * block shows for each, what "Assign" and the one-click suggestion write, and
 * the question the ordinary edit form asks about a row from the bank.
 *
 * ALL DATA IS MADE UP: "Alex" shops at Corner Market (whose pumps reach the
 * bank as "Corner Market Fuel"), is paid by Acme Payroll and sometimes goes to
 * Megamart, where one name covers many envelopes. Ids, lines and amounts are
 * invented.
 */
import { describe, it, expect } from "vitest";
import {
  assignSentence,
  bankEditPatch,
  deleteDroppedOperations,
  describeInboxRow,
  droppedSettledMessage,
  fromNowOnDescription,
  fromNowOnLabel,
  INCOME_CHOICE_LABEL,
  inboxCounts,
  inboxEntries,
  inboxRows,
  isWaitingRow,
  LEDGER_SOURCE_FILTERS,
  matchesSourceFilter,
  keepDroppedOperations,
  planAcceptSuggestion,
  planAssign,
  rememberFor,
  rowBadges,
  ruleQuestionAfterEdit,
  showsSourceFilters,
  sourceFilterCounts,
  type LedgerSourceFilter,
  waitingCountLabel,
  waitingLabel,
} from "./bank-inbox";
import { INCOME_MEMO, matchRemovedTransaction, planBankSync, type BankRuleRow, type LedgerRow } from "./bank-matching";
import { hasPaycheckForPeriod } from "./budget-utils";

// ── The made-up household ───────────────────────────────────────────────────

const ITEMS: Record<string, string> = { "c-groceries": "Groceries", "c-gas": "Gas", "c-dining": "Dining Out" };
/** A Plan item's name; null for one that does not exist (deleted). */
const itemName = (id: string): string | null => ITEMS[id] ?? null;

const RULES: BankRuleRow[] = [
  { id: "r-market", merchantKey: "corner market", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market", payeeId: "p-market", categoryItemId: "c-groceries" },
  { id: "r-pay", merchantKey: "acme payroll", direction: "IN", kind: "INCOME", merchantName: "Acme Payroll", payeeId: "p-acme", categoryItemId: null },
  { id: "r-mega", merchantKey: "megamart", direction: "OUT", kind: "ASK", merchantName: "Megamart", payeeId: "p-mega", categoryItemId: null },
  { id: "r-gone", merchantKey: "old gym", direction: "OUT", kind: "CATEGORY", merchantName: "Old Gym", payeeId: "p-gym", categoryItemId: null },
];

let nextId = 0;
/** An imported row as the import writes one that no rule covered: unassigned, waiting, the memo the bank's line. */
function waiting(over: Partial<LedgerRow> & { bankMerchant?: string | null; bankDescription?: string | null } = {}): LedgerRow {
  nextId += 1;
  const line = over.bankDescription === undefined ? "BRIGHT PHARMACY #114" : over.bankDescription;
  return {
    id: `t-${nextId}`,
    accountId: "a-check",
    date: "2026-12-15T20:10:00.000Z",
    payeeId: null,
    categoryItemId: null,
    memo: line,
    inflowCents: 0,
    outflowCents: 1249,
    isAdjustment: false,
    cleared: true,
    bankTransactionId: `bank-${nextId}`,
    bankDescription: line,
    bankMerchant: "Bright Pharmacy",
    importedAt: "2026-12-15T20:10:00.000Z",
    needsReview: true,
    ...over,
  };
}

/** The fuel purchase at the chain whose shop has a rule. */
const fuelRow = (over: Partial<LedgerRow> = {}) =>
  waiting({ bankMerchant: "Corner Market Fuel", bankDescription: "CORNER MARKET FUEL2409", memo: "CORNER MARKET FUEL2409", outflowCents: 4180, ...over });

/** The one write of a plan that touches `resource` (fails the test when there are several). */
function only(operations: readonly any[], resource: string) {
  const found = operations.filter((o) => o.resource === resource);
  expect(found).toHaveLength(1);
  return found[0];
}

// ── Which rows wait ─────────────────────────────────────────────────────────

describe("which rows wait", () => {
  it("a row waits only when needsReview is true — null (an older export) and false are not waiting", () => {
    expect(isWaitingRow({ needsReview: true })).toBe(true);
    expect(isWaitingRow({ needsReview: false })).toBe(false);
    expect(isWaitingRow({ needsReview: null })).toBe(false);
    expect(isWaitingRow({})).toBe(false);
  });

  it("lists an account's waiting rows, newest first", () => {
    const older = waiting({ date: "2026-12-13T09:00:00.000Z" });
    const newer = waiting({ date: "2026-12-15T09:00:00.000Z" });
    const elsewhere = waiting({ accountId: "a-save" });
    const assigned = waiting({ needsReview: false, categoryItemId: "c-groceries" });
    expect(inboxRows([older, assigned, elsewhere, newer], "a-check").map((r) => r.id)).toEqual([newer.id, older.id]);
    // Without an account: every waiting row.
    expect(inboxRows([older, assigned, elsewhere, newer])).toHaveLength(3);
  });

  it("counts the waiting rows per account, and leaves an account with none out", () => {
    const counts = inboxCounts([waiting(), waiting(), waiting({ accountId: "a-save" }), waiting({ accountId: "a-cash", needsReview: false })]);
    expect(counts.get("a-check")).toBe(2);
    expect(counts.get("a-save")).toBe(1);
    expect(counts.has("a-cash")).toBe(false);
  });

  it("words the count for one and for several", () => {
    expect(waitingCountLabel(1)).toBe("1 transaction needs a category");
    expect(waitingCountLabel(3)).toBe("3 transactions need a category");
  });
});

// ── Badges ──────────────────────────────────────────────────────────────────

describe("the Bank and Pending badges", () => {
  it("a row the import created is a Bank row; posted = not pending", () => {
    expect(rowBadges(waiting())).toEqual({ bank: true, pending: false });
  });

  it("a row the bank has not posted yet is also Pending", () => {
    expect(rowBadges(waiting({ cleared: false }))).toEqual({ bank: true, pending: true });
  });

  it("a row the user typed that the import linked to the bank is a Bank row too", () => {
    expect(rowBadges(waiting({ importedAt: null, needsReview: false }))).toEqual({ bank: true, pending: false });
  });

  it("a row typed by hand has neither", () => {
    expect(rowBadges(waiting({ importedAt: null, bankTransactionId: null, needsReview: false }))).toEqual({ bank: false, pending: false });
  });

  it("an uncleared row with no bank id is not Pending (only the import's rows are)", () => {
    expect(rowBadges(waiting({ importedAt: null, bankTransactionId: null, cleared: false })).pending).toBe(false);
  });
});

// ── The ledger's quick filters ──────────────────────────────────────────────

describe("the ledger's quick filters (All · Bank · Pending · Not from bank)", () => {
  /** A row typed by hand that the bank has nothing to do with. */
  const typed = (over: Partial<LedgerRow> = {}) =>
    waiting({ importedAt: null, bankTransactionId: null, bankDescription: null, bankMerchant: null, memo: "lunch", needsReview: false, ...over });

  // One of every kind of row a ledger can hold.
  const posted = waiting({ needsReview: false, categoryItemId: "c-groceries" }); // imported, posted, assigned
  const pending = waiting({ cleared: false }); // imported, not posted yet, still waiting
  const linked = waiting({ importedAt: null, needsReview: false }); // typed, then recognised by the import
  const linkedPending = waiting({ importedAt: null, needsReview: false, cleared: false }); // typed, linked to a pending purchase
  const dropped = waiting({ bankTransactionId: null, memo: "deposit for the trip" }); // the bank took it back; it waits
  const byHand = typed();
  const byHandUncleared = typed({ cleared: false }); // uncleared, but not the bank's doing
  const all = [posted, pending, linked, linkedPending, dropped, byHand, byHandUncleared];

  const ids = (filter: LedgerSourceFilter) => all.filter((row) => matchesSourceFilter(row, filter)).map((row) => row.id);

  it("draws four chips in a fixed order", () => {
    expect(LEDGER_SOURCE_FILTERS.map((f) => [f.id, f.label])).toEqual([
      ["all", "All"],
      ["bank", "Bank"],
      ["pending", "Pending"],
      ["manual", "Not from bank"],
    ]);
  });

  it("All keeps every row", () => {
    expect(ids("all")).toEqual(all.map((row) => row.id));
  });

  it("Bank is every row the import created or linked — a typed row it recognised and a row the bank dropped included", () => {
    expect(ids("bank")).toEqual([posted.id, pending.id, linked.id, linkedPending.id, dropped.id]);
  });

  it("Pending is only what the bank has not posted yet — an uncleared row typed by hand is not pending", () => {
    expect(ids("pending")).toEqual([pending.id, linkedPending.id]);
  });

  it("Not from bank is what the bank never reported", () => {
    expect(ids("manual")).toEqual([byHand.id, byHandUncleared.id]);
  });

  it("a chip shows exactly the rows that carry its badge", () => {
    for (const row of all) {
      const badges = rowBadges(row);
      expect(matchesSourceFilter(row, "bank")).toBe(badges.bank);
      expect(matchesSourceFilter(row, "pending")).toBe(badges.pending);
      expect(matchesSourceFilter(row, "manual")).toBe(!badges.bank);
    }
  });

  it("counts what each chip would show; Bank and Not from bank add up to All, Pending is part of Bank", () => {
    const counts = sourceFilterCounts(all);
    expect(counts).toEqual({ all: 7, bank: 5, pending: 2, manual: 2 });
    expect(counts.bank + counts.manual).toBe(counts.all);
    for (const { id } of LEDGER_SOURCE_FILTERS) expect(counts[id]).toBe(ids(id).length);
  });

  it("counts nothing in an empty ledger", () => {
    expect(sourceFilterCounts([])).toEqual({ all: 0, bank: 0, pending: 0, manual: 0 });
  });

  it("the chips are drawn for an account a bank feeds, even before its first row arrives", () => {
    expect(showsSourceFilters({ bankAccountId: "bank-acct-1" }, [])).toBe(true);
    expect(showsSourceFilters({ bankAccountId: "bank-acct-1" }, [byHand])).toBe(true);
  });

  it("… and for an account no bank feeds any more that still holds a row from the bank", () => {
    expect(showsSourceFilters({ bankAccountId: null }, [byHand, linked])).toBe(true);
    expect(showsSourceFilters({}, [dropped])).toBe(true);
  });

  it("an account the bank has nothing to do with gets no chips", () => {
    expect(showsSourceFilters({ bankAccountId: null }, [byHand, byHandUncleared])).toBe(false);
    expect(showsSourceFilters({ bankAccountId: "" }, [])).toBe(false);
    // The account has not loaded yet.
    expect(showsSourceFilters(null, [byHand])).toBe(false);
    expect(showsSourceFilters(undefined, [])).toBe(false);
  });
});

// ── What the block shows ────────────────────────────────────────────────────

describe("one row of the inbox", () => {
  it("shows the import's name, the bank's own line underneath, the day and the amount", () => {
    const entry = describeInboxRow(waiting(), RULES, itemName);
    expect(entry).toMatchObject({
      name: "Bright Pharmacy",
      bankLine: "BRIGHT PHARMACY #114",
      day: "2026-12-15",
      direction: "OUT",
      amountCents: 1249,
      pending: false,
      kind: "category",
      merchantKey: "bright pharmacy",
      rule: null,
      ruleState: "none",
      suggestion: null,
    });
  });

  it("falls back to the bank's line when the import found no name — and then shows no second line, and cannot teach a rule", () => {
    const entry = describeInboxRow(waiting({ bankMerchant: null, bankDescription: "CHECK 1042" }), RULES, itemName);
    expect(entry.name).toBe("CHECK 1042");
    expect(entry.bankLine).toBeNull();
    expect(entry.merchantKey).toBeNull();
  });

  it("marks a pending row", () => {
    expect(describeInboxRow(waiting({ cleared: false }), RULES, itemName).pending).toBe(true);
  });

  it("the fuel line of a chain whose shop has a rule: the shop's rule is the one-click suggestion", () => {
    const entry = describeInboxRow(fuelRow(), RULES, itemName);
    expect(entry.name).toBe("Corner Market Fuel");
    expect(entry.merchantKey).toBe("corner market fuel");
    expect(entry.rule).toBeNull();
    expect(entry.suggestion).toMatchObject({
      match: "close",
      label: "Same as Corner Market → Groceries",
      answer: { kind: "CATEGORY", categoryItemId: "c-groceries" },
      payeeId: "p-market",
    });
    expect(entry.suggestion!.rule.id).toBe("r-market");
  });

  it("another spelling of a merchant with a rule is suggested the same way", () => {
    const entry = describeInboxRow(waiting({ bankMerchant: "Corner Mkt", bankDescription: "CORNER MKT 22" }), RULES, itemName);
    expect(entry.suggestion?.label).toBe("Same as Corner Market → Groceries");
  });

  it("money in from a name close to the paycheck's is suggested as Income", () => {
    const entry = describeInboxRow(waiting({ bankMerchant: "Acme Payroll Inc", bankDescription: "ACME PAYROLL INC DIRECT DEP", inflowCents: 70000, outflowCents: 0 }), RULES, itemName);
    expect(entry.suggestion).toMatchObject({ label: "Same as Acme Payroll → Income", answer: { kind: "INCOME" } });
  });

  it("a suggestion is never taken from the other direction", () => {
    // Money coming IN from something close to Corner Market: its rule is for money going out.
    const entry = describeInboxRow(fuelRow({ inflowCents: 4180, outflowCents: 0 }), RULES, itemName);
    expect(entry.suggestion).toBeNull();
  });

  it("a close rule that cannot assign (always ask, or its Plan item is gone) is not offered as an answer", () => {
    expect(describeInboxRow(waiting({ bankMerchant: "Megamart Garden", bankDescription: "MEGAMART GARDEN 7" }), RULES, itemName).suggestion).toBeNull();
    expect(describeInboxRow(waiting({ bankMerchant: "Old Gym Club", bankDescription: "OLD GYM CLUB" }), RULES, itemName).suggestion).toBeNull();
  });

  it("a row an 'always ask' rule sent here says so, and offers no one-click answer", () => {
    const entry = describeInboxRow(waiting({ bankMerchant: "Megamart", bankDescription: "MEGAMART 0042", payeeId: "p-mega" }), RULES, itemName);
    expect(entry.ruleState).toBe("ask");
    expect(entry.rule?.id).toBe("r-mega");
    expect(entry.suggestion).toBeNull();
  });

  it("a row whose rule lost its Plan item is 'broken', with no answer to offer", () => {
    const entry = describeInboxRow(waiting({ bankMerchant: "Old Gym", bankDescription: "OLD GYM 12" }), RULES, itemName);
    expect(entry.ruleState).toBe("broken");
    expect(entry.suggestion).toBeNull();
  });

  it("a rule made for exactly this name after the row arrived is offered as it is", () => {
    // The user had edited the memo, so the row was not given the new rule by itself.
    const row = waiting({ bankMerchant: "Corner Market", bankDescription: "CORNER MARKET #2409", memo: "for the party" });
    const entry = describeInboxRow(row, RULES, itemName);
    expect(entry.ruleState).toBe("assigns");
    expect(entry.suggestion).toMatchObject({ match: "exact", label: "Corner Market → Groceries" });
  });

  it("a row the bank dropped reads as such and is offered nothing to assign", () => {
    // Made the way the import makes it: a pending hold the user wrote a memo on, then the bank took it away.
    const hold = waiting({ bankMerchant: "Corner Market Fuel", bankDescription: "CORNER MARKET FUEL2409", memo: "hold for the road trip", cleared: false });
    const decision = matchRemovedTransaction({ transaction_id: hold.bankTransactionId! }, { accounts: [], transactions: [hold], rules: RULES, now: "2026-12-16T08:00:00.000Z" });
    expect(decision.detail).toBe("flagged");
    const dropped = { ...hold, ...decision.update } as LedgerRow;

    const entry = describeInboxRow(dropped, RULES, itemName);
    expect(entry.kind).toBe("dropped");
    expect(entry.suggestion).toBeNull();
    // It is no longer linked, so it is not "pending" any more either.
    expect(entry.pending).toBe(false);
  });

  it("describes every waiting row of an account in the block's order", () => {
    const a = waiting({ date: "2026-12-14T10:00:00.000Z" });
    const b = fuelRow({ date: "2026-12-15T10:00:00.000Z" });
    const entries = inboxEntries([a, b, waiting({ accountId: "a-save" })], RULES, itemName, "a-check");
    expect(entries.map((e) => e.name)).toEqual(["Corner Market Fuel", "Bright Pharmacy"]);
  });
});

// ── Assigning ───────────────────────────────────────────────────────────────

describe("Assign", () => {
  it("'from now on' (the default) writes the row and the new rule in one batch, and says what was learned", () => {
    const row = waiting();
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: "p-new", remember: "rule" }, rules: RULES, transactions: [row], itemName });
    expect(plan.operations).toEqual([
      { op: "update", resource: "AccountTransaction", id: row.id, values: { payeeId: "p-new", categoryItemId: "c-dining", needsReview: false } },
      {
        op: "create",
        resource: "BankRule",
        values: { merchantKey: "bright pharmacy", direction: "OUT", kind: "CATEGORY", merchantName: "Bright Pharmacy", payeeId: "p-new", categoryItemId: "c-dining" },
      },
    ]);
    expect(plan.message).toBe("From now on: Bright Pharmacy → Dining Out");
    expect(plan.learned).toBe(true);
  });

  it("'just this once' writes only the row", () => {
    const row = waiting();
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: null, remember: "once" }, rules: RULES, transactions: [row], itemName });
    expect(plan.operations).toEqual([{ op: "update", resource: "AccountTransaction", id: row.id, values: { payeeId: null, categoryItemId: "c-dining", needsReview: false } }]);
    expect(plan.message).toBe("Assigned to Dining Out, just this once");
    expect(plan.learned).toBe(false);
  });

  it("the row's memo — the bank's own line — is left alone by a Plan item", () => {
    const row = waiting();
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: null, remember: "once" }, rules: RULES, transactions: [row], itemName });
    expect(only(plan.operations, "AccountTransaction").values).not.toHaveProperty("memo");
  });

  it("the fuel row with ANOTHER Plan item stores a rule under the fuel's own name — the shop's rule is untouched", () => {
    const row = fuelRow();
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-gas" }, payeeId: "p-market", remember: "rule" }, rules: RULES, transactions: [row], itemName });
    const rule = only(plan.operations, "BankRule");
    expect(rule.op).toBe("create");
    expect(rule.values).toMatchObject({ merchantKey: "corner market fuel", merchantName: "Corner Market Fuel", direction: "OUT", kind: "CATEGORY", categoryItemId: "c-gas" });
    expect(plan.message).toBe("From now on: Corner Market Fuel → Gas");
  });

  it("the one-click 'Same as Corner Market' stores a SECOND rule under the fuel's name with the shop's target, so it is asked once", () => {
    const row = fuelRow();
    const { suggestion } = describeInboxRow(row, RULES, itemName);
    const plan = planAcceptSuggestion({ row, suggestion: suggestion!, rules: RULES, transactions: [row], itemName });
    expect(only(plan.operations, "AccountTransaction").values).toEqual({ payeeId: "p-market", categoryItemId: "c-groceries", needsReview: false });
    const rule = only(plan.operations, "BankRule");
    expect(rule.op).toBe("create");
    expect(rule.values).toEqual({ merchantKey: "corner market fuel", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market Fuel", payeeId: "p-market", categoryItemId: "c-groceries" });
    expect(plan.message).toBe("From now on: Corner Market Fuel → Groceries");
  });

  it("with the rules the answer leaves behind, the import assigns the next fuel purchase by itself", () => {
    // The rule the suggestion stored, as the database would hold it.
    const row = fuelRow();
    const { suggestion } = describeInboxRow(row, RULES, itemName);
    const created = only(planAcceptSuggestion({ row, suggestion: suggestion!, rules: RULES, transactions: [row], itemName }).operations, "BankRule").values;
    const rules = [...RULES, { id: "r-fuel", ...created } as BankRuleRow];

    const next = planBankSync(
      { added: [{ transaction_id: "bank-next", account_id: "bank-check", amount: 39.5, date: "2026-12-18", merchant_name: "Corner Market", original_description: "CORNER MARKET FUEL2409" }] },
      { accounts: [{ id: "a-check", name: "Everyday", bankAccountId: "bank-check" }], transactions: [], rules, now: "2026-12-18T20:00:00.000Z" },
    );
    expect(next.decisions[0]).toMatchObject({ step: "rule", detail: "category", ruleId: "r-fuel" });
    expect(next.operations[0].values).toMatchObject({ categoryItemId: "c-groceries", needsReview: false });
  });

  it("a new rule also answers the other rows of that name that still wait untouched — in any account, in the same batch", () => {
    const row = waiting();
    const twin = waiting({ outflowCents: 815 });
    const inSavings = waiting({ accountId: "a-save" });
    const edited = waiting({ memo: "vitamins for mum" }); // the user wrote on it: theirs
    const otherShop = fuelRow();
    const moneyBack = waiting({ inflowCents: 500, outflowCents: 0 }); // the other direction: another rule
    const plan = planAssign({
      row,
      choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: "p-new", remember: "rule" },
      rules: RULES,
      transactions: [row, twin, inSavings, edited, otherShop, moneyBack],
      itemName,
    });
    const updated = plan.operations.filter((o) => o.resource === "AccountTransaction").map((o: any) => o.id);
    expect(updated).toEqual([row.id, twin.id, inSavings.id]);
    expect(plan.alsoAssigned).toBe(2);
    expect(plan.message).toBe("From now on: Bright Pharmacy → Dining Out · 2 more waiting transactions assigned");
  });

  it("'just this once' and 'always ask' leave the other waiting rows alone", () => {
    const row = waiting();
    const twin = waiting();
    for (const remember of ["once", "ask"] as const) {
      const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: null, remember }, rules: RULES, transactions: [row, twin], itemName });
      expect(plan.operations.filter((o) => o.resource === "AccountTransaction")).toHaveLength(1);
      expect(plan.alsoAssigned).toBe(0);
    }
  });

  it("'always ask' assigns this row and stores that the name is never assigned by itself", () => {
    const row = waiting();
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: "p-new", remember: "ask" }, rules: RULES, transactions: [row], itemName });
    expect(only(plan.operations, "AccountTransaction").values).toMatchObject({ categoryItemId: "c-dining", needsReview: false });
    expect(only(plan.operations, "BankRule").values).toMatchObject({ kind: "ASK", merchantKey: "bright pharmacy", categoryItemId: null, payeeId: "p-new" });
    expect(plan.message).toBe("Assigned to Dining Out. Bright Pharmacy will always ask.");
  });

  it("a row an 'always ask' rule sent here, assigned just this once, changes no rule", () => {
    const row = waiting({ bankMerchant: "Megamart", bankDescription: "MEGAMART 0042", payeeId: "p-mega" });
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-groceries" }, payeeId: "p-mega", remember: "once" }, rules: RULES, transactions: [row], itemName });
    expect(plan.operations.some((o) => o.resource === "BankRule")).toBe(false);
  });

  it("'from now on' on a name that already has a rule CHANGES that rule (the pair is unique) — never a second create", () => {
    const row = waiting({ bankMerchant: "Megamart", bankDescription: "MEGAMART 0042", payeeId: "p-mega" });
    const stillWaiting = waiting({ bankMerchant: "Megamart", bankDescription: "MEGAMART 0042", memo: "MEGAMART 0042", payeeId: "p-mega" });
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-groceries" }, payeeId: "p-mega", remember: "rule" }, rules: RULES, transactions: [row, stillWaiting], itemName });
    expect(only(plan.operations, "BankRule")).toEqual({ op: "update", resource: "BankRule", id: "r-mega", values: { kind: "CATEGORY", payeeId: "p-mega", categoryItemId: "c-groceries" } });
    // The other Megamart row carries the payee the 'always ask' rule gave it: still as imported, so it follows.
    expect(plan.alsoAssigned).toBe(1);
  });

  it("a rule whose Plan item was deleted gets its new one", () => {
    const row = waiting({ bankMerchant: "Old Gym", bankDescription: "OLD GYM 12", payeeId: "p-gym" });
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: "p-gym", remember: "rule" }, rules: RULES, transactions: [row], itemName });
    expect(only(plan.operations, "BankRule")).toMatchObject({ op: "update", id: "r-gone", values: { kind: "CATEGORY", categoryItemId: "c-dining" } });
  });

  it("accepting a rule that already says exactly this writes the row and no rule", () => {
    const row = waiting({ bankMerchant: "Corner Market", bankDescription: "CORNER MARKET #2409", memo: "for the party" });
    const { suggestion } = describeInboxRow(row, RULES, itemName);
    const plan = planAcceptSuggestion({ row, suggestion: suggestion!, rules: RULES, transactions: [row], itemName });
    expect(plan.operations).toEqual([{ op: "update", resource: "AccountTransaction", id: row.id, values: { payeeId: "p-market", categoryItemId: "c-groceries", needsReview: false } }]);
    expect(plan.learned).toBe(false);
  });

  it("Income: no Plan item, the memo the Plan reads as a paycheck, and an Income rule for money coming in", () => {
    const row = waiting({ bankMerchant: "Side Gig Co", bankDescription: "SIDE GIG CO DIRECT DEP", inflowCents: 12000, outflowCents: 0 });
    const plan = planAssign({ row, choice: { answer: { kind: "INCOME" }, payeeId: "p-gig", remember: "rule" }, rules: RULES, transactions: [row], itemName });
    const values = only(plan.operations, "AccountTransaction").values;
    expect(values).toEqual({ payeeId: "p-gig", categoryItemId: null, memo: INCOME_MEMO, needsReview: false });
    expect(only(plan.operations, "BankRule").values).toMatchObject({ kind: "INCOME", direction: "IN", merchantKey: "side gig co", categoryItemId: null });
    expect(plan.message).toBe("From now on: Side Gig Co → Income");

    // The row as it is afterwards is what the Plan page takes for "the paycheck has arrived".
    const after = { ...row, ...values, date: "2026-12-16T12:00:00.000Z" };
    expect(hasPaycheckForPeriod({ transactions: [after], periodStartISO: "2026-12-16", todayISO: "2026-12-16" })).toBe(true);
  });

  it("money coming in can also go back into an envelope (a refund) — with its own rule for that direction", () => {
    const row = waiting({ inflowCents: 1249, outflowCents: 0 });
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: null, remember: "rule" }, rules: RULES, transactions: [row], itemName });
    expect(only(plan.operations, "BankRule").values).toMatchObject({ direction: "IN", kind: "CATEGORY", categoryItemId: "c-dining" });
  });

  it("refuses Income for money going out, and a Plan item that is not given", () => {
    const row = waiting();
    expect(() => planAssign({ row, choice: { answer: { kind: "INCOME" }, payeeId: null, remember: "rule" }, rules: RULES, transactions: [row], itemName })).toThrow(/money coming in/i);
    expect(() => planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "" }, payeeId: null, remember: "rule" }, rules: RULES, transactions: [row], itemName })).toThrow(/Plan item/);
  });

  it("a row with no name from the bank is assigned, and teaches nothing whatever was asked for", () => {
    const row = waiting({ bankMerchant: null, bankDescription: "CHECK 1042", memo: "CHECK 1042" });
    const plan = planAssign({ row, choice: { answer: { kind: "CATEGORY", categoryItemId: "c-dining" }, payeeId: null, remember: "rule" }, rules: RULES, transactions: [row], itemName });
    expect(plan.operations).toHaveLength(1);
    expect(plan.learned).toBe(false);
    expect(plan.message).toBe("Assigned to Dining Out");
  });
});

// ── A row the bank dropped ──────────────────────────────────────────────────

describe("a row the bank dropped", () => {
  it("'keep' takes it out of the inbox and makes it an ordinary cleared row; 'delete' removes the row", () => {
    // The import left it "not posted yet"; with no bank id nothing else would ever clear it.
    expect(keepDroppedOperations({ id: "t-x" })).toEqual([{ op: "update", resource: "AccountTransaction", id: "t-x", values: { needsReview: false, cleared: true } }]);
    expect(deleteDroppedOperations({ id: "t-x" })).toEqual([{ op: "delete", resource: "AccountTransaction", id: "t-x" }]);
  });
});

// ── The ordinary edit form on a row from the bank ───────────────────────────

describe("what the edit form writes on a row from the bank", () => {
  /** What the untouched form of a waiting row would save. */
  const opened = { payeeId: null, categoryItemId: null, memo: "BRIGHT PHARMACY #114", outflowCents: 1249, inflowCents: 0, cleared: true };
  const patch = (row: any, changed: Record<string, unknown>) => bankEditPatch(row, opened, { ...opened, ...changed });

  it("only what was changed: a posting that arrived meanwhile keeps its amount and its state", () => {
    const row = waiting({ cleared: false, needsReview: false });
    expect(patch(row, { categoryItemId: "c-dining" })).toEqual({ categoryItemId: "c-dining" });
    expect(patch(row, { outflowCents: 1300 })).toEqual({ outflowCents: 1300 });
    expect(patch(row, {})).toEqual({});
  });

  it("a row the bank dropped is cleared by an edit, because no import will ever do it", () => {
    const dropped = waiting({ cleared: false, bankTransactionId: null });
    expect(patch(dropped, { memo: "kept" })).toEqual({ memo: "kept", cleared: true });
  });

  it("a waiting row that was given a Plan item, made a transfer or labelled Income leaves the inbox", () => {
    expect(patch(waiting(), { categoryItemId: "c-dining" })).toMatchObject({ needsReview: false });
    expect(patch(waiting(), { memo: "Transfer to Rainy Day" })).toMatchObject({ needsReview: false });
    expect(patch(waiting(), { memo: "Transfer from Everyday: rent" })).toMatchObject({ needsReview: false });
    expect(patch(waiting({ inflowCents: 100, outflowCents: 0 }), { memo: " Income " })).toMatchObject({ needsReview: false });
  });

  it("a waiting row saved with nothing decided keeps waiting", () => {
    expect(patch(waiting(), { memo: "what was this?" })).toEqual({ memo: "what was this?" });
  });
});

describe("'Use this from now on?' after the edit form changed a Plan item", () => {
  /** A Corner Market purchase the rule assigned to Groceries. */
  const assigned = () => waiting({ bankMerchant: "Corner Market", bankDescription: "CORNER MARKET #2409", memo: "CORNER MARKET #2409", payeeId: "p-market", categoryItemId: "c-groceries", needsReview: false });

  it("asks when the user gives a rule-assigned row another Plan item, and 'yes' changes the rule", () => {
    const q = ruleQuestionAfterEdit({ before: assigned(), saved: { categoryItemId: "c-dining", payeeId: "p-market" }, rules: RULES, itemName });
    expect(q).toMatchObject({
      action: "update",
      merchantName: "Corner Market",
      body: "A payment to Corner Market goes to Groceries by rule. Send it to Dining Out from now on?",
      message: "From now on: Corner Market → Dining Out",
    });
    expect(q!.operations).toEqual([{ op: "update", resource: "BankRule", id: "r-market", values: { kind: "CATEGORY", categoryItemId: "c-dining", payeeId: "p-market" } }]);
  });

  it("keeps the rule's payee when the row was saved without one", () => {
    const q = ruleQuestionAfterEdit({ before: assigned(), saved: { categoryItemId: "c-dining", payeeId: null }, rules: RULES, itemName });
    expect((q!.operations[0] as any).values.payeeId).toBe("p-market");
  });

  it("does not ask when the Plan item was not changed, was taken away, or is what the rule says already", () => {
    expect(ruleQuestionAfterEdit({ before: assigned(), saved: { categoryItemId: "c-groceries" }, rules: RULES, itemName })).toBeNull();
    expect(ruleQuestionAfterEdit({ before: assigned(), saved: { categoryItemId: null }, rules: RULES, itemName })).toBeNull();
    // Assigned "just this once" to Dining Out earlier, now put back to what the rule says.
    expect(ruleQuestionAfterEdit({ before: { ...assigned(), categoryItemId: "c-dining" }, saved: { categoryItemId: "c-groceries" }, rules: RULES, itemName })).toBeNull();
  });

  it("does not ask for a name that always asks", () => {
    const row = waiting({ bankMerchant: "Megamart", bankDescription: "MEGAMART 0042", categoryItemId: "c-groceries", needsReview: false });
    expect(ruleQuestionAfterEdit({ before: row, saved: { categoryItemId: "c-dining" }, rules: RULES, itemName })).toBeNull();
  });

  it("does not ask for a row with no name from the bank", () => {
    const typed = waiting({ importedAt: null, bankTransactionId: null, bankMerchant: null, bankDescription: null, needsReview: false });
    expect(ruleQuestionAfterEdit({ before: typed, saved: { categoryItemId: "c-dining" }, rules: RULES, itemName })).toBeNull();
  });

  it("with no rule yet, offers to make one from the row's own name", () => {
    const q = ruleQuestionAfterEdit({ before: fuelRow(), saved: { categoryItemId: "c-gas", payeeId: "p-market" }, rules: RULES, itemName });
    expect(q).toMatchObject({ action: "create", body: "Send all payments to Corner Market Fuel to Gas from now on? Without a rule the next one waits for you again." });
    expect(q!.operations).toEqual([
      { op: "create", resource: "BankRule", values: { merchantKey: "corner market fuel", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market Fuel", payeeId: "p-market", categoryItemId: "c-gas" } },
    ]);
  });

  it("a rule whose Plan item was deleted is described as such, and gets the new one", () => {
    const row = waiting({ bankMerchant: "Old Gym", bankDescription: "OLD GYM 12", needsReview: true });
    const q = ruleQuestionAfterEdit({ before: row, saved: { categoryItemId: "c-dining" }, rules: RULES, itemName });
    expect(q!.body).toBe("A payment to Old Gym waits for you (its Plan item was deleted) by rule. Send it to Dining Out from now on?");
    expect(q!.operations[0]).toMatchObject({ op: "update", id: "r-gone" });
  });

  it("money coming in is worded as such, and a paycheck given an envelope would replace its Income rule only on 'yes'", () => {
    const paycheck = waiting({ bankMerchant: "Acme Payroll", bankDescription: "ACME PAYROLL DIRECT DEP", memo: INCOME_MEMO, inflowCents: 70000, outflowCents: 0, needsReview: false });
    const q = ruleQuestionAfterEdit({ before: paycheck, saved: { categoryItemId: "c-dining" }, rules: RULES, itemName });
    expect(q!.body).toBe("Money from Acme Payroll counts as Income by rule. Send it to Dining Out from now on?");
  });
});

// ── The words both apps show ────────────────────────────────────────────────

describe("the words of the Assign form (the desktop's dialog and the phone's screen read the same)", () => {
  it("the switch and the checkbox together decide what is remembered — a row without a name teaches nothing", () => {
    const named = { merchantKey: "bright pharmacy" };
    expect(rememberFor(named, true, false)).toBe("rule");
    // With the switch on, the checkbox under it does not count (it is not even shown).
    expect(rememberFor(named, true, true)).toBe("rule");
    expect(rememberFor(named, false, true)).toBe("ask");
    expect(rememberFor(named, false, false)).toBe("once");
    for (const [fromNowOn, alwaysAsk] of [[true, false], [false, true], [true, true]] as const) expect(rememberFor({ merchantKey: null }, fromNowOn, alwaysAsk)).toBe("once");
  });

  it("the card's sentence says what the choice will do", () => {
    const say = (over: Partial<Parameters<typeof assignSentence>[0]>) => assignSentence({ name: "Bright Pharmacy", moneyIn: false, remember: "rule", target: "Health", income: false, ...over });
    expect(say({})).toBe("Every payment to Bright Pharmacy goes to Health by itself. You are not asked again.");
    expect(say({ moneyIn: true, name: "Side Gig Co", target: "Savings goal" })).toBe("Money from Side Gig Co goes to Savings goal by itself. You are not asked again.");
    expect(say({ moneyIn: true, name: "Acme Payroll", target: "Income", income: true })).toBe("Money from Acme Payroll counts as a paycheck by itself: no Plan item, and the Plan sees that payday has come.");
    // Nothing picked yet: that comes first.
    expect(say({ target: null })).toBe("Pick a Plan item above.");
    // The two other choices read the same whether or not something is picked.
    for (const target of ["Health", null]) {
      expect(say({ remember: "once", target })).toBe("Only this one. The next time Bright Pharmacy shows up, it waits here again.");
      expect(say({ remember: "ask", target })).toBe("Bright Pharmacy is never assigned by itself. It waits here for you every time.");
    }
  });

  it("the switch's name and the line under the heading", () => {
    expect(fromNowOnLabel("Corner Market Fuel", "Gas")).toBe("From now on: Corner Market Fuel → Gas");
    expect(fromNowOnLabel("Corner Market Fuel", null)).toBe("From now on: Corner Market Fuel → …");
    expect(fromNowOnDescription("Corner Market Fuel", "Gas")).toBe("Corner Market Fuel → Gas");
    expect(fromNowOnDescription("Corner Market Fuel", null)).toBe("Teach the app what Corner Market Fuel is, so you are asked only once.");
    expect(INCOME_CHOICE_LABEL).toBe("Income (a paycheck)");
  });

  it("what a waiting row says where its category would stand, and what Keep / Delete report", () => {
    expect(waitingLabel(waiting())).toBe("Needs a category");
    // The bank dropped it after the user had edited it: no bank id any more.
    expect(waitingLabel(waiting({ bankTransactionId: null, memo: "deposit for the trip" }))).toBe("Dropped by your bank");
    expect(droppedSettledMessage("Night Owl Hotel", true)).toBe("Night Owl Hotel was kept.");
    expect(droppedSettledMessage("Night Owl Hotel", false)).toBe("Night Owl Hotel was deleted.");
  });
});
