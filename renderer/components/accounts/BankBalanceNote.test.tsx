/**
 * BankBalanceNote — the balance check in an account's ledger.
 *
 * It is quiet by design: nothing for an account no bank feeds (and nothing
 * loaded for it), nothing while the balances are in step, and one amber strip
 * with both numbers when they are not. The rule and the words are pinned in
 * lib/bank-balance.test.ts; this file is about when the strip is there.
 *
 * ALL DATA IS MADE UP.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";

/** The BankSync rows `useList` answers with, and how often it was asked. */
let banks: any[] = [];
const useListMock = vi.fn(({ resource }: { resource: string }) => ({ query: { data: { data: resource === "BankSync" ? banks : [] } } }));
vi.mock("@refinedev/core", () => ({ useList: (args: { resource: string }) => useListMock(args) }));

import { BankBalanceNote } from "./BankBalanceNote";

/** $1,000.00 in, $164.20 posted, $23.40 pending → posted $835.80, everything $812.40. */
const ROWS = [
  { inflowCents: 100000, outflowCents: 0, cleared: true },
  { inflowCents: 0, outflowCents: 16420, cleared: true },
  { inflowCents: 0, outflowCents: 2340, cleared: false },
];
const bank = (currentCents: number | null, availableCents: number | null, rest: object = {}) => ({
  id: "sync-1",
  connectionId: "conn-1",
  bankName: "Example Bank",
  removedAt: null,
  accounts: JSON.stringify([{ id: "ba-check", name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false, currentCents, availableCents, balanceAt: "2026-12-19T18:31:00.000Z" }]),
  ...rest,
});
const FED = { id: "a-every", bankAccountId: "ba-check" };

beforeEach(() => {
  banks = [];
  useListMock.mockClear();
});

describe("the balance check in the ledger", () => {
  it("an account no bank feeds: nothing drawn, and the connections are not even read", () => {
    banks = [bank(1, 1)];
    const { container } = render(<BankBalanceNote account={{ id: "a-wallet", bankAccountId: null }} transactions={ROWS} />);
    expect(container).toBeEmptyDOMElement();
    expect(useListMock).not.toHaveBeenCalled();
  });

  it("nothing while the account loads", () => {
    const { container } = render(<BankBalanceNote account={undefined} transactions={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("in step with the bank: nothing to say", () => {
    banks = [bank(83580, 81240)];
    const { container } = render(<BankBalanceNote account={FED} transactions={ROWS} />);
    expect(container).toBeEmptyDOMElement();
    expect(useListMock).toHaveBeenCalledWith(expect.objectContaining({ resource: "BankSync" }));
  });

  it("no balance noted yet (a bank that was only just added): nothing to say", () => {
    banks = [bank(null, null)];
    const { container } = render(<BankBalanceNote account={FED} transactions={ROWS} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("not in step: both numbers, the difference, and what it may simply be", () => {
    banks = [bank(82330, 79990)];
    render(<BankBalanceNote account={FED} transactions={ROWS} />);
    const note = screen.getByTestId("bank-balance-note");
    expect(note).toHaveTextContent("Your bank's posted balance is $823.30. Here it is $835.80: $12.50 more.");
    expect(note).toHaveTextContent(/bank read /);
    expect(note).toHaveTextContent(/typed in here that your bank has not shown yet/);
  });

  it("a bank that was removed no longer speaks for the account", () => {
    banks = [bank(82330, 79990, { removedAt: "2026-12-20T00:00:00.000Z" })];
    const { container } = render(<BankBalanceNote account={FED} transactions={ROWS} />);
    expect(container).toBeEmptyDOMElement();
  });
});
