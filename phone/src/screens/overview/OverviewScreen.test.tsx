/**
 * The Overview tab as it is drawn (OverviewScreen + WeekCard).
 *
 * data/overview.parity.test.tsx proves the phone's MODEL says what the
 * desktop's sections show. This file closes the chain: the screen prints that
 * model — every pay week's money, every bill and personal row with its lines —
 * and behaves as the plan describes: today's pay week first and open, the
 * others one line each, a month picker, nothing to edit.
 *
 * `useList` answers from the made-up household in data/overview.fixture.ts;
 * "today" is Wed Nov 18 2026 (pay week 3 of November).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { formatMoney } from "../../../../renderer/lib/cents";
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

const NOVEMBER: MonthRef = { year: 2026, month: 10 };
const cards = () => screen.getAllByTestId("week-card");
const cardOf = (periodKey: string) => cards().find((card) => card.dataset.period === periodKey)!;
const openCard = (card: HTMLElement) => fireEvent.click(within(card).getAllByRole("button")[0]);
const squash = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, "");
const dollars = (amount: number) => formatMoney(Math.round(amount * 100));

describe("the Overview tab", () => {
  it("opens on the month of today's pay week, with that week first and open and the others closed", () => {
    render(<OverviewScreen />);

    expect(screen.getByTestId("month-label")).toHaveTextContent("November 2026");
    expect(screen.getByTestId("month-label")).toHaveTextContent("Current month");
    expect(screen.getByText("THIS PAY WEEK")).toBeInTheDocument();
    expect(screen.getByText("OTHER PAY WEEKS")).toBeInTheDocument();

    // Pay week 3 covers Nov 18: it leads; the rest follow in calendar order.
    expect(cards().map((card) => [card.dataset.period, card.dataset.expanded])).toEqual([
      ["P3", "true"],
      ["P1", "false"],
      ["P2", "false"],
      ["P4", "false"],
    ]);
    expect(cardOf("P3")).toHaveTextContent("Pay Week 3");
    expect(cardOf("P3")).toHaveTextContent("NOW");
    expect(cardOf("P3")).toHaveTextContent("Nov 18 – Nov 24");
  });

  it("the open week lists its paychecks, its bills with the desktop's lines and its personal items", () => {
    render(<OverviewScreen />);
    const card = cardOf("P3");

    expect(card).toHaveTextContent("Income$780.00");
    expect(card).toHaveTextContent("Paycheck$700.00");
    expect(card).toHaveTextContent("Side job$80.00");

    const bills = within(card).getAllByTestId("bill-row").map((row) => row.textContent);
    expect(bills).toEqual([
      "GymDue 19thSkipped · added after payday$0.00",
      "InternetDue 20thUsually $65.00$40.00",
      "RentSplit · Dec 1stSaved $600.00$300.00",
    ]);
    expect(within(card).getByTestId("week-bills")).toHaveTextContent("BILLS$340.00");
    expect(within(card).getByTestId("week-personal")).toHaveTextContent("GasEvery week$40.00");
    expect(within(card).getByTestId("week-personal")).toHaveTextContent("Split · $120.00/mo");
  });

  it("a closed week is one line; a tap opens it, another closes it", () => {
    render(<OverviewScreen />);
    const card = cardOf("P2");
    const week = modelOf(NOVEMBER).weeks[1];

    // The short week: its income is the 32-hour paycheck (whole dollars, as on
    // the desktop's cards), and the amber label beside the dates says why.
    expect(week.cash.expenses).toBe(430);
    expect(within(card).getByTestId("week-line").textContent).toBe("Income $556 · Expenses $430");
    expect(within(card).getByTestId("week-hours")).toHaveTextContent("32 hrs");
    expect(within(card).getByTestId("week-surplus")).toHaveTextContent(dollars(week.cash.allowance));
    expect(within(card).queryByTestId("week-details")).toBeNull();

    openCard(card);
    expect(card.dataset.expanded).toBe("true");
    expect(within(card).queryByTestId("week-line")).toBeNull();
    expect(within(card).getByTestId("week-hours")).toHaveTextContent("32 hrs");
    expect(within(card).getByTestId("week-details")).toHaveTextContent("Paycheck · 32 hrs$556.00");
    expect(within(card).getByTestId("week-personal")).toHaveTextContent("HaircutWeek 2$30.00");

    openCard(card);
    expect(card.dataset.expanded).toBe("false");
  });

  it("a tap on a split bill says what the desktop's split badge says on hover", () => {
    render(<OverviewScreen />);
    const rent = within(cardOf("P3")).getByText("Rent").closest('[data-testid="bill-row"]') as HTMLElement;
    expect(rent).not.toHaveTextContent("auto-balanced");

    fireEvent.click(rent);
    expect(rent).toHaveTextContent("Total $900.00 auto-balanced across this month's pay weeks.");

    // A bill that is not split is not a button.
    const internet = within(cardOf("P3")).getByText("Internet").closest('[data-testid="bill-row"]') as HTMLElement;
    expect(internet.tagName).toBe("DIV");
  });

  it("shows the three summary numbers and the month's surplus", () => {
    render(<OverviewScreen />);
    const model = modelOf(NOVEMBER);
    expect(screen.getByTestId("summary-bills")).toHaveTextContent("BILLS$1,050.00per month");
    expect(screen.getByTestId("summary-personal")).toHaveTextContent("PERSONAL$310.00per month");
    expect(screen.getByTestId("summary-yearly")).toHaveTextContent("YEARLY$240.00per year");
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
  /** What an open card must read, said from the model (phone formatting). */
  function expectCardMatches(card: HTMLElement, week: OverviewWeek) {
    const { cash, bills, personal } = week;
    const details = within(card).getByTestId("week-details");

    const sources = cash.incomeSources
      .map((source) => `${source.name}${source.customLabel ? ` · ${source.customLabel}` : ""}${dollars(source.amount)}`)
      .join("");
    expect(squash(details.textContent)).toContain(squash(`Income${dollars(cash.income)}${sources || "No income this week"}`));
    expect(squash(details.textContent)).toContain(squash(`Expenses${dollars(cash.expenses)}`));
    expect(within(card).getByTestId("week-surplus").textContent).toBe(dollars(cash.allowance));

    if (bills.length === 0) {
      expect(within(card).queryByTestId("week-bills")).toBeNull();
    } else {
      const rows = bills.map((b) => `${b.row.bill.name}${b.text.subtitleLines.join("")}${formatMoney(b.row.amountCents)}`).join("");
      expect(squash(within(card).getByTestId("week-bills").textContent)).toBe(squash(`BILLS${formatMoney(week.billsSubtotalCents)}${rows}`));
    }

    if (personal.fixed.length === 0 && personal.splits.length === 0) {
      expect(within(card).queryByTestId("week-personal")).toBeNull();
    } else {
      const fixed = personal.fixed.map((p) => `${p.name}${personalCardSubtitle(p) ?? ""}${dollars(Number(p.amount))}`).join("");
      const split = personal.splits.map(({ bill, cents }) => `${bill.name}${splitPersonalSubtitle(bill)}${formatMoney(cents)}`).join("");
      expect(squash(within(card).getByTestId("week-personal").textContent)).toBe(squash(`PERSONAL${dollars(personal.subtotal)}${fixed}${split}`));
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
    expect(cards()).toHaveLength(model.weeks.length);
    for (const week of model.weeks) {
      const card = cardOf(week.period.key);
      if (card.dataset.expanded !== "true") openCard(card);
      expectCardMatches(card, week);
    }
  });
});

