/**
 * inbox.fixture.ts — a made-up household with bank transactions waiting in
 * the inbox, for the tests of the phone's inbox screens (InboxBlock,
 * AssignScreen, the ledger's marks, the counts).
 *
 * The rows are in the shape the app reads them (through JSON: dates as ISO
 * strings, booleans as booleans). What a row OFFERS is never written here: it
 * is worked out by the shared `describeInboxRow`, as in the app, so a test of
 * a screen also holds the shared rule to what the screen shows.
 *
 * ALL DATA IS MADE UP: Corner Market, Bright Pharmacy, Side Gig Co.
 */
import { describeInboxRow, inboxRows, type InboxEntry, type ItemNamer } from "../../../renderer/lib/bank-inbox";
import { bankRuleValues, type BankRuleRow, type LedgerRow } from "../../../renderer/lib/bank-matching";
import type { InboxContext } from "./inbox";
import type { InboxView } from "./use-inbox";

export const INBOX_ACCOUNTS = [
  { id: "acc-checking", name: "Checking", closed: false, sortOrder: 0, bankAccountId: "bank-checking" },
  { id: "acc-savings", name: "Savings", closed: false, sortOrder: 1, bankAccountId: "bank-savings" },
];

export const INBOX_ITEMS = [
  { id: "item-groceries", name: "Groceries" },
  { id: "item-gas", name: "Gas" },
  { id: "item-health", name: "Health" },
];
export const inboxItemName: ItemNamer = (id) => INBOX_ITEMS.find((item) => item.id === id)?.name ?? null;

export const INBOX_PAYEES = [
  { id: "payee-market", name: "Corner Market" },
  { id: "payee-kiosk", name: "Station Kiosk" },
];

/** What the user taught already: the shop goes to Groceries; the kiosk always asks. */
export const INBOX_RULES: BankRuleRow[] = [
  { id: "rule-market", ...bankRuleValues({ merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: "payee-market", categoryItemId: "item-groceries" }) },
  { id: "rule-kiosk", ...bankRuleValues({ merchantName: "Station Kiosk", direction: "OUT", kind: "ASK", payeeId: "payee-kiosk", categoryItemId: null }) },
] as BankRuleRow[];

/** A row as the import writes one that no rule covers: nothing chosen, the memo the bank's own line, waiting. */
function imported(id: string, accountId: string, merchant: string | null, line: string, cents: number, day: string, rest: Partial<LedgerRow> & Record<string, unknown> = {}): LedgerRow & Record<string, unknown> {
  return {
    id,
    accountId,
    date: `${day}T12:00:00.000Z`,
    payeeId: null,
    categoryItemId: null,
    categoryName: null,
    memo: line,
    inflowCents: cents > 0 ? cents : 0,
    outflowCents: cents < 0 ? -cents : 0,
    isAdjustment: false,
    cleared: true,
    bankTransactionId: `bank-${id}`,
    bankDescription: line,
    bankMerchant: merchant,
    importedAt: "2026-12-18T15:00:00.000Z",
    needsReview: true,
    ...rest,
  };
}

export const INBOX_TRANSACTIONS: (LedgerRow & Record<string, unknown>)[] = [
  // Waiting, newest first as the screens list them (two of a day are told apart by their time).
  imported("w-pharmacy-2", "acc-savings", "Bright Pharmacy", "BRIGHT PHARMACY #114", -815, "2026-12-19", { cleared: false, date: "2026-12-19T15:00:00.000Z" }),
  imported("w-fuel", "acc-checking", "Corner Market Fuel", "CORNER MARKET FUEL2409", -4180, "2026-12-19"),
  imported("w-pharmacy-1", "acc-checking", "Bright Pharmacy", "BRIGHT PHARMACY #114", -1249, "2026-12-18", { date: "2026-12-18T15:00:00.000Z" }),
  imported("w-gig", "acc-checking", "Side Gig Co", "SIDE GIG CO DIRECT DEP", 12000, "2026-12-18"),
  imported("w-kiosk", "acc-checking", "Station Kiosk", "STATION KIOSK 77", -615, "2026-12-17", { payeeId: "payee-kiosk" }),
  imported("w-noname", "acc-checking", null, "CHECK 1042", -8000, "2026-12-16"),
  // The bank dropped this hold after the user had written a memo on it: no bank id any more.
  imported("w-hotel", "acc-checking", "Night Owl Hotel", "NIGHT OWL HOTEL 0417", -9000, "2026-12-15", { bankTransactionId: null, memo: "deposit for the trip", cleared: false }),
  // Not waiting: a rule assigned it (still pending at the bank), and one typed by hand.
  imported("t-market", "acc-checking", "Corner Market", "CORNER MARKET #2409", -710, "2026-12-19", { payeeId: "payee-market", categoryItemId: "item-groceries", needsReview: false, cleared: false }),
  { id: "t-typed", accountId: "acc-checking", date: "2026-12-14T12:00:00.000Z", payeeId: null, categoryItemId: "item-groceries", categoryName: null, memo: "milk", inflowCents: 0, outflowCents: 450, isAdjustment: false, cleared: true },
];

/** What the answers are planned against. */
export const INBOX_CONTEXT: InboxContext = { rules: INBOX_RULES, transactions: INBOX_TRANSACTIONS, payees: INBOX_PAYEES, itemName: inboxItemName };

/** One waiting row, described by the shared rule. */
export function inboxEntry(id: string, rows: readonly LedgerRow[] = INBOX_TRANSACTIONS): InboxEntry {
  return describeInboxRow(rows.find((row) => row.id === id)!, INBOX_RULES, inboxItemName);
}

/** What `useInbox(accountId)` answers for these rows (data/use-inbox.ts), without React. */
export function inboxView(accountId?: string | null, rows: readonly LedgerRow[] = INBOX_TRANSACTIONS, patch: Partial<InboxView> = {}): InboxView {
  return {
    ready: true,
    failed: false,
    entries: inboxRows(rows, accountId).map((row) => describeInboxRow(row, INBOX_RULES, inboxItemName)),
    context: { ...INBOX_CONTEXT, transactions: rows },
    accountName: (id) => INBOX_ACCOUNTS.find((account) => account.id === id)?.name ?? "Account",
    severalAccounts: true,
    ...patch,
  };
}
