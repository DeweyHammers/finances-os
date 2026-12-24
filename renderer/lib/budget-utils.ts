/**
 * budget-utils — YNAB-style budget math + auto-assign resolvers.
 *
 * Pure functions consumed by BudgetPage, AssignMoneyPopover, and any Overview
 * widget that needs "how much should this category get this pay-week?".
 * All money is in integer cents. Bill.amount / Personal.amount live in the
 * DB as Decimal dollars — the resolvers cast via `Number(...)` and
 * `Math.round(x * 100)` to convert.
 *
 * Two auto-assign flavors:
 *  - `resolveAutoAssignAmount` — month-level (matches item's withdrawalCycle
 *    to a Q1..Q4 quarter).
 *  - `resolveAutoAssignAmountForPeriod` — pay-period-aware (uses the actual
 *    pay-week the bill/personal lands in, honoring BillSplit rows for
 *    cumulative funding). See CLAUDE.md "Auto-assign amounts" for the
 *    precise semantics per source type.
 */
export interface BudgetTransaction {
  date: string | Date;
  categoryItemId: string | null;
  inflowCents: number;
  outflowCents: number;
}

export interface CategoryItem {
  id: string;
  sourceType: "BILL" | "PERSONAL_NAME" | "CUSTOM";
  sourceBillId?: string | null;
  sourcePersonalName?: string | null;
  customAmountCents?: number | null;
  customCycle?: string | null;
}

export interface BillRecord {
  id: string;
  amount: number;
  withdrawalCycle: string;
}

export interface PersonalRecord {
  name: string;
  amount: number;
  withdrawalCycle: string;
}

export interface BillRecordWithDueDate {
  id: string;
  amount: number;
  dueDate: number;
}

export interface PersonalRecordExtended {
  name: string;
  amount: number;
  dueDate?: number;
  weekOfMonth?: number | null;
  repeatWeekly?: boolean;
  splitAcrossWeeks?: boolean;
}

// ── Month key helpers ──
// All month math uses UTC components so a user in PST doesn't shift a
// midnight-UTC date back into the previous month locally.

/** "YYYY-MM" key used for grouping monthly rows (BudgetMonth, BillSplit). */
export const monthKey = (date: string | Date): string => {
  const d = typeof date === "string" ? new Date(date) : date;
  const y = d.getUTCFullYear();
  const m = (d.getUTCMonth() + 1).toString().padStart(2, "0");
  return `${y}-${m}`;
};

/** First-of-previous-month at UTC midnight. Used by carryover computation. */
export const prevMonth = (monthIso: string | Date): Date => {
  const d = typeof monthIso === "string" ? new Date(monthIso) : monthIso;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
};

/** First-of-current-month at UTC midnight. */
export const monthStart = (date: string | Date): Date => {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};

/** True iff `date` and `month` fall in the same calendar month (UTC). */
export const isInMonth = (
  date: string | Date,
  month: string | Date,
): boolean => {
  return monthKey(date) === monthKey(month);
};

// ── YNAB-style monthly rollup math ──

/**
 * Activity = sum of (outflow - inflow) for transactions in the month against this category.
 * Positive means money flowed out of the category (spending).
 */
export const computeActivity = (
  transactions: BudgetTransaction[],
  itemId: string,
  month: string | Date,
): number => {
  return transactions
    .filter((t) => t.categoryItemId === itemId && isInMonth(t.date, month))
    .reduce(
      (acc, t) => acc + (t.outflowCents || 0) - (t.inflowCents || 0),
      0,
    );
};

/**
 * Available = max(0, prior available) + assigned this month - activity this month.
 * Cash overspending zeroes out and is absorbed by Ready to Assign in the next month.
 */
export const computeAvailable = (params: {
  priorAvailable: number;
  assignedCents: number;
  activityCents: number;
}): number => {
  const carry = Math.max(0, params.priorAvailable);
  return carry + params.assignedCents - params.activityCents;
};

/** One envelope's overspending of one finished month (negative: money that came back before the envelope existed). */
export interface PastOverspending {
  categoryItemId: string;
  /** "YYYY-MM". */
  month: string;
  cents: number;
}

