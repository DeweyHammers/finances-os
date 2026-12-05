/**
 * The phone's Overview against the desktop's, pay week by pay week.
 *
 * Piece 5 of plans/phone-app.md is done when "the phone's numbers equal the
 * desktop's for every pay week". Both apps call the same calculations
 * (renderer/lib/overview-model.ts), so what could still differ is the
 * PLUMBING around them — which rows each app reads and how it hands them
 * over. So this test does not compare two calls of one function. It compares:
 *
 *   the DESKTOP  its real sections (CashFlowOverview, BillsOverview,
 *                PersonalOverview) rendered the way OverviewPage renders
 *                them — with EVERY BillSplit row of every month — and read
 *                back from the screen as text;
 *   the PHONE    the model `useOverview` builds from what its own `useList`
 *                reads answer — only the viewed month's BillSplit rows and the
 *                month before's.
 *
 * For each pay week of three months, the desktop's text must be exactly what
 * the phone's model says (income, expenses, surplus; every bill card with its
 * "Split · Dec 1st" / "Saved $600.00" / "Usually $65.00" lines; every
 * personal card). The fixture has an IncomeOverride and a BillOverride case in
 * it, as the plan asks.
 *
 * Generic data only (overview.fixture.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, renderHook, within } from "@testing-library/react";
import { BillsOverview } from "../../../renderer/components/dashboard/BillsOverview";
import { CashFlowOverview } from "../../../renderer/components/dashboard/CashFlowOverview";
import { PersonalOverview } from "../../../renderer/components/dashboard/PersonalOverview";
import {
  effectiveOverviewSettings,
  personalCardSubtitle,
  splitPersonalSubtitle,
} from "../../../renderer/lib/overview-model";
import type { PayPeriod } from "../../../renderer/lib/pay-period-utils";
import { FIXTURE_ROWS, FIXTURE_TODAY, fixtureList } from "./overview.fixture";
import {
  buildOverview,
  monthOfCurrentPayWeek,
  useOverview,
  type MonthRef,
  type OverviewModel,
  type OverviewRows,
  type OverviewWeek,
} from "./overview";

// The phone reads through `useList`; here it answers from the fixture, and
// remembers what it was asked (one test checks WHICH BillSplit rows are read).
const { useListMock } = vi.hoisted(() => ({ useListMock: vi.fn() }));
vi.mock("./queries", () => ({ useList: useListMock }));

beforeEach(() => {
  // The desktop sections ask `new Date()` themselves.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXTURE_TODAY);
  useListMock.mockReset();
  useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) => ({
    data: fixtureList(resource, query),
    isError: false,
  }));
});
afterEach(() => {
  vi.useRealTimers();
});

// ── The phone's side ─────────────────────────────────────────────────────────

/** The model the phone's Overview screen draws for a month. */
function phoneModel(viewed: MonthRef): OverviewModel {
  const { result } = renderHook(() => useOverview(viewed, FIXTURE_TODAY));
  expect(result.current.loading).toBe(false);
  expect(result.current.failed).toBe(false);
  expect(result.current.model).not.toBeNull();
  return result.current.model!;
}

// ── The desktop's side ───────────────────────────────────────────────────────

/** The props OverviewPage hands its sections: every row of every list. */
function desktopProps(viewed: MonthRef) {
  const settings = FIXTURE_ROWS.AppSettings[0];
  const incomes = FIXTURE_ROWS.Income as any[];
  const primaryIncome = incomes.find((income) => income.isPrimary);
  return {
    settings: effectiveOverviewSettings(settings, primaryIncome),
    bills: FIXTURE_ROWS.Bill as any[],
    billOverrides: FIXTURE_ROWS.BillOverride as any[],
    personalBills: FIXTURE_ROWS.Personal as any[],
    incomes,
    incomeOverrides: FIXTURE_ROWS.IncomeOverride as any[],
    viewYear: viewed.year,
    viewMonth: viewed.month,
    // OverviewPage's own mapping of the BillSplit rows (ALL months).
    splits: FIXTURE_ROWS.BillSplit.map((r) => ({
      billId: String(r.billId),
      monthKey: String(r.monthKey),
      weekIndex: Number(r.weekIndex),
      amountCents: Number(r.amountCents),
      occurrenceCoord: Number(r.occurrenceCoord ?? 0),
    })),
  };
}

/** Text without any whitespace: the two sides are compared as what they SAY, not how it wraps. */
const squash = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, "");

