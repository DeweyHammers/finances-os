// @vitest-environment node
/**
 * The Bank page's pure helpers (renderer/lib/bank-connections.ts): what a
 * bank's card and tiles say, and the writes behind "this bank account feeds
 * that app account".
 *
 * ALL DATA IS MADE UP: "Example Bank", its accounts and digits, Alex's app
 * accounts "Everyday" and "Rainy Day".
 */
import { describe, it, expect } from "vitest";
import { planBankSync } from "./bank-matching";
import {
  CONNECTION_STATE_LABEL,
  bankAccountLabel,
  bankAccountTiles,
  connectionLine,
  connectionLineParts,
  connectionState,
  connectionTroubleNote,
  describeMoment,
  fedAccountNames,
  joinNames,
  mappingOperations,
  parseBankAccounts,
  ruleDirectionLabel,
  ruleTarget,
  ruleUpdateValues,
  sortRules,
  unmapConnectionOperations,
  visibleConnections,
  type AppAccountRow,
  type BankConnectionRow,
  type BankRuleListRow,
} from "./bank-connections";

const ACCOUNTS_JSON = JSON.stringify([
  { id: "ba-check", name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false },
  { id: "ba-save", name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false },
  { id: "ba-card", name: "Rewards Card", mask: "9001", subtype: "credit card", skip: true },
]);

const bank = (overrides: Partial<BankConnectionRow> = {}): BankConnectionRow => ({
  id: "sync-1",
  connectionId: "conn-1",
  bankName: "Example Bank",
  accounts: ACCOUNTS_JSON,
  lastCheckedAt: "2026-12-16T22:10:00.000Z",
  lastTransactionAt: "2026-12-16T21:52:00.000Z",
  lastError: null,
  needsReconnect: false,
  removedAt: null,
  createdAt: "2026-12-10T18:00:00.000Z",
  ...overrides,
});

const APP_ACCOUNTS: AppAccountRow[] = [
  { id: "a-every", name: "Everyday", sortOrder: 0, bankAccountId: "ba-check" },
  { id: "a-rainy", name: "Rainy Day", sortOrder: 1, bankAccountId: null },
  { id: "a-wallet", name: "Wallet", sortOrder: 2, bankAccountId: null },
];

/** What an account reads as while no import has noted its bank balance. */
const NO_BALANCE = { availableCents: null, currentCents: null, balanceAt: null };

describe("parseBankAccounts — the job's JSON is never trusted", () => {
  it("reads the accounts of a connection", () => {
    expect(parseBankAccounts(ACCOUNTS_JSON)).toEqual([
      { id: "ba-check", name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false, ...NO_BALANCE },
      { id: "ba-save", name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false, ...NO_BALANCE },
      { id: "ba-card", name: "Rewards Card", mask: "9001", subtype: "credit card", skip: true, ...NO_BALANCE },
    ]);
  });

  it("reads the bank's balance an import noted on an account — whole cents and a real time, or nothing", () => {
    const noted = { id: "x", name: "A", availableCents: 81240, currentCents: 83580, balanceAt: "2026-12-19T18:31:00.000Z" };
    expect(parseBankAccounts(JSON.stringify([noted]))[0]).toMatchObject({ availableCents: 81240, currentCents: 83580, balanceAt: "2026-12-19T18:31:00.000Z" });
    // A bank that gives one number only.
    expect(parseBankAccounts(JSON.stringify([{ ...noted, availableCents: null }]))[0]).toMatchObject({ availableCents: null, currentCents: 83580 });
    // Dollars, text, a date that is none: not believed.
    expect(parseBankAccounts(JSON.stringify([{ id: "x", availableCents: 812.4, currentCents: "83580", balanceAt: "yesterday" }]))[0]).toMatchObject(NO_BALANCE);
  });

  it.each([null, undefined, "", "not json", "{}", "42", '"text"'])("gives an empty list for %j", (json) => {
    expect(parseBankAccounts(json as any)).toEqual([]);
  });

  it("skips entries without an id and fills what is missing", () => {
    expect(parseBankAccounts(JSON.stringify([null, 7, { name: "No id" }, { id: "x" }, { id: "y", name: "  ", mask: 12, skip: "yes" }]))).toEqual([
      { id: "x", name: "Account", mask: "", subtype: "", skip: false, ...NO_BALANCE },
      { id: "y", name: "Account", mask: "", subtype: "", skip: false, ...NO_BALANCE },
    ]);
  });

  it("never shows more than the last four digits, whatever the job sent", () => {
    expect(parseBankAccounts(JSON.stringify([{ id: "x", name: "A", mask: "000123456789" }]))[0].mask).toBe("6789");
    expect(parseBankAccounts(JSON.stringify([{ id: "x", name: "A", mask: "xx-48 21" }]))[0].mask).toBe("4821");
  });
});