/**
 * What the envelopes spent beyond their money in the months BEFORE `month`.
 *
 * An envelope that ends a month below zero starts the next one at zero
 * (computeAvailable), so the missing money has to come from somewhere: Ready
 * to Assign. Until Dec 2026 nothing took it from there, and every past
 * overspend stayed in Ready to Assign for good as money that was not in the
 * bank ($1,000 in, $100 to Fun, $120 spent: $900 was offered, $880 was there).
 *
 * Walks each envelope exactly as its Available does (plan-model.ts →
 * computeAvailableChain), including that walk's start: it begins at the
 * envelope's first BudgetMonth row, so what was spent before that row is
 * missing from Available too and is taken whole. With both,
 *
 *   Ready to Assign + every envelope's Available = the money in the accounts
 *
 * (apart from money assigned or spent in later months). The current month's
 * own overspending is not counted yet: it still shows on its envelope.
 */
export const pastOverspending = (params: {
  transactions: BudgetTransaction[];
  assignments: { categoryItemId: string; month: string | Date; assignedCents: number }[];
  month: string | Date;
}): PastOverspending[] => {
  const current = monthKey(params.month);
  // Per envelope and past month: what was assigned and what was spent.
  const envelopes = new Map<string, { start: string; months: Map<string, { assigned: number; activity: number }> }>();
  const entry = (itemId: string, month: string) => {
    let envelope = envelopes.get(itemId);
    if (!envelope) envelopes.set(itemId, (envelope = { start: current, months: new Map() }));
    let sums = envelope.months.get(month);
    if (!sums) envelope.months.set(month, (sums = { assigned: 0, activity: 0 }));
    return { envelope, sums };
  };
  for (const a of params.assignments) {
    const month = monthKey(a.month);
    if (month >= current) continue;
    const { envelope, sums } = entry(a.categoryItemId, month);
    sums.assigned += a.assignedCents || 0;
    // Where the envelope's Available starts counting: its first row, whatever amount it holds.
    if (month < envelope.start) envelope.start = month;
  }
  for (const t of params.transactions) {
    if (t.categoryItemId == null) continue;
    const month = monthKey(t.date);
    if (month >= current) continue;
    entry(t.categoryItemId, month).sums.activity += (t.outflowCents || 0) - (t.inflowCents || 0);
  }

  const result: PastOverspending[] = [];
  envelopes.forEach(({ start, months }, categoryItemId) => {
    let available = 0;
    // A month without a row or a transaction changes nothing, so only the others are walked.
    for (const month of Array.from(months.keys()).sort()) {
      const { assigned, activity } = months.get(month)!;
      if (month < start) {
        if (activity !== 0) result.push({ categoryItemId, month, cents: activity });
        continue;
      }
      available = computeAvailable({ priorAvailable: available, assignedCents: assigned, activityCents: activity });
      if (available < 0) result.push({ categoryItemId, month, cents: -available });
    }
  });
  return result;
};

/**
 * Ready to Assign = total inflows minus outflows for un-categorized transactions
 * (categoryItemId === null) across all time, minus total assigned across all
 * months and items, minus what the envelopes overspent in the months before
 * `month` (pastOverspending).
 *
 * categoryItemId-null inflows include income and balance-adjustment inflows.
 * categoryItemId-null outflows include balance-adjustment debits.
 */
export const computeReadyToAssign = (params: {
  transactions: BudgetTransaction[];
  assignments: { categoryItemId: string; month: string | Date; assignedCents: number }[];
  /** The Plan's month: overspending of the months before it is taken off. */
  month: string | Date;
}): number => {
  const uncategorized = params.transactions
    .filter((t) => t.categoryItemId == null)
    .reduce(
      (acc, t) => acc + (t.inflowCents || 0) - (t.outflowCents || 0),
      0,
    );
  const totalAssigned = params.assignments.reduce(
    (acc, a) => acc + (a.assignedCents || 0),
    0,
  );
  const overspent = pastOverspending(params).reduce((acc, o) => acc + o.cents, 0);
  return uncategorized - totalAssigned - overspent;
};

/**
 * Account balance = sum(inflow) - sum(outflow) over its transactions.
 */
export const computeAccountBalance = (
  transactions: { inflowCents: number; outflowCents: number }[],
): number => {
  return transactions.reduce(
    (acc, t) => acc + (t.inflowCents || 0) - (t.outflowCents || 0),
    0,
  );
};