/** "1,234.50" — how the desktop's cards print dollars. */
const twoDecimals = (dollars: number) =>
  dollars.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "$1,234.50" / "$-12.00" — the desktop's big surplus number ($, sign, digits, decimals). */
function bigAmount(dollars: number) {
  const abs = Math.abs(dollars);
  return `$${dollars < 0 ? "-" : ""}${Math.floor(abs).toLocaleString()}.${abs.toFixed(2).split(".")[1]}`;
}

const periodHeading = (period: PayPeriod) => `${period.label}${period.isCurrent ? "NOW" : ""}${period.dateRange}`;

/** What the desktop's cash-flow card of a pay week must read, said from the phone's model. */
function cashCardText(week: OverviewWeek) {
  const { cash, period } = week;
  const hours = cash.incomeSources.find((source) => source.customLabel)?.customLabel ?? "";
  return squash(
    `${periodHeading(period)}INCOME$${cash.income.toFixed(0)}${hours}EXPENSES$${cash.expenses.toFixed(0)}Surplus${bigAmount(cash.allowance)}`,
  );
}

/** …its Bills block of a pay week … */
function billsBlockText(week: OverviewWeek) {
  const cards = week.bills
    .map((card) => `${card.row.bill.name}${card.text.subtitleLines.join("")}$${twoDecimals(card.row.amountCents / 100)}`)
    .join("");
  return squash(`${periodHeading(week.period)}TOTAL:$${twoDecimals(week.billsSubtotalCents / 100)}${cards}`);
}

/** … and its Personal block. */
function personalBlockText(week: OverviewWeek) {
  const fixed = week.personal.fixed
    .map((item) => `${item.name}${personalCardSubtitle(item) ?? ""}$${twoDecimals(Number(item.amount))}`)
    .join("");
  const split = week.personal.splits
    .map(({ bill, cents }) => `${bill.name}${splitPersonalSubtitle(bill)}$${twoDecimals(cents / 100)}`)
    .join("");
  return squash(`${periodHeading(week.period)}TOTAL:$${twoDecimals(week.personal.subtotal)}${fixed}${split}`);
}

const MONTHS = [
  { name: "October 2026 (a past month)", year: 2026, month: 9 },
  { name: "November 2026 (the current month)", year: 2026, month: 10 },
  { name: "December 2026 (a future month)", year: 2026, month: 11 },
];

describe.each(MONTHS)("phone Overview == desktop Overview — $name", ({ year, month }) => {
  const viewed: MonthRef = { year, month };

  it("cash flow: every pay week's income, expenses and surplus, and the month's surplus", () => {
    const model = phoneModel(viewed);
    const { container } = render(<CashFlowOverview {...desktopProps(viewed)} />);

    for (const week of model.weeks) {
      const card = within(container).getByText(week.period.label).closest(".MuiPaper-root");
      expect(squash(card?.textContent), week.period.label).toBe(cashCardText(week));
    }
    // The last card of the row is the month's total.
    expect(squash(container.textContent).endsWith(`MonthlySurplusTotal${bigAmount(model.monthSurplus)}`)).toBe(true);
  });

  it("bills: the same cards in every pay week, word for word", () => {
    const model = phoneModel(viewed);
    const { container } = render(<BillsOverview {...desktopProps(viewed)} />);

    for (const week of model.weeks) {
      const heading = within(container).queryByText(week.period.label);
      if (week.bills.length === 0) {
        // A pay week without bills has no block on the desktop.
        expect(heading, week.period.label).toBeNull();
        continue;
      }
      const block = heading?.closest('[class*="MuiGrid-root"]');
      expect(squash(block?.textContent), week.period.label).toBe(billsBlockText(week));
    }
  });

  it("personal: the same cards in every pay week, word for word", () => {
    const model = phoneModel(viewed);
    const { container } = render(<PersonalOverview {...desktopProps(viewed)} />);

    for (const week of model.weeks) {
      const heading = within(container).queryByText(week.period.label);
      if (week.personal.fixed.length === 0 && week.personal.splits.length === 0) {
        expect(heading, week.period.label).toBeNull();
        continue;
      }
      const block = heading?.closest('[class*="MuiGrid-root"]');
      expect(squash(block?.textContent), week.period.label).toBe(personalBlockText(week));
    }
  });
});

