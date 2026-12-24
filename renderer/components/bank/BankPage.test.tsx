/**
 * BankPage — the /Bank route (plans/bank-import.md → "The Bank page").
 *
 * What a user sees in each state: before the connection is set up (the steps,
 * no "Add a bank"), half-way (the job is in, the connector's keys are not),
 * set up with no bank yet, and with banks and rules. Plus the writes behind a
 * tile's dialog and behind Remove.
 *
 * Refine, the bank API and the batch call are faked: this file is about what
 * the page draws and asks for, the rows' rules are pinned in
 * lib/bank-connections.test.ts and the routes in main/bank.routes.test.ts.
 *
 * ALL DATA IS MADE UP: "Example Bank", "Sample Credit Union", their accounts
 * and digits, the merchants and the Plan items.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

// ── Fakes ───────────────────────────────────────────────────────────────────

/** The rows every `useList` answers with, by resource. */
let rows: Record<string, any[]> = {};
const refetchMock = vi.fn();
const invalidateMock = vi.fn(async () => {});
const updateMock = vi.fn();
const deleteMock = vi.fn();
const openSettingsMock = vi.fn();
const applyBatchMock = vi.fn(async (..._args: any[]) => [] as any[]);
const fetchBankStatusMock = vi.fn();
const startMock = vi.fn(async () => ({ url: null as string | null }));
const reconnectMock = vi.fn(async (..._args: any[]) => ({ url: null as string | null }));
const removeMock = vi.fn(async (..._args: any[]) => ({ removed: true as const }));