// ── Auto-assign resolvers ──

/**
 * Resolves how much to auto-assign for a category item in a given quarter cycle.
 * - BILL: Bill.amount (in cents) when the bill's withdrawalCycle matches the cycle.
 * - PERSONAL_NAME: Personal.amount for the (name, cycle) match.
 * - CUSTOM: customAmountCents when customCycle matches OR customCycle is null.
 *
 * Returns 0 (skip) for any miss.
 */
export const resolveAutoAssignAmount = (params: {
  item: CategoryItem;
  cycle: string;
  bills: BillRecord[];
  personals: PersonalRecord[];
}): number => {
  const { item, cycle, bills, personals } = params;

  if (item.sourceType === "BILL") {
    const bill = bills.find((b) => b.id === item.sourceBillId);
    if (!bill) return 0;
    if (bill.withdrawalCycle !== cycle) return 0;
    return Math.round(bill.amount * 100);
  }

  if (item.sourceType === "PERSONAL_NAME") {
    if (!item.sourcePersonalName) return 0;
    const match = personals.find(
      (p) =>
        p.name === item.sourcePersonalName && p.withdrawalCycle === cycle,
    );
    if (!match) return 0;
    return Math.round(match.amount * 100);
  }

  if (item.sourceType === "CUSTOM") {
    if (item.customAmountCents == null) return 0;
    // A null customCycle means "assign every cycle" (repeat monthly). Only
    // when a specific cycle is set do we require an exact match.
    if (item.customCycle == null) return item.customAmountCents;
    if (item.customCycle === cycle) return item.customAmountCents;
    return 0;
  }

  return 0;
};

/**
 * Period-aware auto-assign: resolves how much to assign for a category item
 * in the given pay period (identified by periodKey like "P1").
 * - BILL: assigns bill.amount when the bill's dueDate (or override) lands in that period.
 * - PERSONAL_NAME: assigns per cadence — split (pre-computed per-period), weekOfMonth,
 *   repeatWeekly, or dueDate.
 * - CUSTOM: assigns customAmountCents only when customCycle is null (always).
 */
import {
  PayPeriod,
  getBillPeriodKey,
  fixedPersonalFiresInPeriod,
  getBillAllocationsForBill,
  BillSplitRecord,
  BillOverrideLike,
} from "./pay-period-utils";

