/**
 * What the phone is told about the bank import (lib/bank-notify.ts): which
 * decisions of an import become a line, what a line says, and what each
 * phone's switches leave of it. The decisions come from the real matching
 * module, so a change there that would alter a notification fails here.
 *
 * ALL DATA IS MADE UP: Corner Market, Acme Payroll, a Diner.
 */
import { describe, expect, it } from "vitest";
import { bankRuleValues, planBankSync, type AccountRow, type BankRuleRow, type ConnectorTransaction, type LedgerRow } from "./bank-matching";
import {
  DEFAULT_PUSH_SETTINGS,
  MAX_LOW_BALANCE_CENTS,
  NOTHING_CHECKED_AFTER_MS,
  connectionNoticeText,
  PUSH_SWITCHES,
  balanceLevel,
  balanceNews,
  limitDollarsText,
  notificationText,
  parseLimitDollars,
  parsePushSettings,
  pushSettingsJson,
  notificationTapData,
  readNotificationTap,
  signedMoney,
  tagOf,
  transactionNotes,
  TAP_TO_ASSIGN,
  PLAN_UNCHANGED,
  type TransactionNote,
} from "./bank-notify";

const NOW = "2026-12-19T18:25:00.000Z";
const ACCOUNTS: AccountRow[] = [
  { id: "acc-checking", name: "Checking", bankAccountId: "bank-checking" },
  { id: "acc-savings", name: "Savings", bankAccountId: "bank-savings" },
];

function txn(id: string, amount: number, rest: Partial<ConnectorTransaction> = {}): ConnectorTransaction {
  return { transaction_id: id, account_id: "bank-checking", amount, date: "2026-12-19", pending: false, merchant_name: "Corner Market", original_description: "CORNER MARKET", ...rest };
}

const rule = (id: string, values: Parameters<typeof bankRuleValues>[0]): BankRuleRow => ({ id, ...bankRuleValues(values) }) as BankRuleRow;

/** The notes of one answer, decided by the real matching module. */
function notesOf(added: ConnectorTransaction[], options: { rules?: BankRuleRow[]; rows?: LedgerRow[]; removed?: string[]; suggestOnly?: boolean; items?: [string, string][] } = {}): TransactionNote[] {
  const changes = { added, removed: (options.removed ?? []).map((transaction_id) => ({ transaction_id })) };
  const plan = planBankSync(changes, { accounts: ACCOUNTS, transactions: options.rows ?? [], rules: options.rules ?? [], importFromDay: 20261219, now: NOW, suggestOnly: options.suggestOnly });
  return transactionNotes(plan.decisions, added, new Map(options.items ?? []), ACCOUNTS);
}

/** What a phone is told. A notification that brings something to assign ends with "Tap to assign". */
const say = (notes: TransactionNote[], settings = DEFAULT_PUSH_SETTINGS) => notificationText(notes, [], settings)?.body ?? null;
/** …the same without that last line, for the tests that are about the lines themselves. */
const lines = (notes: TransactionNote[], settings = DEFAULT_PUSH_SETTINGS) => say(notes, settings)?.replace(new RegExp(`\\n${TAP_TO_ASSIGN}$`), "") ?? null;