describe("a bank's card", () => {
  it("lists the banks that are not removed, oldest first", () => {
    const rows = [
      bank({ id: "b", bankName: "Sample Credit Union", createdAt: "2026-12-12T10:00:00.000Z" }),
      bank({ id: "gone", removedAt: "2026-12-11T10:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z" }),
      bank({ id: "a", createdAt: "2026-12-10T18:00:00.000Z" }),
    ];
    expect(visibleConnections(rows).map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("the chip: working, or the bank wants a new login", () => {
    // Half an hour after the row's last check.
    const soonAfter = new Date("2026-12-16T22:40:00.000Z");
    expect(CONNECTION_STATE_LABEL[connectionState(bank(), soonAfter)]).toBe("WORKING");
    expect(CONNECTION_STATE_LABEL[connectionState(bank({ needsReconnect: true }), soonAfter)]).toBe("LOG IN AGAIN");
    // A column that is empty in an older row reads as "fine".
    expect(connectionState(bank({ needsReconnect: null }), soonAfter)).toBe("working");
  });

  it("the chip: NOT CHECKED once a day has gone by without a check — worked out from the row's time alone", () => {
    const checked = "2026-12-16T22:10:00.000Z";
    const after = (hours: number) => new Date(Date.parse(checked) + hours * 3_600_000);
    // The job refreshes "last checked" hourly: a day is not a quiet evening.
    expect(connectionState(bank({ lastCheckedAt: checked }), after(23))).toBe("working");
    expect(connectionState(bank({ lastCheckedAt: checked }), after(24))).toBe("working");
    expect(connectionState(bank({ lastCheckedAt: checked }), after(24.1))).toBe("stale");
    expect(CONNECTION_STATE_LABEL[connectionState(bank({ lastCheckedAt: checked }), after(72))]).toBe("NOT CHECKED");
    // A login the bank asks for is the cause, and has its own button: it comes first.
    expect(connectionState(bank({ lastCheckedAt: checked, needsReconnect: true }), after(72))).toBe("login");
    // A bank that was only just added has no time yet, and one with a time that cannot be read says nothing.
    expect(connectionState(bank({ lastCheckedAt: null }), after(72))).toBe("working");
    expect(connectionState(bank({ lastCheckedAt: "not a date" }), after(72))).toBe("working");
  });

  it("says what is wrong and where to fix it — the desktop's words and the phone's", () => {
    expect(connectionTroubleNote("working", "desktop")).toBeNull();
    expect(connectionTroubleNote("login", "desktop")).toBe("Your bank wants you to log in again. Nothing is imported from it until you do.");
    expect(connectionTroubleNote("login", "phone")).toBe("Your bank wants a new login. Log in again in the desktop app (Bank page).");
    expect(connectionTroubleNote("stale", "desktop")).toMatch(/^Nothing has been checked for over a day\. .*Settings → Bank\.$/);
    expect(connectionTroubleNote("stale", "phone")).toBe("Nothing has been checked for over a day. Look at the Bank page of the desktop app.");
  });

  // 2:10 pm and 1:52 pm on Dec 16, local time, whatever zone the test runs in.
  const at = (h: number, m: number, day = 16) => new Date(2026, 11, day, h, m).toISOString();
  const NOW = new Date(2026, 11, 16, 15, 0);

  it("the line under the name", () => {
    expect(connectionLine(bank({ lastCheckedAt: at(14, 10), lastTransactionAt: at(13, 52) }), NOW)).toBe("Last checked 2:10 pm · last new transaction 1:52 pm");
    expect(connectionLine(bank({ lastCheckedAt: at(14, 10), lastTransactionAt: null }), NOW)).toBe("Last checked 2:10 pm · no new transactions yet");
    expect(connectionLine(bank({ lastCheckedAt: null, lastTransactionAt: null }), NOW)).toBe("Not checked yet");
  });

  // The phone's Settings shows the same words as two short lines (its row has
  // no room for both beside the state chip), so they exist as parts too.
  it("the same words in parts, for a narrow row", () => {
    expect(connectionLineParts(bank({ lastCheckedAt: at(14, 10), lastTransactionAt: at(13, 52) }), NOW)).toEqual(["Last checked 2:10 pm", "last new transaction 1:52 pm"]);
    expect(connectionLineParts(bank({ lastCheckedAt: at(14, 10), lastTransactionAt: null }), NOW)).toEqual(["Last checked 2:10 pm", "no new transactions yet"]);
    expect(connectionLineParts(bank({ lastCheckedAt: null, lastTransactionAt: null }), NOW)).toEqual(["Not checked yet"]);
  });

  it("a moment is said the way a person would", () => {
    expect(describeMoment(at(9, 5), NOW)).toBe("9:05 am");
    expect(describeMoment(at(21, 30, 15), NOW)).toBe("yesterday 9:30 pm");
    expect(describeMoment(at(8, 0, 12), NOW)).toBe("Dec 12");
    expect(describeMoment(new Date(2025, 10, 3, 8, 0).toISOString(), NOW)).toBe("Nov 3, 2025");
    expect(describeMoment(null, NOW)).toBeNull();
    expect(describeMoment("not a date", NOW)).toBeNull();
  });
});

describe("account tiles — which app account a bank account feeds", () => {
  it("the name with the last four digits", () => {
    expect(bankAccountLabel({ name: "Everyday Checking", mask: "4821" })).toBe("Everyday Checking ••4821");
    expect(bankAccountLabel({ name: "Everyday Checking", mask: "" })).toBe("Everyday Checking");
  });

  it("feeds an app account, is not imported, or still waits for a choice", () => {
    const tiles = bankAccountTiles(bank(), APP_ACCOUNTS);
    expect(tiles.map((t) => [t.account.id, t.state, t.label, t.feeds?.id ?? null])).toEqual([
      ["ba-check", "feeds", "Feeds Everyday", "a-every"],
      ["ba-save", "undecided", "Choose where it goes", null],
      ["ba-card", "skipped", "Not imported", null],
    ]);
  });

  it("the names for the Remove confirm", () => {
    expect(fedAccountNames(bank(), APP_ACCOUNTS)).toEqual(["Everyday"]);
    expect(joinNames([])).toBe("");
    expect(joinNames(["Everyday"])).toBe("Everyday");
    expect(joinNames(["Everyday", "Rainy Day"])).toBe("Everyday and Rainy Day");
    expect(joinNames(["Everyday", "Rainy Day", "Wallet"])).toBe("Everyday, Rainy Day and Wallet");
  });
});

describe("mappingOperations — one batch per choice", () => {
  const plan = (bankAccountId: string, choice: Parameters<typeof mappingOperations>[0]["choice"], appAccounts = APP_ACCOUNTS, connection = bank()) =>
    mappingOperations({ connection, bankAccountId, choice, appAccounts });

  it("an undecided account starts feeding an app account", () => {
    expect(plan("ba-save", { kind: "account", accountId: "a-rainy" })).toEqual([
      { op: "update", resource: "Account", id: "a-rainy", values: { bankAccountId: "ba-save" } },
    ]);
  });

  it("moving it to another app account clears the old one FIRST (the id is unique in the database)", () => {
    expect(plan("ba-check", { kind: "account", accountId: "a-wallet" })).toEqual([
      { op: "update", resource: "Account", id: "a-every", values: { bankAccountId: null } },
      { op: "update", resource: "Account", id: "a-wallet", values: { bankAccountId: "ba-check" } },
    ]);
  });

  it("choosing what it already feeds changes nothing", () => {
    expect(plan("ba-check", { kind: "account", accountId: "a-every" })).toEqual([]);
  });

  it("a new app account is created with the bank account's id, after the ones that exist", () => {
    expect(plan("ba-save", { kind: "new", name: "  Rainy   Day Savings " })).toEqual([
      { op: "create", resource: "Account", values: { name: "Rainy Day Savings", notes: null, sortOrder: 3, bankAccountId: "ba-save" } },
    ]);
    expect(() => plan("ba-save", { kind: "new", name: "   " })).toThrow(/name/);
  });

  it("\"don't import\" lets go of the app account and is remembered on the connection", () => {
    const ops = plan("ba-check", { kind: "skip" });
    expect(ops[0]).toEqual({ op: "update", resource: "Account", id: "a-every", values: { bankAccountId: null } });
    expect(ops[1]).toMatchObject({ op: "update", resource: "BankSync", id: "sync-1" });
    const accounts = JSON.parse((ops[1] as any).values.accounts);
    expect(accounts.map((a: any) => [a.id, a.skip])).toEqual([
      ["ba-check", true],
      ["ba-save", false],
      ["ba-card", true],
    ]);
    // Nothing else about the job's entries is lost.
    expect(accounts[0]).toEqual({ id: "ba-check", name: "Everyday Checking", mask: "4821", subtype: "checking", skip: true });
  });

  it("importing an account that was \"don't import\" takes the flag back", () => {
    const ops = plan("ba-card", { kind: "account", accountId: "a-wallet" });
    expect(ops[0]).toEqual({ op: "update", resource: "Account", id: "a-wallet", values: { bankAccountId: "ba-card" } });
    expect(JSON.parse((ops[1] as any).values.accounts).find((a: any) => a.id === "ba-card").skip).toBe(false);
  });

  it("keeps keys of the job's JSON it does not know", () => {
    const connection = bank({ accounts: JSON.stringify([{ id: "ba-check", name: "Everyday Checking", mask: "4821", official: "E. CHECKING", skip: false }]) });
    const ops = plan("ba-check", { kind: "skip" }, [], connection);
    expect(JSON.parse((ops[0] as any).values.accounts)).toEqual([{ id: "ba-check", name: "Everyday Checking", mask: "4821", official: "E. CHECKING", skip: true }]);
  });

  it("removing a bank: the app accounts it fed stop being fed, and only those", () => {
    const fed: AppAccountRow[] = [
      { id: "a-every", name: "Everyday", bankAccountId: "ba-check" },
      { id: "a-rainy", name: "Rainy Day", bankAccountId: "ba-save" },
      { id: "a-other", name: "Other bank", bankAccountId: "another-banks-account" },
      { id: "a-wallet", name: "Wallet", bankAccountId: null },
    ];
    expect(unmapConnectionOperations(bank(), fed)).toEqual([
      { op: "update", resource: "Account", id: "a-every", values: { bankAccountId: null } },
      { op: "update", resource: "Account", id: "a-rainy", values: { bankAccountId: null } },
    ]);
  });
});

describe("removing a bank whose purchases are still pending, then adding it again", () => {
  const fed: AppAccountRow[] = [{ id: "a-every", name: "Everyday", bankAccountId: "ba-check" }];
  const row = (over: object) => ({
    id: "t", accountId: "a-every", date: "2026-12-18T15:00:00.000Z", inflowCents: 0, outflowCents: 450, memo: "CORNER MARKET", bankDescription: "CORNER MARKET",
    bankMerchant: "Corner Market", bankTransactionId: "old-id", importedAt: "2026-12-18T15:00:00.000Z", cleared: false, needsReview: false,
    payeeId: null, categoryItemId: "c-groceries", isAdjustment: false, ...over,
  });

  it("lets the pending rows of its accounts go, and no others", () => {
    const rows = [
      row({ id: "pending" }),
      row({ id: "waiting", categoryItemId: null, needsReview: true }),
      row({ id: "posted", cleared: true }),
      row({ id: "elsewhere", accountId: "a-other" }),
    ] as any[];
    expect(unmapConnectionOperations(bank(), fed, rows).slice(1)).toEqual([
      { op: "update", resource: "AccountTransaction", id: "pending", values: { bankTransactionId: null, cleared: true } },
      { op: "update", resource: "AccountTransaction", id: "waiting", values: { bankTransactionId: null, cleared: true, importedAt: null } },
    ]);
  });

  it("the same purchase under its new id is then linked to that row, not added a second time", () => {
    const [, freed] = unmapConnectionOperations(bank(), fed, [row({ id: "pending" })] as any[]) as any[];
    const plan = planBankSync(
      { added: [{ transaction_id: "new-id", account_id: "ba-new", amount: 4.5, date: "2026-12-18", pending: true, name: "CORNER MARKET", merchant_name: "Corner Market" }] },
      {
        accounts: [{ id: "a-every", name: "Everyday", bankAccountId: "ba-new" }],
        transactions: [row({ id: "pending", ...freed.values })] as any[],
        rules: [], importFromDay: 20261219, now: "2026-12-19T15:00:00.000Z",
      },
    );
    expect(plan.operations).toEqual([
      { op: "update", resource: "AccountTransaction", id: "pending", values: expect.objectContaining({ bankTransactionId: "new-id", cleared: false }) },
    ]);
  });
});

describe("the rules list", () => {
  const rule = (overrides: Partial<BankRuleListRow> = {}): BankRuleListRow => ({
    id: "r1",
    merchantKey: "corner market",
    direction: "OUT",
    kind: "CATEGORY",
    merchantName: "Corner Market",
    payeeId: "p1",
    categoryItemId: "c-groceries",
    ...overrides,
  });
  const itemName = (id: string) => ({ "c-groceries": "Groceries", "c-gas": "Gas" })[id] ?? null;

  it("says which way the money goes", () => {
    expect(ruleDirectionLabel("OUT")).toBe("Money out");
    expect(ruleDirectionLabel("IN")).toBe("Money in");
  });

  it("says what the rule does", () => {
    expect(ruleTarget(rule(), itemName)).toEqual({ label: "Groceries", tone: "item" });
    expect(ruleTarget(rule({ kind: "INCOME", direction: "IN", categoryItemId: null }), itemName)).toEqual({ label: "Income", tone: "income" });
    expect(ruleTarget(rule({ kind: "ASK", categoryItemId: null }), itemName)).toEqual({ label: "Always ask", tone: "ask" });
    // Its Plan item was deleted (the database empties the column) or is unknown.
    expect(ruleTarget(rule({ categoryItemId: null }), itemName)).toEqual({ label: "Its Plan item was deleted", tone: "missing" });
    expect(ruleTarget(rule({ categoryItemId: "c-gone" }), itemName)).toEqual({ label: "Its Plan item was deleted", tone: "missing" });
  });

  it("sorts by merchant, the shop beside its pumps, money out before money in", () => {
    const rules = [
      rule({ id: "4", merchantName: "juice bar", merchantKey: "juice bar" }),
      rule({ id: "3", merchantName: "Corner Market", direction: "IN" }),
      rule({ id: "2", merchantName: "Corner Market Fuel", merchantKey: "corner market fuel", categoryItemId: "c-gas" }),
      rule({ id: "1", merchantName: "Corner Market" }),
      rule({ id: "0", merchantName: "Acme Payroll", merchantKey: "acme payroll", direction: "IN", kind: "INCOME" }),
    ];
    expect(sortRules(rules).map((r) => r.id)).toEqual(["0", "1", "3", "2", "4"]);
  });

  it("changing what a rule does", () => {
    expect(ruleUpdateValues(rule(), { kind: "CATEGORY", categoryItemId: "c-gas" })).toEqual({ kind: "CATEGORY", categoryItemId: "c-gas" });
    expect(ruleUpdateValues(rule(), { kind: "ASK" })).toEqual({ kind: "ASK", categoryItemId: null });
    expect(ruleUpdateValues(rule({ direction: "IN" }), { kind: "INCOME" })).toEqual({ kind: "INCOME", categoryItemId: null });
    // Money going out is never income; a Plan item must be picked.
    expect(() => ruleUpdateValues(rule(), { kind: "INCOME" })).toThrow(/Income/);
    expect(() => ruleUpdateValues(rule(), { kind: "CATEGORY", categoryItemId: "" })).toThrow(/Plan item/);
  });
});