export const resolveAutoAssignAmountForPeriod = (params: {
  item: CategoryItem;
  periodKey: string;
  periods: PayPeriod[];
  bills: BillRecordWithDueDate[];
  personals: PersonalRecordExtended[];
  splits?: BillSplitRecord[];
  monthKey?: string;
  splitAllocationsByPersonalName?: Record<string, number>;
  /** BillOverride rows: a payment due in a month with a temporary amount is
   * targeted at that amount (so a $0 month asks for nothing). */
  billOverrides?: readonly BillOverrideLike[];
}): number => {
  const {
    item,
    periodKey,
    periods,
    bills,
    personals,
    splits,
    monthKey,
    splitAllocationsByPersonalName,
    billOverrides,
  } = params;

  if (item.sourceType === "BILL") {
    const bill = bills.find((b) => b.id === item.sourceBillId);
    if (!bill) return 0;
    // Preferred path: consult persisted BillSplit rows so we honor the
    // auto-balance algorithm's per-week decisions (may split a single bill
    // across multiple pay weeks to level the total).
    if (splits && monthKey) {
      const allocs = getBillAllocationsForBill(
        bill.id,
        Number(bill.dueDate),
        Number(bill.amount),
        periods,
        monthKey,
        splits,
        billOverrides,
      );
      if (allocs.length === 0) return 0;
      // Split bills fund their target cumulatively across pay weeks — hitting
      // Auto for P3 should top the category up to the sum of slices through
      // P3, not just P3's slice (which would go negative and add nothing once
      // prior weeks have covered more than this week's share).
      // Pre-saving makes an occurrence cumulative too: a pre-save slice in
      // this month funds next month's first-week firing, and a first-week
      // occurrence here may carry cents the previous month already saved
      // (`priorViewSavedCents`, on its first row) — those sit in the same
      // envelope, so the target through P1 is the FULL bill, not just the
      // remainder, and the ⚠ badge never reads them as over-funding.
      const cumulative =
        allocs.length > 1 || allocs.some((a) => a.isPreSave || a.priorViewSavedCents > 0);
      if (cumulative) {
        const targetIdx = periods.findIndex((p) => p.key === periodKey);
        if (targetIdx < 0) return 0;
        return allocs
          .filter((a) => a.weekIndex <= targetIdx)
          .reduce((acc, a) => acc + a.amountCents + a.priorViewSavedCents, 0);
      }
      // Single-week bill: only fund in its natural period.
      const only = allocs[0];
      return only.periodKey === periodKey ? only.amountCents : 0;
    }
    // No splits provided — fall back to due-date attribution with full amount.
    const attributedKey = getBillPeriodKey(Number(bill.dueDate), periods);
    if (attributedKey !== periodKey) return 0;
    return Math.round(bill.amount * 100);
  }

  if (item.sourceType === "PERSONAL_NAME") {
    if (!item.sourcePersonalName) return 0;
    const match = personals.find((p) => p.name === item.sourcePersonalName);
    if (!match) return 0;
    if (match.splitAcrossWeeks) {
      // Split personals fund cumulatively via caller-computed slices summed
      // through the target period (matches the split-bill semantics above).
      return splitAllocationsByPersonalName?.[item.sourcePersonalName] ?? 0;
    }
    // repeatWeekly personals (Gas, Spending) always get a fresh full amount
    // each pay week — deliberately NOT a cumulative top-up. See CLAUDE.md.
    if (match.repeatWeekly) return Math.round(match.amount * 100);
    // Single-fire personals attribute either by explicit weekOfMonth (P1..P4)
    // or by their day of the month, in every pay week that holds it (the
    // rule the Overview uses).
    if (!fixedPersonalFiresInPeriod(match, periodKey, periods)) return 0;
    return Math.round(match.amount * 100);
  }

  if (item.sourceType === "CUSTOM") {
    // In period-aware mode we only honor customCycle=null (monthly repeat).
    // Cycle-specific customs are ambiguous under pay-period thinking and are
    // deliberately skipped rather than guessed.
    if (item.customAmountCents == null) return 0;
    if (item.customCycle == null) return item.customAmountCents;
    return 0;
  }

  return 0;
};

/**
 * Returns the cents that a category item's `assignedCents` SHOULD contain by
 * the end of pay week `throughPeriodIdx` (0-based, e.g. 2 = "cumulative
 * through P3"). Mirrors the auto-assign flow: for each period 0..idx we ask
 * `resolveAutoAssignAmountForPeriod` what Auto would target for that period,
 * then combine per the item's cadence:
 *
 *   - REPEATING (personal.repeatWeekly, custom w/ null cycle handled as flat
 *     each period): SUM targets — each pay week adds a fresh allowance.
 *   - CUMULATIVE (bills w/ splits, split personals): MAX targets — the
 *     resolver already returns the running total through the target period,
 *     so max is equivalent to "the highest cumulative snapshot seen so far".
 *   - ONE-SHOT (un-split bills, dated personals, custom w/ specific cycle):
 *     MAX targets — the resolver returns full amount in the natural period
 *     and 0 elsewhere, so max latches on once that period passes.
 *
 * Custom items with `customCycle == null` fire once per month (not per pay
 * week), so we treat them as MAX (single fire) rather than SUM.
 *
 * Returns 0 when idx < 0 (no pay week of the current month has started yet).
 * Used by the Plan page to detect envelopes whose assigned amount lags what
 * the current bill schedule expects.
 */
