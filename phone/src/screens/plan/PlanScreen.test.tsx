/**
 * The Plan tab as it is drawn (PlanScreen).
 *
 * data/plan.parity.test.tsx proves the phone's VIEW says what the desktop's
 * Plan page shows. This file closes the chain: the screen prints that view —
 * Ready to Assign, every group with its total, every envelope with its
 * label, assigned and available — and behaves as the plan describes: groups
 * that open and close, a ⚠ whose sentence a tap shows, and nothing to edit.
 *
 * `useList` answers from the made-up household in data/plan.fixture.ts;
 * "today" is Wed Nov 18 2026 (pay week 3 of November), the paycheck recorded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { formatMoney } from "../../../../renderer/lib/cents";
import { splitPlanLabel } from "../../data/plan";
import { FIXTURE_TODAY, PLAN_FIXTURE_ROWS, listFrom, planRowsWith } from "../../data/plan.fixture";
import { PlanScreen } from "./PlanScreen";

type Row = Record<string, unknown>;

const { useListMock } = vi.hoisted(() => ({ useListMock: vi.fn() }));
vi.mock("../../data/queries", () => ({ useList: useListMock }));

/** `useList` answering from a household, with some resources replaced (`data: undefined` = still loading). */
function answerFrom(rows: Record<string, Row[]>, replaced: Record<string, { data?: unknown[]; isError?: boolean }> = {}) {
  useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) =>
    resource in replaced ? { isError: false, ...replaced[resource] } : { data: listFrom(rows, resource, query), isError: false },
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIXTURE_TODAY);
  useListMock.mockReset();
  answerFrom(PLAN_FIXTURE_ROWS);
});
afterEach(() => {
  vi.useRealTimers();
});

const groups = () => screen.getAllByTestId("plan-group");
const groupOf = (id: string) => groups().find((group) => group.dataset.group === id)!;
const rowOf = (itemId: string) => screen.getAllByTestId("plan-row").find((row) => row.dataset.item === itemId)!;
const rowsIn = (group: HTMLElement) => within(group).getAllByTestId("plan-row").map((row) => row.dataset.item);

