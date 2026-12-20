/**
 * The balance check (lib/bank-balance.ts): an account's balance in the app
 * held against the one its bank reported with the last import.
 *
 * What must hold:
 *   - an account is "in step" when ANY of the honest pairs is equal to the
 *     cent, so an ordinary day (purchases pending, a bank with its own idea
 *     of "available") never raises a warning;
 *   - a real difference is said with both numbers and the amount, on the
 *     posted pair when the bank gave it;
 *   - nothing is said about an account with no reading, or one that does not
 *     hold money (a card's balance is what is owed).
 *
 * ALL DATA IS MADE UP.
 */
import { describe, expect, it } from "vitest";
import { balanceCheckLabel, balanceDifferenceNote, checkBalance, ledgerBalances, type BalanceRow, type BankBalanceReading } from "./bank-balance";

const AT = "2026-12-19T18:31:00.000Z";
const reading = (values: Partial<BankBalanceReading> = {}): BankBalanceReading => ({ availableCents: null, currentCents: null, balanceAt: AT, subtype: "checking", ...values });

/** A made-up ledger: $1,000.00 to start, a posted purchase of $164.20, a pending one of $23.40. */
const ROWS: BalanceRow[] = [
  { inflowCents: 100000, outflowCents: 0, cleared: true },
  { inflowCents: 0, outflowCents: 16420, cleared: true },
  { inflowCents: 0, outflowCents: 2340, cleared: false },
];
// → posted $835.80, everything $812.40

describe("the app's two balances of an account", () => {
  it("every row, and the rows that are no longer pending", () => {
    expect(ledgerBalances(ROWS)).toEqual({ allCents: 81240, postedCents: 83580 });
    expect(ledgerBalances([])).toEqual({ allCents: 0, postedCents: 0 });
  });

  it("a row without the pending flag counts as posted, like everywhere else in the app", () => {
    expect(ledgerBalances([{ inflowCents: 500 }, { outflowCents: 200, cleared: null }])).toEqual({ allCents: 300, postedCents: 300 });
  });
});

describe("in step with the bank", () => {
  it("posted against posted, and everything against what is available", () => {
    expect(checkBalance(reading({ currentCents: 83580, availableCents: 81240 }), ROWS)).toEqual({ state: "match", bankCents: 83580, at: AT });
  });

  it("one equal pair is enough: banks differ in what 'available' counts", () => {
    // This bank holds back more than the pending purchase (a hold of its own).
    expect(checkBalance(reading({ currentCents: 83580, availableCents: 76240 }), ROWS).state).toBe("match");
    // This one gives "available" only.
    expect(checkBalance(reading({ availableCents: 81240 }), ROWS)).toEqual({ state: "match", bankCents: 81240, at: AT });
    // And this one's "current" already counts what is pending.
    expect(checkBalance(reading({ currentCents: 81240 }), ROWS).state).toBe("match");
  });

  it("says so in one short line", () => {
    expect(balanceCheckLabel(checkBalance(reading({ currentCents: 83580 }), ROWS))).toBe("Balance matches your bank");
    expect(balanceDifferenceNote(checkBalance(reading({ currentCents: 83580 }), ROWS))).toBeNull();
  });
});

describe("not in step", () => {
  it("a purchase the bank has and the app lost: the app has MORE, shown on the posted pair", () => {
    const check = checkBalance(reading({ currentCents: 82330, availableCents: 79990 }), ROWS);
    expect(check).toEqual({ state: "differs", bankCents: 82330, appCents: 83580, differenceCents: 1250, basis: "posted", at: AT });
    expect(balanceCheckLabel(check)).toBe("$12.50 more here than at your bank");
    expect(balanceDifferenceNote(check)!.headline).toBe("Your bank's posted balance is $823.30. Here it is $835.80: $12.50 more.");
  });

  it("a row entered twice here: the app has LESS", () => {
    const check = checkBalance(reading({ currentCents: 85000, availableCents: 82660 }), ROWS);
    expect(check).toMatchObject({ state: "differs", differenceCents: -1420, basis: "posted" });
    expect(balanceCheckLabel(check)).toBe("$14.20 less here than at your bank");
    expect(balanceDifferenceNote(check)!.headline).toMatch(/: \$14\.20 less\.$/);
  });

  it("a bank that gives 'available' only is compared on that, against every row", () => {
    const check = checkBalance(reading({ availableCents: 80000 }), ROWS);
    expect(check).toEqual({ state: "differs", bankCents: 80000, appCents: 81240, differenceCents: 1240, basis: "available", at: AT });
    expect(balanceDifferenceNote(check)!.headline).toBe("Your bank's available balance is $800.00. Here it is $812.40: $12.40 more.");
  });

  it("the note says what the difference may simply be, and where to look", () => {
    const { detail } = balanceDifferenceNote(checkBalance(reading({ currentCents: 1 }), ROWS))!;
    expect(detail).toContain("typed in here that your bank has not shown yet");
    expect(detail).toContain("Not from bank");
  });
});

describe("nothing to compare", () => {
  it("no reading, or a reading with no number: no import has noted a balance yet", () => {
    expect(checkBalance(null, ROWS)).toEqual({ state: "none" });
    expect(checkBalance(undefined, ROWS)).toEqual({ state: "none" });
    expect(checkBalance(reading(), ROWS)).toEqual({ state: "none" });
    expect(balanceCheckLabel({ state: "none" })).toBeNull();
  });

  it("only accounts that hold money: a card's balance is what is owed", () => {
    expect(checkBalance(reading({ subtype: "credit card", currentCents: 83580 }), ROWS)).toEqual({ state: "none" });
    expect(checkBalance(reading({ subtype: "mortgage", currentCents: 1 }), ROWS)).toEqual({ state: "none" });
    // Savings and a bank that names no kind are compared; the kind's case does not matter.
    expect(checkBalance(reading({ subtype: "Savings", currentCents: 83580 }), ROWS).state).toBe("match");
    expect(checkBalance(reading({ subtype: "", currentCents: 83580 }), ROWS).state).toBe("match");
  });
});
