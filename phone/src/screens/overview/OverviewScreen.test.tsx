/**
 * The Overview tab as it is drawn (OverviewScreen + WeekCard).
 *
 * data/overview.parity.test.tsx proves the phone's MODEL says what the
 * desktop's sections show. This file closes the chain: the screen prints that
 * model — every pay week's money, every bill and personal row with its lines —
 * and behaves as the plan describes: it opens on today's pay week, every
 * other week of the month is one tap on its bar, a month picker, nothing to
 * edit.
 *
 * One pay week is on screen at a time (the redesign of Dec 2026; before it the
 * weeks were a list of cards that opened and closed): the week's own card
 * (`week-card`), then its bills (`week-bills`) and its personal items
 * (`week-personal`) as cards of their own.
 *
 * `useList` answers from the made-up household in data/overview.fixture.ts;
 * "today" is Wed Nov 18 2026 (pay week 3 of November).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { formatMoney, formatWholeDollars } from "../../../../renderer/lib/cents";
import { personalCardSubtitle, splitPersonalSubtitle } from "../../../../renderer/lib/overview-model";
import { FIXTURE_ROWS, FIXTURE_TODAY, fixtureList } from "../../data/overview.fixture";
import { buildOverview, type MonthRef, type OverviewModel, type OverviewWeek } from "../../data/overview";
import { OverviewScreen } from "./OverviewScreen";

const { useListMock } = vi.hoisted(() => ({ useListMock: vi.fn() }));
vi.mock("../../data/queries", () => ({ useList: useListMock }));

/** `useList` answering from the fixture, with some resources replaced (`undefined` = still loading). */
function answerFromFixture(replaced: Record<string, { data?: unknown[]; isError?: boolean }> = {}) {
  useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) =>
    resource in replaced ? { isError: false, ...replaced[resource] } : { data: fixtureList(resource, query), isError: false },
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXTURE_TODAY);
  useListMock.mockReset();
  answerFromFixture();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The model the screen is expected to print, built straight from the fixture. */
function modelOf(viewed: MonthRef): OverviewModel {
  return buildOverview(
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
    viewed,
    FIXTURE_TODAY,
  )!;
}

it("says in amber what a split-monthly item has no room for, and nothing when all fits", () => {
  const { unmount } = render(<OverviewScreen />);
  expect(screen.queryByTestId("overview-unplaced")).toBeNull();
  unmount();
  answerFromFixture({ Personal: { data: [...FIXTURE_ROWS.Personal, { id: "p-party", name: "Party", amount: 9000, dueDate: 1, splitAcrossWeeks: true }] } });
  render(<OverviewScreen />);
  expect(screen.getByTestId("overview-unplaced")).toHaveTextContent(/of Party .*not fit this month\./);
});

const NOVEMBER: MonthRef = { year: 2026, month: 10 };
/** The month picture's bars, one per pay week, in the order they are drawn. */
const bars = () => screen.getAllByTestId("pay-week-bar");
/** A bar as [pay week, picked?, what it leaves over, its name]. */
const barFacts = () => bars().map((bar) => [bar.dataset.period, bar.getAttribute("aria-pressed"), within(bar).getByTestId("pay-week-left").textContent, within(bar).getByTestId("pay-week-name").textContent]);
const barOf = (periodKey: string) => bars().find((bar) => bar.dataset.period === periodKey)!;
/** Tap a week's bar and hand back that week's card. */
const pickWeek = (periodKey: string) => {
  fireEvent.click(barOf(periodKey));
  return shownCard();
};
/** The one week on screen. */
const shownCard = () => screen.getByTestId("week-card");
const squash = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, "");
const dollars = (amount: number) => formatMoney(Math.round(amount * 100));

