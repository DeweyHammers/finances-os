/**
 * costs-model — the WORDS of the three cost lists (Bills, Personal, Yearly
 * Costs), as pure functions.
 *
 * The desktop's list pages (components/bills/list.tsx, personal/list.tsx,
 * yearly-costs/list.tsx) and the phone app's Costs tab (phone/src/screens/
 * costs/) both call these, so a bill's due day, a personal expense's cadence,
 * a yearly cost's date, the amber "temporary amount" line and the empty-state
 * texts read the same on both devices. They were written inline in the three
 * list pages until Dec 2026 and moved here unchanged when the phone's Costs
 * tab was built (plans/phone-app.md, piece 7).
 *
 * The TOTALS of the three lists are not here: they are the Overview's three
 * summary tiles and live in overview-model.ts (`billsMonthlyTotal`,
 * `personalMonthlyTotal`, `yearlyCostsTotal`).
 *
 * No React, no MUI — only strings and comparisons. Pinned by costs-model.test.ts.
 */
import { getOrdinal } from "./date-utils";
import { formatDollars } from "./cents";
import { SHORT_MONTHS } from "./constants";
import { formatBillOverrideRange, groupBillOverrideRanges } from "./bill-overrides";
import type { BillOverrideLike } from "./pay-period-utils";

/** "15th" for 15 — a day of the month with its ordinal suffix. */
export function dayWithOrdinal(day: unknown): string {
  return `${day}${getOrdinal(Number(day))}`;
}

/**
 * The amber line under a bill's regular amount while the bill has a temporary
 * amount in `thisMonth` (YYYYMM) or later: "$50.00 · Dec 2026 – Feb 2027".
 * Only the first run is spelled out; further ones (the data can hold them,
 * the editor no longer creates them) are counted: "… +1 more". `null` when
 * the bill is at its regular amount from this month on.
 */
export function billTemporaryAmountLine(
  overrides: readonly (BillOverrideLike & { id?: string | null })[] | undefined | null,
  billId: string,
  thisMonth: number,
): string | null {
  const ranges = groupBillOverrideRanges(overrides, billId, thisMonth);
  if (ranges.length === 0) return null;
  const more = ranges.length > 1 ? ` +${ranges.length - 1} more` : "";
  return `${formatDollars(ranges[0].amount)} · ${formatBillOverrideRange(ranges[0])}${more}`;
}

/** The fields of a Personal row that decide when it comes out. */
export interface PersonalScheduleFields {
  repeatWeekly?: unknown;
  splitAcrossWeeks?: unknown;
  weekOfMonth?: unknown;
  dueDate?: unknown;
}

/** How a personal expense's cadence is shown. */
export interface PersonalSchedule {
  /** "Split monthly", "Every week", "Week 2" or "Due 5th". */
  text: string;
  /**
   * True for the three pay-week cadences, which the lists draw as an indigo
   * chip; false for a plain day of the month ("Due 5th"), drawn as grey text.
   */
  chip: boolean;
}

/**
 * When a personal expense comes out, in the list's words. A row can carry
 * several of the fields at once (a weekly item still has a `dueDate`), so the
 * order decides: split > weekly > pay week N > day of the month.
 */
export function personalSchedule(row: PersonalScheduleFields): PersonalSchedule {
  if (row.splitAcrossWeeks) return { text: "Split monthly", chip: true };
  if (row.repeatWeekly) return { text: "Every week", chip: true };
  if (row.weekOfMonth != null) return { text: `Week ${row.weekOfMonth}`, chip: true };
  return { text: `Due ${dayWithOrdinal(row.dueDate)}`, chip: false };
}

/** The month (1–12) and day of a yearly cost. */
export interface YearlyCostDateFields {
  month?: unknown;
  day?: unknown;
}

/** "Mar 15" for month 3, day 15; "-" while either is missing. */
export function yearlyCostDate(row: YearlyCostDateFields): string {
  if (!row.month || !row.day) return "-";
  return `${SHORT_MONTHS[Number(row.month) - 1]} ${row.day}`;
}

/** Calendar order for yearly costs: by month, then by day (a missing one sorts first). */
export function compareYearlyCosts(a: YearlyCostDateFields, b: YearlyCostDateFields): number {
  const monthA = Number(a.month) || 0;
  const monthB = Number(b.month) || 0;
  if (monthA !== monthB) return monthA - monthB;
  return (Number(a.day) || 0) - (Number(b.day) || 0);
}

/** What a list says while it has no rows: a headline and what the list is for. */
export interface CostsEmptyWords {
  title: string;
  description: string;
}

/** The three lists' empty-state texts. */
export const COSTS_EMPTY_WORDS: Record<"bills" | "personal" | "yearly", CostsEmptyWords> = {
  bills: {
    title: "No bills yet",
    description:
      "Add the bills you pay every month, like rent, utilities, phone and insurance. Finances OS uses each due date to work out which paycheck should cover it, so nothing sneaks up on you.",
  },
  personal: {
    title: "No personal expenses yet",
    description:
      "Personal expenses are your everyday spending: groceries, gas, fun money. Setting them here reserves an allowance from every paycheck, so you can see what is truly left over.",
  },
  yearly: {
    title: "No yearly costs yet",
    description:
      "Some costs come once a year: car registration, memberships, holiday gifts. Track them here so a big annual bill never catches you off guard.",
  },
};
