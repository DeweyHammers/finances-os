/**
 * overview.ts — everything the Overview tab shows for one month, as plain
 * data, plus the hook that reads it (plans/phone-app.md → "Screens" 1).
 *
 * NO ARITHMETIC LIVES HERE. Every number and every word comes from
 * renderer/lib/overview-model.ts — the desktop Overview's own calculations,
 * which its three sections (Cash Flow, Bills, Personal) call too. This file
 * only does the plumbing the desktop's OverviewPage does: read the rows, pick
 * the primary income, hand everything to those functions, and group the
 * answers by pay week (the phone draws one card per pay week; the desktop
 * draws one section per kind of thing).
 *
 * The plumbing is where a phone-only mistake could hide, so it is pinned by
 * overview.parity.test.tsx against the desktop's rendered sections:
 *   - BillSplit rows must keep `occurrenceCoord` (dropping it folds a bill's
 *     second firing into its first — CLAUDE.md → "Plan-page mapping invariant");
 *   - the helpers read the viewed month's BillSplit rows AND the month
 *     before's (what it saved ahead for this month's first pay week), so both
 *     are fetched — but not all 36 planned months, as the desktop does: the
 *     phone reads over the network;
 *   - IncomeOverride and BillOverride rows must be passed to every call (a
 *     short week, a temporary bill amount).
 *
 * Read-only: nothing here writes.
 */
import { useEffect, useMemo, useState } from "react";
import {
  billsMonthlyTotal,
  computeCashFlow,
  computePersonalWeeks,
  describeAllocatedBill,
  effectiveOverviewSettings,
  personalMonthlyTotal,
  resolveOverviewView,
  resolvePeriodBills,
  viewPayWeekCount,
  yearlyCostsTotal,
  type AllocatedBill,
  type BillCardText,
  type CashFlowWeek,
  type OverviewBill,
  type OverviewPersonal,
  type OverviewView,
  type PersonalWeek,
} from "../../../renderer/lib/overview-model";
import { monthKeyOf, type BillSplitRecord, type PayPeriod } from "../../../renderer/lib/pay-period-utils";
import { useList } from "./queries";

/** A row as the data layer returns it (through JSON, like the desktop's API). */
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
    totals: {
      billsMonthly: billsMonthlyTotal(rows.bills, rows.billOverrides, year, month),
      personalMonthly: personalMonthlyTotal(rows.personals, viewPayWeekCount(primaryIncome, year, month, today)),
      yearly: yearlyCostsTotal(rows.yearlyCosts),
    },
  };
}

/** The month before / after a month. */
export function shiftMonth({ year, month }: MonthRef, by: number): MonthRef {
  const d = new Date(year, month + by, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

/**
 * The month the tab opens on: the one whose view holds TODAY's pay week.
 *
 * A pay week belongs to the month of its payday, so on the first days of a
 * month — before that month's first payday — today's pay week is still the
 * LAST one of the previous month's view ("Nov 27 – Dec 3"). The desktop opens
 * on the calendar month regardless; the phone's promise is "the current pay
 * week first", so it opens where that week is. Without a primary income (or
 * should neither month hold today) it is the calendar month.
 */
export function monthOfCurrentPayWeek(incomes: Row[], today: Date): MonthRef {
  const calendar: MonthRef = { year: today.getFullYear(), month: today.getMonth() };
  const primaryIncome = primaryIncomeOf(incomes);
  if (!primaryIncome) return calendar;
  const settings = effectiveOverviewSettings({}, primaryIncome);
  for (const candidate of [calendar, shiftMonth(calendar, -1)]) {
    const { periods } = resolveOverviewView(settings, candidate.year, candidate.month, today);
    if (periods.some((period) => period.isCurrent)) return candidate;
  }
  return calendar;
}

/**
 * Today, kept current: the Date changes when the app comes back to the front
 * on a later day than it last looked (a phone app stays open for days; the
 * "NOW" week must not be yesterday's).
 */
export function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      setToday((previous) => (previous.toDateString() === new Date().toDateString() ? previous : new Date()));
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return today;
}

export interface OverviewData {
  /** The first answers are still on their way. */
  loading: boolean;
  /** A read failed; the status line offers the retry. */
  failed: boolean;
  /** No primary income: nothing to show but a pointer to the desktop app. */
  noIncome: boolean;
  /** The month on screen: the one asked for, or the one with today's pay week. */
  viewed: MonthRef;
  /** Where "today" is — what the picker returns to. */
  home: MonthRef;
  model: OverviewModel | null;
}

/**
 * Reads and builds the Overview of a month. `picked` is the month the user
 * chose with the picker, or null for "wherever today's pay week is".
 *
 * Nine plain list reads (each cached and shared by TanStack Query), not one
 * batch: the lists are small, and a batch of reads is the one request that
 * once stalled against the cloud (plans/phone-app.md → "Spike results").
 */
export function useOverview(picked: MonthRef | null, today: Date): OverviewData {
  const settings = useList("AppSettings");
  const incomes = useList("Income");
  const incomeOverrides = useList("IncomeOverride");
  const bills = useList("Bill");
  const billOverrides = useList("BillOverride");
  const personals = useList("Personal");
  const yearlyCosts = useList("YearlyCost");

  const home = useMemo(() => monthOfCurrentPayWeek(incomes.data ?? [], today), [incomes.data, today]);
  const viewed = picked ?? home;

  // The plan's rows for the viewed month and for the month before it (whose
  // last pay weeks may have saved ahead for this month's first one).
  const previous = shiftMonth(viewed, -1);
  const splitsHere = useList("BillSplit", { monthKey: monthKeyOf(viewed.year, viewed.month) });
  const splitsBefore = useList("BillSplit", { monthKey: monthKeyOf(previous.year, previous.month) });

  const queries = [settings, incomes, incomeOverrides, bills, billOverrides, personals, yearlyCosts, splitsHere, splitsBefore];
  const failed = queries.some((q) => q.isError);
  const loading = !failed && queries.some((q) => !q.data);

  const model = useMemo(() => {
    if (
      !settings.data || !incomes.data || !incomeOverrides.data || !bills.data || !billOverrides.data ||
      !personals.data || !yearlyCosts.data || !splitsHere.data || !splitsBefore.data
    ) {
      return null;
    }
    return buildOverview(
      {
        settings: settings.data.find((row) => row.id === "global") ?? {},
        incomes: incomes.data,
        incomeOverrides: incomeOverrides.data,
        bills: bills.data,
        billOverrides: billOverrides.data,
        personals: personals.data,
        yearlyCosts: yearlyCosts.data,
        splitRows: [...splitsBefore.data, ...splitsHere.data],
      },
      viewed,
      today,
    );
  }, [
    settings.data, incomes.data, incomeOverrides.data, bills.data, billOverrides.data,
    personals.data, yearlyCosts.data, splitsHere.data, splitsBefore.data,
    // `viewed` is the picker's state or the memoised `home`: the same object until the month changes.
    viewed, today,
  ]);

  return {
    loading,
    failed,
    noIncome: !loading && !failed && !primaryIncomeOf(incomes.data ?? []),
    viewed,
    home,
    model,
  };
}