export const computeExpectedAssignedThroughPeriod = (params: {
  item: CategoryItem;
  throughPeriodIdx: number;
  periods: PayPeriod[];
  bills: BillRecordWithDueDate[];
  personals: PersonalRecordExtended[];
  splits?: BillSplitRecord[];
  monthKey?: string;
  splitAllocationsByPersonalNameThroughPeriod?: Record<string, number[]>;
  /** BillOverride rows (temporary bill amounts), passed on to the resolver. */
  billOverrides?: readonly BillOverrideLike[];
}): number => {
  const {
    item,
    throughPeriodIdx,
    periods,
    bills,
    personals,
    splits,
    monthKey,
    splitAllocationsByPersonalNameThroughPeriod,
    billOverrides,
  } = params;

  if (throughPeriodIdx < 0) return 0;

  // Decide combine mode from the item's source.
  const personalMatch =
    item.sourceType === "PERSONAL_NAME"
      ? personals.find((p) => p.name === item.sourcePersonalName)
      : null;
  const isRepeating =
    item.sourceType === "PERSONAL_NAME" && Boolean(personalMatch?.repeatWeekly);
  // (CUSTOM null-cycle repeats monthly not weekly, so MAX is the right mode.)

  let expected = 0;
  for (let i = 0; i <= throughPeriodIdx && i < periods.length; i++) {
    // For split-personals we need the cumulative slice sum through period i
    // (not through the final target period). Pull the caller-computed slice
    // array and truncate here so each i sees the right cumulative view.
    const splitAllocationsByPersonalName: Record<string, number> = {};
    if (
      splitAllocationsByPersonalNameThroughPeriod &&
      item.sourceType === "PERSONAL_NAME" &&
      item.sourcePersonalName
    ) {
      const slices =
        splitAllocationsByPersonalNameThroughPeriod[item.sourcePersonalName] ??
        [];
      splitAllocationsByPersonalName[item.sourcePersonalName] = slices
        .slice(0, i + 1)
        .reduce((a, b) => a + b, 0);
    }

    const target = resolveAutoAssignAmountForPeriod({
      item,
      periodKey: periods[i].key,
      periods,
      bills,
      personals,
      splits,
      monthKey,
      splitAllocationsByPersonalName,
      billOverrides,
    });
    if (isRepeating) expected += target;
    else expected = Math.max(expected, target);
  }
  return expected;
};

// ── Money-move + balance-adjustment builders ──

/**
 * Returns a pair of {sourceDelta, destDelta} (in cents) for moving money
 * between two budget items' assignments. Throws on invalid inputs.
 */
export const moveMoney = (params: {
  sourceItemId: string;
  destItemId: string;
  amountCents: number;
}): { sourceDelta: number; destDelta: number } => {
  if (params.sourceItemId === params.destItemId) {
    throw new Error("Source and destination must differ");
  }
  if (!Number.isFinite(params.amountCents) || params.amountCents <= 0) {
    throw new Error("Amount must be a positive number");
  }
  return {
    sourceDelta: -params.amountCents,
    destDelta: params.amountCents,
  };
};

/**
 * Builds an adjustment transaction for an account balance edit.
 * Returns null if the new balance equals the current.
 */
export const buildBalanceAdjustment = (params: {
  accountId: string;
  currentBalanceCents: number;
  newBalanceCents: number;
}): {
  accountId: string;
  payeeId: null;
  isAdjustment: true;
  inflowCents: number;
  outflowCents: number;
  categoryItemId: null;
  cleared: true;
} | null => {
  const delta = params.newBalanceCents - params.currentBalanceCents;
  if (delta === 0) return null;
  return {
    accountId: params.accountId,
    payeeId: null,
    isAdjustment: true,
    inflowCents: delta > 0 ? delta : 0,
    outflowCents: delta < 0 ? -delta : 0,
    categoryItemId: null,
    cleared: true,
  };
};

// ── Payday detection ──────────────────────────────────────────────────────

/** Paychecks sometimes post a day or two before the official payday (bank
 * holidays, early direct deposit — e.g. the Sep 8 2026 deposit for the Sep 9
 * pay week). Income dated this many days before the pay week's start still
 * counts as that week's paycheck. Safe for weekly cycles: the previous
 * week's paycheck is 7 days back, well outside this lead. */
export const PAYCHECK_EARLY_DAYS = 2;

/**
 * True when a paycheck has been recorded for the pay week starting on
 * `periodStartISO` (YYYY-MM-DD). A paycheck is an uncategorized inflow
 * whose memo is "Income" (case/whitespace-insensitive) — the memo is the
 * signal because uncategorized inflows also include "Transfer from Savings"
 * and manual balance adjustments, which are NOT payday events.
 *
 * Counts anything dated from `PAYCHECK_EARLY_DAYS` before the period start
 * through `todayISO` inclusive.
 */
