/**
 * overview.fixture.ts — a small MADE-UP household for the Overview tests
 * (the repo is public: generic names and round amounts only).
 *
 * It is written as the rows the database returns, one list per resource, and
 * holds one of every case the Overview has to draw. Wednesday paydays; the
 * tests pin "today" to Wed Nov 18 2026, so:
 *
 *   Oct 2026   P1 Oct 7–13 · P2 14–20 · P3 21–27 · P4 Oct 28 – Nov 3
 *   Nov 2026   P1 Nov 4–10 · P2 11–17 · P3 18–24 (NOW) · P4 Nov 25 – Dec 1
 *   Dec 2026   P1 Dec 2–8 · P2 9–15 · P3 16–22 · P4 23–29 · P5 Dec 30 – Jan 5
 *
 * The cases:
 *   - Rent, due the 1st: its Dec 1 payment is saved in three slices across
 *     November's P2–P4 (split cards, "Saved $600.00"); its Nov 1 payment sits
 *     whole in October's P4, which that week's income cannot cover (a
 *     NEGATIVE surplus);
 *   - Streaming, due the 4th: fires in the month's FIRST pay week, so part of
 *     it is saved ahead in the month before (pre-save rows, coord past the
 *     month's end) — the reason the previous month's rows are read at all;
 *   - Internet: a temporary amount ($40 instead of $65) for Nov and Dec;
 *   - Storage unit: a temporary $0 in November (nothing charged — a dimmed
 *     $0.00 card with NO BillSplit row behind it);
 *   - Gym: the optimizer's $0 "skipped" marker in the week that had started;
 *   - Phone plan: a plain bill with no plan rows at all (natural attribution);
 *   - Paycheck: a 32-hour week on Nov 11 and a hand-set amount with no hours
 *     on Dec 16 (IncomeOverride rows); Side job: a second, bi-weekly income;
 *   - Gas every week, a Haircut pinned to week 2, Fun money split across the
 *     month's pay weeks.
 */
type Row = Record<string, unknown>;

/** The pinned "today" of the tests: Wednesday Nov 18 2026, noon. */
export const FIXTURE_TODAY = new Date(2026, 10, 18, 12);

