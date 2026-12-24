/**
 * overview-model.ts — what the Overview shows for one month, as plain data.
 *
 * These are the calculations of the desktop's Overview page, moved out of its
 * components UNCHANGED (Dec 2026) so the phone app's Overview screen shows the
 * very same numbers and words:
 *
 *   computeCashFlow          (income, expenses, surplus per pay week)
 *   resolvePeriodBills       (the bill cards of a pay week)
 *   describeAllocatedBill    (a card's "Due 5th" / "Split · Oct 4th" wording)
 *   computePersonalWeeks     (the personal cards of each pay week)
 *   personalCardSubtitle …   (their "Every week" / "Week 2" wording)
 *   billsMonthlyTotal, personalMonthlyTotal, yearlyCostsTotal, viewPayWeekCount,
 *   effectiveOverviewSettings (the three summary tiles)
 *
 * `buildOverview` (overview-build.ts) puts them together for both apps. The
 * desktop's board (components/dashboard/OverviewBoard.tsx) only draws; the phone
 * (phone/src/screens/overview/) calls them and draws its own layout. So a
 * rule changed here changes both apps — which is the point: there must never
 * be a second copy of this arithmetic.
 *
 * Nothing in here knows about React, Refine or the database. Rows are passed
 * in as the API returns them (amounts in dollars, `dueDate` as a day of the
 * month); `today` is passed in so tests can pin the clock.
 *
 * Units, kept exactly as the components had them: the cash-flow numbers are
 * DOLLARS (floats — the cards print them with toFixed), bill allocations and
 * personal split slices are CENTS.
 */
import { getOrdinal } from "./date-utils";
import { formatDollars, formatMoney } from "./cents";
import {
  billAmountForMonth,
  billMonthKey,
  clampDayToMonth,
  computeIncomePerPeriodCents,
  computeSplitPersonalAllocations,
  getBillAllocationCentsForPeriod,
  getBillAllocationsForBill,
  getBillOccurrenceInPeriod,
  fixedPersonalFiresInPeriod,
  getIncomePaymentsForPeriod,
  getPayPeriodsForMonth,
  monthKeyOf,
  withLegacyIncomeFallback,
  type BillSplitRecord,
  type PayPeriod,
} from "./pay-period-utils";

// ─────────────────────────────────────────────────────────────────────────────
// The view: which month, and its pay weeks
// ─────────────────────────────────────────────────────────────────────────────

/** Everything the sections need to know about the month on screen. */
export interface OverviewView {
  year: number;
  /** 0-based (January = 0). */
  month: number;
  periods: PayPeriod[];
  /** "YYYY-MM": the key BillSplit rows of this view carry. */
  monthKey: string;
  /** Payday weekday, 0 = Sunday … 6 = Saturday. */
  payWeekday: number;
  biWeekly: boolean;
  daysInMonth: number;
  /** "Oct": labels a bill occurrence that belongs to the NEXT month (forward-extended). */
  nextMonthAbbr: string;
}

/**
 * The pay weeks of the viewed month from the (effective) settings.
 * Default payWeekday = 2 (Tue) matches the historical setup; `settings.payDay`
 * overrides it. Year / month default to today's.
 */
export function resolveOverviewView(
  settings: any,
  viewYear: number | undefined,
  viewMonth: number | undefined,
  today: Date = new Date(),
): OverviewView {
  const payWeekday: number = settings.payDay != null ? Number(settings.payDay) : 2;
  const biWeekly = settings.paymentCycle === "BI_WEEKLY";
  const year = viewYear ?? today.getFullYear();
  const month = viewMonth ?? today.getMonth();
  const periods = getPayPeriodsForMonth(year, month, payWeekday, today, biWeekly);
  return {
    year,
    month,
    periods,
    monthKey: monthKeyOf(year, month),
    payWeekday,
    biWeekly,
    daysInMonth: new Date(year, month + 1, 0).getDate(),
    nextMonthAbbr: new Date(year, month + 1, 1).toLocaleString("default", { month: "short" }),
  };
}

/**
 * Merge the primary income's pay cadence into `settings`, so the sections can
 * treat the pay cycle as a settings value even though it lives on the Income
 * record now. (Legacy: paymentCycle / payDay / w2Amount used to live on
 * AppSettings.)
 */