export function hasPaycheckForPeriod(params: {
  transactions: {
    date: string | Date;
    memo?: string | null;
    inflowCents?: number | null;
    categoryItemId?: string | null;
  }[];
  periodStartISO: string;
  todayISO: string;
}): boolean {
  const [y, m, d] = params.periodStartISO.split("-").map(Number);
  // Date.UTC handles day underflow (Sep 1 - 2 → Aug 30).
  const earliestISO = new Date(Date.UTC(y, m - 1, d - PAYCHECK_EARLY_DAYS))
    .toISOString()
    .slice(0, 10);
  return params.transactions.some((t) => {
    if (t.categoryItemId != null) return false;
    if ((t.inflowCents ?? 0) <= 0) return false;
    if ((t.memo ?? "").trim().toLowerCase() !== "income") return false;
    // Compare the calendar-date part only — same convention as the bill
    // grace windows (avoids local-vs-UTC midnight straddle bugs).
    const dateStr =
      typeof t.date === "string"
        ? t.date.slice(0, 10)
        : t.date.toISOString().slice(0, 10);
    return dateStr >= earliestISO && dateStr <= params.todayISO;
  });
}

// ── Which dates count as paying one bill occurrence ───────────────────────

/**
 * How many days BEFORE its due date a payment still counts for that due date
 * (see `getBillPaymentWindow`). Vendors charge early around holidays and
 * weekends — on Nov 24 2026 a bill due the 26th (Thanksgiving) was charged two
 * days ahead. A week covers that with room to spare, and also a bill paid by
 * hand on payday for a due date later in the same weekly pay week. It is kept
 * short on purpose: every day added here is a day taken from how LATE the
 * previous payment may be and still count for its own due date.
 */
export const BILL_EARLY_PAYMENT_DAYS = 7;

/**
 * The calendar window in which a transaction counts as the payment of ONE
 * occurrence of a monthly bill on the Plan page: from
 * `BILL_EARLY_PAYMENT_DAYS` before the occurrence's due date through the day
 * before the NEXT occurrence's window opens (both inclusive, as YYYY-MM-DD
 * strings so membership is a plain string compare against the date part of a
 * transaction's ISO date — no time zones involved). For a bill due the 26th:
 * Nov 19 – Dec 18 pays the Nov 26 occurrence.
 *
 * History of the rule:
 *  - Until Nov 13 2026 the window was [due date, due date + 5] (banks post a
 *    few days late). A vendor's glitch then charged a bill due the 6th on the
 *    13th: the payment fell outside the window, the occurrence looked unpaid,
 *    and the emptied envelope showed "Out of sync with plan" for the rest of
 *    the month. A late payment is still THAT occurrence's payment, so the
 *    window was stretched until the next occurrence takes over.
 *  - Until Nov 25 2026 the window opened ON the due date, so a payment dated
 *    even one day early was credited to the PREVIOUS month's occurrence. A
 *    bill due Nov 26 was charged on Nov 24 (Thanksgiving): the Nov 26
 *    occurrence looked unpaid, Auto-assign funded the bill a second time on
 *    payday (the hole the payment left PLUS the full amount again), and once
 *    the extra was moved away the envelope showed "Out of sync with plan".
 *    The whole window now opens a week earlier.
 *
 * Windows of consecutive occurrences never overlap and leave no gap: each
 * one ends the day before the next one opens. A payment made more than
 * `BILL_EARLY_PAYMENT_DAYS` before a due date still belongs to the previous
 * occurrence (it reads as a late payment of that one).
 *
 * `occurrenceCoord` follows the view convention of `getBillOccurrencesInView`:
 * up to the view month's length it is a day of the view month, above it a
 * day of the NEXT calendar month (the forward extension).
 *
 * `billDueDay` is the bill's own due day (1–31), NOT clamped to the view's
 * month: a bill due the 31st that fires Sep 30 is next due Oct 31, so its
 * September window ends a week before Oct 31.
 *
 * Returned besides `start` / `end`:
 *  - `dueDate` — the occurrence's real due date (YYYY-MM-DD). The window no
 *    longer starts on it, so anything that shows or keys the due date must
 *    read this field, never `start`.
 *  - `dueDateKey` — the same date as a YYYYMMDD number, the key a "not
 *    charged" mark (`BillNoCharge`) is saved under.
 */
