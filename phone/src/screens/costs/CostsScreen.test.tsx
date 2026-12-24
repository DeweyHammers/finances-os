/**
 * The Costs tab as it is drawn (CostsScreen).
 *
 * data/costs.test.ts pins the lists, words and totals; this file closes the
 * chain: the screen prints them — every bill, personal expense and yearly
 * cost with its amount and its line of detail, each list's total — and
 * behaves as the plan describes: lists that open and close, the desktop's
 * words while a list is empty, skeleton rows while loading, nothing to edit.
 *
 * `useList` answers from the made-up household in data/overview.fixture.ts;
 * "today" is Wed Nov 18 2026.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { COSTS_EMPTY_WORDS } from "../../../../renderer/lib/costs-model";
import { FIXTURE_ROWS, FIXTURE_TODAY, fixtureList } from "../../data/overview.fixture";
import { CostsScreen } from "./CostsScreen";

const { useListMock } = vi.hoisted(() => ({ useListMock: vi.fn() }));
vi.mock("../../data/queries", () => ({ useList: useListMock }));

/** `useList` answering from the fixture, with some resources replaced (`data: undefined` = still loading). */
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

const sections = () => screen.getAllByTestId("costs-section");
const sectionOf = (key: string) => sections().find((section) => section.dataset.section === key)!;
const rowOf = (id: string) => screen.getAllByTestId("cost-row").find((row) => row.dataset.id === id)!;
/** [name, amount, detail] of every row in a list, top to bottom. */
const rowsIn = (section: HTMLElement) =>
  within(section)
    .getAllByTestId("cost-row")
    .map((row) => [
      within(row).getByTestId("cost-name").textContent,
      within(row).getByTestId("cost-amount").textContent,
      within(row).getByTestId("cost-detail").textContent,
    ]);

describe("the Costs tab", () => {
  it("shows the three lists in order, open, each with its count and its total", () => {
    render(<CostsScreen />);
    expect(sections().map((section) => [section.dataset.section, section.dataset.expanded])).toEqual([
      ["bills", "true"],
      ["personal", "true"],
      ["yearly", "true"],
    ]);

    const bills = sectionOf("bills");
    expect(bills).toHaveTextContent("Bills");
    expect(within(bills).getByTestId("section-count")).toHaveAccessibleName("6 bills");
    expect(within(bills).getByTestId("section-count")).toHaveTextContent(/^6$/);
    // November: the Internet at $40 and the Storage unit at $0.
    expect(within(bills).getByTestId("section-total")).toHaveTextContent("$1,050.00");
    expect(bills).toHaveTextContent("per month");

    const personal = sectionOf("personal");
    expect(within(personal).getByTestId("section-count")).toHaveAccessibleName("3 expenses");
    expect(within(personal).getByTestId("section-count")).toHaveTextContent(/^3$/);
    expect(within(personal).getByTestId("section-total")).toHaveTextContent("$310.00");
    expect(personal).toHaveTextContent("per month");

    const yearly = sectionOf("yearly");
    expect(yearly).toHaveTextContent("Yearly costs");
    expect(within(yearly).getByTestId("section-count")).toHaveAccessibleName("1 cost");
    expect(within(yearly).getByTestId("section-count")).toHaveTextContent(/^1$/);
    expect(within(yearly).getByTestId("section-total")).toHaveTextContent("$240.00");
    expect(yearly).toHaveTextContent("per year");
  });

  it("lists every bill by due day: name, regular amount, due day", () => {
    render(<CostsScreen />);
    expect(rowsIn(sectionOf("bills"))).toEqual([
      ["Rent", "$900.00", "Due 1st"],
      ["Streaming", "$15.00", "Due 4th"],
      ["Phone plan", "$60.00", "Due 12th"],
      ["Gym", "$35.00", "Due 19th"],
      ["Internet", "$65.00", "Due 20th"],
      ["Storage unit", "$90.00", "Due 26th"],
    ]);
  });

  it("puts the amber temporary-amount line under the bills that have one, and nowhere else", () => {
    render(<CostsScreen />);
    expect(within(rowOf("bill-net")).getByTestId("cost-temporary")).toHaveTextContent("$40.00 · Nov 2026 – Dec 2026");
    expect(within(rowOf("bill-store")).getByTestId("cost-temporary")).toHaveTextContent("$0.00 · Nov 2026");
    expect(screen.getAllByTestId("cost-temporary")).toHaveLength(2);
  });

  it("says what the Bills total usually is while a temporary amount changes it", () => {
    render(<CostsScreen />);
    expect(within(sectionOf("bills")).getByTestId("section-note")).toHaveTextContent(
      "Usually $1,165.00 — a temporary amount counts in Nov 2026.",
    );
  });

  it("has no such sentence when every bill is at its regular amount", () => {
    answerFromFixture({ BillOverride: { data: [] } });
    render(<CostsScreen />);
    const bills = sectionOf("bills");
    expect(within(bills).queryByTestId("section-note")).toBeNull();
    expect(within(bills).getByTestId("section-total")).toHaveTextContent("$1,165.00");
    expect(screen.queryByTestId("cost-temporary")).toBeNull();
  });

  it("lists every personal expense with its amount and when it comes out", () => {
    render(<CostsScreen />);
    expect(rowsIn(sectionOf("personal"))).toEqual([
      ["Gas", "$40.00", "Every week"],
      ["Haircut", "$30.00", "Week 2"],
      ["Fun money", "$120.00", "Split monthly"],
    ]);
  });

  it("explains that a weekly amount is counted once per pay week of the month", () => {
    render(<CostsScreen />);
    expect(within(sectionOf("personal")).getByTestId("section-note")).toHaveTextContent(
      "An every-week amount counts once per pay week — Nov 2026 has 4.",
    );
  });

  it("leaves that sentence out when nothing comes out weekly", () => {
    answerFromFixture({ Personal: { data: FIXTURE_ROWS.Personal.filter((p) => !p.repeatWeekly) } });
    render(<CostsScreen />);
    const personal = sectionOf("personal");
    expect(within(personal).queryByTestId("section-note")).toBeNull();
    expect(within(personal).getByTestId("section-total")).toHaveTextContent("$150.00");
  });

  it("lists the yearly costs in calendar order with their date", () => {
    answerFromFixture({
      YearlyCost: {
        data: [
          { id: "y3", name: "Holiday gifts", amount: 300, month: 12, day: 10 },
          { id: "y1", name: "Car registration", amount: 1240, month: 3, day: 15 },
          { id: "y2", name: "Club membership", amount: 60, month: 3, day: 2 },
        ],
      },
    });
    render(<CostsScreen />);
    const yearly = sectionOf("yearly");
    expect(rowsIn(yearly)).toEqual([
      ["Club membership", "$60.00", "Mar 2"],
      ["Car registration", "$1,240.00", "Mar 15"],
      ["Holiday gifts", "$300.00", "Dec 10"],
    ]);
    expect(within(yearly).getByTestId("section-count")).toHaveAccessibleName("3 costs");
    expect(within(yearly).getByTestId("section-count")).toHaveTextContent(/^3$/);
    expect(within(yearly).getByTestId("section-total")).toHaveTextContent("$1,600.00");
  });

  it("closes and reopens a list with a tap on its head; the total stays in the head", () => {
    render(<CostsScreen />);
    const head = () => within(sectionOf("bills")).getAllByRole("button")[0];
    expect(head()).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(head());
    expect(sectionOf("bills").dataset.expanded).toBe("false");
    expect(head()).toHaveAttribute("aria-expanded", "false");
    expect(within(sectionOf("bills")).getByTestId("section-total")).toHaveTextContent("$1,050.00");
    // The other lists are untouched.
    expect(sectionOf("personal").dataset.expanded).toBe("true");

    fireEvent.click(head());
    expect(sectionOf("bills").dataset.expanded).toBe("true");
    expect(rowsIn(sectionOf("bills"))).toHaveLength(6);
  });

  it("offers nothing to add, edit or delete: the only buttons are the three heads", () => {
    render(<CostsScreen />);
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Bills and costs are added and changed in the desktop app.")).toBeInTheDocument();
  });
});

