/**
 * plan-model.ts — what the Plan page shows, as plain data.
 *
 * These are the calculations of the desktop's Plan page, moved out of
 * BudgetPage.tsx and BudgetTable.tsx UNCHANGED (Dec 2026) so the phone app's
 * Plan screen shows the very same envelopes, amounts and ⚠ badges:
 *
 *   buildPlanGroups            ← BudgetPage   (groups → items with assigned / activity / available)
 *   computeAutoAssignInputs    ← BudgetPage   (the bill / personal / split refs every target is computed from)
 *   currentPayWeekIndex        ← BudgetPage
 *   isPaydayPending            ← BudgetPage
 *   billPaymentWindowsPerBill  ← BudgetPage   (which transaction pays which occurrence of a bill)
 *   enrichPlanGroups           ← BudgetPage   (expected funding, paid / not-charged credit, the bill's payments)
 *   computePlanSyncTotals      ← BudgetPage   (what the Sync Plan button would move)
 *   describePlanSync           ← BudgetTable  (the ⚠ badge of a row and its sentence)
 *   unifiedGroupRows           ← group-row-order.ts (a group's items and subsections as one ordered list)
 *
 * The desktop page calls them from its memos and only draws and writes; the
 * phone (phone/src/data/plan.ts) calls `buildPlan`, which runs the same
 * functions in the same order. So a rule changed here changes both apps —
 * there must never be a second copy of this arithmetic.
 *
 * Nothing in here knows about React, Refine or the database. Rows are passed
 * in as the API returns them; `today` is passed in so tests can pin the
 * clock. All amounts are CENTS unless a name says otherwise (a Bill's and a
 * Personal's `amount` are dollars, as stored).
 */
import { resolveItemDisplay } from "./budget-display";
import {
  computeActivity,
  computeAvailable,
  computeExpectedAssignedThroughPeriod,
  computeReadyToAssign,
  creditBillOccurrenceCents,
  evaluatePlanSync,
  getBillPaymentWindow,
  hasPaycheckForPeriod,
  monthStart,
} from "./budget-utils";
import { formatMoney } from "./cents";
import { normalizePaymentCycle, type PaymentCycle } from "./cycle-utils";
import {
  billAmountInView,
  clampDayToMonth,
  computeIncomePerPeriodCents,
  computeSplitPersonalAllocations,
  getBillAllocationCentsForPeriod,
  getBillAllocationsForBill,
  getBillOccurrencesInView,
  fixedPersonalFiresInPeriod,
  getPreSaveOccurrence,
  getPayPeriodsForMonth,
  monthKeyOf,
  withLegacyIncomeFallback,
  type BillSplitRecord,
  type PayPeriod,
} from "./pay-period-utils";

// ─────────────────────────────────────────────────────────────────────────────
// The shapes the Plan is drawn from
// ─────────────────────────────────────────────────────────────────────────────

/** One payment (occurrence) of a bill inside the Plan's current view. */
export interface BillPaymentRef {
  /** The payment's real due date as a YYYYMMDD number — the BillNoCharge key. */
  dueDateKey: number;
  /** "Nov 20" */
  label: string;
  /** The user marked it as not being charged (a free month). */
  notCharged: boolean;
  /** Id of the BillNoCharge row when marked — what un-marking deletes. */
  noChargeId?: string;
}

export interface BudgetItem {
  id: string;
  groupId: string;
  subsectionId?: string | null;
  name: string;
  sortOrder: number;
  sourceType: string;
  sourceBillId?: string | null;
  sourcePersonalName?: string | null;
  customAmountCents?: number | null;
  customCycle?: string | null;
  assignedCents: number;
  activityCents: number;
  availableCents: number;
  /** Cents the plan expects to be assigned by the end of the current pay
   * week. Any mismatch beyond the $1 tolerance (over OR under) triggers the
   * out-of-sync badge in BudgetItemRow. Computed by BudgetPage; optional so
   * callers that don't need the badge don't have to provide it. */
  expectedAssignedCents?: number;
  /** Cents the plan expected through the PREVIOUS pay week (one period back
   * from current). Used to suppress under-fund alerts when the previous
   * period's target was already met — that shortfall is just "the new pay
   * week hasn't been assigned yet" (typical on payday morning) rather than
   * real drift from an Overview change. When previous is 0 (start of month)
   * or unset, the suppression naturally applies and no warning fires. */
  expectedAssignedThroughPreviousCents?: number;
  /** For BILL envelopes: the subset of this month's activity that falls
   * inside the bill's per-occurrence grace windows (a week before the due
   * date until the next occurrence's window opens, `getBillPaymentWindow`).
   * Used in place
   * of raw `activityCents` when computing
   * whether the envelope is funded — a payment for the PREVIOUS month's
   * occurrence that happens to land in this calendar month is excluded.
   * Undefined for non-BILL envelopes (they fall back to `activityCents`). */
  activityInBillGraceWindowCents?: number;
  /** For BILL envelopes: the bill's payments in this view, each with whether
   * it is marked "not charged". Feeds the row's MoneyOff menu. A marked
   * payment is already credited inside `activityInBillGraceWindowCents`. */
  billPayments?: BillPaymentRef[];
  /** True when today's pay week has started but its paycheck ("Income"
   * memo) hasn't been recorded yet. Under-funding is then only judged
   * against the previous pay week's target. See `evaluatePlanSync`. */
  paydayPending?: boolean;
}

export interface BudgetSubsection {
  id: string;
  groupId: string;
  name: string;
  sortOrder: number;
  items: BudgetItem[];
}

export interface BudgetGroup {
  id: string;
  name: string;
  sortOrder: number;
  items: BudgetItem[];
  subsections: BudgetSubsection[];
}