describe("a phone's choices (PushDevice.settings)", () => {
  it("anything missing or unreadable is the default: a phone hears everything until told otherwise", () => {
    expect(parsePushSettings(null)).toEqual(DEFAULT_PUSH_SETTINGS);
    expect(parsePushSettings("not json")).toEqual(DEFAULT_PUSH_SETTINGS);
    expect(parsePushSettings("[1,2]")).toEqual(DEFAULT_PUSH_SETTINGS);
    expect(parsePushSettings('{"deposits":false}')).toEqual({ ...DEFAULT_PUSH_SETTINGS, deposits: false });
    // A flag that is not a yes / no, and a limit that is not an amount, are not believed.
    expect(parsePushSettings('{"fees":"no","lowBalanceCents":-5}')).toEqual(DEFAULT_PUSH_SETTINGS);
    expect(parsePushSettings({ lowBalanceCents: MAX_LOW_BALANCE_CENTS + 1 }).lowBalanceCents).toBe(DEFAULT_PUSH_SETTINGS.lowBalanceCents);
  });

  it("goes through storage unchanged, and carries nothing it does not know", () => {
    const chosen = { ...DEFAULT_PUSH_SETTINGS, purchases: false, lowBalanceCents: 42_50 };
    expect(parsePushSettings(pushSettingsJson(chosen))).toEqual(chosen);
    expect(JSON.parse(pushSettingsJson({ ...chosen, extra: "x" } as never))).toEqual(chosen);
  });

  it("has one switch per kind of alert, each a setting that exists", () => {
    expect(PUSH_SWITCHES.map((item) => item.key)).toEqual(["purchases", "deposits", "fees", "returned", "transfers", "balance", "connection"]);
    for (const item of PUSH_SWITCHES) expect(typeof DEFAULT_PUSH_SETTINGS[item.key]).toBe("boolean");
  });

  it("the limit field: dollars in, cents kept", () => {
    expect(parseLimitDollars("100")).toBe(100_00);
    expect(parseLimitDollars(" $1,250.5 ")).toBe(1250_50);
    expect(parseLimitDollars("0")).toBe(0);
    for (const bad of ["", "abc", "-5", "12.345", "1e3", "99999999999"]) expect(parseLimitDollars(bad)).toBeNull();
    expect(limitDollarsText(100_00)).toBe("100");
    expect(limitDollarsText(42_50)).toBe("42.50");
  });
});

describe("which transactions are told", () => {
  it("a purchase when it is first seen — pending or not, the word 'pending' is never said", () => {
    const notes = notesOf([txn("a", 23.4, { pending: true }), txn("b", 9.99)]);
    expect(lines(notes)).toBe("Corner Market $23.40\nCorner Market $9.99");
    expect(say(notes)).not.toMatch(/pending/i);
  });

  it("not a purchase the user typed in themselves", () => {
    const typed: LedgerRow = { id: "row-1", accountId: "acc-checking", date: "2026-12-19T10:00:00.000Z", inflowCents: 0, outflowCents: 2340, memo: "lunch", cleared: true };
    expect(notesOf([txn("a", 23.4)], { rows: [typed] })).toEqual([]);
  });

  it("a move between the user's own accounts once, not as a purchase plus a deposit", () => {
    const notes = notesOf([
      txn("out", 150, { merchant_name: null, original_description: "ONLINE TRANSFER TO SAVINGS", personal_finance_category: { primary: "TRANSFER_OUT" } }),
      txn("in", -150, { account_id: "bank-savings", merchant_name: null, original_description: "ONLINE TRANSFER FROM CHECKING", personal_finance_category: { primary: "TRANSFER_IN" } }),
    ]);
    expect(notes).toEqual([{ kind: "transfer", name: "Checking → Savings", amountCents: 15000 }]);
  });

  it("not an account the user chose not to import, nor history from before the first day", () => {
    expect(notesOf([txn("a", 5, { account_id: "bank-credit-card" }), txn("b", 5, { date: "2026-11-02" })])).toEqual([]);
  });

  it("a posting at the same amount is silent; at another amount it is one more line", () => {
    const pending: LedgerRow = { id: "row-1", accountId: "acc-checking", date: "2026-12-17T10:00:00.000Z", inflowCents: 0, outflowCents: 2000, cleared: false, bankTransactionId: "p1", bankMerchant: "Diner", importedAt: NOW, needsReview: true };
    const posted = (amount: number) => [txn("posted", amount, { pending_transaction_id: "p1", merchant_name: "Diner", original_description: "DINER" })];
    expect(notesOf(posted(20), { rows: [pending], removed: ["p1"] })).toEqual([]);
    const changed = notesOf(posted(24), { rows: [pending], removed: ["p1"] });
    expect(changed).toMatchObject([{ kind: "changed", name: "Diner", amountCents: -2400, beforeCents: -2000 }]);
    const text = notificationText(changed, [], DEFAULT_PUSH_SETTINGS)!;
    expect(text.body).toBe("Diner $24.00 (was $20.00)");
    // Only changed amounts: the quiet channel.
    expect(text.quiet).toBe(true);
    expect(notificationText([...changed, ...notesOf([txn("n", 1)])], [], DEFAULT_PUSH_SETTINGS)!.quiet).toBe(false);
  });
});

