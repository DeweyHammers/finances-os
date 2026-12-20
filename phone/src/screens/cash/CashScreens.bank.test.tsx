/**
 * What the Cash tab's two list screens show about the BANK (AccountsScreen,
 * LedgerScreen): the inbox block's place on each, the count on an account,
 * the BANK / PENDING marks on a ledger row, "Needs a category" where a
 * waiting row's category would stand — and that a tap on a waiting row opens
 * the Assign screen, not the edit form (the form would give it a category
 * without teaching the rule).
 *
 * The lists answer from the made-up household in data/inbox.fixture.ts; the
 * inbox block itself is a stand-in here (InboxBlock.test.tsx is about it).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { INBOX_ACCOUNTS, INBOX_PAYEES, INBOX_TRANSACTIONS, inboxItemName } from "../../data/inbox.fixture";

const { lists } = vi.hoisted(() => ({ lists: { transactions: [] as unknown[], accounts: [] as unknown[] } }));

vi.mock("../../data/cash", () => ({
  useAccounts: () => ({ data: lists.accounts, isError: false }),
  useTransactions: () => ({ data: lists.transactions, isError: false }),
  usePayees: () => ({ data: INBOX_PAYEES, isError: false }),
  useCategoryNames: () => ({ ready: true, failed: false, items: [], nameOf: (id: string | null | undefined) => (id ? inboxItemName(id) : null), labelOf: () => "" }),
}));
vi.mock("./InboxBlock", () => ({ InboxBlock: ({ accountId }: { accountId?: string }) => <div data-testid="inbox-block-stand-in" data-account={accountId ?? "all"} /> }));

import { AccountsScreen } from "./AccountsScreen";
import { LedgerScreen } from "./LedgerScreen";

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function show(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cash" element={<AccountsScreen />} />
        <Route path="/cash/:accountId" element={<LedgerScreen />} />
        <Route path="*" element={<div />} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  lists.transactions = INBOX_TRANSACTIONS;
  lists.accounts = [...INBOX_ACCOUNTS, { id: "acc-closed", name: "Old card", closed: true, sortOrder: 9 }];
});
afterEach(cleanup);

const accountRow = (name: string) => screen.getAllByTestId("account-row").find((row) => row.textContent?.includes(name))!;
const ledgerRow = (text: string) => screen.getAllByTestId("ledger-row").find((row) => row.textContent?.includes(text))!;

describe("the accounts screen", () => {
  it("starts with the inbox of every account, and each account carries how many of its transactions wait", () => {
    show("/cash");
    expect(screen.getByTestId("inbox-block-stand-in").dataset.account).toBe("all");
    const checking = within(accountRow("Checking")).getByTestId("account-waiting");
    expect(checking.textContent).toBe("6");
    expect(checking.getAttribute("aria-label")).toBe("6 transactions need a category");
    const savings = within(accountRow("Savings")).getByTestId("account-waiting");
    expect(savings.textContent).toBe("1");
    expect(savings.getAttribute("aria-label")).toBe("1 transaction needs a category");
  });

  it("an account with nothing waiting carries no count", () => {
    lists.transactions = INBOX_TRANSACTIONS.filter((row) => row.accountId !== "acc-savings");
    show("/cash");
    expect(within(accountRow("Savings")).queryByTestId("account-waiting")).toBeNull();
    expect(within(accountRow("Checking")).getByTestId("account-waiting").textContent).toBe("6");
  });
});

describe("an account's ledger", () => {
  it("starts with that account's inbox, above its transactions", () => {
    show("/cash/acc-checking");
    expect(screen.getByTestId("inbox-block-stand-in").dataset.account).toBe("acc-checking");
  });

  it("marks what came from the bank, and what the bank has not posted yet", () => {
    show("/cash/acc-checking");
    // Assigned by a rule and still pending at the bank: both marks, its payee and category as usual.
    const market = ledgerRow("CORNER MARKET #2409");
    expect(within(market).getByTestId("mark-bank")).toBeTruthy();
    expect(within(market).getByTestId("mark-pending")).toBeTruthy();
    expect(market.textContent).toContain("Groceries");
    // Imported and posted: BANK only.
    const fuel = ledgerRow("Corner Market Fuel");
    expect(within(fuel).getByTestId("mark-bank")).toBeTruthy();
    expect(within(fuel).queryByTestId("mark-pending")).toBeNull();
    // Typed by hand, never matched: no mark.
    const typed = ledgerRow("milk");
    expect(within(typed).queryByTestId("mark-bank")).toBeNull();
    expect(typed.textContent).toContain("No payee");
  });

  it("a waiting row shows the bank's name for the other party and says what it waits for", () => {
    show("/cash/acc-checking");
    const pharmacy = ledgerRow("Bright Pharmacy");
    expect(within(pharmacy).getByTestId("ledger-waits").textContent).toBe("Needs a category");
    expect(pharmacy.textContent).not.toContain("No payee");
    expect(pharmacy.textContent).not.toContain("Ready to Assign");
    // The one the bank dropped waits for a decision, not for a category.
    expect(within(ledgerRow("Night Owl Hotel")).getByTestId("ledger-waits").textContent).toBe("Dropped by your bank");
    // A row that carries a payee keeps showing it.
    expect(ledgerRow("STATION KIOSK 77").textContent).toContain("Station Kiosk");
    // Only waiting rows say so.
    expect(within(ledgerRow("milk")).queryByTestId("ledger-waits")).toBeNull();
  });

  it("a tap on a waiting row opens the Assign screen; any other row its edit form", () => {
    const first = show("/cash/acc-checking");
    fireEvent.click(ledgerRow("Bright Pharmacy"));
    expect(screen.getByTestId("where").textContent).toBe("/assign/w-pharmacy-1");
    first.unmount();

    show("/cash/acc-checking");
    // From the bank, but answered already: an ordinary row.
    fireEvent.click(ledgerRow("CORNER MARKET #2409"));
    expect(screen.getByTestId("where").textContent).toBe("/transaction/t-market");
  });
});
