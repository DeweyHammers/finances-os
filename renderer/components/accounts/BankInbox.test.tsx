/**
 * BankInbox — the "Needs a category" block above an account's table, and its
 * Assign dialog (plans/bank-import.md → "The Bank page", last paragraph, and
 * "How a rule is learned").
 *
 * What the user sees (the rows, the badges, the one-click suggestion, nothing
 * at all when nothing waits) and what each answer sends as ONE batch. Refine
 * and the batch call are faked; what a choice writes is pinned in detail in
 * lib/bank-inbox.test.ts — here it is about the screen asking for the right
 * thing.
 *
 * ALL DATA IS MADE UP: Corner Market and its pumps, Bright Pharmacy, a
 * deposit from "Side Gig Co", the Plan items and the amounts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
// The matchers (toBeInTheDocument …) are registered in tests/setup.ts; this import gives the type-checker their types.
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

// ── Fakes ───────────────────────────────────────────────────────────────────

/** The rows every `useList` answers with, by resource. */
let rows: Record<string, any[]> = {};
const invalidateMock = vi.fn(async (..._args: any[]) => {});
const applyBatchMock = vi.fn(async (..._args: any[]) => [] as any[]);
const createPayeeMock = vi.fn(async (..._args: any[]) => ({ data: { id: "p-created" } }));
const notifyLocalWriteMock = vi.fn();

vi.mock("@refinedev/core", () => ({
  useList: ({ resource }: { resource: string }) => ({ query: { data: { data: rows[resource] ?? [] }, isLoading: false } }),
  useInvalidate: () => invalidateMock,
  // BankInbox adds a payee with mutateAsync; PayeeAutocomplete (inside the dialog) holds `mutate`.
  useCreate: () => ({ mutate: vi.fn(), mutateAsync: (...args: any[]) => createPayeeMock(...args) }),
}));
vi.mock("../../lib/batch-api", () => ({
  applyBatch: (...args: any[]) => applyBatchMock(...args),
}));
vi.mock("../../lib/use-connection-status", () => ({
  notifyLocalWrite: () => notifyLocalWriteMock(),
}));

import { BankInbox } from "./BankInbox";

// ── Made-up rows ────────────────────────────────────────────────────────────

