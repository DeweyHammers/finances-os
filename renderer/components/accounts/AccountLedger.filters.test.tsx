/**
 * AccountLedger — the quick filters beside the search field
 * (All · Bank · Pending · Not from bank; LedgerSourceFilters.tsx).
 *
 * What the user sees: the chips with their counts, only for an account the
 * bank has something to do with; which rows the table is handed for each chip,
 * alone and together with a search; that the choice does not follow the user
 * into another account; and that neither the inbox nor the header's balances
 * are filtered. Which row belongs under which chip is pinned row by row in
 * lib/bank-inbox.test.ts.
 *
 * The DataGrid draws no rows in jsdom (it is virtualised and has no height
 * there), so it is replaced by a plain list of the row ids it was given — the
 * filter decides exactly that list. Refine is faked; the modals, the inbox and
 * the rule question are stand-ins (they have tests of their own).
 *
 * ALL DATA IS MADE UP: Corner Market, Bright Pharmacy, the accounts and the
 * amounts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
// The matchers (toBeInTheDocument …) are registered in tests/setup.ts; this import gives the type-checker their types.
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";

// ── Fakes ───────────────────────────────────────────────────────────────────

/** The rows every `useList` answers with, by resource, and the accounts `useOne` knows. */
let rows: Record<string, any[]> = {};
let accounts: Record<string, any> = {};

vi.mock("@refinedev/core", () => ({
  useOne: ({ id }: { id: string }) => ({ query: { data: { data: accounts[id] }, isLoading: false } }),
  // The ledger asks for one account's transactions through a filter; everything else is asked for whole.
  useList: ({ resource, filters }: { resource: string; filters?: { field: string; value: string }[] }) => {
    const accountId = filters?.find((f) => f.field === "accountId")?.value;
    const all = rows[resource] ?? [];
    return { query: { data: { data: accountId ? all.filter((r) => r.accountId === accountId) : all }, isLoading: false } };
  },
  useDelete: () => ({ mutate: vi.fn() }),
  useInvalidate: () => vi.fn(),
}));
vi.mock("@mui/x-data-grid", () => ({
  DataGrid: ({ rows: given }: { rows: any[] }) => (
    <ul data-testid="grid">
      {given.map((r) => (
        <li key={r.id} data-testid="grid-row">
          {r.id}
        </li>
      ))}
    </ul>
  ),
}));
vi.mock("./AddTransactionModal", () => ({ AddTransactionModal: () => null }));
vi.mock("./EditTransactionModal", () => ({ EditTransactionModal: () => null }));
vi.mock("./BankRuleQuestion", () => ({ BankRuleQuestion: () => null }));
// The inbox stand-in says how many rows it was handed: it must always get them all.
vi.mock("./BankInbox", () => ({
  BankInbox: ({ transactions }: { transactions: any[] }) => <div data-testid="inbox-stand-in">{transactions.length}</div>,
}));

import { AccountLedger } from "./AccountLedger";

// ── Made-up rows ────────────────────────────────────────────────────────────

const row = (over: Record<string, any>) => ({
  accountId: "a-check",
  date: "2026-12-15T12:00:00.000Z",
  payeeId: null,
  categoryItemId: null,
  memo: null,
  inflowCents: 0,
  outflowCents: 0,
  isAdjustment: false,
  cleared: true,
  bankTransactionId: null,
  bankDescription: null,
  bankMerchant: null,
  importedAt: null,
  needsReview: false,
  ...over,
});

// The checking account, fed by a bank: two rows the import created (one still
// pending), one the user typed that the import linked while it is pending, and
// two the bank never reported.
const MARKET_POSTED = row({ id: "t-market", outflowCents: 2340, payeeId: "p-market", categoryItemId: "c-groceries", bankTransactionId: "bank-1", bankMerchant: "Corner Market", bankDescription: "CORNER MARKET #2409", importedAt: "2026-12-15T12:00:00.000Z" });
const PHARMACY_PENDING = row({ id: "t-pharmacy", outflowCents: 1249, cleared: false, needsReview: true, bankTransactionId: "bank-2", bankMerchant: "Bright Pharmacy", bankDescription: "BRIGHT PHARMACY #114", memo: "BRIGHT PHARMACY #114", importedAt: "2026-12-16T12:00:00.000Z" });
const MARKET_TYPED_LINKED = row({ id: "t-linked", outflowCents: 710, cleared: false, payeeId: "p-market", categoryItemId: "c-groceries", bankTransactionId: "bank-3", bankMerchant: "Corner Market" });
const RENT_BY_HAND = row({ id: "t-rent", outflowCents: 90000, memo: "Rent" });
const CASH_BY_HAND = row({ id: "t-cash", inflowCents: 4000, memo: "Birthday money" });
const CHECKING = [MARKET_POSTED, PHARMACY_PENDING, MARKET_TYPED_LINKED, RENT_BY_HAND, CASH_BY_HAND];