describe("the Plan tab", () => {
  it("shows Ready to Assign with the month and the pay week the badges are judged against", () => {
    render(<PlanScreen />);
    const bar = screen.getByTestId("ready-to-assign");
    expect(bar.dataset.state).toBe("to-assign");
    // $10 less than what is assigned suggests: October overspent Fun money by $10 (pastOverspending).
    expect(screen.getByTestId("ready-amount")).toHaveTextContent("$2,901.00");
    expect(bar).toHaveTextContent("Ready to Assign");
    expect(bar).toHaveTextContent("November 2026");
    expect(screen.getByTestId("plan-pay-week")).toHaveTextContent("Pay Week 3");
  });

  it("lists the groups in the Plan's order, open, each with its total and its count of warnings", () => {
    render(<PlanScreen />);
    expect(groups().map((group) => [group.dataset.group, group.dataset.expanded])).toEqual([
      ["g-bills", "true"],
      ["g-every", "true"],
      ["g-goals", "true"],
    ]);
    expect(within(groupOf("g-bills")).getByTestId("group-total")).toHaveTextContent("$390.00");
    expect(within(groupOf("g-every")).getByTestId("group-total")).toHaveTextContent("$57.00");
    expect(within(groupOf("g-goals")).getByTestId("group-total")).toHaveTextContent("$38.00");
    // Three bills are out of sync; the other groups carry no count at all.
    expect(within(groupOf("g-bills")).getByTestId("group-warnings")).toHaveTextContent("3");
    expect(within(groupOf("g-every")).queryByTestId("group-warnings")).toBeNull();
    expect(within(groupOf("g-goals")).queryByTestId("group-warnings")).toBeNull();
  });

  it("keeps a group's rows in the desktop's order: the subsection between the direct items", () => {
    render(<PlanScreen />);
    const bills = groupOf("g-bills");
    expect(rowsIn(bills)).toEqual(["it-stream", "it-rent", "it-net", "it-phone", "it-gym", "it-store", "it-game", "it-old"]);

    // "Home" with what Rent and Internet hold together, right after Streaming.
    const heading = within(bills).getByTestId("plan-subsection");
    expect(heading).toHaveTextContent("Home");
    expect(heading).toHaveTextContent("$365.00");
    const order = Array.from(bills.querySelectorAll('[data-testid="plan-row"], [data-testid="plan-subsection"]')).map(
      (el) => (el as HTMLElement).dataset.item ?? "subsection",
    );
    expect(order.slice(0, 4)).toEqual(["it-stream", "subsection", "it-rent", "it-net"]);
  });

  it("draws a subsection as one block: its heading and its envelopes inside, the group's other rows outside", () => {
    // The desktop's look (Dec 2026): a rail down the left of the heading AND
    // the envelopes, so it is plain where a subsection ends. What makes that
    // true is the nesting — one element that holds exactly the subsection.
    render(<PlanScreen />);
    const bills = groupOf("g-bills");
    const block = within(bills).getByTestId("plan-subsection-block");
    expect(block.dataset.subsection).toBe("sub-home");

    expect(within(block).getByTestId("plan-subsection")).toHaveTextContent("Home");
    expect(rowsIn(block)).toEqual(["it-rent", "it-net"]);
    // The row before it and the rows after it are not in the block.
    expect(block).not.toContainElement(rowOf("it-stream"));
    expect(block).not.toContainElement(rowOf("it-phone"));
    // The rail is the block's own left border, shared by everything in it.
    expect(getComputedStyle(block).borderLeftStyle).toBe("solid");
    expect(getComputedStyle(block).borderLeftWidth).toBe("2px");
  });

  it("prints each envelope's name, its amount and day on a second line, and what is available", () => {
    render(<PlanScreen />);
    /** `detail` = the bracket part of the desktop's label ("($900.00 - 1st)"), on the row's second line. */
    const expectRow = (itemId: string, name: string, detail: string | null, availableCents: number) => {
      const row = rowOf(itemId);
      expect(within(row).getByTestId("row-label").textContent, itemId).toBe(`${name}${detail ?? ""}`);
      expect(within(row).getByTestId("row-available")).toHaveTextContent(formatMoney(availableCents));
    };
    // The bill's live name and amount, not the item's stored "Rent (old name)".
    expectRow("it-rent", "Rent", "$900.00 · 1st", 30000);
    expect(rowOf("it-rent")).not.toHaveTextContent("old name");
    // The temporary amounts in the second line.
    expectRow("it-net", "Internet", "$40.00 · 20th", 6500);
    expectRow("it-store", "Storage unit", "$0.00 · 26th", 0);
    expectRow("it-stream", "Streaming", "$15.00 · 4th", 0);
    // A carry-over from October, and an overspent envelope with its minus sign.
    expectRow("it-gas", "Gas", "$40.00", 6950);
    expectRow("it-fun", "Fun money", "$120.00", -1250);
    expectRow("it-vac", "Vacation", null, 3800);
    // Its bill is gone: the item's own name.
    expectRow("it-old", "Old loan", null, 0);
  });

  it("cuts the two lines out of the desktop's own label, and leaves any other label whole", () => {
    expect(splitPlanLabel("Rent", "Rent ($900.00 - 1st)")).toEqual({ name: "Rent", detail: "$900.00 · 1st" });
    expect(splitPlanLabel("Gas", "Gas ($40.00)")).toEqual({ name: "Gas", detail: "$40.00" });
    // A name with brackets of its own keeps them.
    expect(splitPlanLabel("Car (lease)", "Car (lease) ($310.00 - 15th)")).toEqual({ name: "Car (lease)", detail: "$310.00 · 15th" });
    // Not "the name, then brackets": the label as it is.
    expect(splitPlanLabel("Vacation", "Vacation")).toEqual({ name: "Vacation", detail: null });
    expect(splitPlanLabel("", "Old loan")).toEqual({ name: "Old loan", detail: null });
    expect(splitPlanLabel("Rent", "Rent (old name)x")).toEqual({ name: "Rent (old name)x", detail: null });
  });

  it("does not say what was assigned to an envelope (the user's choice for the phone)", () => {
    render(<PlanScreen />);
    // Streaming had $10.00 assigned this month and has $0.00 available: only
    // the second number is on its row.
    expect(rowOf("it-stream")).not.toHaveTextContent("Assigned");
    expect(rowOf("it-stream")).not.toHaveTextContent("$10.00");
    screen.getAllByTestId("plan-row").forEach((row) => expect(row).not.toHaveTextContent(/assigned/i));
  });

  it("marks exactly the envelopes that are out of sync, and a tap shows the desktop's sentence", () => {
    render(<PlanScreen />);
    const warned = screen.getAllByTestId("plan-row").filter((row) => within(row).queryByTestId("row-warning"));
    expect(warned.map((row) => row.dataset.item)).toEqual(["it-rent", "it-net", "it-phone"]);

    const internet = rowOf("it-net");
    expect(within(internet).getByTestId("row-warning")).toHaveAccessibleName("Out of sync with plan");
    // Closed until tapped.
    expect(internet).toHaveAttribute("aria-expanded", "false");
    expect(within(internet).queryByTestId("row-note")).toBeNull();

    fireEvent.click(internet);
    expect(internet).toHaveAttribute("aria-expanded", "true");
    const note = within(internet).getByTestId("row-note");
    expect(note).toHaveTextContent("Out of sync with plan");
    expect(note).toHaveTextContent(
      "Plan expects $40.00 funded by Pay Week 3 — currently $65.00 funded. Extra $25.00 can be moved elsewhere.",
    );

    // Another row's sentence is its own.
    fireEvent.click(rowOf("it-phone"));
    expect(within(rowOf("it-phone")).getByTestId("row-note")).toHaveTextContent(
      "Plan expects $60.00 funded by Pay Week 3 — currently $25.00 funded. Short $35.00.",
    );
  });

  it("says when a bill's payment is marked not charged, and what that means on a tap", () => {
    render(<PlanScreen />);
    const gamePass = rowOf("it-game");
    expect(within(gamePass).getByTestId("row-not-charged")).toHaveTextContent("Not charged · Nov 10");
    // Never funded, and still no warning.
    expect(within(gamePass).queryByTestId("row-warning")).toBeNull();

    fireEvent.click(gamePass);
    expect(within(gamePass).getByTestId("row-not-charged-note")).toHaveTextContent(
      "Marked as a payment you are not being charged for, so the plan is not saving for it.",
    );
    expect(within(gamePass).queryByTestId("row-note")).toBeNull();
  });

  it("a row with nothing to explain is not a button", () => {
    render(<PlanScreen />);
    for (const itemId of ["it-stream", "it-gas", "it-vac", "it-old"]) {
      expect(rowOf(itemId).tagName, itemId).toBe("DIV");
      expect(rowOf(itemId)).not.toHaveAttribute("aria-expanded");
    }
  });

  it("closes and reopens a group; the closed card keeps its total and its warning count", () => {
    render(<PlanScreen />);
    const head = () => within(groupOf("g-bills")).getAllByRole("button")[0];

    fireEvent.click(head());
    expect(groupOf("g-bills").dataset.expanded).toBe("false");
    expect(head()).toHaveAttribute("aria-expanded", "false");
    expect(within(groupOf("g-bills")).getByTestId("group-total")).toHaveTextContent("$390.00");
    expect(within(groupOf("g-bills")).getByTestId("group-warnings")).toHaveTextContent("3");
    // The other groups stay as they were.
    expect(groupOf("g-every").dataset.expanded).toBe("true");

    fireEvent.click(head());
    expect(groupOf("g-bills").dataset.expanded).toBe("true");
    expect(rowsIn(groupOf("g-bills"))).toHaveLength(8);
  });

  it("is read-only: no Assign, no Auto, no Sync Plan, no add, no input", () => {
    const { container } = render(<PlanScreen />);
    expect(container.querySelectorAll("input, textarea, select")).toHaveLength(0);
    for (const word of [/^assign$/i, /auto/i, /sync plan/i, /add/i, /move/i, /delete/i, /edit/i]) {
      expect(screen.queryByRole("button", { name: word }), String(word)).toBeNull();
    }
    // Every button on the screen is a group head or a row that explains itself.
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(3 + 4); // 3 groups + Rent, Internet, Phone plan, Game pass
    expect(screen.getByText("Money is assigned and moved in the desktop app.")).toBeInTheDocument();
  });
});

