/**
 * The Overview opens where it was left (lib/overview-place.tsx): the view and
 * the picked pay week survive a trip to another page, for that month and that
 * day only. Without the provider it opens on the current week, as ever.
 * Generic data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { OverviewBoard } from "./OverviewBoard";
import { buildOverview, type OverviewRows } from "../../lib/overview-build";
import { OverviewPlaceProvider, useOverviewPlace } from "../../lib/overview-place";

// Wednesday paydays, Nov 2026: P1 Nov 4-10, P2 11-17, P3 18-24 (today), P4 25 – Dec 1.
const TODAY = new Date(2026, 10, 18, 12);
const rows: OverviewRows = {
  settings: { wifeWeeklyTargetCents: 25000 },
  incomes: [{ id: "inc", name: "Paycheck", amount: 400, payDay: 3, paymentCycle: "WEEKLY", isPrimary: true }],
  incomeOverrides: [],
  bills: [],
  billOverrides: [],
  personals: [],
  yearlyCosts: [],
  splitRows: [],
};
const Board = ({ month = 10 }: { month?: number }) => (
  <OverviewBoard model={buildOverview(rows, { year: 2026, month }, new Date())!} targetCents={25000} monthName="Month" yearly={<p>the yearly list</p>} />
);
/** What another page does to the Overview: it is gone, and comes back later. */
const App = ({ page, month }: { page: "overview" | "bills"; month?: number }) => (
  <OverviewPlaceProvider>{page === "overview" ? <Board month={month} /> : <p>bills</p>}</OverviewPlaceProvider>
);
const bar = (key: string) => screen.getAllByTestId("pay-week-bar").find((el) => el.dataset.period === key)!;
const pressed = () => screen.getAllByTestId("pay-week-bar").filter((el) => el.getAttribute("aria-pressed") === "true").map((el) => el.dataset.period);

describe("the Overview's place", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the picked week is still picked after a visit to another page", () => {
    const { rerender } = render(<App page="overview" />);
    expect(pressed()).toEqual(["P3"]);
    fireEvent.click(bar("P2"));
    rerender(<App page="bills" />);
    rerender(<App page="overview" />);
    expect(pressed()).toEqual(["P2"]);
  });

  it("so is the view", () => {
    const { rerender } = render(<App page="overview" />);
    fireEvent.click(screen.getByRole("button", { name: "Yearly costs" }));
    rerender(<App page="bills" />);
    rerender(<App page="overview" />);
    expect(screen.getByText("the yearly list")).toBeInTheDocument();
  });

  it("another month drops the pick, and a new day opens on the current week again", () => {
    const { rerender } = render(<App page="overview" />);
    fireEvent.click(bar("P2"));
    rerender(<App page="overview" month={11} />);
    expect(pressed()).toEqual(["P1"]);

    rerender(<App page="overview" month={10} />);
    expect(pressed()).toEqual(["P3"]);
    fireEvent.click(bar("P2"));
    rerender(<App page="bills" />);
    vi.setSystemTime(new Date(2026, 10, 19, 12));
    rerender(<App page="overview" />);
    expect(pressed()).toEqual(["P3"]);
  });

  it("the month is kept beside them, and nothing at all without the provider", () => {
    let place: ReturnType<typeof useOverviewPlace>;
    const Probe = () => {
      place = useOverviewPlace();
      return null;
    };
    const { unmount } = render(<OverviewPlaceProvider><Probe /></OverviewPlaceProvider>);
    expect(place!.recall()).toBeNull();
    place!.remember({ year: 2027, month: 1 });
    place!.remember({ mode: "month" });
    expect(place!.recall()).toEqual({ year: 2027, month: 1, mode: "month", week: null });
    unmount();

    render(<Probe />);
    place!.remember({ week: 2 });
    expect(place!.recall()).toBeNull();
  });
});
