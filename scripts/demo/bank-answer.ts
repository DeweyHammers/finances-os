// bank-answer.ts — ONE made-up answer of the bank connector, shared by the two
// scripts that put made-up bank transactions somewhere to look at:
//
//   scripts/demo/bank-rows.ts     the DEMO database, through the demo API
//                                 (the desktop's inbox, badges, rule learning)
//   scripts/phone-fill-mock.ts    the local sync mock, with `--inbox`
//                                 (the phone's inbox, in the browser check)
//
// Both hand it to `planBankSync` (renderer/lib/bank-matching.ts) — the function
// the cloud job runs — and write what it plans, so the rows on screen are
// exactly what the real import writes. This file only holds the story.
//
// EVERYTHING HERE IS FICTIONAL — the bank ("Example Bank"), the merchants,
// the amounts. The repo is public: never put a real merchant, bank, employer
// or amount in this file.
import type { ConnectorTransaction } from "../../renderer/lib/bank-matching";

/** Everything the two scripts create carries one of these marks, so a `--clear` (and the next run) can find it again. */
export const CONNECTION_ID = "demo-bank-rows";
export const BANK_NAME = "Example Bank";
export const BANK_CHECKING = "demo-acct-checking";
export const BANK_SAVINGS = "demo-acct-savings";
export const TXN_PREFIX = "demo-txn-";

/** The made-up bank's two accounts, as the cloud job writes them into `BankSync.accounts`. */
export const BANK_ACCOUNTS = [
  { id: BANK_CHECKING, name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false },
  { id: BANK_SAVINGS, name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false },
];

/** The merchants of the story. Rules for them are these scripts'. */
export const MERCHANTS = ["Corner Market", "Corner Market Fuel", "City Diner", "Acme Payroll", "Bright Pharmacy", "Side Gig Co", "Night Owl Hotel", "Harbor Books"];

/** The bank's line of the one row that ends up WITHOUT a bank id (the dropped hold): how it is found again. */
export const HOTEL_LINE = "NIGHT OWL HOTEL 0417";
/** The connector's id of that hold. */
export const HOTEL_TXN_ID = `${TXN_PREFIX}hotel-1`;
/** What the "user" wrote on the hold before the bank dropped it — an edited row is kept for the user to decide. */
export const HOTEL_MEMO = "deposit for the trip";

/** The local calendar day `daysAgo` days back, "YYYY-MM-DD". */
export function day(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** One transaction in the connector's shape. Positive amount = money OUT of the account. */
function txn(id: string, account: string, amount: number, daysAgo: number, rest: Partial<ConnectorTransaction>): ConnectorTransaction {
  return { transaction_id: TXN_PREFIX + id, account_id: account, amount, date: day(daysAgo), pending: false, ...rest };
}

/**
 * One answer of the connector ("what changed since the cursor").
 *
 * Always in it:
 *   - covered by rules (when the caller has made them): two Corner Market
 *     purchases (one still PENDING) and a City Diner meal;
 *   - a paycheck from Acme Payroll (money IN, filed under income);
 *   - a transfer to Savings: both sides, one answer;
 *   - for the inbox: Bright Pharmacy (no rule), and a FUEL purchase at Corner
 *     Market — the same merchant, a line that says more — which arrives with
 *     the shop's rule as the suggestion.
 *
 * `extras` adds: a second Bright Pharmacy purchase (so learning the rule
 * answers both), a first deposit from "Side Gig Co" (money in, no rule: the
 * answer may be Income), and a hotel hold (pending) for the dropped-row case.
 *
 * `savings` adds one purchase in the SAVINGS account with no rule, so that
 * rows wait in two accounts (the phone's Cash tab then says which account a
 * waiting row is in).
 */
export function madeUpAnswer(options: { extras?: boolean; savings?: boolean } = {}): ConnectorTransaction[] {
  const added: ConnectorTransaction[] = [
    // Covered by rules.
    txn("market-1", BANK_CHECKING, 23.4, 3, { merchant_name: "Corner Market", original_description: "CORNER MARKET #2409" }),
    txn("diner-1", BANK_CHECKING, 18.75, 2, { merchant_name: "City Diner", original_description: "CITY DINER 0031" }),
    txn("market-2", BANK_CHECKING, 7.1, 0, { pending: true, merchant_name: "Corner Market", original_description: "CORNER MARKET #2409" }),
    // The paycheck: money IN (a negative amount), filed under income by the connector.
    txn("pay-1", BANK_CHECKING, -700, 4, { merchant_name: "Acme Payroll", original_description: "ACME PAYROLL DIRECT DEP", personal_finance_category: { primary: "INCOME" } }),
    // A move between the two connected accounts: both sides, one answer.
    txn("xfer-out", BANK_CHECKING, 150, 1, { original_description: "ONLINE TRANSFER TO SAVINGS", personal_finance_category: { primary: "TRANSFER_OUT" } }),
    txn("xfer-in", BANK_SAVINGS, -150, 1, { original_description: "ONLINE TRANSFER FROM CHECKING", personal_finance_category: { primary: "TRANSFER_IN" } }),
    // No rule: the inbox, plain.
    txn("pharmacy-1", BANK_CHECKING, 12.49, 1, { merchant_name: "Bright Pharmacy", original_description: "BRIGHT PHARMACY #114" }),
    // The same merchant as the shop, a line that says more: the inbox, with the shop's rule as the suggestion.
    txn("fuel-1", BANK_CHECKING, 41.8, 0, { merchant_name: "Corner Market", original_description: "CORNER MARKET FUEL2409" }),
  ];
  if (options.extras) {
    added.push(
      txn("pharmacy-2", BANK_CHECKING, 8.15, 0, { pending: true, merchant_name: "Bright Pharmacy", original_description: "BRIGHT PHARMACY #114" }),
      txn("gig-1", BANK_CHECKING, -120, 1, { merchant_name: "Side Gig Co", original_description: "SIDE GIG CO DIRECT DEP", personal_finance_category: { primary: "INCOME" } }),
      txn("hotel-1", BANK_CHECKING, 90, 2, { pending: true, merchant_name: "Night Owl Hotel", original_description: HOTEL_LINE }),
    );
  }
  if (options.savings) {
    added.push(txn("books-1", BANK_SAVINGS, 15.2, 1, { merchant_name: "Harbor Books", original_description: "HARBOR BOOKS 22" }));
  }
  return added;
}
