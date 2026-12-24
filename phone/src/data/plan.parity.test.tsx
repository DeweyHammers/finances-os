/**
 * The phone's Plan against the desktop's, envelope by envelope.
 *
 * Piece 6 of plans/phone-app.md is done when there is a "parity test for
 * available + badges". Both apps call the same calculations
 * (renderer/lib/plan-model.ts), so what could still differ is the PLUMBING
 * around them — which rows each app reads and how it hands them over. So
 * this test does not compare two calls of one function. It compares:
 *
 *   the DESKTOP  its real Plan page (BudgetPage → BudgetTable) rendered on a
 *                fake Refine that returns EVERY row of every list, and read
 *                back from the screen: each row's label, its Available pill,
 *                whether it carries the ⚠, and the ⚠ tooltip's sentence;
 *   the PHONE    the view `usePlan` builds from what its own `useList` reads
 *                answer — only the current month's BillSplit rows and the
 *                month before's.
 *
 * It runs on several days and several versions of the household, among them
 * the two the plan asks for by name: a temporary bill amount (BillOverride)
 * and a payment marked not charged (BillNoCharge).
 *
 * Generic data only (plan.fixture.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { formatMoney } from "../../../renderer/lib/cents";
import {
  FIXTURE_TODAY,
  PLAN_FIXTURE_ROWS,
  TODAYS_PAYCHECK_ID,
  listFrom,
  planRowsWith,
} from "./plan.fixture";

type Row = Record<string, unknown>;

// Both fakes answer from `world.rows`, which a test swaps before it renders.
const world = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown>[]> }));

// ── The phone reads through `useList` (phone/src/data/queries.ts) ──
const { useListMock } = vi.hoisted(() => ({ useListMock: vi.fn() }));
vi.mock("./queries", () => ({ useList: useListMock }));

// ── The desktop reads through Refine: every row of the resource, unfiltered ──
vi.mock("@refinedev/core", () => {
  const result = (data: unknown) => ({ query: { data: { data }, isLoading: false, isFetching: false }, result: data });
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(async () => ({})) });
  return {
    useList: ({ resource }: { resource: string }) => result(world.rows[resource] ?? []),
    useOne: ({ resource }: { resource: string }) =>
      result(resource === "AppSettings" ? world.rows.AppSettings?.find((row) => row.id === "global") : undefined),
    useCreate: mutation,
    useUpdate: mutation,
    useDelete: mutation,
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/Plan",
  useSearchParams: () => new URLSearchParams(),
}));

import { BudgetPage } from "../../../renderer/components/budget/BudgetPage";
import { planEnvelopes, usePlan, type PlanView } from "./plan";

/** Set the household and the day, for both apps. */
function setWorld(rows: Record<string, Row[]>, today: Date) {
  world.rows = rows;
  vi.setSystemTime(today);
}

beforeEach(() => {
  // The desktop page asks `new Date()` itself.
  vi.useFakeTimers({ toFake: ["Date"] });
  useListMock.mockReset();
  useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) => ({
    data: listFrom(world.rows, resource, query),
    isError: false,
  }));
  setWorld(PLAN_FIXTURE_ROWS, FIXTURE_TODAY);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// ── The phone's side ─────────────────────────────────────────────────────────

/** The view the phone's Plan screen draws today. */
function phoneView(): PlanView {
  const { result } = renderHook(() => usePlan(new Date()));
  expect(result.current.loading).toBe(false);
  expect(result.current.failed).toBe(false);
  expect(result.current.view).not.toBeNull();
  return result.current.view!;
}

// ── The desktop's side ───────────────────────────────────────────────────────

const MONEY = /-?\$[\d,]+\.\d\d/;

interface DesktopRow {
  label: string;
  available: string;
  warned: boolean;
  /** The ⚠ icon, to hover for its tooltip. */
  icon: Element | null;
  notCharged: boolean;
}

