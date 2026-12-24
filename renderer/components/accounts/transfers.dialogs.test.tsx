/**
 * Transfers in the three places that write or remove one: the Add dialog, the
 * Edit dialog and the ledger's Delete. A transfer is two rows, so each of them
 * handles both, in ONE request — and a save that fails leaves its dialog open.
 *
 * Refine and the batch request are faked. ALL DATA IS MADE UP.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const { applyBatch, createMock, updateMock, deleteMock } = vi.hoisted(() => ({ applyBatch: vi.fn(), createMock: vi.fn(), updateMock: vi.fn(), deleteMock: vi.fn() }));
let rows: Record<string, any[]> = {};

vi.mock("../../lib/batch-api", () => ({ applyBatch }));
vi.mock("@refinedev/core", () => ({
  useList: ({ resource, filters }: any) => {
    const accountId = filters?.find((f: any) => f.field === "accountId")?.value;
    const all = rows[resource] ?? [];
    return { query: { data: { data: accountId ? all.filter((r) => r.accountId === accountId) : all }, isLoading: false } };
  },
  useOne: ({ resource, id }: any) => ({ query: { data: { data: (rows[resource] ?? []).find((r) => r.id === id) }, isLoading: false } }),
  useCreate: () => ({ mutate: vi.fn(), mutateAsync: createMock }),
  useUpdate: () => ({ mutate: updateMock }),
  useDelete: () => ({ mutate: deleteMock }),
  useInvalidate: () => vi.fn(),
}));
// The grid draws no rows in jsdom: each row's own action cell is drawn instead.
vi.mock("@mui/x-data-grid", () => ({
  DataGrid: ({ rows: given, columns }: any) => (
    <ul>
      {given.map((row: any) => (
        <li key={row.id} data-testid={row.id}>
          {columns.find((c: any) => c.field === "actions").renderCell({ row })}
        </li>
      ))}
    </ul>
  ),
}));
vi.mock("./BankInbox", () => ({ BankInbox: () => null }));
vi.mock("./BankBalanceNote", () => ({ BankBalanceNote: () => null }));

import { AccountLedger } from "./AccountLedger";
import { AddTransactionModal } from "./AddTransactionModal";
import { EditTransactionModal } from "./EditTransactionModal";

const row = (over: Record<string, any>) => ({
  accountId: "a-check", date: "2026-12-10T18:00:00.000Z", payeeId: null, categoryItemId: null, memo: null, inflowCents: 0, outflowCents: 0, isAdjustment: false, cleared: true,
  bankTransactionId: null, bankDescription: null, bankMerchant: null, importedAt: null, needsReview: false, ...over,
});
const OUT = row({ id: "out", memo: "Transfer to Savings", outflowCents: 5000 });
const IN = row({ id: "in", accountId: "a-save", memo: "Transfer from Checking", inflowCents: 5000 });

beforeEach(() => {
  for (const mock of [applyBatch, createMock, updateMock, deleteMock]) mock.mockReset();
  applyBatch.mockResolvedValue([]);
  createMock.mockResolvedValue({});
  rows = {
    Account: [
      { id: "a-check", name: "Checking" },
      { id: "a-save", name: "Savings" },
    ],
    AccountTransaction: [OUT, IN, row({ id: "milk", memo: "milk", outflowCents: 300 })],
  };
});

const pick = (option: RegExp) => {
  fireEvent.mouseDown(screen.getByRole("combobox", { name: /Category/ }));
  fireEvent.click(screen.getByRole("option", { name: option }));
};
const amount = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("adding a transfer", () => {
  const onClose = vi.fn();
  const show = () => {
    onClose.mockClear();
    render(<AddTransactionModal open accountId="a-check" onClose={onClose} />);
  };
  const add = () => fireEvent.click(screen.getByRole("button", { name: "Add transaction" }));

  it("writes both halves in one request, then closes", async () => {
    show();
    pick(/Transfer to Savings/);
    amount("Outflow", "50");
    add();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(applyBatch).toHaveBeenCalledTimes(1);
    expect(applyBatch.mock.calls[0][0].map((op: any) => [op.values.accountId, op.values.outflowCents, op.values.inflowCents])).toEqual([
      ["a-check", 5000, 0],
      ["a-save", 0, 5000],
    ]);
  });

  it("without an amount it says so and stays open", () => {
    show();
    pick(/Transfer to Savings/);
    add();
    expect(screen.getByText("Enter the amount to move.")).toBeInTheDocument();
    expect(applyBatch).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("a save that fails stays open with what was typed, and can be tried again", async () => {
    show();
    applyBatch.mockRejectedValueOnce(new Error("Failed to fetch"));
    pick(/Transfer to Savings/);
    amount("Outflow", "50");
    add();
    expect(await screen.findByText(/Not saved\. Failed to fetch/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Outflow")).toHaveValue(50);
    fireEvent.click(screen.getByRole("button", { name: /Add transaction/ }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("an ordinary transaction that cannot be saved stays open too", async () => {
    show();
    createMock.mockRejectedValueOnce(new Error("Failed to fetch"));
    amount("Inflow", "20");
    add();
    expect(await screen.findByText(/Not saved/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("editing", () => {
  const onClose = vi.fn();
  const open = (id: string) => {
    onClose.mockClear();
    render(<EditTransactionModal open transactionId={id} accountId="a-check" onClose={onClose} />);
  };
  const save = () => fireEvent.click(screen.getByRole("button", { name: /Save transaction/ }));

  it("an ordinary transaction made a transfer writes this half and the other one together", async () => {
    open("milk");
    pick(/Transfer to Savings/);
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(updateMock).not.toHaveBeenCalled();
    const [mine, other] = applyBatch.mock.calls[0][0];
    expect(mine).toMatchObject({ op: "update", id: "milk", values: { memo: "Transfer to Savings: milk", outflowCents: 300, inflowCents: 0, categoryItemId: null, payeeId: null } });
    expect(other).toMatchObject({ op: "create", values: { accountId: "a-save", memo: "Transfer from Checking: milk", inflowCents: 300, outflowCents: 0, date: mine.values.date } });
  });

  it("a deposit from the bank can only be a transfer FROM another account, and keeps its amount", async () => {
    rows.AccountTransaction.push(row({ id: "dep", inflowCents: 7500, memo: "ONLINE TRANSFER", bankDescription: "ONLINE TRANSFER", bankTransactionId: "b-1", importedAt: "2026-12-10T18:00:00.000Z", needsReview: true }));
    open("dep");
    pick(/Transfer from Savings/);
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [mine, other] = applyBatch.mock.calls[0][0];
    expect(mine.values).toMatchObject({ memo: "Transfer from Savings", inflowCents: 7500, outflowCents: 0, needsReview: false });
    expect(mine.values).not.toHaveProperty("cleared");
    expect(other.values).toMatchObject({ accountId: "a-save", memo: "Transfer to Checking", outflowCents: 7500, inflowCents: 0 });
  });

  it("when the bank already reported the other half, that row becomes it instead of a second one", async () => {
    rows.AccountTransaction.push(row({ id: "dep", accountId: "a-save", date: "2026-12-11T12:00:00.000Z", inflowCents: 300, bankTransactionId: "b-2", importedAt: "2026-12-11T12:00:00.000Z", needsReview: true }));
    open("milk");
    pick(/Transfer to Savings/);
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(applyBatch.mock.calls[0][0][1]).toMatchObject({ op: "update", id: "dep", values: { memo: "Transfer from Checking: milk", needsReview: false } });
  });

  it("a row that already is half of a transfer offers no other account", () => {
    rows.Account.push({ id: "a-cash", name: "Wallet" });
    open("out");
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /Category/ }));
    expect(screen.getByRole("option", { name: /Transfer to Savings/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Wallet/ })).toBeNull();
  });

  it("a save that fails keeps the dialog open", () => {
    updateMock.mockImplementation((_p, callbacks) => callbacks.onError(new Error("Failed to fetch")));
    open("milk");
    save();
    expect(screen.getByText(/Not saved\. Failed to fetch/)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("deleting in the ledger", () => {
  const remove = (id: string) => {
    render(<AccountLedger accountId="a-check" />);
    fireEvent.click(within(screen.getByTestId(id)).getByRole("button", { name: "Delete transaction" }));
    return screen.getByRole("dialog");
  };

  it("a transfer names both accounts and deletes both halves in one request", async () => {
    const dialog = remove("out");
    expect(dialog).toHaveTextContent("Delete this transfer?");
    expect(dialog).toHaveTextContent("$50.00 from Checking to Savings");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(applyBatch).toHaveBeenCalledTimes(1));
    expect(applyBatch.mock.calls[0][0].map((op: any) => [op.op, op.id])).toEqual([["delete", "out"], ["delete", "in"]]);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("when the other half cannot be found it says so and deletes this row only", () => {
    rows.AccountTransaction = [OUT];
    const dialog = remove("out");
    expect(dialog).toHaveTextContent("one half of a transfer");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(deleteMock).toHaveBeenCalledWith(expect.objectContaining({ id: "out" }));
    expect(applyBatch).not.toHaveBeenCalled();
  });

  it("an ordinary transaction is asked about and deleted as before", () => {
    const dialog = remove("milk");
    expect(dialog).toHaveTextContent("Delete transaction?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(deleteMock).toHaveBeenCalledWith(expect.objectContaining({ id: "milk" }));
  });
});