// ─────────────────────────────────────────────────────────────────────────────
// The month and its pay cadence
// ─────────────────────────────────────────────────────────────────────────────

/**
 * UTC-anchored first-of-month — canonical key for BudgetMonth records so
 * timezone shifts never bump an assignment into the "next" month. The Plan
 * always shows the calendar month `today` is in.
 */
export const planMonthOf = (today: Date): Date => new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1));

/**
 * The app's pay cadence: the primary income's cycle / payday, falling back to
 * the legacy AppSettings fields for databases that predate the Income table.
 * payDay is 0..6 (Sun..Sat); default 3 = Wednesday, the app's historical
 * default. (The rule of the `usePaymentCycle` hook, which calls this.)
 */
export function resolvePayCadence(primaryIncome: any, settings: any): { paymentCycle: PaymentCycle; payDay: number } {
  const rawCycle = primaryIncome?.paymentCycle ?? settings?.paymentCycle;
  return {
    paymentCycle: normalizePaymentCycle(rawCycle),
    payDay: Number(primaryIncome?.payDay ?? settings?.payDay ?? 3),
  };
}

/**
 * Clamp dueDate to the actual last day of the viewed month. A bill dated
 * the 31st in a 30-day month becomes the 30th here — prevents "phantom
 * Oct 1" firings that would come from raw day-31 arithmetic.
 */
export const clampBillsToView = (bills: any[], viewYear: number, viewMonth: number): any[] =>
  bills.map((b: any) => ({
    ...b,
    dueDate: clampDayToMonth(Number(b.dueDate), viewYear, viewMonth),
  }));

/**
 * The same bills for LABELS only ("Car loan ($50.00 - 5th)"): each at what
 * the payment this view is still saving for costs (billAmountInView), so an
 * envelope collecting for a payment with a temporary amount does not show
 * the regular one beside a smaller target. That payment can be NEXT month's:
 * a bill due the 1st is saved for in the previous month's last pay week.
 * Never used for the math — that needs the regular amount plus the override
 * rows (a view can hold two payments that cost different amounts).
 */
export const planDisplayBills = (
  clampedBills: any[],
  periods: PayPeriod[],
  viewYear: number,
  viewMonth: number,
  billOverrides: any[],
  today: Date,
): any[] =>
  clampedBills.map((b: any) => ({
    ...b,
    amount: billAmountInView(
      String(b.id),
      Number(b.dueDate),
      Number(b.amount),
      periods,
      viewYear,
      viewMonth,
      billOverrides,
      today,
    ),
  }));

// ─────────────────────────────────────────────────────────────────────────────
// Groups → items with assigned / activity / available
// ─────────────────────────────────────────────────────────────────────────────

/** The BudgetMonth row of an item for a month, if it has one. */
export const findPlanAssignment = (allMonths: any[], itemId: string, m: Date): any => {
  const key = m.toISOString();
  return allMonths.find((a) => a.categoryItemId === itemId && a.month === key);
};

/**
 * Cumulative Available = sum of (assigned - activity) from the item's
 * earliest recorded month through `target`. YNAB semantics: unspent money
 * rolls forward month over month rather than resetting each month. We
 * walk month-by-month rather than aggregating in SQL because activity is
 * computed from the flat transaction list per month.
 */
export const computeAvailableChain = (allMonths: any[], allTxns: any[], itemId: string, target: Date): number => {
  let cumulative = 0;
  const earliest = (() => {
    const dates = allMonths
      .filter((m) => m.categoryItemId === itemId)
      .map((m) => new Date(m.month));
    if (dates.length === 0) return target;
    const min = dates.reduce((a, b) => (a < b ? a : b));
    return min < target ? min : target;
  })();
  let cursor = monthStart(earliest);
  while (cursor.getTime() <= target.getTime()) {
    const a =
      allMonths.find(
        (m) =>
          m.categoryItemId === itemId &&
          new Date(m.month).getTime() === cursor.getTime(),
      )?.assignedCents || 0;
    const act = computeActivity(allTxns, itemId, cursor);
    cumulative = computeAvailable({
      priorAvailable: cumulative,
      assignedCents: a,
      activityCents: act,
    });
    cursor = new Date(
      Date.UTC(
        cursor.getUTCFullYear(),
        cursor.getUTCMonth() + 1,
        1,
      ),
    );
  }
  return cumulative;
};

export interface PlanGroupsArgs {
  allGroups: any[];
  allItems: any[];
  allSubsections: any[];
  allMonths: any[];
  allTxns: any[];
  bills: any[];
  personals: any[];
  /** The Plan's month (planMonthOf). */
  month: Date;
}

/**
 * Group hierarchy assembly: convert the flat rows into the shape the Plan
 * draws — groups with direct items and subsections, each item enriched with
 * assigned / activity / available cents plus a display name resolved from
 * its source (a Bill / Personal item shows its source's LIVE name).
 */
