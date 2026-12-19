/**
 * EditTransactionModal on a row that came from the BANK (Dec 2026, the bank
 * import). The form was written for typed rows; these pin the three things
 * that differ for an imported one, and that a typed row is saved exactly as
 * before:
 *
 *   - a row the bank has not posted yet stays pending (`cleared: false`);
 *   - a row that waited in the inbox leaves it once it has a Plan item;
 *   - a refund the import put into an envelope (money IN with a Plan item)
 *     keeps its amount when its Plan item is changed;
 *   - the ledger is told what was saved, for "Use this from now on?".
 *
 * Refine is faked. ALL DATA IS MADE UP (Corner Market, Groceries, Gas).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
// The matchers (toBeInTheDocument …) are registered in tests/setup.ts; this import gives the type-checker their types.
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

let rows: Record<string, any[]> = {};
let transaction: any = null;
const updateMock = vi.fn();

vi.mock("@refinedev/core", () => ({
  useList: ({ resource }: { resource: string }) => ({ query: { data: { data: rows[resource] ?? [] }, isLoading: false } }),
  useOne: () => ({ query: { data: { data: transaction }, isLoading: false } }),
  // Every save succeeds at once, the way the modal's own callbacks expect.
  useUpdate: () => ({
    mutate: (params: any, callbacks: any) => {
      updateMock(params);
      callbacks?.onSuccess?.();
      callbacks?.onSettled?.();
    },
  }),
  useCreate: () => ({ mutate: vi.fn() }),
}));

import { EditTransactionModal } from "./EditTransactionModal";

const PLAN = {
  BudgetCategoryGroup: [{ id: "g1", name: "Everyday", sortOrder: 0 }],
  BudgetCategoryItem: [
    { id: "c-groceries", groupId: "g1", subsectionId: null, name: "Groceries", sortOrder: 0, sourceType: "CUSTOM" },
    { id: "c-gas", groupId: "g1", subsectionId: null, name: "Gas", sortOrder: 1, sourceType: "CUSTOM" },
  ],
};

/** A Corner Market purchase the import created and a rule sent to Groceries. */
const fromBank = (over: Record<string, any> = {}) => ({
  id: "t-1",
  accountId: "a-check",
  date: "2026-12-15T20:10:00.000Z",
  payeeId: "p-market",
  categoryItemId: "c-groceries",
  memo: "CORNER MARKET #2409",
  inflowCents: 0,
  outflowCents: 2340,
  isAdjustment: false,
  cleared: true,
  bankTransactionId: "bank-1",
  bankDescription: "CORNER MARKET #2409",
  bankMerchant: "Corner Market",
  importedAt: "2026-12-15T20:10:00.000Z",
  needsReview: false,
  ...over,
});

const onSaved = vi.fn();
const onClose = vi.fn();

function open(row: any) {
  transaction = row;
  rows = { ...PLAN, Payee: [{ id: "p-market", name: "Corner Market" }], Account: [{ id: "a-check", name: "Everyday" }] };
  render(<EditTransactionModal open transactionId={row.id} accountId="a-check" onClose={onClose} onSaved={onSaved} />);
  return screen.getByRole("dialog");
}

function pickCategory(dialog: HTMLElement, option: RegExp) {
  fireEvent.mouseDown(within(dialog).getByRole("combobox", { name: /Category/ }));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

const save = (dialog: HTMLElement) => fireEvent.click(within(dialog).getByRole("button", { name: /Save Transaction/ }));
const savedValues = () => updateMock.mock.calls[0][0].values;

beforeEach(() => {
  for (const mock of [updateMock, onSaved, onClose]) mock.mockClear();
});

describe("editing a row that came from the bank", () => {
  it("a pending row stays pending when it is saved", () => {
    const dialog = open(fromBank({ cleared: false }));
    pickCategory(dialog, /Gas/);
    save(dialog);
    expect(savedValues()).toMatchObject({ categoryItemId: "c-gas", cleared: false, outflowCents: 2340 });
  });

  it("a posted row is saved cleared, as every row is", () => {
    const dialog = open(fromBank());
    save(dialog);
    expect(savedValues().cleared).toBe(true);
    expect(savedValues()).not.toHaveProperty("needsReview");
  });

  it("a row that waited in the inbox leaves it once it is given a Plan item here", () => {
    const dialog = open(fromBank({ payeeId: null, categoryItemId: null, needsReview: true }));
    // Still an outflow although it has no category: its amount is shown, not an empty Inflow field.
    expect(within(dialog).getByLabelText("Outflow")).toHaveValue(23.4);
    pickCategory(dialog, /Groceries/);
    save(dialog);
    expect(savedValues()).toMatchObject({ categoryItemId: "c-groceries", needsReview: false, outflowCents: 2340, inflowCents: 0 });
  });

  it("a waiting row saved without a Plan item keeps waiting", () => {
    const dialog = open(fromBank({ payeeId: null, categoryItemId: null, needsReview: true }));
    save(dialog);
    expect(savedValues()).not.toHaveProperty("needsReview");
  });

  it("a refund in an envelope keeps its amount when its Plan item is changed", () => {
    // Money IN with a Plan item: only the import makes such a row.
    const dialog = open(fromBank({ inflowCents: 1500, outflowCents: 0 }));
    expect(within(dialog).getByLabelText("Inflow")).toHaveValue(15);
    pickCategory(dialog, /Gas/);
    save(dialog);
    expect(savedValues()).toMatchObject({ categoryItemId: "c-gas", inflowCents: 1500, outflowCents: 0 });
  });

  it("tells the ledger what the row was and what was saved, then closes", () => {
    const row = fromBank();
    const dialog = open(row);
    pickCategory(dialog, /Gas/);
    save(dialog);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0][0]).toBe(row);
    expect(onSaved.mock.calls[0][1]).toMatchObject({ categoryItemId: "c-gas", payeeId: "p-market" });
    expect(onClose).toHaveBeenCalled();
  });
});

describe("editing a row typed by hand — unchanged", () => {
  const typed = (over: Record<string, any> = {}) => fromBank({ bankTransactionId: null, bankDescription: null, bankMerchant: null, importedAt: null, memo: "milk", ...over });

  it("saves exactly the form's values: cleared, and nothing about the inbox", () => {
    const dialog = open(typed());
    pickCategory(dialog, /Gas/);
    save(dialog);
    expect(savedValues()).toEqual({
      accountId: "a-check",
      date: "2026-12-15T20:10:00.000Z",
      payeeId: "p-market",
      categoryItemId: "c-gas",
      memo: "milk",
      inflowCents: 0,
      outflowCents: 2340,
      isAdjustment: false,
      cleared: true,
    });
  });

  it("picking a category on an uncategorised inflow still empties the amount, as the form always did", () => {
    const dialog = open(typed({ categoryItemId: null, inflowCents: 5000, outflowCents: 0 }));
    expect(within(dialog).getByLabelText("Inflow")).toHaveValue(50);
    pickCategory(dialog, /Gas/);
    save(dialog);
    expect(savedValues()).toMatchObject({ categoryItemId: "c-gas", inflowCents: 0, outflowCents: 0 });
  });
});