describe("the Plan tab — other states", () => {
  it("says Over-Assigned in red when more is assigned than there is", () => {
    answerFrom(planRowsWith({ AccountTransaction: (rows) => rows.filter((row) => !String(row.id).startsWith("t-pay-")) }));
    render(<PlanScreen />);
    const bar = screen.getByTestId("ready-to-assign");
    expect(bar.dataset.state).toBe("over-assigned");
    expect(bar).toHaveTextContent("Over-Assigned");
    // The amount without a minus sign: the words carry it, as on the desktop.
    expect(screen.getByTestId("ready-amount")).toHaveTextContent("$1,855.00");
    expect(screen.getByTestId("ready-amount")).not.toHaveTextContent("-");
  });

  it("says All money assigned at exactly zero", () => {
    // One paycheck of exactly what was ever assigned, plus the $10 October overspent.
    answerFrom(
      planRowsWith({
        AccountTransaction: (rows) =>
          rows.filter((row) => !String(row.id).startsWith("t-pay-")).concat([
            { id: "t-pay-all", accountId: "acc-check", date: "2026-11-18T18:00:00.000Z", categoryItemId: null, memo: "Income", inflowCents: 185500, outflowCents: 0 },
          ]),
      }),
    );
    render(<PlanScreen />);
    expect(screen.getByTestId("ready-to-assign").dataset.state).toBe("balanced");
    expect(screen.getByTestId("ready-to-assign")).toHaveTextContent("All money assigned");
    expect(screen.getByTestId("ready-amount")).toHaveTextContent("$0.00");
  });

  it("before the month's first payday it says so instead of naming a pay week", () => {
    vi.setSystemTime(new Date(2026, 10, 2, 9));
    render(<PlanScreen />);
    expect(screen.getByTestId("plan-pay-week")).toHaveTextContent("Before the first payday");
    expect(screen.queryByTestId("row-warning")).toBeNull();
  });

  it("an empty group and an empty subsection say so", () => {
    answerFrom(
      planRowsWith({
        BudgetCategoryItem: (rows) => rows.filter((row) => row.groupId !== "g-goals" && row.subsectionId !== "sub-home"),
      }),
    );
    render(<PlanScreen />);
    expect(within(groupOf("g-goals")).getByText("No envelopes in this group yet.")).toBeInTheDocument();
    // An empty subsection is still a block with its heading, and says so inside it.
    const emptyBlock = within(groupOf("g-bills")).getByTestId("plan-subsection-block");
    expect(within(emptyBlock).getByText("Nothing in it yet.")).toBeInTheDocument();
    expect(within(emptyBlock).queryAllByTestId("plan-row")).toEqual([]);
  });

  it("shows placeholders while the first answers are on their way", () => {
    answerFrom(PLAN_FIXTURE_ROWS, { BudgetMonth: { data: undefined } });
    render(<PlanScreen />);
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    expect(screen.queryByTestId("ready-to-assign")).toBeNull();
  });

  it("says so when a read fails", () => {
    answerFrom(PLAN_FIXTURE_ROWS, { AccountTransaction: { data: undefined, isError: true } });
    render(<PlanScreen />);
    expect(screen.getByText("Could not read your Plan")).toBeInTheDocument();
  });

  it("with no groups it points to the desktop app, where the Plan is built", () => {
    answerFrom(
      planRowsWith({ BudgetCategoryGroup: () => [], BudgetCategorySubsection: () => [], BudgetCategoryItem: () => [], BudgetMonth: () => [] }),
    );
    render(<PlanScreen />);
    expect(screen.getByText("Build your Plan")).toBeInTheDocument();
    expect(screen.getByText(/in the desktop app, on the Plan page/)).toBeInTheDocument();
    expect(screen.queryByTestId("plan-group")).toBeNull();
  });
});