// The comparison above would also pass if both sides were wrong together or
// the fixture drew nothing. These pin November's actual content.
describe("the phone's model of November 2026, in numbers", () => {
  const NOVEMBER: MonthRef = { year: 2026, month: 10 };
  /** A week's bill cards as [name, cents, …lines]. */
  const billCards = (week: OverviewWeek) =>
    week.bills.map((card) => [card.row.bill.name, card.row.amountCents, ...card.text.subtitleLines]);

  it("has four pay weeks and knows which one is now", () => {
    const model = phoneModel(NOVEMBER);
    expect(model.weeks.map((week) => week.period.dateRange)).toEqual([
      "Nov 4 – Nov 10",
      "Nov 11 – Nov 17",
      "Nov 18 – Nov 24",
      "Nov 25 – Dec 1",
    ]);
    expect(model.currentWeek?.period.key).toBe("P3");
  });

  it("income: a second income where its payday falls, and the 32-hour week (IncomeOverride)", () => {
    const [p1, p2, p3, p4] = phoneModel(NOVEMBER).weeks;
    expect(p1.cash.incomeSources).toEqual([
      { name: "Paycheck", amount: 700 },
      { name: "Side job", amount: 80 },
    ]);
    // Nov 11's paycheck was set to 32 hours: $556 instead of $700.
    expect(p2.cash.incomeSources).toEqual([{ name: "Paycheck", amount: 556, customLabel: "32 hrs" }]);
    expect(p2.cash.income).toBe(556);
    expect(p3.cash.income).toBe(780);
    expect(p4.cash.income).toBe(700);
  });

  it("bills: split, saved ahead, skipped, a temporary amount and a temporary $0 (BillOverride)", () => {
    const [p1, p2, p3, p4] = phoneModel(NOVEMBER).weeks;
    // $10 here + the $5 October saved ahead = the whole $15.
    expect(billCards(p1)).toEqual([["Streaming", 1000, "Split · 4th", "Saved $15.00"]]);
    expect(billCards(p2)).toEqual([
      ["Phone plan", 6000, "Due 12th"],
      ["Rent", 30000, "Split · Dec 1st"],
    ]);
    expect(billCards(p3)).toEqual([
      ["Gym", 0, "Due 19th", "Skipped · added after payday"],
      ["Internet", 4000, "Due 20th", "Usually $65.00"],
      ["Rent", 30000, "Split · Dec 1st", "Saved $600.00"],
    ]);
    expect(billCards(p4)).toEqual([
      ["Storage unit", 0, "Due 26th", "Usually $90.00"],
      ["Rent", 30000, "Split · Dec 1st", "Saved $900.00"],
      ["Streaming", 600, "Split · Dec 4th"],
    ]);
    expect(p3.bills[0].text.isSkipped).toBe(true);
    expect(p4.bills[0].text.isNoCharge).toBe(true);
    expect(p4.bills[2].row.isPreSave).toBe(true);
    expect(p3.billsSubtotalCents).toBe(34000);
  });

  it("personal: every week, a pinned week and a split across the month", () => {
    const model = phoneModel(NOVEMBER);
    expect(model.weeks.map((week) => week.personal.fixed.map((item) => item.name))).toEqual([
      ["Gas"],
      ["Gas", "Haircut"],
      ["Gas"],
      ["Gas"],
    ]);
    // Fun money's $120 is spread over the month — all of it, wherever there is room.
    const funMoneyCents = model.weeks.flatMap((week) => week.personal.splits).reduce((sum, slice) => sum + slice.cents, 0);
    expect(funMoneyCents).toBe(12000);
  });

  it("the three summary numbers", () => {
    const { totals } = phoneModel(NOVEMBER);
    // Rent 900 + Streaming 15 + Phone 60 + Gym 35 + Internet 40 (temporary) + Storage 0 (temporary).
    expect(totals.billsMonthly).toBe(1050);
    // Gas 40 × 4 pay weeks + Haircut 30 + Fun money 120.
    expect(totals.personalMonthly).toBe(310);
    expect(totals.yearly).toBe(240);
  });

  it("a week the income cannot cover has a negative surplus (October's last)", () => {
    const october = phoneModel({ year: 2026, month: 9 });
    const last = october.weeks[october.weeks.length - 1];
    expect(billCards(last)).toEqual([
      ["Rent", 90000, "Due Nov 1st"],
      ["Streaming", 500, "Split · Nov 4th"],
    ]);
    expect(last.cash.allowance).toBeLessThan(0);
  });
});

