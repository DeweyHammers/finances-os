/**
 * overview.ts — the hook that reads everything the Overview tab shows for one
 * month (plans/phone-app.md → "Screens" 1).
 *
 * NO ARITHMETIC LIVES HERE. Every number and every word comes from
 * renderer/lib/overview-model.ts, and `buildOverview` — which runs those
 * calculations for one month and hands back one object per pay week — is
 * renderer/lib/overview-build.ts, the function the desktop's Overview calls
 * too (it was written here first and moved there with the graphite redesign).
 * This file reads the rows, decides which month to open on, and passes the
 * builder's names on so the phone's screens have one place to import from.
 *
 * What the reading must get right (pinned by overview.parity.test.tsx):
 *   - the helpers read the viewed month's BillSplit rows AND the month
 *     before's (what it saved ahead for this month's first pay week), so both
 *     are fetched — but not all 36 planned months, as the desktop does: the
 *     phone reads over the network;
 *   - IncomeOverride and BillOverride rows must reach the builder (a short
 *     week, a temporary bill amount).
 *
 * Read-only: nothing here writes.
 */
import { useEffect, useMemo, useState } from "react";
import { buildOverview, primaryIncomeOf, type MonthRef, type OverviewModel } from "../../../renderer/lib/overview-build";
import { effectiveOverviewSettings, resolveOverviewView } from "../../../renderer/lib/overview-model";
import { monthKeyOf } from "../../../renderer/lib/pay-period-utils";
import { useList } from "./queries";

export * from "../../../renderer/lib/overview-build";

/** A row as the data layer returns it (through JSON, like the desktop's API). */
type Row = Record<string, unknown>;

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