describe("what a line says", () => {
  it("names where a rule put it — and nothing while the row waits in the inbox", () => {
    const rules = [rule("r1", { merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: "payee-1", categoryItemId: "item-groceries" })];
    const items: [string, string][] = [["item-groceries", "Groceries"]];
    expect(say(notesOf([txn("a", 23.4)], { rules, items }))).toBe("Corner Market $23.40 → Groceries");
    // Suggest-only: the rule is found and not applied, so no envelope is promised.
    expect(lines(notesOf([txn("a", 23.4)], { rules, items, suggestOnly: true }))).toBe("Corner Market $23.40");
    // A rule whose Plan item is gone sends the row to the inbox.
    expect(lines(notesOf([txn("a", 23.4)], { rules, items: [] }))).toBe("Corner Market $23.40");
    // "Always ask" assigns nothing.
    const ask = [rule("r2", { merchantName: "Corner Market", direction: "OUT", kind: "ASK", payeeId: "payee-1", categoryItemId: null })];
    expect(lines(notesOf([txn("a", 23.4)], { rules: ask, items }))).toBe("Corner Market $23.40");
  });

  it("a paycheck a rule knows reads as a deposit into Income", () => {
    const rules = [rule("r1", { merchantName: "Acme Payroll", direction: "IN", kind: "INCOME", payeeId: null, categoryItemId: null })];
    const paycheck = txn("p", -700, { merchant_name: "Acme Payroll", original_description: "ACME PAYROLL DIRECT DEP", personal_finance_category: { primary: "INCOME" } });
    expect(say(notesOf([paycheck], { rules }))).toBe("Deposit: Acme Payroll +$700.00 → Income");
    expect(lines(notesOf([paycheck]))).toBe("Deposit: Acme Payroll +$700.00");
  });

  it("without a merchant, the name is what the import made of the bank's own line", () => {
    // The same name the inbox shows for the row (its number is not part of who it was with).
    expect(lines(notesOf([txn("a", 12, { merchant_name: null, name: "  CHECK   1042 ", original_description: null })]))).toBe("Check $12.00");
  });

  it("says what a transaction is when it is more than a purchase", () => {
    const fee = { primary: "BANK_FEES", detailed: "BANK_FEES_OTHER_BANK_FEES" };
    expect(tagOf(txn("a", 35, { personal_finance_category: fee }))).toBe("fee");
    expect(tagOf(txn("a", 35, { personal_finance_category: { primary: "BANK_FEES", detailed: "BANK_FEES_OVERDRAFT_FEES" } }))).toBe("overdraft");
    expect(tagOf(txn("a", 35, { original_description: "OVERDRAFT ITEM FEE" }))).toBe("overdraft");
    expect(tagOf(txn("a", 80, { original_description: "RETURNED DEPOSITED ITEM" }))).toBe("returned");
    expect(tagOf(txn("a", -700, { personal_finance_category: { primary: "INCOME" } }))).toBe("deposit");
    // Money OUT filed under income is not a deposit; a plain purchase is nothing special.
    expect(tagOf(txn("a", 700, { personal_finance_category: { primary: "INCOME" } }))).toBeUndefined();
    expect(tagOf(txn("a", 5))).toBeUndefined();
    expect(tagOf(null)).toBeUndefined();
  });

  it("money out is plain, money in carries a plus", () => {
    expect(signedMoney(-4210)).toBe("$42.10");
    expect(signedMoney(15000)).toBe("+$150.00");
    expect(signedMoney(-123456789)).toBe("$1,234,567.89");
  });
});