describe("which rows the phone reads", () => {
  it("asks for the BillSplit rows of the viewed month and the month before — not the whole plan", () => {
    phoneModel({ year: 2026, month: 10 });
    const splitQueries = useListMock.mock.calls.filter(([resource]) => resource === "BillSplit").map(([, query]) => query);
    expect(new Set(splitQueries.map((query) => JSON.stringify(query)))).toEqual(
      new Set(['{"monthKey":"2026-11"}', '{"monthKey":"2026-10"}']),
    );
  });

  it("needs the month before: without it, what was saved ahead is missing", () => {
    const rows = (splitRows: Record<string, unknown>[]): OverviewRows => ({
      settings: FIXTURE_ROWS.AppSettings[0],
      incomes: FIXTURE_ROWS.Income,
      incomeOverrides: FIXTURE_ROWS.IncomeOverride,
      bills: FIXTURE_ROWS.Bill,
      billOverrides: FIXTURE_ROWS.BillOverride,
      personals: FIXTURE_ROWS.Personal,
      yearlyCosts: FIXTURE_ROWS.YearlyCost,
      splitRows,
    });
    const november: MonthRef = { year: 2026, month: 10 };
    const streaming = (model: OverviewModel | null) => model!.weeks[0].bills.find((card) => card.row.bill.name === "Streaming")!;

    const withBoth = buildOverview(rows(FIXTURE_ROWS.BillSplit), november, FIXTURE_TODAY);
    expect(streaming(withBoth).row.priorViewSavedCents).toBe(500);

    const novemberOnly = FIXTURE_ROWS.BillSplit.filter((row) => row.monthKey === "2026-11");
    const without = buildOverview(rows(novemberOnly), november, FIXTURE_TODAY);
    expect(streaming(without).row.priorViewSavedCents).toBe(0);
  });

  it("says so when there is no primary income, and while a list is still on its way", () => {
    useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) => ({
      data: resource === "Income" ? [] : fixtureList(resource, query),
      isError: false,
    }));
    const noIncome = renderHook(() => useOverview(null, FIXTURE_TODAY)).result.current;
    expect(noIncome).toMatchObject({ loading: false, noIncome: true, model: null });

    useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) => ({
      data: resource === "BillSplit" ? undefined : fixtureList(resource, query),
      isError: false,
    }));
    const loading = renderHook(() => useOverview(null, FIXTURE_TODAY)).result.current;
    expect(loading).toMatchObject({ loading: true, noIncome: false, model: null });

    useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) => ({
      data: resource === "Bill" ? undefined : fixtureList(resource, query),
      isError: resource === "Bill",
    }));
    const failed = renderHook(() => useOverview(null, FIXTURE_TODAY)).result.current;
    expect(failed).toMatchObject({ loading: false, failed: true, model: null });
  });
});

describe("the month the tab opens on", () => {
  const incomes = FIXTURE_ROWS.Income;

  it("is the calendar month once its first payday has come", () => {
    expect(monthOfCurrentPayWeek(incomes, new Date(2026, 10, 18, 12))).toEqual({ year: 2026, month: 10 });
    // Wed Dec 2 is December's first payday.
    expect(monthOfCurrentPayWeek(incomes, new Date(2026, 11, 2, 12))).toEqual({ year: 2026, month: 11 });
  });

  it("is the month BEFORE on the days before the first payday: today's pay week is that month's last", () => {
    // Tue Dec 1 still belongs to "Nov 25 – Dec 1".
    expect(monthOfCurrentPayWeek(incomes, new Date(2026, 11, 1, 12))).toEqual({ year: 2026, month: 10 });
    // Across a year's end: Fri Jan 1 2027 belongs to "Dec 30 – Jan 5".
    expect(monthOfCurrentPayWeek(incomes, new Date(2027, 0, 1, 12))).toEqual({ year: 2026, month: 11 });
  });

  it("is the calendar month when there is no primary income", () => {
    expect(monthOfCurrentPayWeek([], new Date(2026, 11, 1, 12))).toEqual({ year: 2026, month: 11 });
  });

  it("opens the hook there when no month was picked", () => {
    const { result } = renderHook(() => useOverview(null, new Date(2026, 11, 1, 12)));
    expect(result.current.viewed).toEqual({ year: 2026, month: 10 });
    expect(result.current.home).toEqual({ year: 2026, month: 10 });
  });
});
