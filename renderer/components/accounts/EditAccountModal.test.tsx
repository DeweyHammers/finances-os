/**
 * Closing an account hides it and keeps its history; deleting is a second,
 * separate thing that says how many transactions go with it. Until Dec 2026
 * the button named "Close account" deleted the account and all of them.
 *
 * Refine is faked; made-up data.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";

let account: any;
let transactions: any[];
const updateMock = vi.fn();
const deleteMock = vi.fn();
vi.mock("@refinedev/core", () => ({
  useOne: () => ({ query: { data: { data: account }, isLoading: false } }),
  useList: () => ({ query: { data: { data: transactions }, isLoading: false } }),
  useUpdate: () => ({ mutate: (p: any, cb: any) => (updateMock(p), cb?.onSuccess?.(), cb?.onSettled?.()) }),
  useCreate: () => ({ mutate: vi.fn() }),
  useDelete: () => ({ mutate: (p: any, cb: any) => (deleteMock(p), cb?.onSettled?.()) }),
}));

import { EditAccountModal } from "./EditAccountModal";

const onClose = vi.fn();
const show = () => render(<EditAccountModal open accountId="a-1" onClose={onClose} />);

beforeEach(() => {
  for (const mock of [updateMock, deleteMock, onClose]) mock.mockClear();
  account = { id: "a-1", name: "Wallet", notes: null, closed: false, bankAccountId: null };
  transactions = [
    { id: "t1", inflowCents: 5000, outflowCents: 0 },
    { id: "t2", inflowCents: 0, outflowCents: 5000 },
  ];
});

describe("closing", () => {
  it("only sets the flag: nothing is deleted", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Close account" }));
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ resource: "Account", id: "a-1", values: { closed: true } }));
    expect(deleteMock).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("a closed account can be reopened from the same place", () => {
    account = { ...account, closed: true };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Reopen account" }));
    expect(updateMock.mock.calls[0][0].values).toEqual({ closed: false });
  });

  it("says when it still holds money, and when a bank still feeds it", () => {
    transactions = [{ id: "t1", inflowCents: 5000, outflowCents: 0 }];
    account = { ...account, bankAccountId: "bank-1" };
    show();
    expect(screen.getByText(/It still holds \$50\.00/)).toBeInTheDocument();
    expect(screen.getByText(/Your bank feeds this account/)).toBeInTheDocument();
  });
});

describe("deleting", () => {
  it("names how many transactions go, and does nothing until that is confirmed", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
    expect(screen.getByText("Delete Wallet?")).toBeInTheDocument();
    expect(screen.getByText(/Its 2 transactions are deleted with it/)).toBeInTheDocument();
    expect(deleteMock).not.toHaveBeenCalled();
    const buttons = screen.getAllByRole("button", { name: "Delete account" });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(deleteMock).toHaveBeenCalledWith(expect.objectContaining({ resource: "Account", id: "a-1" }));
  });
});
