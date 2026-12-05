/**
 * costs.ts — everything the Costs tab shows, as plain data, plus the hook
 * that reads it (plans/phone-app.md → "Screens" 4).
 *
 * Three lists, each with its total:
 *   Bills          name · amount · "Due 15th" (+ the amber temporary-amount line)
 *   Personal       name · amount · cadence ("Every Week", "Week 2", "Due 5th")
 *   Yearly costs   name · amount · "Mar 15"
 *
 * NO WORDING AND NO ARITHMETIC OF ITS OWN:
 *   - a row's words come from renderer/lib/costs-model.ts, which the desktop's
 *     three list pages call too;
 *   - the three totals are the Overview's summary tiles
 *     (renderer/lib/overview-model.ts), asked for THIS calendar month — so the
 *     Bills total counts each bill at what it costs this month (a temporary
 *     amount instead of the regular one), and the Personal total counts an
 *     "Every Week" item once per pay week this month has.
 * This file only reads the rows, orders them as the desktop's lists do and
 * turns dollars into cents for the screen.
 *
 * Read-only: nothing here writes.
 */
import { useMemo } from "react";
import { toCents } from "../../../renderer/lib/cents";
import {
  billTemporaryAmountLine,
  compareYearlyCosts,
  dayWithOrdinal,
  personalSchedule,
  yearlyCostDate,
} from "../../../renderer/lib/costs-model";
import {
  billsMonthlyTotal,
  personalMonthlyTotal,
  viewPayWeekCount,
  yearlyCostsTotal,
} from "../../../renderer/lib/overview-model";
import { billMonthKey, formatBillMonth } from "../../../renderer/lib/pay-period-utils";
import { primaryIncomeOf } from "./overview";
import { useList } from "./queries";

/** A row as the data layer returns it (through JSON, like the desktop's API). */
type Row = Record<string, unknown>;

/** The rows the Costs tab is built from. */
export interface CostsRows {
  bills: Row[];
  billOverrides: Row[];
  personals: Row[];
  yearlyCosts: Row[];
  /** Only the primary income's payday is used: it says how many pay weeks this month has. */
  incomes: Row[];
}

export interface BillCost {
  id: string;
  name: string;
  /** The REGULAR amount, in cents — what the desktop's list shows on the first line. */
  amountCents: number;
  /** "Due 15th" */
  due: string;
  /** "$40.00 · Dec 2026 – Feb 2027" while a temporary amount applies this month or later, else null. */
  temporary: string | null;
}

export interface PersonalCost {
  id: string;
  name: string;
  amountCents: number;
  /** "Every Week", "Split Monthly", "Week 2" or "Due 5th". */
  cadence: string;
  /** True for the pay-week cadences (drawn as a chip), false for a plain day of the month. */
  cadenceIsChip: boolean;
}

export interface YearlyCost {
  id: string;
  name: string;
  amountCents: number;
  /** "Mar 15" */
  date: string;
}

export interface CostsModel {
  /** This calendar month as the totals' notes name it: "Dec 2026". */
  monthLabel: string;
  bills: {
    rows: BillCost[];
    /** Per month, each bill at THIS month's amount (cents). */
    totalCents: number;
    /** Per month at the regular amounts (cents) — differs from the total while a temporary amount applies this month. */
    regularTotalCents: number;
  };
  personal: {
    rows: PersonalCost[];
    /** Per month: one-off amounts plus every weekly amount × this month's pay weeks (cents). */
    totalCents: number;
    /** How many pay weeks this month has (4 without a primary income). */
    payWeekCount: number;
    /** Whether any item comes out of every pay week — only then does the pay-week count matter. */
    hasWeekly: boolean;
  };
  yearly: {
    rows: YearlyCost[];
    /** Per YEAR (cents). */
    totalCents: number;
  };
}

/** A list in a new order, ties left as the database returned them (Array.sort is stable). */
const sorted = <T,>(rows: T[], compare: (a: T, b: T) => number): T[] => [...rows].sort(compare);