describe("one notification per phone", () => {
  const purchase = (name: string, cents: number): TransactionNote => ({ kind: "new", name, amountCents: -cents });
  const fee: TransactionNote = { kind: "new", name: "Monthly Service Fee", amountCents: -3500, tag: "fee" };
  const deposit: TransactionNote = { kind: "new", name: "Acme Payroll", amountCents: 70000, tag: "deposit" };
  const returned: TransactionNote = { kind: "new", name: "Check 1042", amountCents: -8000, tag: "returned" };

  it("balance alerts first, then what is more than a purchase, then the rest — three lines, then a count", () => {
    const text = notificationText([purchase("Corner Market", 500), purchase("Juice Bar", 600), fee, purchase("Bright Pharmacy", 700)], [{ kind: "low", name: "Checking", cents: 4210 }], DEFAULT_PUSH_SETTINGS)!;
    expect(text.title).toBe("Finances OS");
    expect(text.body).toBe("Low balance: Checking $42.10\nBank fee: Monthly Service Fee $35.00\nCorner Market $5.00\nand 2 more");
    expect(text.quiet).toBe(false);
  });

  it("each switch takes its own kind out, and nothing else", () => {
    const notes = [purchase("Corner Market", 500), fee, deposit, returned];
    const off = (key: keyof typeof DEFAULT_PUSH_SETTINGS) => notificationText(notes, [{ kind: "over", name: "Checking", cents: -1250 }], { ...DEFAULT_PUSH_SETTINGS, [key]: false })!.body;
    expect(off("purchases")).not.toContain("Corner Market");
    expect(off("fees")).not.toContain("Bank fee");
    expect(off("deposits")).not.toContain("Deposit");
    expect(off("returned")).not.toContain("Returned item");
    expect(off("balance")).not.toContain("Overdrawn");
    // The others stay (the purchase is the fourth line here, counted in "and 1 more").
    expect(off("balance")).toBe("Bank fee: Monthly Service Fee $35.00\nDeposit: Acme Payroll +$700.00\nReturned item: Check 1042 $80.00\nand 1 more");
  });

  it("nothing a phone wants → no notification at all", () => {
    expect(notificationText([], [], DEFAULT_PUSH_SETTINGS)).toBeNull();
    expect(notificationText([purchase("Corner Market", 500)], [], { ...DEFAULT_PUSH_SETTINGS, purchases: false })).toBeNull();
    expect(notificationText([], [{ kind: "low", name: "Checking", cents: 100 }], { ...DEFAULT_PUSH_SETTINGS, balance: false })).toBeNull();
  });

  it("the three balance alerts read differently", () => {
    const body = (kind: "low" | "zero" | "over", cents: number) => notificationText([], [{ kind, name: "Checking", cents }], DEFAULT_PUSH_SETTINGS)!.body;
    expect(body("low", 4210)).toBe("Low balance: Checking $42.10");
    expect(body("zero", 0)).toBe("Balance at zero: Checking $0.00");
    expect(body("over", -1250)).toBe("Overdrawn: Checking -$12.50");
  });
});

describe("a transfer between the user's own accounts", () => {
  const out = (rest: Partial<ConnectorTransaction> = {}) => txn("x-out", 200, { merchant_name: null, original_description: "ONLINE TRANSFER TO SAVINGS", personal_finance_category: { primary: "TRANSFER_OUT" }, ...rest });
  const into = (rest: Partial<ConnectorTransaction> = {}) => txn("x-in", -200, { account_id: "bank-savings", merchant_name: null, original_description: "ONLINE TRANSFER FROM CHECKING", personal_finance_category: { primary: "TRANSFER_IN" }, ...rest });

  it("is ONE line for its two halves, whichever the bank lists first, and says that the Plan did not follow", () => {
    for (const answer of [[out(), into()], [into(), out()]]) expect(say(notesOf(answer))).toBe(`Transfer: Checking → Savings $200.00\n${PLAN_UNCHANGED}`);
    // Money coming back names the accounts the other way round.
    expect(say(notesOf([txn("b-out", 50, { account_id: "bank-savings", personal_finance_category: { primary: "TRANSFER_OUT" } }), txn("b-in", -50, { personal_finance_category: { primary: "TRANSFER_IN" } })]))).toContain("Transfer: Savings → Checking $50.00");
  });

  it("is told when its second half arrives later, and its posting is silent", () => {
    const first: LedgerRow = { id: "row-1", accountId: "acc-checking", date: "2026-12-19T10:00:00.000Z", inflowCents: 0, outflowCents: 20000, cleared: false, memo: "ONLINE TRANSFER TO SAVINGS", bankTransactionId: "x-out", bankDescription: "ONLINE TRANSFER TO SAVINGS", importedAt: NOW, needsReview: true };
    expect(say(notesOf([into()], { rows: [first] }))).toContain("Transfer: Checking → Savings $200.00");
    const paired: LedgerRow = { ...first, memo: "Transfer to Savings", needsReview: false };
    expect(say(notesOf([out({ transaction_id: "x-posted", pending_transaction_id: "x-out" })], { rows: [paired], removed: ["x-out"] }))).toBeNull();
  });

  it("a tap opens the Plan; with a purchase beside it, the Cash tab and both reminders", () => {
    expect(notificationText(notesOf([out(), into()]), [], DEFAULT_PUSH_SETTINGS)!.tap).toEqual({ open: "plan" });
    const both = notificationText(notesOf([txn("a", 5), out(), into()]), [], DEFAULT_PUSH_SETTINGS)!;
    expect(both.body).toBe(`Transfer: Checking → Savings $200.00\nCorner Market $5.00\n${PLAN_UNCHANGED}\n${TAP_TO_ASSIGN}`);
    expect(both.tap).toEqual({ open: "cash" });
    expect(readNotificationTap(notificationTapData({ open: "plan" }))).toEqual({ open: "plan" });
  });

  it("has a switch of its own, on for a phone whose choices were saved before there was one", () => {
    const notes = notesOf([txn("a", 5), out(), into()]);
    expect(say(notes, { ...DEFAULT_PUSH_SETTINGS, transfers: false })).toBe(`Corner Market $5.00\n${TAP_TO_ASSIGN}`);
    expect(say(notesOf([out(), into()]), { ...DEFAULT_PUSH_SETTINGS, transfers: false })).toBeNull();
    expect(parsePushSettings('{"purchases":false}').transfers).toBe(true);
  });
});