export function getBillPaymentWindow(params: {
  billDueDay: number;
  occurrenceCoord: number;
  viewYear: number;
  /** 0-based (0 = January), like `Date#getMonth`. */
  viewMonth: number;
}): { start: string; end: string; dueDate: string; dueDateKey: number } {
  const { billDueDay, occurrenceCoord, viewYear, viewMonth } = params;
  // Date.UTC handles month/day overflow and underflow (month 12 → January of
  // the next year, day 0 → last day of the previous month, day -3 → four days
  // before the 1st); reading the UTC parts back means no local-time shift can
  // slip in.
  const toDateStr = (y: number, m: number, d: number): string => {
    const dt = new Date(Date.UTC(y, m, d));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    return `${yy}-${mm}-${dd}`;
  };
  const daysInMonth = (y: number, m: number): number =>
    new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

  const inNextMonth = occurrenceCoord > daysInMonth(viewYear, viewMonth);
  // Month index of the due date, counted from the view's year (may be 12).
  const dueMonth = viewMonth + (inNextMonth ? 1 : 0);
  const dueDay = inNextMonth
    ? occurrenceCoord - daysInMonth(viewYear, viewMonth)
    : occurrenceCoord;
  const dueDate = toDateStr(viewYear, dueMonth, dueDay);
  // The window opens a few days BEFORE the due date (an early charge).
  const start = toDateStr(viewYear, dueMonth, dueDay - BILL_EARLY_PAYMENT_DAYS);

  // The next occurrence: the bill's day in the following month, clamped to
  // that month's length (the 31st → Feb 28). An unreadable due day falls
  // back to this occurrence's own day. This window ends the day before the
  // next occurrence's window opens — the same lead before ITS due date.
  const ownDay = Number.isFinite(billDueDay) && billDueDay >= 1 ? billDueDay : dueDay;
  const nextDueDay = Math.min(ownDay, daysInMonth(viewYear, dueMonth + 1));
  const end = toDateStr(viewYear, dueMonth + 1, nextDueDay - BILL_EARLY_PAYMENT_DAYS - 1);

  return { start, end, dueDate, dueDateKey: Number(dueDate.replace(/-/g, "")) };
}

// ── What one bill payment counts for on the Plan page ─────────────────────

/**
 * How many cents ONE occurrence of a bill is credited with as "already taken
 * care of" on the Plan page — the per-window piece of
 * `activityInBillGraceWindowCents`, which the ⚠ badge, Sync Plan and
 * Auto-assign all subtract from the plan's target.
 *
 *  - Paid (any net outflow inside the occurrence's payment window, see
 *    `getBillPaymentWindow` — a payment up to a week early counts, and a
 *    late one until the next occurrence's window opens) → the occurrence's
 *    full PLANNED amount, whatever was really
 *    charged ("paid occurrence = settled", see BudgetPage's enrich pass).
 *  - Marked NOT CHARGED (a `BillNoCharge` row for that due date — the vendor
 *    gave a free month, Nov 12 2026) → the same: the full planned amount, as
 *    if it had been paid. The Plan then stops expecting money for it, so an
 *    empty envelope is in sync and money still sitting in it flags as
 *    over-funded (the nudge to move it). Plan page only: the Overview and
 *    Optimize keep planning the bill as usual.
 *  - Otherwise the raw window activity: 0 when unpaid, negative for a refund.
 *
 * `plannedCents` is undefined when the plan has no amount for the occurrence;
 * the raw activity is all there is to go on then.
 */
export function creditBillOccurrenceCents(params: {
  /** Net outflow (outflow − inflow) of the envelope inside the payment window. */
  windowActivityCents: number;
  /** The occurrence's planned amount (its BillSplit rows, or the bill's amount). */
  plannedCents: number | undefined;
  /** The user marked this payment as not being charged. */
  notCharged: boolean;
}): number {
  const { windowActivityCents, plannedCents, notCharged } = params;
  if (plannedCents == null) return windowActivityCents;
  if (notCharged) return plannedCents;
  // Only snap real payments (positive net outflow) to the plan.
  return windowActivityCents > 0 ? plannedCents : windowActivityCents;
}

// ── Plan sync evaluation (out-of-sync badge + Sync Plan button) ───────────

