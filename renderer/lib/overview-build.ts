/**
 * overview-build.ts — puts the Overview's model together for a screen.
 *
 * `lib/overview-model.ts` holds the Overview's arithmetic and wording as
 * separate functions (the cash flow of each pay week, a bill card's lines, the
 * personal items of a week, the three totals). `buildOverview` runs them in one
 * go for one month and hands back ONE object per pay week, which is the shape
 * a screen wants to draw: the desktop's Overview (components/dashboard) since
 * the graphite redesign of Dec 23 2026, and the phone's Overview tab, which
 * had this function first (phone/src/data/overview.ts — the code below was
 * moved from there unchanged).
 *
 * Pure: rows in, model out. No React, no fetching. Change a rule or a word in
 * overview-model.ts; this file only arranges what that returns.
 */
import {
  billsMonthlyTotal,
  computeCashFlow,
  computePersonalWeeks,
  describeAllocatedBill,
  effectiveOverviewSettings,
  personalMonthlyTotal,
  resolveOverviewView,
  resolvePeriodBills,
  unplacedPersonalNote,
  viewPayWeekCount,
  yearlyCostsTotal,
  type AllocatedBill,
  type BillCardText,
  type CashFlowWeek,
  type OverviewBill,
  type OverviewPersonal,
  type OverviewView,
  type PersonalWeek,
} from "./overview-model";
import type { BillSplitRecord, PayPeriod } from "./pay-period-utils";

type Row = Record<string, unknown>;

/** A calendar month. `month` is 0-based (January = 0), as everywhere in renderer/lib. */
export interface MonthRef {
  year: number;
  month: number;
}

/** The rows the Overview is computed from — what the desktop's OverviewPage reads. */
export interface OverviewRows {
  /** The AppSettings "global" row, or `{}` before the first save (the surplus target then defaults). */
  settings: Row;
  incomes: Row[];
  incomeOverrides: Row[];
  bills: Row[];
  billOverrides: Row[];
  personals: Row[];
  yearlyCosts: Row[];
  /** BillSplit rows of the viewed month and the month before it. More months are harmless. */
  splitRows: Row[];
}

/** One bill card: the allocation and its wording. */
export interface OverviewBillCard {
  row: AllocatedBill<OverviewBill>;
  text: BillCardText;
}

/** One pay week: its money, its bill cards and its personal cards. */
export interface OverviewWeek {
  period: PayPeriod;
  /** Income, expenses and surplus (DOLLARS, as the desktop's cash-flow cards have them). */
  cash: CashFlowWeek;
  bills: OverviewBillCard[];
  /** Sum of the bill cards, in cents (the desktop's "TOTAL:" of the Bills section). */
  billsSubtotalCents: number;
  personal: PersonalWeek<OverviewPersonal>;
}

export interface OverviewModel {
  view: OverviewView;
  /** Every pay week of the month, in calendar order. */
  weeks: OverviewWeek[];
  /** The pay week that covers today, when the viewed month has it. */
  currentWeek: OverviewWeek | null;
  /** The month's surplus: the sum of the weeks' (dollars). */
  monthSurplus: number;
  /** The amber line for split-monthly personal items the month has no room for; null when all fit. */
  unplacedNote: string | null;
  /** The three summary numbers (dollars): bills and personal per MONTH, yearly costs per YEAR. */
  totals: { billsMonthly: number; personalMonthly: number; yearly: number };
}

/** The primary income: its payday and cycle define the pay weeks. */
export const primaryIncomeOf = (incomes: Row[]): Row | undefined => incomes.find((income) => income.isPrimary);

/**
 * BillSplit rows in the strict shape the shared helpers take — the same
 * mapping as the desktop's OverviewPage. `occurrenceCoord` MUST survive it.
 */
export function toSplitRecords(rows: Row[]): BillSplitRecord[] {
  return rows.map((r) => ({
    billId: String(r.billId),
    monthKey: String(r.monthKey),
    weekIndex: Number(r.weekIndex),
    amountCents: Number(r.amountCents),
    occurrenceCoord: Number(r.occurrenceCoord ?? 0),
  }));
}

/**
 * The Overview of one month. `null` when there is no primary income: without
 * a payday there are no pay weeks to show (the desktop shows "No Income Added
 * Yet" then).
 */
export function buildOverview(rows: OverviewRows, viewed: MonthRef, today: Date): OverviewModel | null {
  const primaryIncome = primaryIncomeOf(rows.incomes);
  if (!primaryIncome) return null;

  // The primary income's cadence, merged into the settings as the desktop does.
  const settings = effectiveOverviewSettings(rows.settings, primaryIncome);
  const splits = toSplitRecords(rows.splitRows);
  const bills = rows.bills as unknown as OverviewBill[];
  const personals = rows.personals as unknown as OverviewPersonal[];
  const { year, month } = viewed;

  const view = resolveOverviewView(settings, year, month, today);

  // The desktop's three sections, each asked exactly as its component asks.
  const cashFlow = computeCashFlow({
    settings,
    bills,
    personalBills: personals,
    incomes: rows.incomes,
    incomeOverrides: rows.incomeOverrides,
    billOverrides: rows.billOverrides,
    viewYear: year,
    viewMonth: month,
    splits,
    today,
  });
  const personal = computePersonalWeeks<OverviewPersonal>({
    personalBills: personals,
    bills,
    incomes: rows.incomes,
    incomeOverrides: rows.incomeOverrides,
    billOverrides: rows.billOverrides,
    settings,
    viewYear: year,
    viewMonth: month,
    splits,
    today,
  });

  // …regrouped by pay week. All three are built from the same `periods`, so
  // index i is the same pay week in each.
  const weeks = view.periods.map((period, i): OverviewWeek => {
    const billCards = resolvePeriodBills(bills, period, view, splits, rows.billOverrides).map((row) => ({
      row,
      text: describeAllocatedBill(row, view),
    }));
    return {
      period,
      cash: cashFlow.periodData[i],
      bills: billCards,
      billsSubtotalCents: billCards.reduce((sum, card) => sum + card.row.amountCents, 0),
      personal: personal.weeks[i],
    };
  });

  return {
    view,
    weeks,
    currentWeek: weeks.find((week) => week.period.isCurrent) ?? null,
    monthSurplus: cashFlow.totalAllowance,
    unplacedNote: unplacedPersonalNote(personal.unplaced),
    totals: {
      billsMonthly: billsMonthlyTotal(rows.bills, rows.billOverrides, year, month),
      personalMonthly: personalMonthlyTotal(rows.personals, viewPayWeekCount(primaryIncome, year, month, today)),
      yearly: yearlyCostsTotal(rows.yearlyCosts),
    },
  };
}
