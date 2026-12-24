/**
 * The month as the Overview puts it together (both apps call buildOverview):
 * the line for a split-monthly personal item the month has no room for, a
 * dated personal item in every pay week that holds its day, and the switch of
 * the primary income as an Optimize input. Made-up data.
 */
import { describe, expect, it } from "vitest";
import { buildOverview } from "./overview-build";
import { unplacedPersonalNote } from "./overview-model";
import { computeInputSignatures } from "./optimize-run";

const TODAY = new Date(2026, 9, 1);
const paycheck = { id: "i", name: "Paycheck", isPrimary: true, amount: 500, payDay: 3, paymentCycle: "WEEKLY" };
const overview = (rows: object, month = 10) =>
  buildOverview(
    { settings: {}, incomes: [paycheck], incomeOverrides: [], bills: [], billOverrides: [], personals: [], yearlyCosts: [], splitRows: [], ...rows },
    { year: 2026, month },
    TODAY,
  )!;

describe("a split-monthly item that does not fit", () => {
  // $500 a week with $300 to keep leaves $200 a week, $800 in November.
  const groceries = (amount: number) => ({ personals: [{ id: "g", name: "Groceries", amount, splitAcrossWeeks: true, dueDate: 1 }] });

  it("says how much of it is left out", () => {
    expect(overview(groceries(1000)).unplacedNote).toBe("$200.00 of Groceries does not fit this month.");
  });

  it("says nothing when it fits", () => {
    expect(overview(groceries(800)).unplacedNote).toBeNull();
  });

  it("names several in one sentence", () => {
    const note = unplacedPersonalNote([
      { name: "Groceries", cents: 20000 },
      { name: "Gifts", cents: 1500 },
    ]);
    expect(note).toBe("$200.00 of Groceries and $15.00 of Gifts do not fit this month.");
  });
});

it("a personal item on the 5th shows in both pay weeks of September that hold a 5th", () => {
  const model = overview({ personals: [{ id: "h", name: "Haircut", amount: 60, dueDate: 5 }] }, 8);
  expect(model.weeks.map((w) => w.personal.fixed.length)).toEqual([1, 0, 0, 0, 1]);
  expect(model.weeks.map((w) => w.cash.expensesBreakdown.personal)).toEqual([60, 0, 0, 0, 60]);
});

describe("which income is the primary one", () => {
  const sig = (incomes: any[]) => computeInputSignatures({ bills: [], incomes, personalBills: [], targetSurplusCents: 30000 }).incomes;
  const other = { ...paycheck, id: "o", payDay: 5, isPrimary: false };

  it("is an Optimize input: switching it re-plans", () => {
    expect(sig([paycheck, other])).not.toBe(sig([{ ...paycheck, isPrimary: false }, { ...other, isPrimary: true }]));
  });

  it("with one income the signature is what it always was", () => {
    expect(sig([paycheck])).toBe("i:500:3:WEEKLY:0");
  });
});