const PLAN = {
  BudgetCategoryGroup: [{ id: "g1", name: "Everyday", sortOrder: 0 }],
  BudgetCategoryItem: [
    { id: "c-groceries", groupId: "g1", subsectionId: null, name: "Groceries", sortOrder: 0, sourceType: "CUSTOM" },
    { id: "c-gas", groupId: "g1", subsectionId: null, name: "Gas", sortOrder: 1, sourceType: "CUSTOM" },
  ],
};
const RULES = [
  { id: "r-market", merchantKey: "corner market", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market", payeeId: "p-market", categoryItemId: "c-groceries" },
];
const PAYEES = [{ id: "p-market", name: "Corner Market" }];

/** A row as the import writes one that no rule covered. */
const imported = (over: Record<string, any>) => ({
  accountId: "a-check",
  date: "2026-12-15T20:10:00.000Z",
  payeeId: null,
  categoryItemId: null,
  inflowCents: 0,
  outflowCents: 0,
  isAdjustment: false,
  cleared: true,
  importedAt: "2026-12-15T20:10:00.000Z",
  needsReview: true,
  ...over,
});
const PHARMACY = imported({
  id: "t-pharmacy",
  outflowCents: 1249,
  cleared: false, // still pending at the bank
  bankTransactionId: "bank-1",
  bankDescription: "BRIGHT PHARMACY #114",
  memo: "BRIGHT PHARMACY #114",
  bankMerchant: "Bright Pharmacy",
});
const FUEL = imported({
  id: "t-fuel",
  date: "2026-12-16T09:00:00.000Z",
  outflowCents: 4180,
  bankTransactionId: "bank-2",
  bankDescription: "CORNER MARKET FUEL2409",
  memo: "CORNER MARKET FUEL2409",
  bankMerchant: "Corner Market Fuel",
});
const DEPOSIT = imported({
  id: "t-deposit",
  inflowCents: 12000,
  bankTransactionId: "bank-3",
  bankDescription: "SIDE GIG CO DIRECT DEP",
  memo: "SIDE GIG CO DIRECT DEP",
  bankMerchant: "Side Gig Co",
});
/** A hold the user had written on, which the bank then dropped: no bank id any more. */
const DROPPED = imported({
  id: "t-dropped",
  outflowCents: 9000,
  bankTransactionId: null,
  bankDescription: "NIGHT OWL HOTEL HOLD",
  memo: "deposit for the trip",
  bankMerchant: "Night Owl Hotel",
});
const ASSIGNED = imported({ id: "t-done", outflowCents: 700, needsReview: false, categoryItemId: "c-groceries", bankTransactionId: "bank-9", bankMerchant: "Corner Market" });

const onToast = vi.fn();

/** Render the block for the checking account with these transactions. */
function show(transactions: any[]) {
  rows = { ...PLAN, BankRule: RULES, Payee: PAYEES, AccountTransaction: transactions, BudgetMonth: [], Bill: [], Personal: [], BudgetCategorySubsection: [] };
  return render(<BankInbox accountId="a-check" transactions={transactions} onToast={onToast} />);
}

const inboxRow = (name: string) => screen.getByText(name).closest('[data-testid="bank-inbox-row"]') as HTMLElement;

/** Open a row's Assign dialog and return it. */
function openAssign(name: string) {
  // The button is named after the row and its amount ("Assign Bright Pharmacy $12.49").
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Assign ${name} `) }));
  return screen.getByRole("dialog");
}

/** Pick a row of the dialog's Plan item select. */
function pickPlanItem(dialog: HTMLElement, option: RegExp) {
  fireEvent.mouseDown(within(dialog).getByRole("combobox", { name: /Plan item/ }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

/** The operations of the one batch that was sent. */
function sentBatch(): any[] {
  expect(applyBatchMock).toHaveBeenCalledTimes(1);
  return applyBatchMock.mock.calls[0][0] as any[];
}

beforeEach(() => {
  for (const mock of [invalidateMock, applyBatchMock, createPayeeMock, notifyLocalWriteMock, onToast]) mock.mockClear();
  applyBatchMock.mockResolvedValue([]);
  createPayeeMock.mockResolvedValue({ data: { id: "p-created" } });
});

// ── The block ───────────────────────────────────────────────────────────────

describe("the block", () => {
  it("is not there at all when nothing waits", () => {
    const { container } = show([ASSIGNED]);
    expect(container).toBeEmptyDOMElement();
  });

  it("ignores the rows of other accounts", () => {
    const { container } = show([{ ...PHARMACY, accountId: "a-save" }]);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists the waiting rows, newest first, with the name, the date, the bank's line and the amount", () => {
    show([PHARMACY, ASSIGNED, FUEL]);
    expect(screen.getByText("Needs a category")).toBeInTheDocument();
    expect(screen.getByTestId("bank-inbox-count")).toHaveTextContent("2");

    const listed = screen.getAllByTestId("bank-inbox-row");
    expect(listed).toHaveLength(2);
    expect(within(listed[0]).getByText("Corner Market Fuel")).toBeInTheDocument();
    expect(within(listed[0]).getByText(/Dec 16, 2026 · CORNER MARKET FUEL2409/)).toBeInTheDocument();
    expect(within(listed[0]).getByText("$41.80")).toBeInTheDocument();
    expect(within(listed[1]).getByText("Bright Pharmacy")).toBeInTheDocument();
    expect(within(listed[1]).getByText("$12.49")).toBeInTheDocument();
  });

  it("puts the Bank badge on every row and Pending on the one the bank has not posted", () => {
    show([PHARMACY, FUEL]);
    expect(within(inboxRow("Bright Pharmacy")).getByTestId("badge-bank")).toBeInTheDocument();
    expect(within(inboxRow("Bright Pharmacy")).getByTestId("badge-pending")).toBeInTheDocument();
    expect(within(inboxRow("Corner Market Fuel")).getByTestId("badge-bank")).toBeInTheDocument();
    expect(within(inboxRow("Corner Market Fuel")).queryByTestId("badge-pending")).toBeNull();
  });

  it("offers the merchant's rule as a one-click answer only where there is one", () => {
    show([PHARMACY, FUEL]);
    expect(within(inboxRow("Corner Market Fuel")).getByRole("button", { name: "Same as Corner Market → Groceries" })).toBeInTheDocument();
    expect(within(inboxRow("Bright Pharmacy")).queryByRole("button", { name: /Same as/ })).toBeNull();
  });
});

// ── The one-click suggestion ────────────────────────────────────────────────

describe("the one-click suggestion", () => {
  it("assigns the row and stores a second rule under the row's own name, in one batch", async () => {
    show([FUEL]);
    fireEvent.click(screen.getByRole("button", { name: "Same as Corner Market → Groceries" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("From now on: Corner Market Fuel → Groceries"));

    expect(sentBatch()).toEqual([
      { op: "update", resource: "AccountTransaction", id: "t-fuel", values: { payeeId: "p-market", categoryItemId: "c-groceries", needsReview: false } },
      {
        op: "create",
        resource: "BankRule",
        values: { merchantKey: "corner market fuel", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market Fuel", payeeId: "p-market", categoryItemId: "c-groceries" },
      },
    ]);
    // A batch goes around Refine: the sync indicator and both lists are told.
    expect(notifyLocalWriteMock).toHaveBeenCalled();
    expect(invalidateMock.mock.calls.map((c) => c[0].resource).sort()).toEqual(["AccountTransaction", "BankRule"]);
    // No payee was made up: the rule's payee is used.
    expect(createPayeeMock).not.toHaveBeenCalled();
  });
});

// ── Assign ──────────────────────────────────────────────────────────────────

describe("Assign", () => {
  it("opens a dialog that says what is being assigned, with the switch ON", () => {
    show([FUEL]);
    const dialog = openAssign("Corner Market Fuel");
    expect(within(dialog).getByRole("heading", { name: "Corner Market Fuel" })).toBeInTheDocument();
    expect(within(dialog).getByText("$41.80")).toBeInTheDocument();
    expect(within(dialog).getByText("CORNER MARKET FUEL2409")).toBeInTheDocument();
    // Nothing picked yet: the switch is on, and Assign waits for a Plan item.
    expect(within(dialog).getByRole("switch")).toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Assign" })).toBeDisabled();
  });

  it("lists the Plan's items with their Available money, and no Income for money going out", () => {
    show([FUEL]);
    const dialog = openAssign("Corner Market Fuel");
    fireEvent.mouseDown(within(dialog).getByRole("combobox", { name: /Plan item/ }));
    expect(screen.getByRole("option", { name: /Groceries.*\$0\.00/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Gas.*\$0\.00/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Income/ })).toBeNull();
  });

  it("with the switch on (the default) saves the row and the rule under the row's own name, and says what was learned", async () => {
    show([FUEL]);
    const dialog = openAssign("Corner Market Fuel");
    pickPlanItem(dialog, /Gas/);
    // The switch now names exactly what will be learned.
    expect(within(dialog).getByRole("switch", { name: "From now on: Corner Market Fuel → Gas" })).toBeChecked();
    expect(within(dialog).getByText("Every payment to Corner Market Fuel goes to Gas by itself. You are not asked again.")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("From now on: Corner Market Fuel → Gas"));

    // No payee of that name yet and the field was left empty: the merchant is added as one, first.
    expect(createPayeeMock).toHaveBeenCalledTimes(1);
    expect(createPayeeMock.mock.calls[0][0]).toMatchObject({ resource: "Payee", values: { name: "Corner Market Fuel" } });
    expect(sentBatch()).toEqual([
      { op: "update", resource: "AccountTransaction", id: "t-fuel", values: { payeeId: "p-created", categoryItemId: "c-gas", needsReview: false } },
      {
        op: "create",
        resource: "BankRule",
        values: { merchantKey: "corner market fuel", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market Fuel", payeeId: "p-created", categoryItemId: "c-gas" },
      },
    ]);
    // The dialog is gone.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("with the switch off is 'just this once': only the row is written", async () => {
    show([PHARMACY]);
    const dialog = openAssign("Bright Pharmacy");
    pickPlanItem(dialog, /Groceries/);
    fireEvent.click(within(dialog).getByRole("switch"));
    expect(within(dialog).getByText("Only this one. The next time Bright Pharmacy shows up, it waits here again.")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("Assigned to Groceries, just this once"));
    const batch = sentBatch();
    expect(batch).toHaveLength(1);
    expect(batch[0]).toMatchObject({ op: "update", resource: "AccountTransaction", id: "t-pharmacy", values: { categoryItemId: "c-groceries", needsReview: false } });
  });

  it("with the switch off offers 'always ask', which stores that kind of rule", async () => {
    show([PHARMACY]);
    const dialog = openAssign("Bright Pharmacy");
    pickPlanItem(dialog, /Groceries/);
    // Not offered while the switch is on.
    expect(within(dialog).queryByRole("checkbox", { name: /Always ask about Bright Pharmacy/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("switch"));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Always ask about Bright Pharmacy/ }));
    expect(within(dialog).getByText("Bright Pharmacy is never assigned by itself. It waits here for you every time.")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("Assigned to Groceries. Bright Pharmacy will always ask."));
    const rule = sentBatch().find((o) => o.resource === "BankRule");
    expect(rule).toMatchObject({ op: "create", values: { kind: "ASK", merchantKey: "bright pharmacy", categoryItemId: null } });
  });

  it("uses a payee the user already has under the merchant's name instead of adding one", async () => {
    show([{ ...FUEL, bankMerchant: "Corner Market", bankDescription: "CORNER MKT 22", memo: "edited by hand" }]);
    const dialog = openAssign("Corner Market");
    pickPlanItem(dialog, /Gas/);
    fireEvent.click(within(dialog).getByRole("switch")); // just this once
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onToast).toHaveBeenCalled());
    expect(createPayeeMock).not.toHaveBeenCalled();
    expect(sentBatch()[0].values.payeeId).toBe("p-market");
  });

  it("money coming in can be Income: a paycheck, with an Income rule", async () => {
    show([DEPOSIT]);
    const dialog = openAssign("Side Gig Co");
    pickPlanItem(dialog, /Income \(a paycheck\)/);
    expect(within(dialog).getByText(/Money from Side Gig Co counts as a paycheck by itself/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("From now on: Side Gig Co → Income"));
    const batch = sentBatch();
    expect(batch[0].values).toEqual({ payeeId: "p-created", categoryItemId: null, memo: "Income", needsReview: false });
    expect(batch[1]).toMatchObject({ op: "create", resource: "BankRule", values: { kind: "INCOME", direction: "IN", merchantKey: "side gig co" } });
  });

  it("a row with no name from the bank can be assigned but has no switch: it cannot teach a rule", async () => {
    show([{ ...PHARMACY, bankMerchant: null, bankDescription: "CHECK 1042", memo: "CHECK 1042" }]);
    const dialog = openAssign("CHECK 1042");
    expect(within(dialog).queryByRole("switch")).toBeNull();
    expect(within(dialog).getByText(/cannot teach a rule/)).toBeInTheDocument();
    pickPlanItem(dialog, /Groceries/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("Assigned to Groceries"));
    expect(sentBatch()).toHaveLength(1);
    expect(createPayeeMock).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the reason when the save fails — nothing was half-saved", async () => {
    applyBatchMock.mockRejectedValueOnce(new Error("The database is busy"));
    show([PHARMACY]);
    const dialog = openAssign("Bright Pharmacy");
    pickPlanItem(dialog, /Groceries/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Assign" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The database is busy");
    expect(onToast).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

// ── A row the bank dropped ──────────────────────────────────────────────────

describe("a row the bank dropped", () => {
  it("reads as dropped and offers Keep and Delete instead of Assign", () => {
    show([DROPPED]);
    const row = inboxRow("Night Owl Hotel");
    expect(within(row).getByText(/Your bank dropped this purchase/)).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /Assign/ })).toBeNull();
    expect(within(row).getByRole("button", { name: "Keep" })).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("Keep takes it out of the inbox as an ordinary cleared row", async () => {
    show([DROPPED]);
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("Night Owl Hotel was kept."));
    expect(sentBatch()).toEqual([{ op: "update", resource: "AccountTransaction", id: "t-dropped", values: { needsReview: false, cleared: true } }]);
  });

  it("Delete asks first, then removes the row", async () => {
    show([DROPPED]);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    // Nothing is sent before the confirm.
    expect(applyBatchMock).not.toHaveBeenCalled();
    const confirm = screen.getByRole("dialog");
    expect(within(confirm).getByText("Delete Night Owl Hotel?")).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith("Night Owl Hotel was deleted."));
    expect(sentBatch()).toEqual([{ op: "delete", resource: "AccountTransaction", id: "t-dropped" }]);
  });
});