// A wallet no bank has anything to do with.
const WALLET = [row({ id: "w-1", accountId: "a-wallet", inflowCents: 6000, memo: "Starting cash" }), row({ id: "w-2", accountId: "a-wallet", outflowCents: 450, memo: "Coffee" })];
// An account the bank fed once: no bank id on the account any more, one linked row left.
const OLD = [row({ id: "o-1", accountId: "a-old", outflowCents: 500, bankTransactionId: "bank-9", bankMerchant: "Corner Market" }), row({ id: "o-2", accountId: "a-old", outflowCents: 300, memo: "Stamps" })];

beforeEach(() => {
  accounts = {
    "a-check": { id: "a-check", name: "Checking", bankAccountId: "bank-acct-1" },
    "a-wallet": { id: "a-wallet", name: "Wallet", bankAccountId: null },
    "a-old": { id: "a-old", name: "Old account", bankAccountId: null },
    "a-new": { id: "a-new", name: "Just connected", bankAccountId: "bank-acct-2" },
  };
  rows = {
    AccountTransaction: [...CHECKING, ...WALLET, ...OLD],
    Payee: [{ id: "p-market", name: "Corner Market" }],
    BudgetCategoryItem: [{ id: "c-groceries", name: "Groceries" }],
  };
});

// ── Helpers ─────────────────────────────────────────────────────────────────

const show = (accountId: string) => render(<AccountLedger accountId={accountId} />);
/** The ids the table was handed, in order. */
const gridIds = () => screen.getAllByTestId("grid-row").map((li) => li.textContent);
const chipGroup = () => screen.queryByRole("group", { name: "Filter transactions" });
/** The chips as "Label (count)", the chosen one marked with a star. */
const chips = () =>
  within(chipGroup() as HTMLElement)
    .getAllByRole("button")
    .map((b) => `${b.getAttribute("aria-label")}${b.getAttribute("aria-pressed") === "true" ? " *" : ""}`);
const clickChip = (id: "all" | "bank" | "pending" | "manual") => fireEvent.click(screen.getByTestId(`ledger-filter-${id}`));
const search = (text: string) => fireEvent.change(screen.getByPlaceholderText(/Search payee/), { target: { value: text } });

// ── Tests ───────────────────────────────────────────────────────────────────

describe("where the chips are drawn", () => {
  it("an account a bank feeds gets four chips with their counts, All chosen, every row in the table", () => {
    show("a-check");
    expect(chips()).toEqual(["All (5) *", "Bank (3)", "Pending (2)", "Not from bank (2)"]);
    expect(gridIds()).toEqual(["t-market", "t-pharmacy", "t-linked", "t-rent", "t-cash"]);
  });

  it("an account the bank has nothing to do with has no chips at all", () => {
    show("a-wallet");
    expect(chipGroup()).toBeNull();
    expect(gridIds()).toEqual(["w-1", "w-2"]);
  });

  it("… and its search still says how many rows it left, as before", () => {
    show("a-wallet");
    search("coffee");
    expect(gridIds()).toEqual(["w-2"]);
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
  });

  it("an account no bank feeds any more keeps the chips while a row from the bank is left", () => {
    show("a-old");
    expect(chips()).toEqual(["All (2) *", "Bank (1)", "Pending (0)", "Not from bank (1)"]);
  });

  it("a bank-fed account shows them before its first row arrives", () => {
    show("a-new");
    expect(chips()).toEqual(["All (0) *", "Bank (0)", "Pending (0)", "Not from bank (0)"]);
  });
});

