/**
 * The Plan's payment windows for a bill due in the NEXT month's first pay
 * week. This month saves ahead for it, and the vendor may charge it a few
 * days early, still inside this month: the saved money must then not be asked
 * for a second time. Made-up data: a $600 rent due the 4th, November 2026,
 * weekly pay on Wednesdays, $456 of December's rent planned in November.
 */
import { describe, expect, it } from "vitest";
import { buildPlan, describePlanSync } from "./plan-model";

const NOV_30 = new Date(2026, 10, 30, 12);
const split = (weekIndex: number, amountCents: number, occurrenceCoord: number) => ({
  id: `${weekIndex}-${occurrenceCoord}`, billId: "rent", monthKey: "2026-11", weekIndex, amountCents, occurrenceCoord,
});
const out = (id: string, day: string, cents: number) => ({
  id, date: `${day}T18:00:00Z`, categoryItemId: "x", memo: null, inflowCents: 0, outflowCents: cents,
});

const planOf = (transactions: any[], splitRows: any[], november = 60000 + 45600) => {
  const plan = buildPlan(
    {
      groups: [{ id: "g", name: "Home", sortOrder: 0 }],
      items: [{ id: "x", groupId: "g", name: "Rent", sortOrder: 0, sourceType: "BILL", sourceBillId: "rent" }],
      subsections: [],
      bills: [{ id: "rent", name: "Rent", amount: 600, dueDate: 4 }],
      personals: [],
      incomes: [{ id: "i", name: "Paycheck", isPrimary: true, amount: 800, payDay: 3, paymentCycle: "WEEKLY" }],
      incomeOverrides: [], billOverrides: [], noCharges: [], settings: {},
      months: [{ id: "m", categoryItemId: "x", month: "2026-11-01T00:00:00.000Z", assignedCents: november }],
      splitRows,
      transactions: [
        { id: "pay", date: "2026-11-25T18:00:00Z", categoryItemId: null, memo: "Income", inflowCents: 900000, outflowCents: 0 },
        ...transactions,
      ],
    } as any,
    NOV_30,
  );
  const item = plan.groups[0].items[0];
  return { item, sync: describePlanSync(item, plan.periods, NOV_30), perItem: plan.syncTotals.perItem };
};

const SPLITS = [split(0, 60000, 4), split(1, 15200, 34), split(2, 15200, 34), split(3, 15200, 34)];
const NOVEMBER_RENT = out("nov", "2026-11-04", 60000);

describe("December's rent charged on Nov 30", () => {
  it("only what November had not saved yet is missing, not the whole rent", () => {
    const { perItem } = planOf([NOVEMBER_RENT, out("dec", "2026-11-30", 60000)], SPLITS);
    expect(perItem).toEqual([{ itemId: "x", deltaCents: 60000 - 45600 }]);
  });

  it("with the rest already moved in, nothing is asked for", () => {
    const { sync, perItem } = planOf([NOVEMBER_RENT, out("dec", "2026-11-30", 60000)], SPLITS, 120000);
    expect(sync.showOutOfSync).toBe(false);
    expect(perItem).toEqual([]);
  });

  it("not charged yet: the envelope is in sync as before", () => {
    expect(planOf([NOVEMBER_RENT], SPLITS).sync.showOutOfSync).toBe(false);
  });

  it("the row's menu still lists this month's payment only", () => {
    expect(planOf([NOVEMBER_RENT], SPLITS).item.billPayments!.map((p) => p.label)).toEqual(["Nov 4"]);
  });
});