vi.mock("@refinedev/core", () => ({
  useList: ({ resource }: { resource: string }) => ({ query: { data: { data: rows[resource] ?? [] }, refetch: refetchMock } }),
  useInvalidate: () => invalidateMock,
  useUpdate: () => ({ mutate: updateMock }),
  useDelete: () => ({ mutate: deleteMock }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/Bank",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../settings/SettingsDialogContext", () => ({
  useSettingsDialog: () => ({ openSettings: openSettingsMock }),
}));
vi.mock("../sandbox/SandboxContext", () => ({
  useSandbox: () => ({ status: { active: false } }),
}));
vi.mock("../../lib/use-connection-status", () => ({
  useConnectionStatus: () => ({ configured: false, syncNow: vi.fn() }),
  notifyLocalWrite: vi.fn(),
}));
vi.mock("../../lib/meta-api", () => ({
  loadMeta: async () => ({ docsUrl: "https://docs.example.com/" }),
}));
vi.mock("../../lib/batch-api", () => ({
  applyBatch: (...args: any[]) => applyBatchMock(...args),
}));
vi.mock("../../lib/bank-api", async (original) => ({
  ...(await original<typeof import("../../lib/bank-api")>()),
  fetchBankStatus: () => fetchBankStatusMock(),
  startBankConnection: () => startMock(),
  reconnectBank: (...args: any[]) => reconnectMock(...args),
  removeBank: (...args: any[]) => removeMock(...args),
  // The page asks the job to look while it waits; nothing here is waiting for a real one.
  checkBankConnections: async () => ({ open: 0 }),
}));

import { BankPage } from "./BankPage";
import { BankApiError } from "../../lib/bank-api";
import { __resetBankStatusForTests } from "../../lib/use-bank-status";

// ── Made-up rows ────────────────────────────────────────────────────────────

const NOT_SET_UP = { configured: false, jobUrl: null, connectorKeysSavedAt: null, ready: false, pushKeySavedAt: null, standIn: false };
const HALF_WAY = { configured: true, jobUrl: "https://bank-job.example.com", connectorKeysSavedAt: null, ready: false, standIn: false };
const READY = { ...HALF_WAY, connectorKeysSavedAt: "2026-12-16T18:00:00.000Z", ready: true };

const EXAMPLE_BANK = {
  id: "sync-1",
  connectionId: "conn-1",
  bankName: "Example Bank",
  accounts: JSON.stringify([
    { id: "ba-check", name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false },
    { id: "ba-save", name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false },
  ]),
  lastCheckedAt: new Date().toISOString(),
  lastTransactionAt: null,
  lastError: null,
  needsReconnect: false,
  removedAt: null,
  createdAt: "2026-12-10T18:00:00.000Z",
};
const CREDIT_UNION = {
  ...EXAMPLE_BANK,
  id: "sync-2",
  connectionId: "conn-2",
  bankName: "Sample Credit Union",
  accounts: JSON.stringify([{ id: "ba-card", name: "Rewards Card", mask: "9001", subtype: "credit card", skip: true }]),
  needsReconnect: true,
  createdAt: "2026-12-12T18:00:00.000Z",
};
const ACCOUNTS = [
  { id: "a-every", name: "Everyday", sortOrder: 0, closed: false, bankAccountId: "ba-check" },
  { id: "a-wallet", name: "Wallet", sortOrder: 1, closed: false, bankAccountId: null },
];
const PLAN = {
  BudgetCategoryGroup: [{ id: "g1", name: "Everyday", sortOrder: 0 }],
  BudgetCategoryItem: [
    { id: "c-groceries", groupId: "g1", subsectionId: null, name: "Groceries", sortOrder: 0, sourceType: "CUSTOM" },
    { id: "c-gas", groupId: "g1", subsectionId: null, name: "Gas", sortOrder: 1, sourceType: "CUSTOM" },
  ],
};
const RULES = [
  { id: "r1", merchantKey: "corner market", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market", categoryItemId: "c-groceries" },
  { id: "r2", merchantKey: "corner market fuel", direction: "OUT", kind: "CATEGORY", merchantName: "Corner Market Fuel", categoryItemId: "c-gas" },
  { id: "r3", merchantKey: "acme payroll", direction: "IN", kind: "INCOME", merchantName: "Acme Payroll", categoryItemId: null },
  { id: "r4", merchantKey: "megamart", direction: "OUT", kind: "ASK", merchantName: "Megamart", categoryItemId: null },
];

/** The page with a status, for a test that renders it more than once. */
const BankPageWith = ({ status }: { status: object }) => {
  fetchBankStatusMock.mockResolvedValue(status);
  return <BankPage />;
};

/** Render the page and wait for the status to arrive. */
async function show(status: object) {
  fetchBankStatusMock.mockResolvedValue(status);
  render(<BankPage />);
  await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
}

beforeEach(() => {
  rows = { Account: ACCOUNTS, ...PLAN };
  __resetBankStatusForTests();
  for (const mock of [refetchMock, invalidateMock, updateMock, deleteMock, openSettingsMock, applyBatchMock, fetchBankStatusMock, startMock, reconnectMock, removeMock]) {
    mock.mockClear();
  }
  startMock.mockResolvedValue({ url: null });
  removeMock.mockResolvedValue({ removed: true });
});

// ── Before set-up ───────────────────────────────────────────────────────────

describe("before the connection is set up", () => {
  it("shows the two steps in order, sends the user to Settings, and does not offer \"Add a bank\"", async () => {
    await show(NOT_SET_UP);
    const steps = screen.getByTestId("bank-setup-steps");
    const text = steps.textContent ?? "";
    expect(text.indexOf("Set up the connection")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Add a bank")).toBeGreaterThan(text.indexOf("Set up the connection"));
    // No button that adds a bank anywhere on the page.
    expect(screen.queryByRole("button", { name: /Add a bank/ })).toBeNull();
    expect(screen.queryByTestId("bank-connection-line")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(openSettingsMock).toHaveBeenCalledWith("bank");
  });

  it("links to the step-by-step guide", async () => {
    await show(NOT_SET_UP);
    const link = await screen.findByRole("link", { name: /Step-by-step guide/ });
    expect(link.getAttribute("href")).toBe("https://docs.example.com/#bank");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("half-way — the job is in, the connector's keys are not — says what is missing", async () => {
    await show(HALF_WAY);
    expect(screen.getByText(/connector's keys are still missing/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Finish in Settings" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add a bank/ })).toBeNull();
  });
});

// ── Set up ──────────────────────────────────────────────────────────────────

describe("once the connection is set up", () => {
  it("carries one quiet line that leads to Settings, and offers the first bank", async () => {
    await show(READY);
    const line = screen.getByTestId("bank-connection-line");
    expect(line.textContent).toContain("Connection set up");
    fireEvent.click(within(line).getByRole("button", { name: "change in Settings" }));
    expect(openSettingsMock).toHaveBeenCalledWith("bank");

    expect(screen.queryByTestId("bank-setup-steps")).toBeNull();
    expect(screen.getByText("Add your first bank")).toBeTruthy();
    // In the header and in the empty card.
    expect(screen.getAllByRole("button", { name: /Add a bank/ })).toHaveLength(2);
    expect(screen.getByText(/No rules yet/)).toBeTruthy();
  });

  it("one card per bank: name, state chip, the line, and its accounts as tiles", async () => {
    rows.BankSync = [CREDIT_UNION, EXAMPLE_BANK, { ...EXAMPLE_BANK, id: "gone", bankName: "Removed Bank", removedAt: "2026-12-11T00:00:00.000Z" }];
    await show(READY);
    const cards = screen.getAllByTestId("bank-card");
    // Oldest first; a removed connection is not listed.
    expect(cards.map((c) => within(c).getByText(/Example Bank|Sample Credit Union/).textContent)).toEqual(["Example Bank", "Sample Credit Union"]);
    expect(screen.queryByText("Removed Bank")).toBeNull();

    const [example, union] = cards;
    // The state is a pill in sentence case (graphite redesign, Dec 23 2026; it was "WORKING").
    expect(within(example).getByTestId("bank-state").textContent).toBe("Working");
    expect(within(example).getByText(/^Last checked .* no new transactions yet$/)).toBeTruthy();
    expect(within(example).getByText("Feeds Everyday")).toBeTruthy();
    expect(within(example).getByText("Choose where it goes")).toBeTruthy();
    expect(within(example).getByText(/checking · ••4821/i)).toBeTruthy();
    expect(within(example).queryByRole("button", { name: "Log in again" })).toBeNull();

    // The pill and the button now say the same words, so the pill is found by its id.
    expect(within(union).getByTestId("bank-state").textContent).toBe("Log in again");
    expect(within(union).getByText("Not imported")).toBeTruthy();
    expect(within(union).getByRole("button", { name: "Log in again" })).toBeTruthy();
  });

  it("a bank where nothing was checked for a day says so on its card — worked out from the row's time, no job needed", async () => {
    const twoDaysAgo = new Date(Date.now() - 48 * 3_600_000).toISOString();
    rows.BankSync = [{ ...EXAMPLE_BANK, lastCheckedAt: twoDaysAgo }];
    await show(READY);
    const card = screen.getByTestId("bank-card");
    expect(within(card).getByTestId("bank-state").textContent).toBe("Not checked");
    expect(within(card).getByText(/Nothing has been checked for over a day\..*Settings → Bank/)).toBeTruthy();
    // It is not a login problem: no button for one.
    expect(within(card).queryByRole("button", { name: "Log in again" })).toBeNull();
    expect(within(card).queryByText("Working")).toBeNull();
  });

  it("the balance check on a tile: in step with the bank, or by how much the two differ", async () => {
    // The import noted the bank's balance on the checking account: $835.80 posted, $812.40 available.
    const noted = JSON.stringify([
      { id: "ba-check", name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false, currentCents: 83580, availableCents: 81240, balanceAt: new Date().toISOString() },
      { id: "ba-save", name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false },
    ]);
    rows.BankSync = [{ ...EXAMPLE_BANK, accounts: noted }];
    // "Everyday" holds the same: $1,000.00 in, $164.20 posted, $23.40 pending. Another account's rows do not count.
    rows.AccountTransaction = [
      { id: "t1", accountId: "a-every", inflowCents: 100000, outflowCents: 0, cleared: true },
      { id: "t2", accountId: "a-every", inflowCents: 0, outflowCents: 16420, cleared: true },
      { id: "t3", accountId: "a-every", inflowCents: 0, outflowCents: 2340, cleared: false },
      { id: "w1", accountId: "a-wallet", inflowCents: 5000, outflowCents: 0, cleared: true },
    ];
    const first = render(<BankPageWith status={READY} />);
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
    expect(screen.getAllByTestId("tile-balance").map((el) => el.textContent)).toEqual(["Balance matches your bank"]);
    first.unmount();

    // A purchase of $12.50 that the bank has and this ledger lost.
    rows.BankSync = [{ ...EXAMPLE_BANK, accounts: noted.replace("83580", "82330").replace("81240", "79990") }];
    __resetBankStatusForTests();
    await show(READY);
    // The tick / warning in front of it is an icon now, not a character of the text.
    expect(screen.getByTestId("tile-balance").textContent).toBe("$12.50 more here than at your bank");
    // A tile that feeds nothing (the savings account, undecided) says nothing about a balance.
    expect(screen.getAllByTestId("tile-balance")).toHaveLength(1);
  });

  it("the rules: merchant, which way the money goes, and what happens", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    rows.BankRule = [...RULES, { id: "r5", merchantKey: "garden centre", direction: "OUT", kind: "CATEGORY", merchantName: "Garden Centre", categoryItemId: null }];
    await show(READY);
    const lines = screen.getAllByTestId("bank-rule").map((r) => r.textContent);
    expect(lines).toEqual([
      "Acme PayrollMoney in→Income",
      "Corner MarketMoney out→Groceries",
      "Corner Market FuelMoney out→Gas",
      "Garden CentreMoney out→Its Plan item was deleted",
      "MegamartMoney out→Always ask",
    ]);

    // One card: the heading (with how many there are) and the description
    // stay put, and only the list under them holds the rules — it is the part
    // that scrolls once there are more than fit.
    const card = screen.getByTestId("bank-rules");
    const list = within(card).getByTestId("bank-rules-list");
    expect(within(card).getByTestId("bank-rules-count").textContent).toBe("5");
    expect(within(list).getAllByTestId("bank-rule")).toHaveLength(5);
    expect(list.contains(within(card).getByText("Rules"))).toBe(false);
    expect(list.contains(within(card).getByTestId("bank-rules-count"))).toBe(false);
  });

  it("a rule's Plan item can be changed, and a rule deleted behind a confirm", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    rows.BankRule = RULES;
    await show(READY);
    // Megamart: "always ask" → it is saved as it stands (the dialog starts from the rule).
    fireEvent.click(screen.getByRole("button", { name: "Change the rule for Megamart" }));
    // Money going out can never be Income.
    expect(screen.queryByRole("button", { name: "Income" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ resource: "BankRule", id: "r4", values: { kind: "ASK", categoryItemId: null } }));
    // The dialog is gone before the next click (while it closes, the page behind it is hidden from the queries).
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Delete the rule for Corner Market Fuel" }));
    expect(deleteMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete rule" }));
    expect(deleteMock).toHaveBeenCalledWith(expect.objectContaining({ resource: "BankRule", id: "r2" }));
  });

  it("money coming in may be made Income", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    rows.BankRule = [{ id: "r9", merchantKey: "new employer", direction: "IN", kind: "ASK", merchantName: "New Employer", categoryItemId: null }];
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: "Change the rule for New Employer" }));
    fireEvent.click(screen.getByRole("button", { name: "Income" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ id: "r9", values: { kind: "INCOME", categoryItemId: null } }));
  });
});

// ── Actions ─────────────────────────────────────────────────────────────────

describe("the page's actions", () => {
  it("a tile opens the dialog; \"don't import\" is saved as one batch, the app account cleared first", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: "Change where Everyday Checking goes" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Everyday Checking ••4821")).toBeTruthy();
    // Nothing changed yet: nothing to save.
    expect((within(dialog).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole("radio", { name: /Don't import/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(applyBatchMock).toHaveBeenCalledTimes(1));
    const operations = applyBatchMock.mock.calls[0][0] as any[];
    expect(operations[0]).toEqual({ op: "update", resource: "Account", id: "a-every", values: { bankAccountId: null } });
    expect(operations[1]).toMatchObject({ op: "update", resource: "BankSync", id: "sync-1" });
    expect(JSON.parse(operations[1].values.accounts)[0]).toMatchObject({ id: "ba-check", skip: true });
    // The lists the batch touched are read again.
    await waitFor(() => expect(invalidateMock).toHaveBeenCalledWith(expect.objectContaining({ resource: "Account" })));
  });

  it("an app account that another bank account feeds cannot be chosen", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: "Change where Rainy Day Savings goes" }));
    const dialog = await screen.findByRole("dialog");
    const everyday = within(dialog).getByRole("radio", { name: /Everyday/ }) as HTMLInputElement;
    expect(everyday.disabled).toBe(true);
    expect(within(dialog).getByText("Fed by Everyday Checking ••4821 now")).toBeTruthy();
    expect((within(dialog).getByRole("radio", { name: /Wallet/ }) as HTMLInputElement).disabled).toBe(false);
  });

  it("Add a bank asks the job, then waits for the bank to show up in the list", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: /Add a bank/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Open the login page" }));
    await screen.findByText("Waiting for your bank…");
    expect(startMock).toHaveBeenCalledTimes(1);
    // The page gets no bank back from the call: nothing was written by it.
    expect(applyBatchMock).not.toHaveBeenCalled();
  });

  it("a failed start says why and stays on the first step", async () => {
    startMock.mockRejectedValueOnce(new BankApiError("The cloud job could not be reached.", 502, "UNREACHABLE"));
    await show(READY);
    fireEvent.click(screen.getAllByRole("button", { name: /Add a bank/ })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Open the login page" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be reached");
    expect(screen.getByRole("button", { name: "Open the login page" })).toBeTruthy();
  });

  it("Remove asks first and says what stays; then the job is told and the app accounts stop being fed", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: "Remove Example Bank" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Everything already imported stays");
    expect(dialog.textContent).toContain("Everyday stops being fed");
    expect(removeMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(removeMock).toHaveBeenCalledWith("conn-1"));
    await waitFor(() => expect(applyBatchMock).toHaveBeenCalledWith([{ op: "update", resource: "Account", id: "a-every", values: { bankAccountId: null } }]));
  });

  it("Remove also lets go of the purchases that are still pending there", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    rows.AccountTransaction = [{ id: "t-pending", accountId: "a-every", date: "2026-12-18T15:00:00.000Z", inflowCents: 0, outflowCents: 450, cleared: false, bankTransactionId: "old-id" }];
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: "Remove Example Bank" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(applyBatchMock).toHaveBeenCalledTimes(1));
    expect(applyBatchMock.mock.calls[0][0]).toContainEqual({ op: "update", resource: "AccountTransaction", id: "t-pending", values: { bankTransactionId: null, cleared: true } });
  });

  it("a bank the job no longer knows is taken off the list here", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    removeMock.mockRejectedValueOnce(new BankApiError("The cloud job no longer knows that bank connection.", 404, "UNKNOWN_CONNECTION"));
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: "Remove Example Bank" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(applyBatchMock).toHaveBeenCalledTimes(1));
    const operations = applyBatchMock.mock.calls[0][0] as any[];
    expect(operations).toHaveLength(2);
    expect(operations[1]).toMatchObject({ op: "update", resource: "BankSync", id: "sync-1", values: { removedAt: expect.any(String) } });
  });

  it("Log in again asks the job for that connection", async () => {
    rows.BankSync = [CREDIT_UNION];
    await show(READY);
    fireEvent.click(screen.getByRole("button", { name: "Log in again" }));
    await waitFor(() => expect(reconnectMock).toHaveBeenCalledWith("conn-2"));
  });

  it("banks stay visible when the job was forgotten on this PC — but cannot be removed until it is back", async () => {
    rows.BankSync = [EXAMPLE_BANK];
    await show(NOT_SET_UP);
    expect(screen.getByTestId("bank-setup-steps")).toBeTruthy();
    expect(screen.getByText(/still connected and still importing/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Remove Example Bank" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