describe("the Overview tab", () => {
  it("opens on the month of today's pay week, with that week shown and the others one tap away", () => {
    render(<OverviewScreen />);

    expect(screen.getByTestId("month-label")).toHaveTextContent("November 2026");
    expect(screen.getByTestId("month-label")).toHaveTextContent("Current month");

    // Pay week 3 covers Nov 18: it is the picked bar, called "Now"; the bars are in calendar order.
    // Under each stands what the week leaves over, in whole dollars.
    const left = modelOf(NOVEMBER).weeks.map((week) => formatWholeDollars(week.cash.allowance));
    expect(barFacts()).toEqual([
      ["P1", "false", left[0], "Wk 1"],
      ["P2", "false", left[1], "Wk 2"],
      ["P3", "true", left[2], "Now"],
      ["P4", "false", left[3], "Wk 4"],
    ]);
    const { cash } = modelOf(NOVEMBER).weeks[2];
    expect(barOf("P3")).toHaveAccessibleName(
      `Pay Week 3, Nov 18 – Nov 24, this pay week: ${dollars(cash.allowance)} left over, ${dollars(cash.expenses)} spent of $780.00`,
    );
    expect(shownCard().dataset.period).toBe("P3");
    expect(shownCard()).toHaveTextContent("Pay Week 3");
    expect(shownCard()).toHaveTextContent("Nov 18 – Nov 24");
  });

  it("every colour of every bar has its amount, also a zero: left over, personal, bills", () => {
    render(<OverviewScreen />);
    const whole = (amount: number) => (amount < 0 ? `-${formatWholeDollars(-amount)}` : formatWholeDollars(amount));
    for (const { period, cash } of modelOf(NOVEMBER).weeks) {
      const amounts = ["left", "personal", "bills"].map((part) => within(barOf(period.key)).getByTestId(`pay-week-${part}`).textContent);
      expect(amounts).toEqual([whole(cash.allowance), whole(cash.expensesBreakdown.personal), whole(cash.expensesBreakdown.bills)]);
    }
    // What the three colours are stands once, beside the rows of amounts.
    expect(screen.getByTestId("month-picture")).toHaveTextContent(/^Left overPersonalBills/);
  });

  it("the shown week lists its paychecks, its bills with the desktop's lines and its personal items", () => {
    render(<OverviewScreen />);
    const card = shownCard();

    // The three round numbers, then each paycheck to the cent.
    expect(card).toHaveTextContent("Income$780");
    expect(card).toHaveTextContent("Paycheck$700.00");
    expect(card).toHaveTextContent("Side job$80.00");

    const bills = screen.getAllByTestId("bill-row").map((row) => row.textContent);
    expect(bills).toEqual([
      "GymDue 19thSkipped · added after payday$0.00",
      "InternetDue 20thUsually $65.00$40.00",
      "RentSplit · Dec 1stSaved $600.00$300.00",
    ]);
    expect(screen.getByTestId("week-bills")).toHaveTextContent("Bills$340.00");
    expect(screen.getByTestId("week-personal")).toHaveTextContent("GasEvery week$40.00");
    expect(screen.getByTestId("week-personal")).toHaveTextContent("Split · $120.00/mo");
  });

  it("another week is one tap on its bar, and the short week says why", () => {
    render(<OverviewScreen />);
    const week = modelOf(NOVEMBER).weeks[1];
    expect(week.cash.expenses).toBe(430);

    const card = pickWeek("P2");
    expect(card.dataset.period).toBe("P2");
    expect(barOf("P2").getAttribute("aria-pressed")).toBe("true");
    expect(barOf("P3").getAttribute("aria-pressed")).toBe("false");

    // The short week: its income is the 32-hour paycheck (whole dollars, as on
    // the desktop's cards), and the amber label beside the dates says why.
    expect(card).toHaveTextContent("Income$556");
    expect(within(card).getByTestId("week-hours")).toHaveTextContent("32 hrs");
    expect(within(card).getByTestId("week-surplus")).toHaveTextContent(dollars(week.cash.allowance));
    expect(within(card).getByTestId("week-details")).toHaveTextContent("Paycheck · 32 hrs$556.00");
    expect(within(card).getByTestId("week-details")).toHaveTextContent("Expenses$430.00");
    expect(screen.getByTestId("week-personal")).toHaveTextContent("HaircutWeek 2$30.00");

    // A second tap on the picked bar changes nothing: a week is always on screen.
    expect(pickWeek("P2").dataset.period).toBe("P2");
  });

  it("a tap on a split bill says what the desktop's split badge says on hover", () => {
    render(<OverviewScreen />);
    const bills = within(screen.getByTestId("week-bills"));
    const rent = bills.getByText("Rent").closest('[data-testid="bill-row"]') as HTMLElement;
    expect(rent).not.toHaveTextContent("auto-balanced");

    fireEvent.click(rent);
    expect(rent).toHaveTextContent("Total $900.00 auto-balanced across this month's pay weeks.");

    // A bill that is not split is not a button.
    const internet = bills.getByText("Internet").closest('[data-testid="bill-row"]') as HTMLElement;
    expect(internet.tagName).toBe("DIV");
  });

  it("shows the three summary numbers and the month's surplus", () => {
    render(<OverviewScreen />);
    const model = modelOf(NOVEMBER);
    expect(screen.getByTestId("summary-bills")).toHaveTextContent("Bills$1,050.00per month");
    expect(screen.getByTestId("summary-personal")).toHaveTextContent("Personal$310.00per month");
    expect(screen.getByTestId("summary-yearly")).toHaveTextContent("Yearly$240.00per year");
    expect(screen.getByTestId("month-surplus")).toHaveTextContent(dollars(model.monthSurplus));
  });

  it("has nothing that changes the plan: no Optimize, no alert, no surplus-target editor", () => {
    render(<OverviewScreen />);
    expect(screen.queryByText(/optimi[sz]e/i)).toBeNull();
    expect(screen.queryByText(/surplus target/i)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("every pay week of three months is printed as the model has it", () => {
  /** What the shown week must read, said from the model (phone formatting). */
  function expectWeekMatches(week: OverviewWeek) {
    const { cash, bills, personal } = week;
    const card = shownCard();
    expect(card.dataset.period).toBe(week.period.key);
    const details = within(card).getByTestId("week-details");

    // The three round numbers, as on the desktop's pay-week cards.
    expect(squash(card.textContent)).toContain(
      squash(`Income${formatWholeDollars(cash.income)}Bills${formatWholeDollars(cash.expensesBreakdown.bills)}Personal${formatWholeDollars(cash.expensesBreakdown.personal)}`),
    );
    // Under them, to the cent: every paycheck, then the week's expenses.
    const sources = cash.incomeSources
      .map((source) => `${source.name}${source.customLabel ? ` · ${source.customLabel}` : ""}${dollars(source.amount)}`)
      .join("");
    const noExpenses = cash.expensesBreakdown.bills === 0 && cash.expensesBreakdown.personal === 0;
    expect(squash(details.textContent)).toBe(squash(`${sources || "No income this week"}${noExpenses ? "No expenses this week" : `Expenses${dollars(cash.expenses)}`}`));
    expect(within(card).getByTestId("week-surplus").textContent).toBe(dollars(cash.allowance));

    if (bills.length === 0) {
      expect(screen.queryByTestId("week-bills")).toBeNull();
    } else {
      const rows = bills.map((b) => `${b.row.bill.name}${b.text.subtitleLines.join("")}${formatMoney(b.row.amountCents)}`).join("");
      expect(squash(screen.getByTestId("week-bills").textContent)).toBe(squash(`Bills${formatMoney(week.billsSubtotalCents)}${rows}`));
    }

    if (personal.fixed.length === 0 && personal.splits.length === 0) {
      expect(screen.queryByTestId("week-personal")).toBeNull();
    } else {
      const fixed = personal.fixed.map((p) => `${p.name}${personalCardSubtitle(p) ?? ""}${dollars(Number(p.amount))}`).join("");
      const split = personal.splits.map(({ bill, cents }) => `${bill.name}${splitPersonalSubtitle(bill)}${formatMoney(cents)}`).join("");
      expect(squash(screen.getByTestId("week-personal").textContent)).toBe(squash(`Personal${dollars(personal.subtotal)}${fixed}${split}`));
    }
  }

  it.each([
    { name: "October 2026", taps: ["Previous month"], viewed: { year: 2026, month: 9 } },
    { name: "November 2026", taps: [], viewed: NOVEMBER },
    { name: "December 2026", taps: ["Next month"], viewed: { year: 2026, month: 11 } },
  ])("$name", ({ name, taps, viewed }) => {
    render(<OverviewScreen />);
    for (const label of taps) fireEvent.click(screen.getByRole("button", { name: label }));
    expect(screen.getByTestId("month-label")).toHaveTextContent(name);

    const model = modelOf(viewed);
    expect(bars().map((bar) => bar.dataset.period)).toEqual(model.weeks.map((week) => week.period.key));
    for (const week of model.weeks) {
      pickWeek(week.period.key);
      expectWeekMatches(week);
    }
  });
});

describe("the month picker", () => {
  it("steps through the months and comes back with a tap on the name", () => {
    render(<OverviewScreen />);

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByTestId("month-label")).toHaveTextContent("December 2026");
    expect(screen.getByTestId("month-label")).toHaveTextContent("Tap for today");
    // Not the current month: no week is "Now"; all five are there, in order, and the first is shown.
    expect(barFacts().map(([key, picked, , name]) => [key, picked, name])).toEqual([
      ["P1", "true", "Wk 1"],
      ["P2", "false", "Wk 2"],
      ["P3", "false", "Wk 3"],
      ["P4", "false", "Wk 4"],
      ["P5", "false", "Wk 5"],
    ]);
    expect(shownCard().dataset.period).toBe("P1");

    fireEvent.click(screen.getByTestId("month-label"));
    expect(screen.getByTestId("month-label")).toHaveTextContent("November 2026");
    expect(shownCard().dataset.period).toBe("P3");
  });

  it("a week picked in one month is not picked in the next", () => {
    render(<OverviewScreen />);
    expect(pickWeek("P2").dataset.period).toBe("P2");

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(shownCard().dataset.period).toBe("P1");
    expect(barOf("P2").getAttribute("aria-pressed")).toBe("false");
  });

  it("a week the income cannot cover shows its shortfall with a minus, and its bar says so", () => {
    render(<OverviewScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    const weeks = modelOf({ year: 2026, month: 9 }).weeks;
    expect(weeks[3].cash.allowance).toBeLessThan(0);

    // The picture says it before the week is picked: a minus under the bar, and the line where the paycheck ended.
    expect(bars().map((bar) => within(bar).getByTestId("pay-week-left").textContent!.startsWith("-$"))).toEqual(weeks.map((week) => week.cash.allowance < 0));
    expect(bars().map((bar) => within(bar).queryByTestId("pay-week-paycheck-line") !== null)).toEqual(weeks.map((week) => week.cash.allowance < 0));
    expect(barOf("P4")).toHaveAccessibleName(/: short by \$/);
    expect(within(pickWeek("P4")).getByTestId("week-surplus").textContent).toMatch(/^-\$/);
  });

  it("on the days before a month's first payday it opens on the month before, where today's pay week is", () => {
    // Tue Dec 1 2026 still belongs to "Nov 25 – Dec 1".
    vi.setSystemTime(new Date(2026, 11, 1, 12));
    render(<OverviewScreen />);
    expect(screen.getByTestId("month-label")).toHaveTextContent("November 2026");
    expect(screen.getByTestId("month-label")).toHaveTextContent("Current pay week");
    expect(shownCard().dataset.period).toBe("P4");
    expect(barOf("P4")).toHaveTextContent("Now");
    expect(barOf("P4").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByTestId("month-label")).toHaveTextContent("Current month");
  });
});

describe("when there is nothing to show", () => {
  it("no primary income: points to the desktop app", () => {
    answerFromFixture({ Income: { data: [] } });
    render(<OverviewScreen />);
    expect(screen.getByText("No income added yet")).toBeInTheDocument();
    expect(screen.queryByTestId("week-card")).toBeNull();
  });

  it("still loading: the picker and placeholder rows, never half a screen", () => {
    answerFromFixture({ BillSplit: { data: undefined } });
    render(<OverviewScreen />);
    expect(screen.getByTestId("month-label")).toBeInTheDocument();
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    expect(screen.queryByTestId("week-card")).toBeNull();
  });

  it("a read failed: says so", () => {
    answerFromFixture({ Bill: { data: undefined, isError: true } });
    render(<OverviewScreen />);
    expect(screen.getByText("Could not read your Overview")).toBeInTheDocument();
  });

  it("a household with no bills or personal items still shows its pay weeks", () => {
    answerFromFixture({ Bill: { data: [] }, Personal: { data: [] }, BillSplit: { data: [] }, BillOverride: { data: [] } });
    render(<OverviewScreen />);
    const card = shownCard();
    expect(card.dataset.period).toBe("P3");
    expect(within(card).getByTestId("week-details")).toHaveTextContent("No expenses this week");
    expect(screen.queryByTestId("week-bills")).toBeNull();
    expect(screen.queryByTestId("week-personal")).toBeNull();
  });
});
