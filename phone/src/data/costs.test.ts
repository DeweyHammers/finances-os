/**
 * The Costs tab's data (buildCosts): three lists in the desktop's order, each
 * row in the desktop's words, each total the number the Overview shows.
 *
 * The household is the Overview tests' made-up one (overview.fixture.ts);
 * "today" is Wed Nov 18 2026. In November the Internet costs $40 instead of
 * $65 and the Storage unit $0 instead of $90 (temporary amounts), and the
 * month has four Wednesday paydays.
 */
import { describe, expect, it } from "vitest";
import { buildCosts, type CostsRows } from "./costs";
import { buildOverview } from "./overview";
import { FIXTURE_ROWS, FIXTURE_TODAY } from "./overview.fixture";

const ROWS: CostsRows = {
  bills: FIXTURE_ROWS.Bill,
  billOverrides: FIXTURE_ROWS.BillOverride,
  personals: FIXTURE_ROWS.Personal,
  yearlyCosts: FIXTURE_ROWS.YearlyCost,
  incomes: FIXTURE_ROWS.Income,
};

/** The Overview of a month, for the three summary numbers the Costs tab must repeat. */
const overviewTotals = (year: number, month: number, today: Date) =>
  buildOverview(
    {
      settings: FIXTURE_ROWS.AppSettings[0],
      incomes: FIXTURE_ROWS.Income,
      incomeOverrides: FIXTURE_ROWS.IncomeOverride,
      bills: FIXTURE_ROWS.Bill,
      billOverrides: FIXTURE_ROWS.BillOverride,
      personals: FIXTURE_ROWS.Personal,
      yearlyCosts: FIXTURE_ROWS.YearlyCost,
      splitRows: FIXTURE_ROWS.BillSplit,
    },
    { year, month },
    today,
  )!.totals;

describe("buildCosts — bills", () => {
  it("lists the bills by due day with their regular amount", () => {
    const { rows } = buildCosts(ROWS, FIXTURE_TODAY).bills;
    expect(rows.map((bill) => [bill.name, bill.amountCents, bill.due])).toEqual([
      ["Rent", 90000, "Due 1st"],
      ["Streaming", 1500, "Due 4th"],
      ["Phone plan", 6000, "Due 12th"],
      ["Gym", 3500, "Due 19th"],
      ["Internet", 6500, "Due 20th"],
      ["Storage unit", 9000, "Due 26th"],
    ]);
  });

  it("sorts by due day whatever order the database returns, ties in the database's order", () => {
    const shuffled = [
      { id: "b", name: "Second on the 5th", amount: 10, dueDate: 5 },
      { id: "c", name: "Late", amount: 10, dueDate: 28 },
      { id: "a", name: "First on the 5th", amount: 10, dueDate: 5 },
      { id: "d", name: "Early", amount: 10, dueDate: 1 },
    ];
    const { rows } = buildCosts({ ...ROWS, bills: shuffled, billOverrides: [] }, FIXTURE_TODAY).bills;
    expect(rows.map((bill) => bill.id)).toEqual(["d", "b", "a", "c"]);
  });

  it("carries the temporary-amount line only on the bills that have one", () => {
    const { rows } = buildCosts(ROWS, FIXTURE_TODAY).bills;
    expect(Object.fromEntries(rows.map((bill) => [bill.name, bill.temporary]))).toEqual({
      Rent: null,
      Streaming: null,
      "Phone plan": null,
      Gym: null,
      Internet: "$40.00 · Nov 2026 – Dec 2026",
      "Storage unit": "$0.00 · Nov 2026",
    });
  });

  it("drops a temporary amount once its months are over", () => {
    // January 2027: the Internet's run ended in December, the Storage unit's in November.
    const { rows } = buildCosts(ROWS, new Date(2027, 0, 13, 12)).bills;
    expect(rows.every((bill) => bill.temporary === null)).toBe(true);
  });

  it("totals the bills at THIS month's amounts, and keeps the regular total beside it", () => {
    const november = buildCosts(ROWS, FIXTURE_TODAY).bills;
    // 900 + 15 + 60 + 35 + 40 (not 65) + 0 (not 90)
    expect(november.totalCents).toBe(105000);
    expect(november.regularTotalCents).toBe(116500);

    // December: only the Internet is still at $40.
    const december = buildCosts(ROWS, new Date(2026, 11, 9, 12)).bills;
    expect(december.totalCents).toBe(114000);

    // January: everything back at its regular amount.
    const january = buildCosts(ROWS, new Date(2027, 0, 13, 12)).bills;
    expect(january.totalCents).toBe(january.regularTotalCents);
  });

  it("without the BillOverride rows the total would be the regular one (why they are read)", () => {
    const blind = buildCosts({ ...ROWS, billOverrides: [] }, FIXTURE_TODAY).bills;
    expect(blind.totalCents).toBe(116500);
    expect(blind.rows.every((bill) => bill.temporary === null)).toBe(true);
  });
});