describe("the month picker", () => {
  it("steps through the months and comes back with a tap on the name", () => {
    render(<OverviewScreen />);

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByTestId("month-label")).toHaveTextContent("December 2026");
    expect(screen.getByTestId("month-label")).toHaveTextContent("Tap for today");
    // Not the current month: no week is "now", all five are closed, in order.
    expect(screen.queryByText("THIS PAY WEEK")).toBeNull();
    expect(screen.getByText("PAY WEEKS")).toBeInTheDocument();
    expect(cards().map((card) => [card.dataset.period, card.dataset.expanded])).toEqual([
      ["P1", "false"],
      ["P2", "false"],
      ["P3", "false"],
      ["P4", "false"],
      ["P5", "false"],
    ]);

    fireEvent.click(screen.getByTestId("month-label"));
    expect(screen.getByTestId("month-label")).toHaveTextContent("November 2026");
    expect(cards()[0].dataset.period).toBe("P3");
  });

  it("a week opened in one month is not open in the next", () => {
    render(<OverviewScreen />);
    openCard(cardOf("P1"));
    expect(cardOf("P1").dataset.expanded).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(cardOf("P1").dataset.expanded).toBe("false");
  });

  it("a week the income cannot cover shows its shortfall with a minus", () => {
    render(<OverviewScreen />);
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    const last = modelOf({ year: 2026, month: 9 }).weeks[3];
    expect(last.cash.allowance).toBeLessThan(0);
    expect(within(cardOf("P4")).getByTestId("week-surplus").textContent).toMatch(/^-\$/);
  });

  it("on the days before a month's first payday it opens on the month before, where today's pay week is", () => {
    // Tue Dec 1 2026 still belongs to "Nov 25 – Dec 1".
    vi.setSystemTime(new Date(2026, 11, 1, 12));
    render(<OverviewScreen />);
    expect(screen.getByTestId("month-label")).toHaveTextContent("November 2026");
    expect(screen.getByTestId("month-label")).toHaveTextContent("Current pay week");
    expect(cards()[0].dataset.period).toBe("P4");
    expect(cards()[0].dataset.expanded).toBe("true");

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
    const card = cardOf("P3");
    expect(within(card).getByTestId("week-details")).toHaveTextContent("No expenses this week");
    expect(within(card).queryByTestId("week-bills")).toBeNull();
    expect(within(card).queryByTestId("week-personal")).toBeNull();
  });
});