describe("what a chip does to the table", () => {
  it("Bank leaves the rows the import created or linked", () => {
    show("a-check");
    clickChip("bank");
    expect(chips()).toEqual(["All (5)", "Bank (3) *", "Pending (2)", "Not from bank (2)"]);
    expect(gridIds()).toEqual(["t-market", "t-pharmacy", "t-linked"]);
  });

  it("Pending leaves the rows the bank has not posted yet", () => {
    show("a-check");
    clickChip("pending");
    expect(gridIds()).toEqual(["t-pharmacy", "t-linked"]);
  });

  it("Not from bank leaves the rows the bank never reported", () => {
    show("a-check");
    clickChip("manual");
    expect(gridIds()).toEqual(["t-rent", "t-cash"]);
  });

  it("one chip at a time: picking another replaces the first", () => {
    show("a-check");
    clickChip("bank");
    clickChip("manual");
    expect(chips()).toEqual(["All (5)", "Bank (3)", "Pending (2)", "Not from bank (2) *"]);
    expect(gridIds()).toEqual(["t-rent", "t-cash"]);
  });

  it("clicking the chosen chip again, or All, shows everything again", () => {
    show("a-check");
    clickChip("pending");
    clickChip("pending");
    expect(chips()[0]).toBe("All (5) *");
    expect(gridIds()).toHaveLength(5);

    clickChip("bank");
    clickChip("all");
    expect(chips()[0]).toBe("All (5) *");
    expect(gridIds()).toHaveLength(5);
  });
});

describe("together with the search", () => {
  it("the numbers on the chips count what the search left, and the chip narrows that", () => {
    show("a-check");
    search("corner");
    // Two Corner Market rows: one posted, one still pending.
    expect(chips()).toEqual(["All (2) *", "Bank (2)", "Pending (1)", "Not from bank (0)"]);
    expect(gridIds()).toEqual(["t-market", "t-linked"]);

    clickChip("pending");
    expect(gridIds()).toEqual(["t-linked"]);
    // With the chips the counts are on them: no separate "1 of 5" label.
    expect(screen.queryByText(/^\d+ of \d+$/)).toBeNull();
  });

  it("the chip stays chosen when the search is cleared", () => {
    show("a-check");
    clickChip("pending");
    search("corner");
    expect(gridIds()).toEqual(["t-linked"]);
    search("");
    expect(chips()).toEqual(["All (5)", "Bank (3)", "Pending (2) *", "Not from bank (2)"]);
    expect(gridIds()).toEqual(["t-pharmacy", "t-linked"]);
  });

  it("a row still waiting is found by the bank's name for it under a chip too", () => {
    show("a-check");
    clickChip("bank");
    search("bright");
    expect(gridIds()).toEqual(["t-pharmacy"]);
  });
});

describe("what the filter leaves alone", () => {
  it("the choice does not follow the user into another account, nor wait for them when they come back", () => {
    const view = show("a-check");
    clickChip("pending");
    expect(gridIds()).toEqual(["t-pharmacy", "t-linked"]);

    // Another account in the sider: the ledger stays mounted, only the id changes.
    view.rerender(<AccountLedger accountId="a-old" />);
    expect(chips()).toEqual(["All (2) *", "Bank (1)", "Pending (0)", "Not from bank (1)"]);
    expect(gridIds()).toEqual(["o-1", "o-2"]);

    view.rerender(<AccountLedger accountId="a-check" />);
    expect(chips()[0]).toBe("All (5) *");
    expect(gridIds()).toHaveLength(5);
  });

  it("a chip chosen in a bank account does not hide rows of an account without chips", () => {
    const view = show("a-check");
    clickChip("bank");
    view.rerender(<AccountLedger accountId="a-wallet" />);
    expect(chipGroup()).toBeNull();
    expect(gridIds()).toEqual(["w-1", "w-2"]);
  });

  it("the inbox is always handed every row, and the header's balances do not move", () => {
    show("a-check");
    const balances = () => ["Cleared", "Uncleared", "Working balance"].map((label) => screen.getByText(label).parentElement?.textContent);
    const before = balances();
    // Cleared $-883.40 (posted market + rent + cash), uncleared the two pending rows.
    expect(before).toEqual(["Cleared-$883.40", "Uncleared-$19.59", "Working balance-$902.99"]);

    clickChip("pending");
    expect(gridIds()).toHaveLength(2);
    expect(balances()).toEqual(before);
    expect(screen.getByTestId("inbox-stand-in")).toHaveTextContent("5");
  });
});