describe("something to assign: the last line, and where a tap lands", () => {
  const rules = [rule("r1", { merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: "payee-1", categoryItemId: "item-groceries" })];
  const items: [string, string][] = [["item-groceries", "Groceries"]];
  const pharmacy = (id: string, rest: Partial<ConnectorTransaction> = {}) => txn(id, 12.49, { merchant_name: "Bright Pharmacy", original_description: "BRIGHT PHARMACY #114", ...rest });

  it("ends with 'Tap to assign' exactly when a transaction of it waits in the inbox", () => {
    // No rule: it waits.
    expect(say(notesOf([pharmacy("a")]))).toBe("Bright Pharmacy $12.49\nTap to assign");
    // A rule assigned it: nothing to do, nothing asked.
    expect(say(notesOf([txn("a", 23.4)], { rules, items }))).toBe("Corner Market $23.40 → Groceries");
    // One of each: the line is there once, after everything else.
    expect(say(notesOf([txn("a", 23.4), pharmacy("b")], { rules, items }))).toBe("Corner Market $23.40 → Groceries\nBright Pharmacy $12.49\nTap to assign");
    // While rules only suggest, everything waits.
    expect(say(notesOf([txn("a", 23.4)], { rules, items, suggestOnly: true }))).toBe("Corner Market $23.40\nTap to assign");
    // A paycheck no rule knows waits too (the phone offers "Income" for it).
    expect(say(notesOf([txn("p", -700, { merchant_name: "Acme Payroll", original_description: "ACME PAYROLL", personal_finance_category: { primary: "INCOME" } })]))).toBe("Deposit: Acme Payroll +$700.00\nTap to assign");
  });

  it("also when the waiting one is among the 'and N more', and after that line", () => {
    const notes = notesOf([txn("a", 1), txn("b", 2), txn("c", 3), pharmacy("d")], { rules, items });
    expect(say(notes)).toBe("Corner Market $1.00 → Groceries\nCorner Market $2.00 → Groceries\nCorner Market $3.00 → Groceries\nand 1 more\nTap to assign");
  });

  it("not for a balance alert, a changed amount, or a kind of transaction the phone switched off", () => {
    expect(notificationText([], [{ kind: "low", name: "Checking", cents: 4210 }], DEFAULT_PUSH_SETTINGS)!.body).not.toContain(TAP_TO_ASSIGN);
    const changed: TransactionNote = { kind: "changed", name: "Diner", amountCents: -2400, beforeCents: -2000, waits: true };
    expect(notificationText([changed], [], DEFAULT_PUSH_SETTINGS)!.body).toBe("Diner $24.00 (was $20.00)");
    // The waiting purchase is not told to this phone, so it is not asked to tap for it either.
    const waiting: TransactionNote = { kind: "new", name: "Bright Pharmacy", amountCents: -1249, waits: true };
    const fee: TransactionNote = { kind: "new", name: "Monthly Service Fee", amountCents: -3500, tag: "fee" };
    expect(notificationText([waiting, fee], [], { ...DEFAULT_PUSH_SETTINGS, purchases: false })!.body).toBe("Bank fee: Monthly Service Fee $35.00");
  });

  it("a tap lands on the one account everything is about — else on the Cash tab", () => {
    const tapOf = (notes: TransactionNote[], balances: Parameters<typeof notificationText>[1] = [], settings = DEFAULT_PUSH_SETTINGS) => notificationText(notes, balances, settings)!.tap;
    // Every note of an import knows its account (the app's id, from the bank account the connector names).
    const inChecking = notesOf([pharmacy("a"), txn("b", 5)]);
    expect(inChecking.map((note) => note.accountId)).toEqual(["acc-checking", "acc-checking"]);
    expect(tapOf(inChecking)).toEqual({ open: "cash", account: "acc-checking" });
    // Two accounts: the Cash tab, where the inbox of every account is.
    const both = notesOf([pharmacy("a"), pharmacy("b", { account_id: "bank-savings" })]);
    expect(tapOf(both)).toEqual({ open: "cash" });
    // A balance alert counts as a line: the same account keeps the tap there, another one does not.
    expect(tapOf(inChecking, [{ kind: "low", name: "Checking", cents: 4210, accountId: "acc-checking" }])).toEqual({ open: "cash", account: "acc-checking" });
    expect(tapOf(inChecking, [{ kind: "low", name: "Savings", cents: 4210, accountId: "acc-savings" }])).toEqual({ open: "cash" });
    // …unless this phone does not hear balance alerts.
    expect(tapOf(inChecking, [{ kind: "low", name: "Savings", cents: 4210, accountId: "acc-savings" }], { ...DEFAULT_PUSH_SETTINGS, balance: false })).toEqual({ open: "cash", account: "acc-checking" });
    // A line whose account is not known (a note built without accounts) never narrows the tap.
    expect(tapOf([{ kind: "new", name: "Corner Market", amountCents: -500 }])).toEqual({ open: "cash" });
  });

  it("the changed amount of a posting knows its account too", () => {
    const pending: LedgerRow = { id: "row-1", accountId: "acc-checking", date: "2026-12-17T10:00:00.000Z", inflowCents: 0, outflowCents: 2000, cleared: false, bankTransactionId: "p1", bankMerchant: "Diner", importedAt: NOW, needsReview: true };
    const changed = notesOf([txn("posted", 24, { pending_transaction_id: "p1", merchant_name: "Diner", original_description: "DINER" })], { rows: [pending], removed: ["p1"] });
    expect(notificationText(changed, [], DEFAULT_PUSH_SETTINGS)!.tap).toEqual({ open: "cash", account: "acc-checking" });
  });

  it("travels as text beside the notification, and is read back trusting nothing", () => {
    expect(notificationTapData({ open: "cash" })).toEqual({ open: "cash" });
    expect(notificationTapData({ open: "cash", account: "acc-checking" })).toEqual({ open: "cash", account: "acc-checking" });
    expect(readNotificationTap({ open: "cash", account: "acc-checking" })).toEqual({ open: "cash", account: "acc-checking" });
    // What Android adds to a tapped notification's data is ignored.
    expect(readNotificationTap({ open: "cash", "google.sent_time": 1766167500000, from: "1234567890", collapse_key: "app.financesos.phone" })).toEqual({ open: "cash" });
    // Not this app's note: no tap of ours (a test message, an older job).
    for (const other of [null, undefined, "cash", 7, {}, { open: "inbox" }, { account: "acc-checking" }]) expect(readNotificationTap(other)).toBeNull();
    // An account that does not look like an id is dropped, never built into a path.
    for (const bad of ["../settings", "a/b", "", " ", "x".repeat(65), 12, null]) expect(readNotificationTap({ open: "cash", account: bad })).toEqual({ open: "cash" });
  });
});