/**
 * Every envelope row of the rendered Plan page, top to bottom. A row is found
 * by its Available pill (the only `role="button"` on the page whose whole
 * text is an amount); the row is two levels up, the label the text of the
 * row's first cell.
 */
function desktopRows(container: HTMLElement): DesktopRow[] {
  const pills = Array.from(container.querySelectorAll('[role="button"]')).filter((el) =>
    new RegExp(`^${MONEY.source}$`).test(el.textContent ?? ""),
  );
  return pills.map((pill) => {
    // pill → its right-aligned cell → the row (name cell · pill cell · actions).
    const row = pill.parentElement!.parentElement!;
    const nameCell = row.firstElementChild!;
    const icon = nameCell.querySelector('[data-testid="WarningAmberIcon"]');
    const moneyOff = nameCell.querySelector('[data-testid="MoneyOffIcon"]');
    return {
      label: nameCell.textContent ?? "",
      available: pill.textContent ?? "",
      warned: icon !== null,
      icon,
      // The MoneyOff button is always there for a bill; it is teal (not the
      // hover-only grey) exactly while a payment in view is marked.
      notCharged: moneyOff !== null && !moneyOff.closest("button")!.classList.contains("item-actions"),
    };
  });
}

/** The amount in the header row that carries `name` (a group's or a subsection's total). */
function desktopHeaderAmount(container: HTMLElement, name: string): string {
  const title = Array.from(container.querySelectorAll("p, span, h6, div")).find(
    (el) => el.children.length === 0 && el.textContent === name,
  );
  expect(title, `header "${name}" on the desktop page`).toBeTruthy();
  for (let el: Element | null = title!; el; el = el.parentElement) {
    const match = (el.textContent ?? "").match(MONEY);
    if (match) return match[0];
  }
  throw new Error(`no amount beside "${name}"`);
}

/** The sentence in a row's "Out of sync with plan" tooltip. */
async function desktopSentence(icon: Element): Promise<string> {
  fireEvent.mouseOver(icon);
  const tooltip = await screen.findByRole("tooltip");
  const text = tooltip.textContent ?? "";
  fireEvent.mouseLeave(icon);
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  expect(text.startsWith("Out of sync with plan")).toBe(true);
  return text.slice("Out of sync with plan".length);
}

/**
 * The whole comparison for the household and day that are set: every
 * envelope in the same order with the same label, Available, ⚠ and
 * sentence; every group's and subsection's total; Ready to Assign.
 */
async function expectPhoneEqualsDesktop(): Promise<PlanView> {
  const view = phoneView();
  const { container } = render(<BudgetPage />);
  const desktop = desktopRows(container);
  const phone = planEnvelopes(view);

  // Same envelopes, same order.
  expect(phone.map((envelope) => envelope.label)).toEqual(desktop.map((row) => row.label));
  expect(phone.length).toBeGreaterThan(0);

  for (const [index, row] of desktop.entries()) {
    const envelope = phone[index];
    expect(formatMoney(envelope.item.availableCents), `${row.label}: available`).toBe(row.available);
    expect(envelope.badge.showOutOfSync, `${row.label}: ⚠`).toBe(row.warned);
    expect(envelope.notCharged !== null, `${row.label}: not charged`).toBe(row.notCharged);
    if (row.icon) {
      expect(envelope.badge.sentence, `${row.label}: the ⚠ sentence`).toBe(await desktopSentence(row.icon));
    }
  }

  for (const group of view.groups) {
    expect(formatMoney(group.availableCents), `group ${group.name}`).toBe(desktopHeaderAmount(container, group.name));
    for (const row of group.rows) {
      if (row.kind !== "subsection") continue;
      expect(formatMoney(row.availableCents), `subsection ${row.name}`).toBe(desktopHeaderAmount(container, row.name));
    }
  }

  // Ready to Assign: the pill's words and its amount.
  const pillLabel = screen.getByText(view.readyToAssign.label);
  expect(pillLabel.parentElement?.textContent).toContain(formatMoney(Math.abs(view.readyToAssign.cents)));
  return view;
}