export function effectiveOverviewSettings(settings: any, primaryIncome: any): any {
  return {
    ...settings,
    paymentCycle: primaryIncome.paymentCycle,
    payDay: primaryIncome.payDay,
    w2Amount: primaryIncome.amount,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// The three summary tiles (Bills / Personal / Yearly costs)
// ─────────────────────────────────────────────────────────────────────────────

/** How many pay weeks the viewed month has (4 while there is no primary income). */
export function viewPayWeekCount(primaryIncome: any, viewYear: number, viewMonth: number, today: Date): number {
  if (!primaryIncome) return 4;
  const payWeekday = Number(primaryIncome.payDay);
  const biWeekly = primaryIncome.paymentCycle === "BI_WEEKLY";
  return getPayPeriodsForMonth(viewYear, viewMonth, payWeekday, today, biWeekly).length;
}

/**
 * Bills per month, in dollars: each bill at what it costs in the VIEWED month
 * (a temporary amount there counts instead of the regular one).
 */
export function billsMonthlyTotal(bills: any[], billOverrides: any[], viewYear: number, viewMonth: number): number {
  const viewedMonth = billMonthKey(viewYear, viewMonth);
  return bills.reduce(
    (acc: number, b: any) => acc + billAmountForMonth(String(b.id), Number(b.amount) || 0, viewedMonth, billOverrides),
    0,
  );
}

/**
 * Personal per month, in dollars: one-shot amounts plus repeatWeekly items
 * (Gas, Spending — they come out of every pay week) scaled by the viewed
 * month's pay-week count.
 */
export function personalMonthlyTotal(personalBills: any[], payWeekCount: number): number {
  return personalBills.reduce((acc: number, p: any) => {
    const amount = Number(p.amount) || 0;
    if (p.repeatWeekly) return acc + amount * payWeekCount;
    return acc + amount;
  }, 0);
}

/** Yearly costs, in dollars per YEAR (left in yearly units on purpose). */
export function yearlyCostsTotal(yearlyCosts: any[]): number {
  return yearlyCosts.reduce((acc: number, y: any) => acc + (Number(y.amount) || 0), 0);
}

// ─────────────────────────────────────────────────────────────────────────────
// Cash flow: income, expenses and surplus per pay week
// ─────────────────────────────────────────────────────────────────────────────

/** One income's paycheck in a pay week, as the card and its breakdown show it. */
export interface IncomeLine {
  name: string;
  /** Dollars. */
  amount: number;
  /** Set when this paycheck has a per-week override: "32 hrs", or "Custom" when no hours were entered. */
  customLabel?: string;
}

/** One pay week of the cash-flow row. All amounts in DOLLARS. */
export interface CashFlowWeek {
  period: PayPeriod;
  income: number;
  expenses: number;
  /** The week's surplus: income − expenses. */
  allowance: number;
  incomeSources: IncomeLine[];
  expensesBreakdown: { bills: number; personal: number };
}

export interface CashFlowModel {
  periods: PayPeriod[];
  periodData: CashFlowWeek[];
  /** The month's surplus: the sum of the weeks'. Dollars. */
  totalAllowance: number;
}

export interface CashFlowArgs {
  settings: any;
  bills: any[];
  personalBills: any[];
  incomes?: any[];
  /** IncomeOverride rows: single paychecks that differ from their income's regular amount. */
  incomeOverrides?: any[];
  /** BillOverride rows: months in which a bill has a temporary amount. */
  billOverrides?: any[];
  viewYear?: number;
  viewMonth?: number;
  splits?: BillSplitRecord[];
  today?: Date;
}

/**
 * For each pay week of the view: income − (bills + fixed personal +
 * distributed split personal). Split personals go through
 * `computeSplitPersonalAllocations`, so each week's surplus-target headroom
 * is honoured proportionally instead of the whole monthly amount landing in
 * one week.
 */
export function computeCashFlow({
  settings,
  bills,
  personalBills,
  incomes = [],
  incomeOverrides = [],
  billOverrides = [],
  viewYear,
  viewMonth,
  splits = [],
  today = new Date(),
}: CashFlowArgs): CashFlowModel {
  const { year, month, periods, monthKey, payWeekday } = resolveOverviewView(settings, viewYear, viewMonth, today);

  // Fallback: if no explicit Income records exist, synthesize a single source
  // from AppSettings so first-run users still see numbers instead of $0.
  const allSources = withLegacyIncomeFallback(incomes, settings);

  // Which income sources fire inside this pay period (shared helper — handles
  // bi-weekly payWeekOffset so two bi-weekly incomes can sit on opposite
  // weeks). Kept in DOLLARS here because it feeds the per-source breakdown.
  // A paycheck with a per-week override pays the override's amount instead of
  // the income's regular one (same shared helper the Plan and Optimize use).
  const getIncomeBreakdown = (period: PayPeriod): IncomeLine[] =>
    getIncomePaymentsForPeriod(
      allSources,
      period,
      year,
      month,
      { payDay: payWeekday, paymentCycle: settings.paymentCycle },
      incomeOverrides,
    ).map(({ source, amount, override }) => {
      const line: IncomeLine = { name: source.name ?? "Income", amount };
      if (override) {
        const hours = Number(override.hours);
        line.customLabel = override.hours != null && Number.isFinite(hours) ? `${hours} hrs` : "Custom";
      }
      return line;
    });

  // Bills per period, summing split allocations when present.
  const billsPerPeriodDollars = periods.map((period) =>
    bills.reduce(
      (acc, b) =>
        acc +
        getBillAllocationCentsForPeriod(
          b.id,
          Number(b.dueDate),
          Number(b.amount) || 0,
          periods,
          monthKey,
          splits,
          period.key,
          // A payment with a temporary amount counts at that amount.
          billOverrides,
        ) /
          100,
      0,
    ),
  );

  // Fixed personal (excluding split-across-weeks) per period.
  const fixedPersonalPerPeriodDollars = periods.map((period) => {
    return personalBills
      .filter((b) => {
        if (b.splitAcrossWeeks) return false;
        if (b.repeatWeekly) return true;
        return fixedPersonalFiresInPeriod(b, period.key, periods);
      })
      .reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
  });

  // Income per period (also used as room input for split distribution).
  const incomePerPeriodDollars = periods.map((period) =>
    getIncomeBreakdown(period).reduce((s, x) => s + x.amount, 0),
  );

  // Distribute each split personal proportionally across weeks so the surplus
  // target still clears in each week. Default target = $300/wk (30000c).
  const targetSurplusCents = Number(settings?.wifeWeeklyTargetCents ?? 30000);
  const splitPersonals = personalBills.filter((p) => p.splitAcrossWeeks);
  const splitAlloc = computeSplitPersonalAllocations({
    periods,
    incomePerPeriodCents: incomePerPeriodDollars.map((d) => Math.round(d * 100)),
    fixedPersonalPerPeriodCents: fixedPersonalPerPeriodDollars.map((d) => Math.round(d * 100)),
    billsPerPeriodCents: billsPerPeriodDollars.map((d) => Math.round(d * 100)),
    targetSurplusCents,
    splits: splitPersonals.map((p) => ({ id: p.id, amount: Number(p.amount) || 0 })),
  });

  // ── Aggregate per-period rows ──
  // Order matters: split allocations from computeSplitPersonalAllocations
  // must be added on top of the fixed personal baseline used as input to
  // that same function, so the two never double-count the same dollar.
  const periodData = periods.map((period, i) => {
    const incomeSources = getIncomeBreakdown(period);
    const income = incomePerPeriodDollars[i];
    const splitDollars = splitAlloc.totalSplitPerPeriod[i] / 100;
    const personal = fixedPersonalPerPeriodDollars[i] + splitDollars;
    const expenses = billsPerPeriodDollars[i] + personal;
    return {
      period,
      income,
      expenses,
      allowance: income - expenses,
      incomeSources,
      expensesBreakdown: { bills: billsPerPeriodDollars[i], personal },
    };
  });

  const totalAllowance = periodData.reduce((acc, curr) => acc + curr.allowance, 0);

  return { periods, periodData, totalAllowance };
}

// ─────────────────────────────────────────────────────────────────────────────
// Bills: the cards of a pay week
// ─────────────────────────────────────────────────────────────────────────────

/** A Bill row, as far as the Overview reads it. */
export interface OverviewBill {
  id: string;
  name: string;
  /** Dollars: the bill's REGULAR amount. */
  amount: number;
  /** Day of the month. */
  dueDate: number;
  withdrawalCycle?: string;
  neverSplit?: boolean;
}

/** One bill card: a bill occurrence's share in one pay week. */
export interface AllocatedBill<B extends OverviewBill = OverviewBill> {
  bill: B;
  amountCents: number;
  isSplit: boolean;
  occDay: number;
  occInNextMonth: boolean;
  coord: number;
  /** Cumulative cents allocated toward this occurrence through this pay week
   * (sum of all splits for the same billId+occurrenceCoord with weekIndex ≤
   * this period, plus whatever the previous month pre-saved for it). Lets a
   * split card show "$74.60 of $149.20" progress. */
  cumulativeCents: number;
  /** True for a slice saved ahead for NEXT month's first-pay-week firing
   * (CLAUDE.md → "Pre-saving"). */
  isPreSave: boolean;
  /** Cents the PREVIOUS month already saved for this occurrence. */
  priorViewSavedCents: number;
  /** What this payment costs when the month it is due in has a temporary
   * amount, in cents; undefined for a regular payment. */
  temporaryAmountCents?: number;
}

/**
 * Fans every bill's allocations (possibly several: split + multi-occurrence)
 * out into flat rows for ONE pay period. The heavy lifting (which pay week
 * each split slice belongs to) is in pay-period-utils; here we filter by the
 * period and compute the display fields (occurrence day, cumulative saved).
 *
 * Each allocation carries its own occurrenceCoord — the coord of the specific
 * bill occurrence being funded. Display fields come from THAT, not from a
 * bill-level "first occurrence": otherwise "Due Sep 5" would be wrong for a
 * P5 row funding the Oct 5 occurrence. Coords > daysInMonth encode next-month
 * firings (coord 34 in a 30-day September ⇒ Oct 4).
 */
export function resolvePeriodBills<B extends OverviewBill>(
  bills: B[],
  period: PayPeriod,
  view: Pick<OverviewView, "periods" | "monthKey" | "daysInMonth">,
  splits: BillSplitRecord[] = [],
  billOverrides: any[] = [],
): AllocatedBill<B>[] {
  const { periods, monthKey, daysInMonth } = view;
  const dayFromCoord = (coord: number) => (coord > daysInMonth ? coord - daysInMonth : coord);

  const out: AllocatedBill<B>[] = [];
  for (const b of bills) {
    const allocs = getBillAllocationsForBill(
      b.id,
      Number(b.dueDate),
      Number(b.amount) || 0,
      periods,
      monthKey,
      splits,
      billOverrides,
    );
    for (const a of allocs) {
      if (a.periodKey !== period.key) continue;
      const inNextMonth = a.occurrenceCoord > daysInMonth;
      // Cumulative through this pay week for THIS occurrence only —
      // splits for a different occurrence of the same bill don't count.
      // `priorViewSavedCents` (on the occurrence's first row) folds in what
      // last month's pay weeks already saved ahead for it.
      const sameOcc = allocs.filter(
        (x) =>
          x.occurrenceCoord === a.occurrenceCoord &&
          x.weekIndex <= period.index,
      );
      const cumulativeCents = sameOcc.reduce(
        (s, x) => s + x.amountCents + x.priorViewSavedCents,
        0,
      );
      out.push({
        bill: b,
        amountCents: a.amountCents,
        isSplit: a.isSplit,
        occDay: dayFromCoord(a.occurrenceCoord),
        occInNextMonth: inNextMonth,
        coord: a.occurrenceCoord,
        cumulativeCents,
        isPreSave: a.isPreSave,
        priorViewSavedCents: sameOcc.reduce((s, x) => s + x.priorViewSavedCents, 0),
        temporaryAmountCents: a.temporaryAmountCents,
      });
    }
  }
  // Sort by coord so earlier-in-month occurrences come before later ones,
  // which mirrors the pay-week timeline (Sep 4 above Oct 4).
  return out.sort((a, b) => a.coord - b.coord);
}

/** The words and flags of one bill card. Amounts in DOLLARS. */
export interface BillCardText {
  /** "5th" for this month's occurrence, "Oct 4th" for a next-month one. */
  dateChunk: string;
  /** The bill's regular amount. */
  regularDollars: number;
  /** This payment's month has a temporary amount. */
  isTemporary: boolean;
  /** What THIS payment costs: the temporary amount when it has one. */
  totalDollars: number;
  /** "Usually $65.00" — short on purpose, the desktop's cards are narrow. */
  temporaryNote: string;
  cumulativeDollars: number;
  /** The card's own amount already IS everything saved so far (no "Saved" line). */
  isFirstSlice: boolean;
  /** A $0 card because nothing is charged that month (temporary amount $0). */
  isNoCharge: boolean;
  /** The optimizer's $0 "skipped" marker: the bill landed in a pay week whose
   * paycheck was already handed out, so it isn't planned this cycle. */
  isSkipped: boolean;
  /**
   * The lines under the bill's name, top to bottom — one or two:
   *   ["Due 5th"]                                  a plain card
   *   ["Due 5th", "Skipped · added after payday"]  the skipped marker
   *   ["Split · Oct 4th"]                          the first slice of a split
   *   ["Split · Oct 4th", "Saved $74.60"]          a later slice
   *   ["Due 18th", "Usually $65.00"]               a temporary amount, not split
   */
  subtitleLines: string[];
  /** For a split card: the sentence that explains the split (the desktop's badge tooltip). */
  splitNote: string;
}

/** A bill card's wording. `view` supplies the month the card is drawn in. */
export function describeAllocatedBill(
  row: AllocatedBill,
  view: Pick<OverviewView, "year" | "month" | "nextMonthAbbr">,
): BillCardText {
  const { bill, amountCents, isSplit, occDay, occInNextMonth, cumulativeCents, isPreSave, priorViewSavedCents, temporaryAmountCents } = row;
  const { year, month, nextMonthAbbr } = view;

  const clampedDay = clampDayToMonth(occDay, year, month);
  // Only prefix the month abbreviation for NEXT-month (forward-
  // extended) occurrences — in the current view an in-month bill
  // reads more naturally as just "the 5th". A bill firing twice
  // in the view still disambiguates cleanly: "5th" vs "Sep 5th".
  const dateChunk = occInNextMonth
    ? `${nextMonthAbbr} ${occDay}${getOrdinal(occDay)}`
    : `${clampedDay}${getOrdinal(clampedDay)}`;
  // The bill's regular amount, and what THIS payment costs: the
  // month's temporary amount when it has one.
  const regularDollars = Number(bill.amount) || 0;
  const isTemporary = temporaryAmountCents !== undefined;
  const totalDollars = isTemporary ? temporaryAmountCents / 100 : regularDollars;
  const temporaryNote = `Usually ${formatDollars(regularDollars)}`;
  const cumulativeDollars = cumulativeCents / 100;
  // First-slice cards have cumulative === this-week's slice — the
  // card's headline amount already IS the saved number, so a
  // "Saved $X" line would just repeat it. On non-first slices the
  // "Saved" tally is useful because it reflects cumulative across
  // earlier weeks.
  const isFirstSlice = cumulativeCents === amountCents;
  // A $0 single-row occurrence is the optimizer's "skipped"
  // marker (see isSkipped above). A $0 card whose payment has a temporary
  // amount of $0 is NOT that marker: nothing is charged that month.
  const isNoCharge = !isSplit && amountCents === 0 && temporaryAmountCents === 0;
  const isSkipped = !isSplit && amountCents === 0 && !isNoCharge;

  const subtitleLines = isSkipped
    ? [`Due ${dateChunk}`, "Skipped · added after payday"]
    : isSplit
      ? isFirstSlice
        ? [`Split · ${dateChunk}`]
        : [`Split · ${dateChunk}`, `Saved ${formatDollars(cumulativeDollars)}`]
      : isTemporary
        ? // Not split, temporary amount: say so, and what it usually is.
          [`Due ${dateChunk}`, temporaryNote]
        : [`Due ${dateChunk}`];

  const splitNote =
    (isPreSave
      ? // Saved ahead: the firing is in NEXT month's first pay
        // week, which has nothing earlier to level into.
        `Total ${formatDollars(totalDollars)} is due in ${nextMonthAbbr}'s first pay week — part of it is saved ahead from this month's pay weeks.`
      : priorViewSavedCents > 0
        ? `Total ${formatDollars(totalDollars)} — ${formatMoney(priorViewSavedCents)} was saved ahead in last month's pay weeks.`
        : `Total ${formatDollars(totalDollars)} auto-balanced across this month's pay weeks.`) +
    // A split card has no room for the note on its face.
    (isTemporary ? ` Temporary amount — usually ${formatDollars(regularDollars)}.` : "");

  return {
    dateChunk,
    regularDollars,
    isTemporary,
    totalDollars,
    temporaryNote,
    cumulativeDollars,
    isFirstSlice,
    isNoCharge,
    isSkipped,
    subtitleLines,
    splitNote,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Personal: the cards of each pay week
// ─────────────────────────────────────────────────────────────────────────────

/** A Personal row, as far as the Overview reads it. */
export interface OverviewPersonal {
  id: string;
  name: string;
  /** Dollars. */
  amount: number;
  dueDate: number;
  weekOfMonth?: number | null;
  repeatWeekly: boolean;
  splitAcrossWeeks?: boolean;
}

/** The personal cards of one pay week. */
export interface PersonalWeek<P extends OverviewPersonal = OverviewPersonal> {
  period: PayPeriod;
  /** Fixed items in display order: every-week ones first, then by date. Their amounts are the rows' own (dollars). */
  fixed: P[];
  /** This week's slices of the split-across-weeks items; $0 slices are dropped. */
  splits: { bill: P; cents: number }[];
  /** Dollars. */
  subtotal: number;
}

export interface PersonalModel<P extends OverviewPersonal = OverviewPersonal> {
  periods: PayPeriod[];
  /** One entry per pay week, in order — including weeks with nothing in them. */
  weeks: PersonalWeek<P>[];
  /** The pay weeks that have at least one card (the desktop sizes its grid by these). */
  activePeriods: PayPeriod[];
  /** Split-monthly items the month has no room for, and how much of each was left out. */
  unplaced: UnplacedPersonal[];
}

/** What a split-monthly item asks for beyond what the month's pay weeks can give. */
export interface UnplacedPersonal {
  name: string;
  cents: number;
}

/**
 * The amber line for split-monthly items that do not fit: "$200.00 of
 * Groceries does not fit this month." Null when everything fits.
 *
 * Such an item only gets the room each week has above the surplus target, so
 * in a tight month its slices add up to less than its amount. The weeks stay
 * as planned; saying so is the whole fix (user decision, Dec 23 2026) — until
 * then the item shrank without a word.
 */
export function unplacedPersonalNote(unplaced: readonly UnplacedPersonal[]): string | null {
  if (unplaced.length === 0) return null;
  const parts = unplaced.map((u) => `${formatMoney(u.cents)} of ${u.name}`);
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${list} ${parts.length === 1 ? "does" : "do"} not fit this month.`;
}

export interface PersonalArgs<P extends OverviewPersonal = OverviewPersonal> {
  personalBills: P[];
  bills?: any[];
  incomes?: any[];
  /** IncomeOverride rows: a week with one has that paycheck as its income (room for split personals). */
  incomeOverrides?: any[];
  /** BillOverride rows: a payment with a temporary amount counts at that amount (room for split personals). */
  billOverrides?: any[];
  settings: any;
  viewYear?: number;
  viewMonth?: number;
  splits?: BillSplitRecord[];
  today?: Date;
}

/**
 * Three flavours of personal item per pay period:
 *   1. `repeatWeekly` — a flat entry every pay week (Gas, Spending, etc.).
 *   2. Fixed with `weekOfMonth` or `dueDate` — appears in exactly one week.
 *   3. `splitAcrossWeeks` — a monthly amount distributed proportionally via
 *      `computeSplitPersonalAllocations`, so surplus-target headroom is
 *      honoured each pay week (the split's share shrinks in weeks with heavy
 *      bills). That is why bills, incomes and the BillSplit rows are inputs.
 */
export function computePersonalWeeks<P extends OverviewPersonal>({
  personalBills,
  bills = [],
  incomes = [],
  incomeOverrides = [],
  billOverrides = [],
  settings,
  viewYear,
  viewMonth,
  splits = [],
  today = new Date(),
}: PersonalArgs<P>): PersonalModel<P> {
  const { year, month, periods, monthKey, payWeekday } = resolveOverviewView(settings, viewYear, viewMonth, today);

  // ── Partition personals by allocation strategy ──
  // fixed = single-week or repeat-weekly items (amount displayed as-is).
  // split = monthly amount that needs to be sliced across pay weeks.
  const fixedPersonals = personalBills.filter((p) => !p.splitAcrossWeeks);
  const splitPersonals = personalBills.filter((p) => p.splitAcrossWeeks);

  // ── Room-per-period inputs for split distribution ──
  // These three arrays (income, bills, fixed personal) feed
  // computeSplitPersonalAllocations so it can compute what's left after fixed
  // obligations in each week and keep the surplus target satisfied.
  // Income: shared helper; sources without their own cadence inherit the
  // (primary-income-derived) settings cadence. No legacy w2 fallback here.
  const incomePerPeriodCents = computeIncomePerPeriodCents(
    incomes,
    periods,
    year,
    month,
    { payDay: payWeekday, paymentCycle: settings.paymentCycle },
    incomeOverrides,
  );

  const billsPerPeriodCents = periods.map((period) =>
    bills.reduce(
      (acc, b) =>
        acc +
        getBillAllocationCentsForPeriod(
          b.id,
          Number(b.dueDate),
          Number(b.amount) || 0,
          periods,
          monthKey,
          splits,
          period.key,
          billOverrides,
        ),
      0,
    ),
  );

  const fixedPersonalPerPeriodCents = periods.map((period) =>
    fixedPersonals
      .filter((b) => {
        if (b.repeatWeekly) return true;
        return fixedPersonalFiresInPeriod(b, period.key, periods);
      })
      .reduce((acc, p) => acc + Math.round((Number(p.amount) || 0) * 100), 0),
  );

  const targetSurplusCents = Number(settings?.wifeWeeklyTargetCents ?? 30000);

  const splitAlloc = computeSplitPersonalAllocations({
    periods,
    incomePerPeriodCents,
    fixedPersonalPerPeriodCents,
    billsPerPeriodCents,
    targetSurplusCents,
    splits: splitPersonals.map((p) => ({ id: p.id, amount: Number(p.amount) || 0 })),
  });

  // A one-shot item sits in its own "pay week N", else in every pay week that
  // holds its day of the month (the shared rule).
  const getPeriodFixedBills = (period: PayPeriod) =>
    fixedPersonals.filter((b) => b.repeatWeekly || fixedPersonalFiresInPeriod(b, period.key, periods));

  // Drop zero-cent split slices — a split can legitimately allocate $0 to a
  // week if all room is consumed by bills, and a $0 card is noise.
  const getPeriodSplitAllocations = (i: number) =>
    splitPersonals
      .map((sp) => {
        const cents = splitAlloc.perSplitPerPeriod.get(sp.id)?.[i] ?? 0;
        return { bill: sp, cents };
      })
      .filter((x) => x.cents > 0);

  const weeks = periods.map((period, i): PersonalWeek<P> => {
    // Prefer occurrence-in-period coord for sort (handles next-month forward
    // extension correctly); fall back to raw dueDate when the item has no
    // resolved occurrence in this period (e.g. weekOfMonth-pinned items).
    const occCoord = (b: P): number => {
      const occ = getBillOccurrenceInPeriod(Number(b.dueDate), period);
      return occ ? occ.coord : Number(b.dueDate) || 0;
    };
    // Sort order: repeatWeekly items first (they anchor every week), then
    // dated items in chronological order within the week.
    const fixed = getPeriodFixedBills(period).sort((a, b) => {
      if (a.repeatWeekly && !b.repeatWeekly) return -1;
      if (!a.repeatWeekly && b.repeatWeekly) return 1;
      return occCoord(a) - occCoord(b);
    });
    const splitsForPeriod = getPeriodSplitAllocations(i);

    const subtotal =
      fixed.reduce((acc, curr) => acc + (Number(curr.amount) || 0), 0) +
      splitsForPeriod.reduce((acc, x) => acc + x.cents / 100, 0);

    return { period, fixed, splits: splitsForPeriod, subtotal };
  });

  const activePeriods = weeks.filter((w) => w.fixed.length > 0 || w.splits.length > 0).map((w) => w.period);

  const unplaced = splitPersonals
    .map((sp) => ({ name: sp.name, cents: splitAlloc.unallocatedPerSplit.get(sp.id) ?? 0 }))
    .filter((u) => u.cents > 0);

  return { periods, weeks, activePeriods, unplaced };
}

/** The line under a fixed personal card's name: "Every week", "Week 2", or nothing. */
export function personalCardSubtitle(bill: OverviewPersonal): string | undefined {
  return bill.repeatWeekly ? "Every week" : bill.weekOfMonth != null ? `Week ${bill.weekOfMonth}` : undefined;
}

/** The line under a split personal's slice: "Split · $120.00/mo". */
export function splitPersonalSubtitle(bill: OverviewPersonal): string {
  const monthly = Number(bill.amount) || 0;
  return `Split · ${formatDollars(monthly)}/mo`;
}