describe("the balance alert", () => {
  it("at the limit counts as low; a limit of zero means only at nothing or below", () => {
    expect(balanceLevel(100_01, 100_00)).toBeNull();
    expect(balanceLevel(100_00, 100_00)).toBe("low");
    expect(balanceLevel(0, 100_00)).toBe("zero");
    expect(balanceLevel(-1, 100_00)).toBe("over");
    expect(balanceLevel(1, 0)).toBeNull();
    expect(balanceLevel(0, 0)).toBe("zero");
  });

  it("is said once per crossing: only a worse state is news, and a recovery makes the next dip news again", () => {
    expect(balanceNews(50_00, 100_00, null)).toEqual({ announce: "low", said: "low" });
    expect(balanceNews(40_00, 100_00, "low")).toEqual({ announce: null, said: "low" });
    expect(balanceNews(0, 100_00, "low")).toEqual({ announce: "zero", said: "zero" });
    expect(balanceNews(-5_00, 100_00, "zero")).toEqual({ announce: "over", said: "over" });
    // Back up to merely low: remembered, not announced.
    expect(balanceNews(20_00, 100_00, "over")).toEqual({ announce: null, said: "low" });
    // Above the limit again: forgotten.
    expect(balanceNews(500_00, 100_00, "low")).toEqual({ announce: null, said: null });
    // What was stored is not trusted either.
    expect(balanceNews(50_00, 100_00, "nonsense" as never)).toEqual({ announce: "low", said: "low" });
  });
});