describe("the Costs tab — nothing to list", () => {
  it("says so per list in the desktop's own words, with a $0.00 total", () => {
    answerFromFixture({ Bill: { data: [] }, BillOverride: { data: [] }, Personal: { data: [] }, YearlyCost: { data: [] } });
    render(<CostsScreen />);
    for (const key of ["bills", "personal", "yearly"] as const) {
      const section = sectionOf(key);
      const empty = within(section).getByTestId("section-empty");
      expect(empty).toHaveTextContent(COSTS_EMPTY_WORDS[key].title);
      expect(empty).toHaveTextContent(COSTS_EMPTY_WORDS[key].description);
      expect(within(section).getByTestId("section-total")).toHaveTextContent("$0.00");
      expect(within(section).queryByTestId("cost-row")).toBeNull();
    }
    expect(within(sectionOf("bills")).getByTestId("section-count")).toHaveAccessibleName("0 bills");
  expect(within(sectionOf("bills")).getByTestId("section-count")).toHaveTextContent(/^0$/);
  });

  it("shows only the empty list's words when the others have rows", () => {
    answerFromFixture({ YearlyCost: { data: [] } });
    render(<CostsScreen />);
    expect(screen.getAllByTestId("section-empty")).toHaveLength(1);
    expect(within(sectionOf("yearly")).getByTestId("section-empty")).toHaveTextContent("No yearly costs yet");
  });

  it("works without an income: four pay weeks are assumed for the weekly amounts", () => {
    answerFromFixture({ Income: { data: [] } });
    render(<CostsScreen />);
    expect(within(sectionOf("personal")).getByTestId("section-total")).toHaveTextContent("$310.00");
  });
});

describe("the Costs tab — not there yet", () => {
  it("shows skeleton rows, and no half-filled list, while any answer is still on its way", () => {
    answerFromFixture({ BillOverride: { data: undefined } });
    render(<CostsScreen />);
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    expect(screen.queryByTestId("costs-section")).toBeNull();
  });

  it("says the database did not answer when a read failed", () => {
    answerFromFixture({ Personal: { data: undefined, isError: true } });
    render(<CostsScreen />);
    expect(screen.getByText("Could not read your costs")).toBeInTheDocument();
    expect(screen.queryByTestId("costs-section")).toBeNull();
  });
});
