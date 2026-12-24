/**
 * OverviewBoard — what it draws from the model.
 *
 * The numbers themselves are pinned elsewhere (lib/overview-model tests, the
 * phone's parity test); here: the month picture's bars, picking a week with
 * them, and the bill rows of a week that holds one bill twice. Generic data.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { OverviewBoard } from "./OverviewBoard";
import { buildOverview, type OverviewRows } from "../../lib/overview-build";

// Wednesday paydays. Nov 2026: P1 Nov 4-10, P2 11-17, P3 18-24, P4 25 – Dec 1.
// Dec's first payday is Dec 2, so a bill due the 4th fires in Dec P1 too —
// its Nov pre-save coord is 4 + 30 = 34.
const TODAY = new Date(2026, 10, 18, 12);
const rows: OverviewRows = {
  settings: { wifeWeeklyTargetCents: 25000 },
  incomes: [{ id: "inc", name: "Paycheck", amount: 400, payDay: 3, paymentCycle: "WEEKLY", isPrimary: true }],
  incomeOverrides: [{ id: "o1", incomeId: "inc", payDate: 20261111, amount: 60, hours: 6 }],
  bills: [{ id: "bill4", name: "Sample Bill", amount: 130, dueDate: 4, withdrawalCycle: "Q1" }],
  billOverrides: [],
  personals: [],
  yearlyCosts: [],
  splitRows: [
    // Oct saved $55.31 ahead for the Nov 4 firing (coord 35 in Oct's space).
    { billId: "bill4", monthKey: "2026-10", weekIndex: 3, amountCents: 5531, occurrenceCoord: 35 },
    // Nov P1 holds the remainder of the Nov 4 firing …
    { billId: "bill4", monthKey: "2026-11", weekIndex: 0, amountCents: 7469, occurrenceCoord: 4 },
    // … and ALSO a slice saved ahead for the Dec 4 firing, in the same week.
    { billId: "bill4", monthKey: "2026-11", weekIndex: 0, amountCents: 4000, occurrenceCoord: 34 },
    { billId: "bill4", monthKey: "2026-11", weekIndex: 1, amountCents: 9000, occurrenceCoord: 34 },
  ],
};
const draw = () =>
  render(<OverviewBoard model={buildOverview(rows, { year: 2026, month: 10 }, TODAY)!} targetCents={25000} monthName="November" yearly={<p>the yearly list</p>} />);

const bar = (key: string) => screen.getAllByTestId("pay-week-bar").find((el) => el.dataset.period === key)!;
const summary = () => screen.getByTestId("overview-week-summary");

describe("OverviewBoard", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("draws a bar per pay week and opens on the one that covers today", () => {
    draw();
    expect(screen.getAllByTestId("pay-week-bar").map((el) => [el.dataset.period, el.getAttribute("aria-pressed")])).toEqual([
      ["P1", "false"],
      ["P2", "false"],
      ["P3", "true"],
      ["P4", "false"],
    ]);
    expect(bar("P4")).toHaveAccessibleName("Pay Week 4, Nov 25 – Dec 1: $400.00 left over, $0.00 spent of $400.00");
    expect(bar("P3")).toHaveTextContent("Now");
    expect(summary()).toHaveTextContent("Left over in week 3 · Nov 18 – Nov 24$400.00");
    expect(summary()).toHaveTextContent("Target $250.00Met");
  });

  it("a week that spends more than its paycheck says so in the picture and in the statement", () => {
    draw();
    // $60 for six hours, $90 of the bill: $30 short.
    expect(bar("P2")).toHaveAccessibleName("Pay Week 2, Nov 11 – Nov 17: short by $30.00, $90.00 spent of $60.00");
    expect(bar("P2")).toHaveTextContent("6 hrs");
    expect(within(bar("P2")).getByTestId("pay-week-paycheck-line")).toBeInTheDocument();
    expect(within(bar("P1")).queryByTestId("pay-week-paycheck-line")).toBeNull();

    fireEvent.click(bar("P2"));
    expect(summary()).toHaveTextContent("Paycheck6 hrs$60.00Bills$90.00Personal$0.00Target $250.00$280.00 short");
  });

  it("an item the month has no room for is named with the amount left out", () => {
    const party = { id: "party", name: "Party", amount: 5000, dueDate: 1, splitAcrossWeeks: true };
    render(<OverviewBoard model={buildOverview({ ...rows, personals: [party] }, { year: 2026, month: 10 }, TODAY)!} targetCents={25000} monthName="November" yearly={null} />);
    expect(screen.getByTestId("overview-unplaced")).toHaveTextContent(/^\$[\d,.]+ of Party does not fit this month\.$/);
  });

  it("a bar leads from the other views back to its week", () => {
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Yearly costs" }));
    expect(screen.getByText("the yearly list")).toBeInTheDocument();
    // Nothing is picked while the view is not about one week.
    expect(screen.getAllByTestId("pay-week-bar").every((el) => el.getAttribute("aria-pressed") === "false")).toBe(true);

    fireEvent.click(bar("P4"));
    expect(screen.queryByText("the yearly list")).toBeNull();
    expect(summary()).toHaveTextContent("Left over in week 4");
  });

  it("lists a bill's own firing and its pre-save slice in the same week with distinct keys", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    draw();
    fireEvent.click(screen.getByRole("button", { name: "Whole month" }));

    // Two rows for the bill in Pay Week 1, one per occurrence.
    expect(screen.getAllByText("Sample Bill")).toHaveLength(3); // P1 ×2 + P2 ×1
    expect(screen.getByText(/Split · 4th/)).toBeInTheDocument();
    expect(screen.getAllByText(/Split · Dec 4th/)).toHaveLength(2);
    // "Saved $130.00" twice: the Nov 4 row (its remainder + what October put
    // aside) and the second Dec 4 slice in P2 ($40 + $90).
    expect(screen.getAllByText("Saved $130.00")).toHaveLength(2);

    // No React duplicate-key warning.
    expect(errors.mock.calls.filter((c) => String(c[0]).includes("same key"))).toEqual([]);
  });
});