export const FIXTURE_ROWS: Record<string, Row[]> = {
  AppSettings: [{ id: "global", wifeWeeklyTargetCents: 25000, optimizedInputsSig: null }],

  Income: [
    { id: "inc-main", name: "Paycheck", amount: 700, paymentCycle: "WEEKLY", payDay: 3, payWeekOffset: 0, isPrimary: true, baseHours: 40 },
    { id: "inc-side", name: "Side job", amount: 80, paymentCycle: "BI_WEEKLY", payDay: 5, payWeekOffset: 0, isPrimary: false, baseHours: null },
  ],

  IncomeOverride: [
    { id: "io-1", incomeId: "inc-main", payDate: 20261111, amount: 556, hours: 32 },
    { id: "io-2", incomeId: "inc-main", payDate: 20261216, amount: 650, hours: null },
  ],

  Bill: [
    { id: "bill-rent", name: "Rent", amount: 900, dueDate: 1, withdrawalCycle: "Q1", isAutoPay: true, neverSplit: false },
    { id: "bill-stream", name: "Streaming", amount: 15, dueDate: 4, withdrawalCycle: "Q1", isAutoPay: true, neverSplit: false },
    { id: "bill-phone", name: "Phone plan", amount: 60, dueDate: 12, withdrawalCycle: "Q1", isAutoPay: true, neverSplit: false },
    { id: "bill-gym", name: "Gym", amount: 35, dueDate: 19, withdrawalCycle: "Q1", isAutoPay: true, neverSplit: false },
    { id: "bill-net", name: "Internet", amount: 65, dueDate: 20, withdrawalCycle: "Q1", isAutoPay: true, neverSplit: false },
    { id: "bill-store", name: "Storage unit", amount: 90, dueDate: 26, withdrawalCycle: "Q1", isAutoPay: true, neverSplit: false },
  ],

  BillOverride: [
    { id: "bo-1", billId: "bill-net", dueMonth: 202611, amount: 40 },
    { id: "bo-2", billId: "bill-net", dueMonth: 202612, amount: 40 },
    { id: "bo-3", billId: "bill-store", dueMonth: 202611, amount: 0 },
  ],

  BillSplit: [
    // October: $5 saved ahead in its last pay week for Streaming's Nov 4
    // payment (coord 4 + October's 31 days = 35).
    { id: "bs-01", billId: "bill-stream", monthKey: "2026-10", weekIndex: 3, amountCents: 500, occurrenceCoord: 35 },
    // November: the rest of that payment in P1 …
    { id: "bs-02", billId: "bill-stream", monthKey: "2026-11", weekIndex: 0, amountCents: 1000, occurrenceCoord: 4 },
    // … and $6 saved ahead in P4 for the Dec 4 payment (coord 4 + 30 = 34).
    { id: "bs-03", billId: "bill-stream", monthKey: "2026-11", weekIndex: 3, amountCents: 600, occurrenceCoord: 34 },
    // Rent's Dec 1 payment (coord 1 + 30 = 31), saved in three slices.
    { id: "bs-04", billId: "bill-rent", monthKey: "2026-11", weekIndex: 1, amountCents: 30000, occurrenceCoord: 31 },
    { id: "bs-05", billId: "bill-rent", monthKey: "2026-11", weekIndex: 2, amountCents: 30000, occurrenceCoord: 31 },
    { id: "bs-06", billId: "bill-rent", monthKey: "2026-11", weekIndex: 3, amountCents: 30000, occurrenceCoord: 31 },
    // The Gym landed in a pay week that had already started: a $0 marker.
    { id: "bs-07", billId: "bill-gym", monthKey: "2026-11", weekIndex: 2, amountCents: 0, occurrenceCoord: 19 },
    // December: the rest of Streaming's Dec 4 payment.
    { id: "bs-08", billId: "bill-stream", monthKey: "2026-12", weekIndex: 0, amountCents: 900, occurrenceCoord: 4 },
    // A month the Overview never asks for while it shows Oct – Dec; the
    // desktop loads it anyway, the phone must not need it.
    { id: "bs-09", billId: "bill-phone", monthKey: "2027-03", weekIndex: 1, amountCents: 6000, occurrenceCoord: 12 },
  ],

  Personal: [
    { id: "per-gas", name: "Gas", amount: 40, dueDate: 1, weekOfMonth: null, withdrawalCycle: "Q1", repeatWeekly: true, splitAcrossWeeks: false },
    { id: "per-hair", name: "Haircut", amount: 30, dueDate: 1, weekOfMonth: 2, withdrawalCycle: "Q1", repeatWeekly: false, splitAcrossWeeks: false },
    { id: "per-fun", name: "Fun money", amount: 120, dueDate: 1, weekOfMonth: null, withdrawalCycle: "Q1", repeatWeekly: false, splitAcrossWeeks: true },
  ],

  YearlyCost: [{ id: "yc-1", name: "Car registration", amount: 240, month: 3, day: 15 }],
};

/**
 * What `useList(resource, query)` answers from the fixture: the resource's
 * rows, narrowed by the query's `field: value` pairs the way the data layer
 * narrows them (`{ monthKey: "2026-11" }`). The same list object is returned
 * for the same question, as TanStack Query would.
 */
const answers = new Map<string, Row[]>();
export function fixtureList(resource: string, query: Record<string, unknown> = {}): Row[] {
  const key = `${resource}?${JSON.stringify(query)}`;
  let rows = answers.get(key);
  if (!rows) {
    const filters = Object.entries(query).filter(([field]) => !field.startsWith("_"));
    rows = (FIXTURE_ROWS[resource] ?? []).filter((row) => filters.every(([field, value]) => row[field] === value));
    answers.set(key, rows);
  }
  return rows;
}