export function buildPlanGroups({
  allGroups,
  allItems,
  allSubsections,
  allMonths,
  allTxns,
  bills,
  personals,
  month,
}: PlanGroupsArgs): BudgetGroup[] {
  const toItem = (i: any): BudgetItem => {
    const assigned = findPlanAssignment(allMonths, i.id, month)?.assignedCents || 0;
    const activity = computeActivity(allTxns, i.id, month);
    const available = computeAvailableChain(allMonths, allTxns, i.id, month);
    const { liveName } = resolveItemDisplay(
      {
        name: i.name,
        sourceType: i.sourceType,
        sourceBillId: i.sourceBillId,
        sourcePersonalName: i.sourcePersonalName,
        customCycle: i.customCycle,
      },
      bills,
      personals,
    );
    return {
      id: i.id,
      groupId: i.groupId,
      subsectionId: i.subsectionId ?? null,
      name: liveName,
      sortOrder: i.sortOrder,
      sourceType: i.sourceType,
      sourceBillId: i.sourceBillId,
      sourcePersonalName: i.sourcePersonalName,
      customAmountCents: i.customAmountCents,
      customCycle: i.customCycle,
      assignedCents: assigned,
      activityCents: activity,
      availableCents: available,
    };
  };

  return allGroups
    .map((g): BudgetGroup => {
      const groupItems = allItems
        .filter((i) => i.groupId === g.id)
        .sort((a, b) => a.sortOrder - b.sortOrder);

      const directItems = groupItems
        .filter((i) => !i.subsectionId)
        .map(toItem);

      const subsections: BudgetSubsection[] = allSubsections
        .filter((s) => s.groupId === g.id)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((s) => ({
          id: s.id,
          groupId: s.groupId,
          name: s.name,
          sortOrder: s.sortOrder,
          items: groupItems
            .filter((i) => i.subsectionId === s.id)
            .map(toItem),
        }));

      return {
        id: g.id,
        name: g.name,
        sortOrder: g.sortOrder,
        items: directItems,
        subsections,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Every item of the Plan (direct + subsectioned), for lookups by id and totals. */
export const flattenPlanItems = (groups: BudgetGroup[]): BudgetItem[] =>
  groups.flatMap((g) => [...g.items, ...g.subsections.flatMap((s) => s.items)]);

// ── A group's top-level rows ──

/** The two fields ordering needs — true of items and subsections alike. */
interface OrderedRow {
  id: string;
  sortOrder: number;
}

export type GroupRow =
  | { kind: "item"; id: string; sortOrder: number }
  | { kind: "subsection"; id: string; sortOrder: number };

/**
 * Interleave direct items and subsections into a single ordered row list.
 * Both kinds share one `sortOrder` number space, so a subsection can sit
 * between two items. Ties break with items first — matches how the popover
 * destination list orders things too. (The drag-and-drop rules built on this
 * are in components/budget/group-row-order.ts.)
 */
export const unifiedGroupRows = <I extends OrderedRow, S extends OrderedRow>(
  g: { items: I[]; subsections: S[] },
): GroupRow[] => {
  const rows: GroupRow[] = [
    ...g.items.map(
      (it): GroupRow => ({ kind: "item", id: it.id, sortOrder: it.sortOrder }),
    ),
    ...g.subsections.map(
      (s): GroupRow => ({
        kind: "subsection",
        id: s.id,
        sortOrder: s.sortOrder,
      }),
    ),
  ];
  return rows.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.kind === "item" ? -1 : 1;
  });
};

// ─────────────────────────────────────────────────────────────────────────────
// Auto-assign inputs (shared by the badge, Sync Plan and Auto-assign)
// ─────────────────────────────────────────────────────────────────────────────

export interface AutoAssignInputsArgs {
  clampedBills: any[];
  personals: any[];
  /** BillSplit rows as the API returns them. */
  splitRowsRaw: any[];
  periods: PayPeriod[];
  incomes: any[];
  incomeOverrides: any[];
  billOverrides: any[];
  settings: any;
  viewYear: number;
  viewMonth: number;
  payDay: number;
}

export type AutoAssignInputs = ReturnType<typeof computeAutoAssignInputs>;

/**
 * Consolidated in one place so the underfunded-badge computation, Sync Plan
 * and Auto-assign consume the same billRefs / personalRefs / splits and
 * per-period split-personal slice arrays. Duplicating this logic would drift
 * silently — anything that changes the auto-assign resolution must change
 * the badge threshold too.
 */
export function computeAutoAssignInputs({
  clampedBills,
  personals,
  splitRowsRaw,
  periods,
  incomes,
  incomeOverrides,
  billOverrides,
  settings,
  viewYear,
  viewMonth,
  payDay,
}: AutoAssignInputsArgs) {
  const billRefs = clampedBills.map((b: any) => ({
    id: b.id,
    amount: Number(b.amount),
    dueDate: Number(b.dueDate),
  }));
  const personalRefs = personals.map((p: any) => ({
    name: p.name,
    amount: Number(p.amount),
    dueDate:
      p.dueDate != null
        ? clampDayToMonth(Number(p.dueDate), viewYear, viewMonth)
        : undefined,
    weekOfMonth: p.weekOfMonth ?? null,
    repeatWeekly: Boolean(p.repeatWeekly),
    splitAcrossWeeks: Boolean(p.splitAcrossWeeks),
  }));
  const mk = monthKeyOf(viewYear, viewMonth);
  // `occurrenceCoord` MUST survive this mapping (CLAUDE.md → "Plan-page
  // mapping invariant").
  const splits: BillSplitRecord[] = splitRowsRaw.map((r: any) => ({
    billId: String(r.billId),
    monthKey: String(r.monthKey),
    weekIndex: Number(r.weekIndex),
    amountCents: Number(r.amountCents),
    occurrenceCoord: Number(r.occurrenceCoord ?? 0),
  }));

  // Income landing in each pay week (shared helper in pay-period-utils).
  // With no Income rows yet, fall back to the legacy AppSettings cadence so
  // first-run users still get numbers. Sources without their own cadence
  // inherit payDay from the pay cadence and the cycle from the primary
  // income, then AppSettings.
  const primaryIncome = incomes.find((i: any) => i.isPrimary);
  const incomePerPeriodCents = computeIncomePerPeriodCents(
    withLegacyIncomeFallback(incomes, settings),
    periods,
    viewYear,
    viewMonth,
    {
      payDay,
      paymentCycle: primaryIncome?.paymentCycle ?? settings.paymentCycle,
    },
    incomeOverrides,
  );
  const fixedPersonalPerPeriodCents = periods.map((p) =>
    personalRefs
      .filter((pb) => {
        if (pb.splitAcrossWeeks) return false;
        if (pb.repeatWeekly) return true;
        return fixedPersonalFiresInPeriod(pb, p.key, periods);
      })
      .reduce(
        (acc, pb) => acc + Math.round((Number(pb.amount) || 0) * 100),
        0,
      ),
  );
  const billsPerPeriodCents = periods.map((p) =>
    billRefs.reduce(
      (acc, b) =>
        acc +
        getBillAllocationCentsForPeriod(
          b.id,
          Number(b.dueDate),
          Number(b.amount),
          periods,
          mk,
          splits,
          p.key,
          billOverrides,
        ),
      0,
    ),
  );
  const targetSurplusCents = Number(settings?.wifeWeeklyTargetCents ?? 30000);
  const splitPersonalRefs = personalRefs.filter((pb) => pb.splitAcrossWeeks);
  const splitAlloc = computeSplitPersonalAllocations({
    periods,
    incomePerPeriodCents,
    fixedPersonalPerPeriodCents,
    billsPerPeriodCents,
    targetSurplusCents,
    splits: splitPersonalRefs.map((pb) => ({
      id: pb.name,
      amount: Number(pb.amount) || 0,
    })),
  });
  // Full per-period slice arrays keyed by personal name — the badge helper
  // needs to see slices through each period as it walks 0..currentIdx.
  const splitAllocationsByPersonalNameThroughPeriod: Record<string, number[]> = {};
  splitPersonalRefs.forEach((pb) => {
    splitAllocationsByPersonalNameThroughPeriod[pb.name] =
      splitAlloc.perSplitPerPeriod.get(pb.name) ?? [];
  });
  return {
    billRefs,
    personalRefs,
    splits,
    monthKey: mk,
    splitAllocationsByPersonalNameThroughPeriod,
    billOverrides,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Where "now" is in the month
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Current pay-week index: the last period whose startDay is on or before
 * today's day-of-month. -1 when today is before the month's first payday (no
 * pay week has started yet, so no envelope should be flagged as underfunded).
 * Because the Plan is pinned to the current month, "today" and "the view's
 * month" match.
 */
export function currentPayWeekIndex(periods: PayPeriod[], viewYear: number, viewMonth: number, today: Date): number {
  const isSameMonth =
    today.getFullYear() === viewYear && today.getMonth() === viewMonth;
  if (!isSameMonth) return periods.length - 1;
  const dom = today.getDate();
  let idx = -1;
  periods.forEach((p, i) => {
    if (p.startDay <= dom) idx = i;
  });
  return idx;
}

/**
 * Payday pending: true when today is inside the current pay week but that
 * week's paycheck (an uncategorized inflow with memo "Income") hasn't been
 * recorded yet. While pending, the Plan only flags envelopes that are short
 * of what EARLIER pay weeks should have funded — this week's slices can't be
 * funded before the money arrives, so warning about them on payday morning
 * is just noise. See `evaluatePlanSync`.
 */
export function isPaydayPending({
  currentPayWeekIdx,
  periods,
  viewYear,
  viewMonth,
  allTxns,
  today,
}: {
  currentPayWeekIdx: number;
  periods: PayPeriod[];
  viewYear: number;
  viewMonth: number;
  allTxns: any[];
  today: Date;
}): boolean {
  if (currentPayWeekIdx < 0) return false;
  const isSameMonth =
    today.getFullYear() === viewYear && today.getMonth() === viewMonth;
  if (!isSameMonth) return false;
  const pad = (n: number) => String(n).padStart(2, "0");
  const periodStartISO = `${viewYear}-${pad(viewMonth + 1)}-${pad(periods[currentPayWeekIdx].startDay)}`;
  const todayISO = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  return !hasPaycheckForPeriod({ transactions: allTxns, periodStartISO, todayISO });
}

// ─────────────────────────────────────────────────────────────────────────────
// Which transaction pays which occurrence of a bill
// ─────────────────────────────────────────────────────────────────────────────

/**
 * One occurrence's payment window. Each window also carries its occurrence
 * `coord` so the enrich pass can look up that occurrence's planned (split)
 * amount, `dueDate` — the real due date, which is NOT the window's start —
 * and `dueDateKey`, the same date as a YYYYMMDD number, the key a "not
 * charged" mark (BillNoCharge) is saved under.
 */
export type BillPaymentWindow = {
  start: string;
  end: string;
  dueDate: string;
  coord: number;
  dueDateKey: number;
  /** The NEXT month's first-pay-week payment, which this month only saves ahead for. */
  isPreSave?: true;
};

/**
 * Bill payment grace windows. For each bill, enumerate its occurrences in
 * this view and compute a real-calendar window per occurrence: from a week
 * BEFORE the due date (BILL_EARLY_PAYMENT_DAYS) until the next occurrence's
 * window opens (getBillPaymentWindow in lib/budget-utils.ts). A transaction
 * dated inside any of these windows is considered payment for that
 * occurrence. The window exists because charges rarely post on the due date
 * itself — a Sep 1 charge for a bill due Aug 31 should still be attributed
 * to Aug's envelope, not September's. (History of the window's two ends:
 * CLAUDE.md → "Payment window".)
 *
 * Windows are per-occurrence (a bill firing twice in a view gets two
 * separate windows), so multi-occurrence bills attribute payments to the
 * right occurrence. They are stored as YYYY-MM-DD string ranges (inclusive)
 * so membership is a pure calendar-date comparison against the DATE PART of
 * the txn's ISO. Using local-time Date objects here + parsing txn.date with
 * `new Date(...)` mixed timezones and mis-classified txns dated on the due
 * date itself (e.g. txn "2026-09-04T01:57Z" is midnight-plus in UTC, so it
 * was Sep 3 late night in PDT — comparison against local-midnight Sep 4
 * start excluded it and the underfunded badge would fire even though the
 * envelope was fully funded and paid).
 *
 * A bill due in the next month's first pay week gets one window more: this
 * month saves ahead for that payment, and the vendor may charge it a few days
 * early, which is still this month (Nov 30 for a bill due Dec 4). Without its
 * window the saved money was asked for a second time (Dec 2026 audit).
 */
export function billPaymentWindowsPerBill({
  bills,
  clampedBills,
  periods,
  viewYear,
  viewMonth,
}: {
  /** The bills as stored (their own due day). */
  bills: any[];
  clampedBills: any[];
  periods: PayPeriod[];
  viewYear: number;
  viewMonth: number;
}): Record<string, BillPaymentWindow[]> {
  const result: Record<string, BillPaymentWindow[]> = {};
  for (const bill of clampedBills) {
    const occurrences = getBillOccurrencesInView(Number(bill.dueDate), periods);
    // The bill's own due day, before it was clamped to this view's month:
    // the window's end depends on when the bill is due NEXT month (a bill
    // due the 31st fires Sep 30 here but Oct 31 next).
    const ownDueDay = Number(
      bills.find((b: any) => b.id === bill.id)?.dueDate ?? bill.dueDate,
    );
    const windowOf = (coord: number) => ({
      // start = a week before the real due date, end = the day before the
      // next occurrence's window opens, dueDate = the real due date and
      // dueDateKey = that date as a number ("2026-11-20" → 20261120).
      ...getBillPaymentWindow({
        billDueDay: ownDueDay,
        occurrenceCoord: coord,
        viewYear,
        viewMonth,
      }),
      coord,
    });
    result[bill.id] = occurrences.map((o) => windowOf(o.coord));
    const pre = getPreSaveOccurrence(ownDueDay, periods);
    if (pre) result[bill.id].push({ ...windowOf(pre.coord), isPreSave: true });
  }
  return result;
}

/**
 * "<billId>:<dueDateKey>" → the BillNoCharge row's id, for every payment
 * marked as not charged. The id is what un-marking deletes.
 */
export function noChargeIdsByKey(noChargeRows: any[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const r of noChargeRows ?? []) map.set(`${r.billId}:${Number(r.dueDateKey)}`, String(r.id));
  return map;
}

// ─────────────────────────────────────────────────────────────────────────────
// Expected funding per envelope
// ─────────────────────────────────────────────────────────────────────────────

export interface EnrichPlanArgs {
  groups: BudgetGroup[];
  autoAssignInputs: AutoAssignInputs;
  currentPayWeekIdx: number;
  periods: PayPeriod[];
  graceWindowsPerBill: Record<string, BillPaymentWindow[]>;
  allTxns: any[];
  clampedBills: any[];
  paydayPending: boolean;
  noChargeIdByKey: Map<string, string>;
}

/**
 * Enrich items with expectedAssignedCents + activityInBillGraceWindowCents.
 * Second pass over the group tree: for every item, compute (a) the plan's
 * expected cumulative funding through the current pay week and (b) for
 * BILL envelopes, the subset of activity that falls inside the bill's
 * grace windows. The row uses these two to render an underfunded warning
 * icon when funded (available + grace-window activity) lags expected.
 */
export function enrichPlanGroups({
  groups,
  autoAssignInputs,
  currentPayWeekIdx,
  periods,
  graceWindowsPerBill,
  allTxns,
  clampedBills,
  paydayPending,
  noChargeIdByKey,
}: EnrichPlanArgs): BudgetGroup[] {
  const enrich = (it: BudgetItem): BudgetItem => {
    // For BILL envelopes, sum only the txns landing in a grace window —
    // this excludes spillover payments for the PREVIOUS month's occurrence
    // that happen to land in this calendar month (e.g. Aug 1 payment of a
    // bill due Jul 31 should not count as Aug's envelope activity).
    //
    // Paid occurrence = settled: once a window has ANY net outflow, that
    // occurrence is credited with its full PLANNED amount (the sum of its
    // BillSplit rows, or bill.amount when unsplit) regardless of what was
    // actually charged. This handles both directions of estimate drift:
    //   - Overpay (charged $96.66 vs a $96 plan) → credited $96, so
    //     the overpayment doesn't silently eat into another firing's
    //     "still-to-save" target (e.g. the Oct 5 forward-extension).
    //   - Underpay (a bill planned $80.50, charged $79.60) → credited
    //     $80.50, so the $0.90 difference doesn't show as a phantom
    //     "under-funded" warning. The plan split lives in a locked past
    //     week, so updating the bill amount + re-optimizing can't fix it.
    //     Leftover change in the envelope then flags as OVER-funded, which
    //     is the correct nudge to move it elsewhere.
    // The Sync-Plan target reflects the Overview plan verbatim; real
    // over/under charges are a checking-account matter, not envelope-level
    // bookkeeping.
    //
    // Not charged = settled too (Nov 12 2026): a payment the user marked as
    // not being charged — a free month — is credited with its planned
    // amount exactly like a paid one, so the badge, Sync Plan and
    // Auto-assign all stop expecting money for it. The rule itself is
    // creditBillOccurrenceCents (lib/budget-utils.ts).
    let activityInBillGraceWindowCents: number | undefined = undefined;
    // This view's payments of the bill, for the row's "Not charged" menu.
    let billPayments: BudgetItem["billPayments"] = undefined;
    if (it.sourceType === "BILL" && it.sourceBillId) {
      const windows = graceWindowsPerBill[it.sourceBillId] ?? [];
      const bill = clampedBills.find((b: any) => b.id === it.sourceBillId);
      // Planned cents per occurrence coord, straight from the same
      // allocation helper the expected-through-period math uses.
      const plannedCentsByCoord = new Map<number, number>();
      if (bill) {
        for (const a of getBillAllocationsForBill(
          bill.id,
          Number(bill.dueDate),
          Number(bill.amount),
          periods,
          autoAssignInputs.monthKey,
          autoAssignInputs.splits,
          // A payment with a temporary amount is planned — and so credited
          // when paid — at that amount.
          autoAssignInputs.billOverrides,
        )) {
          // A first-week occurrence's plan includes what the previous
          // month pre-saved for it (same envelope), so a paid firing is
          // credited with the whole bill, not just this month's slice.
          // Pre-save rows for NEXT month's firing add up under that
          // firing's own coord, which only its isPreSave window has.
          plannedCentsByCoord.set(
            a.occurrenceCoord,
            (plannedCentsByCoord.get(a.occurrenceCoord) ?? 0) + a.amountCents + a.priorViewSavedCents,
          );
        }
      }
      const itemTxns = allTxns.filter((t: any) => t.categoryItemId === it.id);
      const toDateStr = (t: any): string =>
        // Compare on the ISO date part (YYYY-MM-DD) — the calendar date
        // the user picked in the txn form. Parsing to a Date and comparing
        // against local-midnight bounds silently drops txns whose UTC time
        // straddles local midnight (see billPaymentWindowsPerBill).
        typeof t.date === "string"
          ? t.date.slice(0, 10)
          : new Date(t.date).toISOString().slice(0, 10);
      activityInBillGraceWindowCents = windows.reduce((sum, w) => {
        // Nothing was saved ahead here: next month's payment is next month's.
        if (w.isPreSave && !plannedCentsByCoord.has(w.coord)) return sum;
        const rawWindowActivity = itemTxns
          .filter((t: any) => {
            const dateStr = toDateStr(t);
            return dateStr >= w.start && dateStr <= w.end;
          })
          .reduce(
            (s: number, t: any) => s + (t.outflowCents || 0) - (t.inflowCents || 0),
            0,
          );
        // Only real payments (positive net outflow) and payments marked
        // "not charged" snap to the plan. Zero (unpaid) and negative net
        // (refunds > payments) pass through.
        return (
          sum +
          creditBillOccurrenceCents({
            windowActivityCents: rawWindowActivity,
            plannedCents: plannedCentsByCoord.get(w.coord),
            notCharged: noChargeIdByKey.has(`${it.sourceBillId}:${w.dueDateKey}`),
          })
        );
      }, 0);
      billPayments = windows.filter((w) => !w.isPreSave).map((w) => {
        // The DUE date, not the window's start (which is a week earlier).
        const [y, m, d] = w.dueDate.split("-").map(Number);
        const noChargeId = noChargeIdByKey.get(`${it.sourceBillId}:${w.dueDateKey}`);
        return {
          dueDateKey: w.dueDateKey,
          // "Nov 20" — with the month, since a view can hold next month's firing too.
          label: `${new Date(y, m - 1, d).toLocaleString("default", { month: "short" })} ${d}`,
          notCharged: noChargeId !== undefined,
          noChargeId,
        };
      });
    }
    // Compute expected cumulative through BOTH the current and previous
    // pay weeks. The previous-period value is what powers the payday-
    // suppression heuristic in the row / Sync Plan: if the previous
    // week's target is already met, an under-fund shortfall against the
    // current week is treated as "haven't done today's payday budgeting
    // yet" rather than real drift, and the warning is silenced.
    const commonInputs = {
      item: {
        id: it.id,
        sourceType: it.sourceType as "BILL" | "PERSONAL_NAME" | "CUSTOM",
        sourceBillId: it.sourceBillId,
        sourcePersonalName: it.sourcePersonalName,
        customAmountCents: it.customAmountCents,
        customCycle: it.customCycle,
      },
      periods,
      bills: autoAssignInputs.billRefs,
      personals: autoAssignInputs.personalRefs,
      splits: autoAssignInputs.splits,
      monthKey: autoAssignInputs.monthKey,
      splitAllocationsByPersonalNameThroughPeriod:
        autoAssignInputs.splitAllocationsByPersonalNameThroughPeriod,
      billOverrides: autoAssignInputs.billOverrides,
    };
    return {
      ...it,
      expectedAssignedCents: computeExpectedAssignedThroughPeriod({
        ...commonInputs,
        throughPeriodIdx: currentPayWeekIdx,
      }),
      expectedAssignedThroughPreviousCents:
        computeExpectedAssignedThroughPeriod({
          ...commonInputs,
          // At currentPayWeekIdx = 0 (start of month, no previous period
          // in view), the helper returns 0 for negative indices — which
          // makes previousMet naturally true and correctly suppresses
          // stale warnings for the first pay week too.
          throughPeriodIdx: currentPayWeekIdx - 1,
        }),
      activityInBillGraceWindowCents,
      billPayments,
      paydayPending,
    };
  };
  return groups.map((g) => ({
    ...g,
    items: g.items.map(enrich),
    subsections: g.subsections.map((s) => ({ ...s, items: s.items.map(enrich) })),
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
// The ⚠ badge and Sync Plan
// ─────────────────────────────────────────────────────────────────────────────

/** `evaluatePlanSync` for a Plan item — the one call the badge and Sync Plan share. */
export const evaluateItemSync = (item: BudgetItem) =>
  evaluatePlanSync({
    sourceType: item.sourceType,
    expectedFullCents: item.expectedAssignedCents ?? 0,
    expectedPreviousFullCents: item.expectedAssignedThroughPreviousCents ?? 0,
    graceActivityCents: item.activityInBillGraceWindowCents,
    availableCents: item.availableCents,
    activityCents: item.activityCents,
    paydayPending: item.paydayPending ?? false,
  });

/** A row's out-of-sync badge. */
export interface PlanSyncBadge {
  /** Show the amber ⚠ beside the envelope's name. */
  showOutOfSync: boolean;
  isOverfunded: boolean;
  /** What the plan expects to be funded by `payWeekLabel`. */
  expectedCents: number;
  fundedCents: number;
  /** How far apart the two are — never negative. */
  outOfSyncCents: number;
  /** The pay week the comparison is against: "Pay Week 3", or "this pay week". */
  payWeekLabel: string;
  /** The sentence under "Out of sync with plan". */
  sentence: string;
}

/**
 * The out-of-sync badge of a row: compares expected against TOTAL FUNDING
 * this month — the math is `evaluatePlanSync` (lib/budget-utils.ts, which
 * explains it), shared with Sync Plan so the two can never disagree. Payday
 * gating: until this week's paycheck ("Income" memo) is recorded,
 * under-funding is only judged against the PREVIOUS pay week's target.
 */
export function describePlanSync(item: BudgetItem, periods: PayPeriod[], today: Date): PlanSyncBadge {
  const sync = evaluateItemSync(item);
  const expected = sync.targetCents;
  const fundedCents = sync.fundedCents;
  const isOverfunded = sync.isOverfunded;
  const outOfSyncCents = Math.abs(sync.diffCents);
  const showOutOfSync = sync.isOverfunded || sync.isUnderfunded;
  // Find the last-started pay week for the label — matches the period used
  // when computing `expected` (last period whose startDay is ≤ today's day).
  // Falls back to a neutral phrase when no pay week has started yet or
  // periods is empty. When the comparison is against the previous pay week
  // (payday pending), label that week instead so the numbers line up.
  const payWeekLabel = (() => {
    let matchIdx = -1;
    periods.forEach((p, i) => {
      if (p.startDay <= today.getDate()) matchIdx = i;
    });
    const idx = sync.targetIsPreviousWeek ? matchIdx - 1 : matchIdx;
    return periods[idx]?.label ?? "this pay week";
  })();
  return {
    showOutOfSync,
    isOverfunded,
    expectedCents: expected,
    fundedCents,
    outOfSyncCents,
    payWeekLabel,
    sentence: `Plan expects ${formatMoney(expected)} funded by ${payWeekLabel} — currently ${formatMoney(fundedCents)} funded. ${isOverfunded ? `Extra ${formatMoney(outOfSyncCents)} can be moved elsewhere.` : `Short ${formatMoney(outOfSyncCents)}.`}`,
  };
}

/**
 * Sync Plan computation: walks every item and figures out how much each
 * envelope needs to shift (assigned +/-) to bring it in line with the plan
 * schedule — via the same `evaluatePlanSync` the badge uses. Positive delta
 * = add to assignment (under-funded), negative delta = subtract from
 * assignment (over-funded, extra pulled back to Ready to Assign).
 *
 * `canSync` gates the button: over-funded pulls REPLENISH RTA before
 * under-funded items draw from it, so the check is (RTA + overTotal) >=
 * underTotal. When true, applying every delta leaves the RTA at
 * (RTA + overTotal - underTotal) ≥ 0.
 *
 * Zero tolerance — envelope funding is integer cents throughout, so any
 * non-zero diff is real drift. Overview plan is the source of truth.
 */
export function computePlanSyncTotals(allFlatItems: BudgetItem[], readyToAssign: number) {
  const perItem: Array<{ itemId: string; deltaCents: number }> = [];
  let overTotalCents = 0;
  let underTotalCents = 0;
  allFlatItems.forEach((it) => {
    // Shared with the row's badge — see evaluatePlanSync. The button
    // only picks up over-funding and real drift (short of EARLIER pay
    // weeks' targets). Shortfalls that exist only because this week's
    // slice hasn't been assigned yet are Auto-assign's job, so they never
    // surface the Sync Plan button.
    const r = evaluateItemSync(it);
    if (!r.needsSync || r.syncDeltaCents === 0) return;
    // delta = how much to ADD to assignedCents.
    // negative → over-funded → pull back to RTA
    // positive → drift → fill from RTA
    perItem.push({ itemId: it.id, deltaCents: r.syncDeltaCents });
    if (r.syncDeltaCents < 0) overTotalCents += -r.syncDeltaCents;
    else underTotalCents += r.syncDeltaCents;
  });
  const canSync = readyToAssign + overTotalCents >= underTotalCents;
  // Shortfall shown in the disabled-button tooltip — never negative.
  const shortfallCents = Math.max(
    0,
    underTotalCents - overTotalCents - readyToAssign,
  );
  return {
    perItem,
    overTotalCents,
    underTotalCents,
    canSync,
    shortfallCents,
    hasWork: perItem.length > 0,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Small things both apps word and add up the same way
// ─────────────────────────────────────────────────────────────────────────────

/** A group's header amount: what all its items (those in subsections too) have available. */
export const groupAvailableCents = (group: { items: BudgetItem[]; subsections: BudgetSubsection[] }): number =>
  [...group.items, ...group.subsections.flatMap((s) => s.items)].reduce((acc, it) => acc + it.availableCents, 0);

/** A subsection's header amount. */
export const subsectionAvailableCents = (subsection: { items: BudgetItem[] }): number =>
  subsection.items.reduce((acc, it) => acc + it.availableCents, 0);

export type ReadyToAssignState = "balanced" | "to-assign" | "over-assigned";

/**
 * The Ready to Assign pill's three states, driven purely by the sign:
 *   - to-assign (positive): unassigned inflows remain; the user should assign.
 *   - balanced (zero): every dollar has a job.
 *   - over-assigned (negative): more is assigned than exists.
 */
export function describeReadyToAssign(cents: number): { state: ReadyToAssignState; label: string } {
  const state: ReadyToAssignState = cents === 0 ? "balanced" : cents > 0 ? "to-assign" : "over-assigned";
  const label =
    state === "balanced"
      ? "All money assigned"
      : state === "to-assign"
      ? "Ready to Assign"
      : "Over-Assigned";
  return { state, label };
}

/**
 * "Not charged · Nov 20" for a bill envelope with a payment in this view that
 * the user marked as not being charged (a free month); null when none is.
 */
export function notChargedNote(item: BudgetItem): string | null {
  const marked = (item.billPayments ?? []).filter((p) => p.notCharged);
  return marked.length > 0 ? `Not charged · ${marked.map((p) => p.label).join(", ")}` : null;
}

/** What the "Not charged" note means, in a sentence. */
export const NOT_CHARGED_EXPLANATION =
  "Marked as a payment you are not being charged for, so the plan is not saving for it.";

// ─────────────────────────────────────────────────────────────────────────────
// The whole Plan in one call
// ─────────────────────────────────────────────────────────────────────────────

/** Every row the Plan is computed from, as the API returns them. */
export interface PlanRows {
  groups: any[];
  items: any[];
  subsections: any[];
  /** BudgetMonth rows (every month: Available rolls forward, Ready to Assign counts them all). */
  months: any[];
  /** AccountTransaction rows (every one). */
  transactions: any[];
  bills: any[];
  personals: any[];
  /** BillSplit rows of the current month and the month before it. More months are harmless. */
  splitRows: any[];
  incomes: any[];
  incomeOverrides: any[];
  billOverrides: any[];
  noCharges: any[];
  /** The AppSettings "global" row, or `{}`. */
  settings: any;
}

export interface PlanModel {
  /** The Plan's month (UTC first-of-month). */
  month: Date;
  periods: PayPeriod[];
  /** -1 before the month's first payday. */
  currentPayWeekIdx: number;
  paydayPending: boolean;
  /** Groups → items, each with its expected funding and bill payments. */
  groups: BudgetGroup[];
  /** The bills for labels ("Car loan ($50.00 - 5th)"), see planDisplayBills. */
  displayBills: any[];
  readyToAssignCents: number;
  syncTotals: ReturnType<typeof computePlanSyncTotals>;
}

/**
 * The Plan of the month `today` is in: the functions above, run in the order
 * the desktop's Plan page runs them. This is what the phone's Plan screen
 * draws; the desktop page calls the same functions one by one from its memos.
 */
export function buildPlan(rows: PlanRows, today: Date): PlanModel {
  const month = planMonthOf(today);
  const viewYear = month.getUTCFullYear();
  const viewMonth = month.getUTCMonth();
  const primaryIncome = rows.incomes.find((i: any) => i.isPrimary);
  const { payDay, paymentCycle } = resolvePayCadence(primaryIncome, rows.settings);
  const periods = getPayPeriodsForMonth(viewYear, viewMonth, payDay, today, paymentCycle === "BI_WEEKLY");

  const clampedBills = clampBillsToView(rows.bills, viewYear, viewMonth);
  const displayBills = planDisplayBills(clampedBills, periods, viewYear, viewMonth, rows.billOverrides, today);

  const groups = buildPlanGroups({
    allGroups: rows.groups,
    allItems: rows.items,
    allSubsections: rows.subsections,
    allMonths: rows.months,
    allTxns: rows.transactions,
    bills: rows.bills,
    personals: rows.personals,
    month,
  });
  const autoAssignInputs = computeAutoAssignInputs({
    clampedBills,
    personals: rows.personals,
    splitRowsRaw: rows.splitRows,
    periods,
    incomes: rows.incomes,
    incomeOverrides: rows.incomeOverrides,
    billOverrides: rows.billOverrides,
    settings: rows.settings,
    viewYear,
    viewMonth,
    payDay,
  });
  const currentPayWeekIdx = currentPayWeekIndex(periods, viewYear, viewMonth, today);
  const paydayPending = isPaydayPending({ currentPayWeekIdx, periods, viewYear, viewMonth, allTxns: rows.transactions, today });
  const graceWindowsPerBill = billPaymentWindowsPerBill({ bills: rows.bills, clampedBills, periods, viewYear, viewMonth });
  const enriched = enrichPlanGroups({
    groups,
    autoAssignInputs,
    currentPayWeekIdx,
    periods,
    graceWindowsPerBill,
    allTxns: rows.transactions,
    clampedBills,
    paydayPending,
    noChargeIdByKey: noChargeIdsByKey(rows.noCharges),
  });
  const readyToAssignCents = computeReadyToAssign({ transactions: rows.transactions, assignments: rows.months, month });

  return {
    month,
    periods,
    currentPayWeekIdx,
    paydayPending,
    groups: enriched,
    displayBills,
    readyToAssignCents,
    syncTotals: computePlanSyncTotals(flattenPlanItems(enriched), readyToAssignCents),
  };
}