// ── The import itself in trouble ────────────────────────────────────────────

describe("a connection in trouble (connectionNoticeText)", () => {
  it("says which bank, what is wrong, and where to fix it — the desktop, since the phone only shows connections", () => {
    expect(connectionNoticeText("login", "Example Bank", DEFAULT_PUSH_SETTINGS)).toEqual({
      title: "Finances OS",
      body: "Example Bank wants you to log in again.\nNothing is imported from it until you do. On your PC: Bank → Log in again.",
    });
    expect(connectionNoticeText("login-soon", "Example Bank", DEFAULT_PUSH_SETTINGS)?.body).toBe("Example Bank will want a new login soon.\nOn your PC: Bank → Log in again, before the import stops.");
    expect(connectionNoticeText("stale", "Example Bank", DEFAULT_PUSH_SETTINGS)?.body).toBe(
      "Nothing could be checked at Example Bank for a day.\nThe import is not running. On your PC: look at the Bank page and Settings → Bank.",
    );
  });

  it("is one switch of its own: off hears none of the three, whatever else is on", () => {
    const off = { ...DEFAULT_PUSH_SETTINGS, connection: false };
    for (const trouble of ["login", "login-soon", "stale"] as const) expect(connectionNoticeText(trouble, "Example Bank", off)).toBeNull();
    // …and on is enough, with every other alert off.
    const only = { purchases: false, deposits: false, fees: false, returned: false, transfers: false, balance: false, connection: true, lowBalanceCents: 0 };
    expect(connectionNoticeText("login", "Example Bank", only)).not.toBeNull();
  });

  it("a phone row from before the switch existed hears it (anything missing is on)", () => {
    const older = parsePushSettings('{"purchases":true,"deposits":true,"fees":true,"returned":true,"balance":true,"lowBalanceCents":10000}');
    expect(older.connection).toBe(true);
    expect(connectionNoticeText("stale", "Example Bank", older)).not.toBeNull();
  });

  it("a bank without a name, or with a very long one, still reads as a sentence", () => {
    expect(connectionNoticeText("login", "  ", DEFAULT_PUSH_SETTINGS)?.body).toMatch(/^Your bank wants you to log in again\./);
    const long = connectionNoticeText("login", `Example   Bank ${"of Somewhere ".repeat(10)}`, DEFAULT_PUSH_SETTINGS)!.body;
    expect(long.split("\n")[0].length).toBeLessThanOrEqual(40 + " wants you to log in again.".length);
    expect(long).toMatch(/^Example Bank of Somewhere/);
  });

  it("'a day' is a day: the job refreshes 'last checked' every hour, so a quiet evening is never stale", () => {
    expect(NOTHING_CHECKED_AFTER_MS).toBe(24 * 60 * 60 * 1000);
  });
});
