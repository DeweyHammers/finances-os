/**
 * bank-balance — the balance check: an account's balance in the app held
 * against the bank's own (plans/bank-import.md → the finish, step 6).
 *
 * WHY. The import promises that the ledger mirrors the bank. A purchase the
 * bank reported and the app lost, a row typed twice, an amount edited by
 * mistake — none of those shows anywhere until the two balances are put side
 * by side. This file does that, and says so in one line.
 *
 * WHERE THE BANK'S NUMBER COMES FROM. The cloud job notes it on the account
 * in the connection's account list (`BankSync.accounts`) with every import
 * that brings something new for that account — in the SAME write as the rows,
 * so the number and the rows it goes with arrive together. A bank has two
 * numbers, and so has the app:
 *
 *   the bank's "current"    what has posted           ↔  the app's rows that are no longer pending
 *   the bank's "available"  current, less the pending ↔  every row of the account
 *                           purchases
 *
 * THE RULE. The account is IN STEP when either pair is equal to the cent.
 * (Banks differ in what "available" counts — a pending deposit, a hold — so
 * one equal pair is enough, and the third comparison below covers a bank
 * whose "current" already includes what is pending.) Only when no pair is
 * equal does the app say the balances differ, and by how much, on the posted
 * pair when the bank gave it: that is the firmer number.
 *
 * WHAT IT CANNOT KNOW. The bank's number is as old as the last import that
 * touched the account. A transaction typed in by hand since then, which the
 * bank has not shown yet, makes the app differ until the bank reports it —
 * which is true, and the note says so rather than guessing.
 *
 * Only for accounts that hold money (checking, savings and their kind): a
 * credit card's balance is what is owed, with the sign the other way round.
 *
 * Pure: no React, no fetch, no clock. Shared wording for the Bank page's
 * tiles and the ledger's header.
 */
import { formatMoney } from "./cents";

/** The bank's side, as `parseBankAccounts` reads it from the connection's account list. */
export interface BankBalanceReading {
  availableCents: number | null;
  currentCents: number | null;
  balanceAt: string | null;
  /** "checking", "savings" …, or "". */
  subtype: string;
}

/** A ledger row, as far as a balance needs it. */
export interface BalanceRow {
  inflowCents?: number | null;
  outflowCents?: number | null;
  /** false = still pending at the bank. Missing counts as posted, like everywhere else. */
  cleared?: boolean | null;
}

export type BalanceCheck =
  /** Nothing to compare: no import has noted a balance yet, or it is not an account that holds money. */
  | { state: "none" }
  /** In step with the bank. `bankCents` is the number that matched. */
  | { state: "match"; bankCents: number; at: string | null }
  /**
   * Not in step. `bankCents` / `appCents` are the pair that is shown,
   * `differenceCents` = app − bank (positive: the app has more).
   */
  | { state: "differs"; bankCents: number; appCents: number; differenceCents: number; basis: "posted" | "available"; at: string | null };

/**
 * Kinds of account whose balance is money the user HAS. The connector's
 * subtypes of a deposit account; "" (a bank that names no kind) counts too,
 * since the two accounts a user connects first are these.
 */
const HOLDS_MONEY = new Set(["", "checking", "savings", "money market", "cd", "hsa", "cash management", "prepaid", "paypal", "ebt"]);

/** The app's two balances of an account: every row, and the rows that are no longer pending. */
export function ledgerBalances(rows: readonly BalanceRow[]): { allCents: number; postedCents: number } {
  let allCents = 0;
  let postedCents = 0;
  for (const row of rows) {
    const cents = Number(row.inflowCents ?? 0) - Number(row.outflowCents ?? 0);
    if (!Number.isFinite(cents)) continue;
    allCents += cents;
    if (row.cleared !== false) postedCents += cents;
  }
  return { allCents, postedCents };
}

/** Hold an account's rows against the bank's reading of it. See the file comment for the rule. */
export function checkBalance(reading: BankBalanceReading | null | undefined, rows: readonly BalanceRow[]): BalanceCheck {
  if (!reading || !HOLDS_MONEY.has(reading.subtype.toLowerCase())) return { state: "none" };
  const { availableCents, currentCents, balanceAt: at } = reading;
  if (availableCents === null && currentCents === null) return { state: "none" };
  const { allCents, postedCents } = ledgerBalances(rows);

  // In step: posted against posted, everything against what is available, or
  // everything against a "current" that already counts the pending ones.
  if (currentCents !== null && postedCents === currentCents) return { state: "match", bankCents: currentCents, at };
  if (availableCents !== null && allCents === availableCents) return { state: "match", bankCents: availableCents, at };
  if (currentCents !== null && allCents === currentCents) return { state: "match", bankCents: currentCents, at };

  // Not in step: shown on the posted pair when the bank gave it.
  if (currentCents !== null) return { state: "differs", bankCents: currentCents, appCents: postedCents, differenceCents: postedCents - currentCents, basis: "posted", at };
  return { state: "differs", bankCents: availableCents!, appCents: allCents, differenceCents: allCents - availableCents!, basis: "available", at };
}

/** "$12.50 more here than at your bank" — the short form, for a tile. Null when there is nothing to say. */
export function balanceCheckLabel(check: BalanceCheck): string | null {
  if (check.state === "match") return "Balance matches your bank";
  if (check.state === "differs") return `${formatMoney(Math.abs(check.differenceCents))} ${check.differenceCents > 0 ? "more" : "less"} here than at your bank`;
  return null;
}

/**
 * The long form, for the ledger's header, only when the balances differ:
 * both numbers, the difference, and what the difference may simply be.
 */
export function balanceDifferenceNote(check: BalanceCheck): { headline: string; detail: string } | null {
  if (check.state !== "differs") return null;
  const which = check.basis === "posted" ? "posted balance" : "available balance";
  return {
    headline: `Your bank's ${which} is ${formatMoney(check.bankCents)}. Here it is ${formatMoney(check.appCents)}: ${formatMoney(Math.abs(check.differenceCents))} ${check.differenceCents > 0 ? "more" : "less"}.`,
    detail:
      "The bank's number is from the last import that brought something for this account. A transaction typed in here that your bank has not shown yet counts as a difference until it does. " +
      "Otherwise look for a transaction that is missing, entered twice, or has another amount than at your bank: the “Not from bank” filter lists the ones the import never matched.",
  };
}