/** The Costs tab's three lists and totals for the month `today` is in. */
export function buildCosts(rows: CostsRows, today: Date): CostsModel {
  const year = today.getFullYear();
  const month = today.getMonth();
  const thisMonth = billMonthKey(year, month);

  // Bills by due day, like the desktop's Bills page.
  const bills = sorted(rows.bills, (a, b) => Number(a.dueDate) - Number(b.dueDate)).map(
    (bill): BillCost => ({
      id: String(bill.id),
      name: String(bill.name ?? ""),
      amountCents: toCents(Number(bill.amount) || 0),
      due: `Due ${dayWithOrdinal(bill.dueDate)}`,
      temporary: billTemporaryAmountLine(rows.billOverrides, String(bill.id), thisMonth),
    }),
  );

  // Personal expenses in the order the database returns them (the desktop's page has no sorter either).
  const personals = rows.personals.map((personal): PersonalCost => {
    const schedule = personalSchedule(personal);
    return {
      id: String(personal.id),
      name: String(personal.name ?? ""),
      amountCents: toCents(Number(personal.amount) || 0),
      cadence: schedule.text,
      cadenceIsChip: schedule.chip,
    };
  });
  const payWeekCount = viewPayWeekCount(primaryIncomeOf(rows.incomes), year, month, today);

  // Yearly costs in calendar order, like the desktop's Yearly Costs page.
  const yearly = sorted(rows.yearlyCosts, compareYearlyCosts).map(
    (cost): YearlyCost => ({
      id: String(cost.id),
      // The desktop's list trims the name too.
      name: String(cost.name ?? "").trim(),
      amountCents: toCents(Number(cost.amount) || 0),
      date: yearlyCostDate(cost),
    }),
  );

  return {
    monthLabel: formatBillMonth(thisMonth),
    bills: {
      rows: bills,
      totalCents: toCents(billsMonthlyTotal(rows.bills, rows.billOverrides, year, month)),
      // The same sum with no temporary amounts at all = the regular total.
      regularTotalCents: toCents(billsMonthlyTotal(rows.bills, [], year, month)),
    },
    personal: {
      rows: personals,
      totalCents: toCents(personalMonthlyTotal(rows.personals, payWeekCount)),
      payWeekCount,
      hasWeekly: rows.personals.some((personal) => Boolean(personal.repeatWeekly)),
    },
    yearly: {
      rows: yearly,
      totalCents: toCents(yearlyCostsTotal(rows.yearlyCosts)),
    },
  };
}

export interface CostsData {
  /** The first answers are still on their way. */
  loading: boolean;
  /** A read failed; the status line offers the retry. */
  failed: boolean;
  model: CostsModel | null;
}

/**
 * Reads and builds the Costs tab. Five plain list reads — the same questions
 * the Overview and the Plan ask, so on a phone that has opened either of
 * those they are answered from TanStack Query's cache.
 */
export function useCosts(today: Date): CostsData {
  const bills = useList("Bill");
  const billOverrides = useList("BillOverride");
  const personals = useList("Personal");
  const yearlyCosts = useList("YearlyCost");
  const incomes = useList("Income");

  const queries = [bills, billOverrides, personals, yearlyCosts, incomes];
  const failed = queries.some((q) => q.isError);
  const loading = !failed && queries.some((q) => !q.data);

  const model = useMemo(() => {
    if (!bills.data || !billOverrides.data || !personals.data || !yearlyCosts.data || !incomes.data) return null;
    return buildCosts(
      {
        bills: bills.data,
        billOverrides: billOverrides.data,
        personals: personals.data,
        yearlyCosts: yearlyCosts.data,
        incomes: incomes.data,
      },
      today,
    );
  }, [bills.data, billOverrides.data, personals.data, yearlyCosts.data, incomes.data, today]);

  return { loading, failed, model };
}