/** envelope label → its view, for the pinned expectations. */
const byLabel = (view: PlanView) => new Map(planEnvelopes(view).map((envelope) => [envelope.label, envelope]));

// ─────────────────────────────────────────────────────────────────────────────

describe("the phone's Plan equals the desktop's Plan page", () => {
  it("on payday, with the paycheck recorded — and the household really holds every case", async () => {
    const view = await expectPhoneEqualsDesktop();

    // The order: the subsection sits between two direct items; live names.
    expect(planEnvelopes(view).map((envelope) => envelope.label)).toEqual([
      "Streaming ($15.00 - 4th)",
      "Rent ($900.00 - 1st)",
      "Internet ($40.00 - 20th)",
      "Phone plan ($60.00 - 12th)",
      "Gym ($35.00 - 19th)",
      "Storage unit ($0.00 - 26th)",
      "Game pass ($15.00 - 10th)",
      "Old loan",
      "Gas ($40.00)",
      "Haircut ($30.00)",
      "Fun money ($120.00)",
      "Vacation",
    ]);
    expect(view.groups.map((group) => group.rows.map((row) => row.kind))).toEqual([
      ["item", "subsection", "item", "item", "item", "item", "item"],
      ["item", "item", "item"],
      ["item"],
    ]);

    const envelopes = byLabel(view);
    const available = (label: string) => envelopes.get(label)!.item.availableCents;
    const sentence = (label: string) => {
      const badge = envelopes.get(label)!.badge;
      return badge.showOutOfSync ? badge.sentence : null;
    };

    // Settled: paid, with October's pre-saved $5 counted.
    expect(available("Streaming ($15.00 - 4th)")).toBe(0);
    expect(sentence("Streaming ($15.00 - 4th)")).toBeNull();
    // Short of THIS week's slice.
    expect(available("Rent ($900.00 - 1st)")).toBe(30000);
    expect(sentence("Rent ($900.00 - 1st)")).toBe(
      "Plan expects $600.00 funded by Pay Week 3 — currently $300.00 funded. Short $300.00.",
    );
    // The temporary amount: the regular $65 is $25 too much.
    expect(sentence("Internet ($40.00 - 20th)")).toBe(
      "Plan expects $40.00 funded by Pay Week 3 — currently $65.00 funded. Extra $25.00 can be moved elsewhere.",
    );
    // Real drift.
    expect(sentence("Phone plan ($60.00 - 12th)")).toBe(
      "Plan expects $60.00 funded by Pay Week 3 — currently $25.00 funded. Short $35.00.",
    );
    // Nothing expected: the skipped marker, the $0 month, the deleted bill.
    expect(sentence("Gym ($35.00 - 19th)")).toBeNull();
    expect(sentence("Storage unit ($0.00 - 26th)")).toBeNull();
    expect(sentence("Old loan")).toBeNull();
    // Not charged: never funded, and still no ⚠.
    expect(available("Game pass ($15.00 - 10th)")).toBe(0);
    expect(sentence("Game pass ($15.00 - 10th)")).toBeNull();
    expect(envelopes.get("Game pass ($15.00 - 10th)")!.notCharged).toBe("Not charged · Nov 10");
    // Personal envelopes: a carry-over, an exact spend, an overspend — never flagged.
    expect(available("Gas ($40.00)")).toBe(6950);
    expect(available("Haircut ($30.00)")).toBe(0);
    expect(available("Fun money ($120.00)")).toBe(-1250);
    expect(sentence("Fun money ($120.00)")).toBeNull();
    // A custom envelope, funded and partly spent.
    expect(available("Vacation")).toBe(3800);
    expect(sentence("Vacation")).toBeNull();

    expect(view.outOfSyncCount).toBe(3);
    expect(view.groups.map((group) => [group.name, group.availableCents, group.outOfSyncCount])).toEqual([
      ["Bills", 39000, 3],
      ["Everyday", 5700, 0],
      ["Goals", 3800, 0],
    ]);
    // Fun money was overspent by $10 in October: that is off Ready to Assign since November.
    expect(view.readyToAssign).toEqual({ cents: 290100, state: "to-assign", label: "Ready to Assign" });
    expect(view.model.paydayPending).toBe(false);
    expect(view.model.currentPayWeekIdx).toBe(2);
  });

  it("on payday morning, before the paycheck is recorded: only real drift is flagged, against last week", async () => {
    setWorld(
      planRowsWith({ AccountTransaction: (rows) => rows.filter((row) => row.id !== TODAYS_PAYCHECK_ID) }),
      FIXTURE_TODAY,
    );
    const view = await expectPhoneEqualsDesktop();
    const envelopes = byLabel(view);

    expect(view.model.paydayPending).toBe(true);
    // This week's slice cannot be funded before the money arrives: no ⚠.
    expect(envelopes.get("Rent ($900.00 - 1st)")!.badge.showOutOfSync).toBe(false);
    // Drift is still drift — and the sentence names LAST week.
    expect(envelopes.get("Phone plan ($60.00 - 12th)")!.badge.sentence).toBe(
      "Plan expects $60.00 funded by Pay Week 2 — currently $25.00 funded. Short $35.00.",
    );
    // Too much is too much on any day.
    expect(envelopes.get("Internet ($40.00 - 20th)")!.badge.isOverfunded).toBe(true);
    expect(view.outOfSyncCount).toBe(2);
  });

  it("a payment marked not charged (BillNoCharge): take the mark away and both apps show the ⚠", async () => {
    setWorld(planRowsWith({ BillNoCharge: () => [] }), FIXTURE_TODAY);
    const view = await expectPhoneEqualsDesktop();
    const gamePass = byLabel(view).get("Game pass ($15.00 - 10th)")!;

    expect(gamePass.notCharged).toBeNull();
    expect(gamePass.badge.sentence).toBe(
      "Plan expects $15.00 funded by Pay Week 3 — currently $0.00 funded. Short $15.00.",
    );
    expect(view.outOfSyncCount).toBe(4);
  });

  it("a temporary bill amount (BillOverride): without it the same $65 is exactly right", async () => {
    setWorld(planRowsWith({ BillOverride: () => [] }), FIXTURE_TODAY);
    const view = await expectPhoneEqualsDesktop();
    const envelopes = byLabel(view);

    // The labels are back at the regular amounts …
    expect(envelopes.has("Internet ($65.00 - 20th)")).toBe(true);
    expect(envelopes.has("Storage unit ($90.00 - 26th)")).toBe(true);
    // … and the Internet envelope is in sync.
    expect(envelopes.get("Internet ($65.00 - 20th)")!.badge.showOutOfSync).toBe(false);
  });

  it("a week later (the month's last pay week)", async () => {
    setWorld(PLAN_FIXTURE_ROWS, new Date(2026, 10, 26, 9));
    const view = await expectPhoneEqualsDesktop();
    expect(view.model.currentPayWeekIdx).toBe(3);
    // No paycheck on the 25th in the fixture: payday is pending again.
    expect(view.model.paydayPending).toBe(true);
  });

  it("before the month's first payday: no pay week has started, nothing is flagged", async () => {
    setWorld(PLAN_FIXTURE_ROWS, new Date(2026, 10, 2, 9));
    const view = await expectPhoneEqualsDesktop();
    expect(view.model.currentPayWeekIdx).toBe(-1);
    expect(view.outOfSyncCount).toBe(0);
  });

  it("the next month: December's Plan, which needs November's rows for what was saved ahead", async () => {
    setWorld(PLAN_FIXTURE_ROWS, new Date(2026, 11, 3, 12));
    const view = await expectPhoneEqualsDesktop();
    const envelopes = byLabel(view);

    expect(view.model.month.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    // Streaming's Dec 4 payment: $9 planned in December + $6 saved in
    // November's last pay week = the whole $15 expected in the first week.
    expect(envelopes.get("Streaming ($15.00 - 4th)")!.item.expectedAssignedCents).toBe(1500);
    // What November left in the envelopes rolled forward.
    expect(envelopes.get("Gas ($40.00)")!.item.availableCents).toBe(6950);
    // November's overspending did not.
    expect(envelopes.get("Fun money ($120.00)")!.item.availableCents).toBe(0);
  });

  it("an empty Plan: no groups, nothing assigned", async () => {
    setWorld(
      planRowsWith({
        BudgetCategoryGroup: () => [],
        BudgetCategorySubsection: () => [],
        BudgetCategoryItem: () => [],
        BudgetMonth: () => [],
        // Without envelopes no transaction can point at one (the database clears the link).
        AccountTransaction: (rows) => rows.filter((row) => !row.categoryItemId),
      }),
      FIXTURE_TODAY,
    );
    const { result } = renderHook(() => usePlan(new Date()));
    expect(result.current.empty).toBe(true);
    expect(result.current.view!.groups).toEqual([]);
    // Every paycheck is still waiting for a job.
    expect(result.current.view!.readyToAssign.cents).toBe(475600);
    // The desktop says the same with its first-run card.
    render(<BudgetPage />);
    expect(screen.getByText("Build your Plan")).toBeTruthy();
  });
});

describe("what the phone reads", () => {
  it("asks for the BillSplit rows of the Plan's month and the month before — never all of them", () => {
    phoneView();
    const splitQueries = useListMock.mock.calls
      .filter(([resource]) => resource === "BillSplit")
      .map(([, query]) => query);
    expect(new Set(splitQueries.map((query) => JSON.stringify(query)))).toEqual(
      new Set([JSON.stringify({ monthKey: "2026-11" }), JSON.stringify({ monthKey: "2026-10" })]),
    );
  });

  it("in January the month before is last year's December", () => {
    setWorld(PLAN_FIXTURE_ROWS, new Date(2027, 0, 20, 12));
    phoneView();
    const monthKeys = useListMock.mock.calls
      .filter(([resource]) => resource === "BillSplit")
      .map(([, query]) => (query as { monthKey: string }).monthKey);
    expect(new Set(monthKeys)).toEqual(new Set(["2027-01", "2026-12"]));
  });

  it("shares the Cash tab's and the Overview's lists (same resource, same query → one cached read)", () => {
    phoneView();
    const asked = (resource: string) =>
      useListMock.mock.calls.filter(([name]) => name === resource).map(([, query]) => query ?? {});
    // The category picker's queries (cash.ts) …
    for (const resource of ["BudgetCategoryGroup", "BudgetCategoryItem", "BudgetCategorySubsection"]) {
      expect(asked(resource)[0], resource).toEqual({ _sort: "sortOrder", _order: "asc" });
    }
    expect(asked("AccountTransaction")[0]).toEqual({ _sort: "date", _order: "desc" });
    // … and plain whole lists for the rest.
    for (const resource of ["BudgetMonth", "Bill", "Personal", "Income", "IncomeOverride", "BillOverride", "BillNoCharge", "AppSettings"]) {
      expect(asked(resource)[0], resource).toEqual({});
    }
  });

  it("is loading until every list has answered, and failed when one read fails", () => {
    useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) =>
      resource === "BillNoCharge" ? { data: undefined, isError: false } : { data: listFrom(world.rows, resource, query), isError: false },
    );
    const waiting = renderHook(() => usePlan(new Date()));
    expect(waiting.result.current).toMatchObject({ loading: true, failed: false, empty: false, view: null });

    useListMock.mockImplementation((resource: string, query: Record<string, unknown> = {}) =>
      resource === "BudgetMonth" ? { data: undefined, isError: true } : { data: listFrom(world.rows, resource, query), isError: false },
    );
    const broken = renderHook(() => usePlan(new Date()));
    expect(broken.result.current).toMatchObject({ loading: false, failed: true, empty: false, view: null });
  });
});