describe("buildCosts — personal", () => {
  it("lists the expenses in the database's order with their cadence", () => {
    const { rows } = buildCosts(ROWS, FIXTURE_TODAY).personal;
    expect(rows.map((p) => [p.name, p.amountCents, p.cadence, p.cadenceIsChip])).toEqual([
      ["Gas", 4000, "Every Week", true],
      ["Haircut", 3000, "Week 2", true],
      ["Fun money", 12000, "Split Monthly", true],
    ]);
  });

  it("shows a plain day of the month as text, not a chip", () => {
    const personals = [{ id: "p", name: "Lunch club", amount: 25, dueDate: 22, weekOfMonth: null, repeatWeekly: false, splitAcrossWeeks: false }];
    const [row] = buildCosts({ ...ROWS, personals }, FIXTURE_TODAY).personal.rows;
    expect([row.cadence, row.cadenceIsChip]).toEqual(["Due 22nd", false]);
  });

  it("counts an Every Week amount once per pay week of this month", () => {
    // November 2026 has four Wednesdays: 40 × 4 + 30 + 120.
    const november = buildCosts(ROWS, FIXTURE_TODAY).personal;
    expect([november.payWeekCount, november.totalCents, november.hasWeekly]).toEqual([4, 31000, true]);

    // December 2026 has five: 40 × 5 + 30 + 120.
    const december = buildCosts(ROWS, new Date(2026, 11, 9, 12)).personal;
    expect([december.payWeekCount, december.totalCents]).toEqual([5, 35000]);
  });

  it("counts four pay weeks while there is no primary income", () => {
    const personal = buildCosts({ ...ROWS, incomes: [] }, new Date(2026, 11, 9, 12)).personal;
    expect([personal.payWeekCount, personal.totalCents]).toEqual([4, 31000]);
  });

  it("says when nothing comes out weekly", () => {
    const personals = FIXTURE_ROWS.Personal.filter((p) => !p.repeatWeekly);
    expect(buildCosts({ ...ROWS, personals }, FIXTURE_TODAY).personal.hasWeekly).toBe(false);
  });
});

describe("buildCosts — yearly costs", () => {
  const yearlyCosts = [
    { id: "y3", name: "Holiday gifts", amount: 300, month: 12, day: 10 },
    { id: "y1", name: " Car registration ", amount: 240, month: 3, day: 15 },
    { id: "y2", name: "Club membership", amount: 60, month: 3, day: 2 },
  ];

  it("lists them in calendar order with a short date and a trimmed name", () => {
    const { rows } = buildCosts({ ...ROWS, yearlyCosts }, FIXTURE_TODAY).yearly;
    expect(rows.map((cost) => [cost.name, cost.amountCents, cost.date])).toEqual([
      ["Club membership", 6000, "Mar 2"],
      ["Car registration", 24000, "Mar 15"],
      ["Holiday gifts", 30000, "Dec 10"],
    ]);
  });

  it("totals them per year", () => {
    expect(buildCosts({ ...ROWS, yearlyCosts }, FIXTURE_TODAY).yearly.totalCents).toBe(60000);
  });
});

describe("buildCosts — the same numbers as the Overview", () => {
  it.each([
    ["November 2026", new Date(2026, 10, 18, 12)],
    ["December 2026", new Date(2026, 11, 9, 12)],
    ["January 2027", new Date(2027, 0, 13, 12)],
  ])("%s: the three totals are the Overview's summary numbers for that month", (_name, today) => {
    const costs = buildCosts(ROWS, today);
    const overview = overviewTotals(today.getFullYear(), today.getMonth(), today);
    expect(costs.bills.totalCents).toBe(Math.round(overview.billsMonthly * 100));
    expect(costs.personal.totalCents).toBe(Math.round(overview.personalMonthly * 100));
    expect(costs.yearly.totalCents).toBe(Math.round(overview.yearly * 100));
  });

  it("names the month its totals are for", () => {
    expect(buildCosts(ROWS, FIXTURE_TODAY).monthLabel).toBe("Nov 2026");
  });
});

describe("buildCosts — nothing entered yet", () => {
  it("is three empty lists with zero totals", () => {
    const costs = buildCosts({ bills: [], billOverrides: [], personals: [], yearlyCosts: [], incomes: [] }, FIXTURE_TODAY);
    expect([costs.bills.rows, costs.personal.rows, costs.yearly.rows]).toEqual([[], [], []]);
    expect([costs.bills.totalCents, costs.bills.regularTotalCents, costs.personal.totalCents, costs.yearly.totalCents]).toEqual([0, 0, 0, 0]);
    expect(costs.personal.hasWeekly).toBe(false);
  });
});