export interface PlanSyncInput {
  sourceType: "BILL" | "PERSONAL_NAME" | "CUSTOM" | string;
  /** Plan's cumulative expected funding through the CURRENT pay week. */
  expectedFullCents: number;
  /** Plan's cumulative expected funding through the PREVIOUS pay week. */
  expectedPreviousFullCents: number;
  /** BILL only: grace-window activity (paid occurrences credited at plan). */
  graceActivityCents?: number;
  availableCents: number;
  activityCents: number;
  /** True when today is inside the current pay week but its paycheck
   * ("Income" memo) hasn't been recorded yet. */
  paydayPending: boolean;
}

export interface PlanSyncResult {
  /** Whether this envelope participates in sync checks at all. */
  inPlay: boolean;
  /** "Still-to-save" funding the envelope holds (available for BILL,
   * available + activity for CUSTOM). */
  fundedCents: number;
  /** Plan target the envelope is compared against for the reported diff.
   * Previous-week target when the under-fund is only checked against it
   * (payday pending), otherwise current-week target. */
  targetCents: number;
  /** True when `targetCents` is the previous pay week's target. */
  targetIsPreviousWeek: boolean;
  /** funded − target. Positive = over, negative = under. */
  diffCents: number;
  isOverfunded: boolean;
  /** Badge-level under-fund. */
  isUnderfunded: boolean;
  /** Button-level work: over-funded, or short of what EARLIER pay weeks
   * should have funded (real drift). A shortfall that only exists because
   * this week's slice hasn't been assigned yet is left to Auto-assign and
   * never shows the Sync Plan button. */
  needsSync: boolean;
  /** Cents to ADD to `assigned` to resolve the Sync Plan work (0 when
   * needsSync is false). Over → pull back to the current target; drift →
   * fill to the previous-week target (this week's slice is Auto-assign's
   * job). */
  syncDeltaCents: number;
}

/**
 * Single source of truth for "is this Plan envelope out of sync", shared by
 * the ⚠ badge (BudgetItemRow) and the Sync Plan button (BudgetPage) so they
 * can never disagree.
 *
 * Payday gating: until this week's paycheck is recorded, under-funding is
 * judged only against the PREVIOUS pay week's target — the new week's slices
 * can't be funded before the money arrives. Once the paycheck lands the
 * badge compares against the current week (prompting Auto-assign), but the
 * Sync Plan button still ignores current-week-only shortfalls because
 * Auto-assign is the tool for those.
 *
 * Over-funding is always judged against the current week (extra money in
 * an envelope isn't a payday-timing question).
 */
export function evaluatePlanSync(input: PlanSyncInput): PlanSyncResult {
  let expected: number;
  let expectedPrevious: number;
  let fundedCents: number;
  if (input.sourceType === "BILL") {
    // Subtract already-paid grace-window activity from both targets so the
    // numbers read as "still to save" (see BudgetItemRow tooltip).
    const grace = Math.max(0, input.graceActivityCents ?? 0);
    expected = Math.max(0, input.expectedFullCents - grace);
    expectedPrevious = Math.max(0, input.expectedPreviousFullCents - grace);
    fundedCents = input.availableCents;
  } else {
    expected = input.expectedFullCents;
    expectedPrevious = input.expectedPreviousFullCents;
    fundedCents = input.availableCents + input.activityCents;
  }
  // Use the un-reduced current target as the in-play guard: a fully-paid
  // bill's reduced expected is 0, but leftover cash in it should still flag.
  const inPlay =
    input.sourceType !== "PERSONAL_NAME" && input.expectedFullCents > 0;

  const isOverfunded = inPlay && fundedCents > expected;
  const isDrift = inPlay && fundedCents < expectedPrevious;
  const isCurrentShort = inPlay && fundedCents < expected;
  const isUnderfunded = input.paydayPending ? isDrift : isCurrentShort;

  const targetIsPreviousWeek = !isOverfunded && input.paydayPending;
  const targetCents = targetIsPreviousWeek ? expectedPrevious : expected;
  const diffCents = fundedCents - targetCents;

  const needsSync = isOverfunded || isDrift;
  const syncDeltaCents = isOverfunded
    ? expected - fundedCents
    : isDrift
      ? expectedPrevious - fundedCents
      : 0;

  return {
    inPlay,
    fundedCents,
    targetCents,
    targetIsPreviousWeek,
    diffCents,
    isOverfunded,
    isUnderfunded,
    needsSync,
    syncDeltaCents,
  };
}
