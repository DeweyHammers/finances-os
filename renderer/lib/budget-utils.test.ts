import { describe, it, expect } from "vitest";
import {
  monthKey,
  prevMonth,
  monthStart,
  isInMonth,
  computeActivity,
  computeAvailable,
  computeReadyToAssign,
  computeAccountBalance,
  resolveAutoAssignAmount,
  resolveAutoAssignAmountForPeriod,
  computeExpectedAssignedThroughPeriod,
  moveMoney,
  buildBalanceAdjustment,
  evaluatePlanSync,
  creditBillOccurrenceCents,
  getBillPaymentWindow,
  BILL_EARLY_PAYMENT_DAYS,
  hasPaycheckForPeriod,
} from "./budget-utils";
import { computeAvailableByItemId } from "./category-picker";
import { getPayPeriodsForMonth, getBillAllocationsForBill } from "./pay-period-utils";

describe("monthKey", () => {
  it("returns YYYY-MM in UTC", () => {
    expect(monthKey("2026-05-15T00:00:00Z")).toBe("2026-05");
    expect(monthKey("2026-01-01T00:00:00Z")).toBe("2026-01");
    expect(monthKey("2026-12-31T23:59:59Z")).toBe("2026-12");
  });

  it("uses UTC, not local time", () => {
    // Even on a timezone where local time would shift the day, UTC stays put
    expect(monthKey(new Date(Date.UTC(2026, 4, 1)))).toBe("2026-05");
  });
});

describe("prevMonth", () => {
  it("steps back one month, snapping to the 1st", () => {
    const d = prevMonth(new Date(Date.UTC(2026, 4, 15)));
    expect(d.toISOString()).toBe("2026-04-01T00:00:00.000Z");
  });

  it("crosses year boundary", () => {
    const d = prevMonth(new Date(Date.UTC(2026, 0, 1)));
    expect(d.toISOString()).toBe("2025-12-01T00:00:00.000Z");
  });
});

describe("monthStart", () => {
  it("snaps any date to first of its month UTC", () => {
    expect(monthStart("2026-05-15T18:00:00Z").toISOString()).toBe(
      "2026-05-01T00:00:00.000Z",
    );
  });
});

describe("isInMonth", () => {
  it("true when same year-month", () => {
    expect(isInMonth("2026-05-15", "2026-05-01")).toBe(true);
  });

  it("false when different month", () => {
    expect(isInMonth("2026-04-30", "2026-05-01")).toBe(false);
  });
});

describe("computeActivity", () => {
  it("sums outflow minus inflow for matching item in matching month", () => {
    const txns = [
      {
        date: "2026-05-10",
        categoryItemId: "a",
        inflowCents: 0,
        outflowCents: 1000,
      },
      {
        date: "2026-05-20",
        categoryItemId: "a",
        inflowCents: 0,
        outflowCents: 500,
      },
    ];
    expect(computeActivity(txns, "a", "2026-05-01")).toBe(1500);
  });

  it("subtracts inflows (refunds) from outflows", () => {
    const txns = [
      {
        date: "2026-05-10",
        categoryItemId: "a",
        inflowCents: 0,
        outflowCents: 1000,
      },
      {
        date: "2026-05-15",
        categoryItemId: "a",
        inflowCents: 200,
        outflowCents: 0,
      },
    ];
    expect(computeActivity(txns, "a", "2026-05-01")).toBe(800);
  });

  it("ignores transactions in other months", () => {
    const txns = [
      {
        date: "2026-04-30",
        categoryItemId: "a",
        inflowCents: 0,
        outflowCents: 1000,
      },
      {
        date: "2026-06-01",
        categoryItemId: "a",
        inflowCents: 0,
        outflowCents: 1000,
      },
    ];
    expect(computeActivity(txns, "a", "2026-05-01")).toBe(0);
  });

  it("ignores transactions for other items", () => {
    const txns = [
      {
        date: "2026-05-10",
        categoryItemId: "b",
        inflowCents: 0,
        outflowCents: 1000,
      },
    ];
    expect(computeActivity(txns, "a", "2026-05-01")).toBe(0);
  });

  it("returns 0 for empty input", () => {
    expect(computeActivity([], "a", "2026-05-01")).toBe(0);
  });
});

describe("computeAvailable", () => {
  it("rolls forward positive prior", () => {
    expect(
      computeAvailable({
        priorAvailable: 500,
        assignedCents: 1000,
        activityCents: 300,
      }),
    ).toBe(1200);
  });

  it("zeroes out negative prior (cash overspending absorbed by RTA)", () => {
    expect(
      computeAvailable({
        priorAvailable: -500,
        assignedCents: 1000,
        activityCents: 300,
      }),
    ).toBe(700);
  });

  it("can go negative when activity exceeds assigned + carry", () => {
    expect(
      computeAvailable({
        priorAvailable: 0,
        assignedCents: 100,
        activityCents: 500,
      }),
    ).toBe(-400);
  });
});

describe("computeReadyToAssign", () => {
  it("uncategorized inflows minus assignments", () => {
    const txns = [
      {
        date: "2026-05-01",
        categoryItemId: null,
        inflowCents: 500000,
        outflowCents: 0,
      },
    ];
    const assignments = [
      { categoryItemId: "a", month: "2026-05-01", assignedCents: 100000 },
      { categoryItemId: "b", month: "2026-05-01", assignedCents: 50000 },
    ];
    expect(computeReadyToAssign({ transactions: txns, assignments, month: "2026-05-01" })).toBe(
      350000,
    );
  });

  it("subtracts uncategorized outflows (negative balance adjustments)", () => {
    const txns = [
      {
        date: "2026-05-01",
        categoryItemId: null,
        inflowCents: 100000,
        outflowCents: 0,
      },
      {
        date: "2026-05-02",
        categoryItemId: null,
        inflowCents: 0,
        outflowCents: 30000,
      },
    ];
    expect(
      computeReadyToAssign({ transactions: txns, assignments: [], month: "2026-05-01" }),
    ).toBe(70000);
  });

  it("ignores categorized transactions", () => {
    const txns = [
      {
        date: "2026-05-01",
        categoryItemId: null,
        inflowCents: 100000,
        outflowCents: 0,
      },
      {
        date: "2026-05-02",
        categoryItemId: "x",
        inflowCents: 0,
        outflowCents: 30000,
      },
    ];
    expect(
      computeReadyToAssign({ transactions: txns, assignments: [], month: "2026-05-01" }),
    ).toBe(100000);
  });

  it("returns 0 for nothing", () => {
    expect(
      computeReadyToAssign({ transactions: [], assignments: [], month: "2026-05-01" }),
    ).toBe(0);
  });
});

describe("Ready to Assign takes back what past months overspent", () => {
  const paid = { date: "2026-10-02", categoryItemId: null, inflowCents: 100000, outflowCents: 0 };
  const spent = (date: string, cents: number, item = "fun") => ({ date, categoryItemId: item, inflowCents: 0, outflowCents: cents });
  const assigned = (month: string, cents: number, item = "fun") => ({ categoryItemId: item, month: `${month}-01T00:00:00.000Z`, assignedCents: cents });
  const rta = (transactions: any[], assignments: any[], month: string) => computeReadyToAssign({ transactions, assignments, month: `${month}-01T00:00:00.000Z` });

  it("$1,000 in, $100 to Fun, $120 spent: $900 this month, $880 (the money in the bank) from the next one on", () => {
    const txns = [paid, spent("2026-10-20", 12000)];
    const rows = [assigned("2026-10", 10000)];
    // In its own month the envelope itself still shows the -$20.
    expect(rta(txns, rows, "2026-10")).toBe(90000);
    expect(rta(txns, rows, "2026-11")).toBe(88000);
    expect(rta(txns, rows, "2027-03")).toBe(88000);
  });

  it("an envelope that still had money from before is not overspent", () => {
    const txns = [paid, spent("2026-11-20", 12000)];
    expect(rta(txns, [assigned("2026-10", 10000), assigned("2026-11", 5000)], "2026-12")).toBe(85000);
  });

  it("spending in an envelope that was never given money counts whole", () => {
    expect(rta([paid, spent("2026-10-20", 3000)], [], "2026-11")).toBe(97000);
    // ... also when its first row comes months later.
    expect(rta([paid, spent("2026-10-20", 3000)], [assigned("2026-12", 4000)], "2026-12")).toBe(93000);
  });

  it("Ready to Assign and every Available together are the money in the accounts, whatever happened", () => {
    // A small random history (fixed seed): four envelopes over eight months.
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 60; run++) {
      const txns: any[] = [paid];
      const rows: any[] = [];
      for (let m = 3; m <= 10; m++) {
        const month = `2026-${String(m).padStart(2, "0")}`;
        for (const item of ["a", "b", "c", "d"]) {
          if (rnd(3) > 0) rows.push(assigned(month, rnd(20000), item));
          if (rnd(3) > 0) txns.push(spent(`${month}-1${rnd(9)}`, rnd(25000), item));
          if (rnd(9) === 0) txns.push({ date: `${month}-20`, categoryItemId: item, inflowCents: rnd(9000), outflowCents: 0 });
        }
      }
      const now = new Date(Date.UTC(2026, 9, 1));
      const available = Array.from(computeAvailableByItemId([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], rows, txns, now).values()).reduce((x, y) => x + y, 0);
      expect(rta(txns, rows, "2026-10") + available).toBe(computeAccountBalance(txns));
    }
  });
});

describe("computeAccountBalance", () => {
  it("sums inflow minus outflow", () => {
    expect(
      computeAccountBalance([
        { inflowCents: 50000, outflowCents: 0 },
        { inflowCents: 0, outflowCents: 1500 },
        { inflowCents: 0, outflowCents: 2500 },
      ]),
    ).toBe(46000);
  });

  it("returns 0 for no transactions", () => {
    expect(computeAccountBalance([])).toBe(0);
  });
});

describe("resolveAutoAssignAmount", () => {
  const bills = [
    { id: "b1", amount: 24.99, withdrawalCycle: "Q4" },
    { id: "b2", amount: 118.4, withdrawalCycle: "Q1" },
  ];
  const personals = [
    { name: "Gas", amount: 50, withdrawalCycle: "Q1" },
    { name: "Gas", amount: 50, withdrawalCycle: "Q2" },
    { name: "Gas", amount: 50, withdrawalCycle: "Q3" },
    { name: "Gas", amount: 50, withdrawalCycle: "Q4" },
  ];

  it("BILL: matching cycle returns amount in cents", () => {
    const item = {
      id: "i1",
      sourceType: "BILL" as const,
      sourceBillId: "b1",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q4", bills, personals }),
    ).toBe(2499);
  });

  it("BILL: non-matching cycle returns 0", () => {
    const item = {
      id: "i1",
      sourceType: "BILL" as const,
      sourceBillId: "b1",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q1", bills, personals }),
    ).toBe(0);
  });

  it("BILL: missing bill returns 0", () => {
    const item = {
      id: "i1",
      sourceType: "BILL" as const,
      sourceBillId: "missing",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q1", bills, personals }),
    ).toBe(0);
  });

  it("PERSONAL_NAME: returns matching cycle amount", () => {
    const item = {
      id: "i1",
      sourceType: "PERSONAL_NAME" as const,
      sourcePersonalName: "Gas",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q3", bills, personals }),
    ).toBe(5000);
  });

  it("PERSONAL_NAME: returns 0 if no match for cycle", () => {
    const item = {
      id: "i1",
      sourceType: "PERSONAL_NAME" as const,
      sourcePersonalName: "Groceries",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q1", bills, personals }),
    ).toBe(0);
  });

  it("CUSTOM: matching cycle returns customAmount", () => {
    const item = {
      id: "i1",
      sourceType: "CUSTOM" as const,
      customAmountCents: 12000,
      customCycle: "Q2",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q2", bills, personals }),
    ).toBe(12000);
  });

  it("CUSTOM: customCycle null assigns regardless of cycle", () => {
    const item = {
      id: "i1",
      sourceType: "CUSTOM" as const,
      customAmountCents: 12000,
      customCycle: null,
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q1", bills, personals }),
    ).toBe(12000);
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q4", bills, personals }),
    ).toBe(12000);
  });

  it("CUSTOM: non-matching cycle returns 0", () => {
    const item = {
      id: "i1",
      sourceType: "CUSTOM" as const,
      customAmountCents: 12000,
      customCycle: "Q2",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q3", bills, personals }),
    ).toBe(0);
  });

  it("CUSTOM: null customAmountCents returns 0", () => {
    const item = {
      id: "i1",
      sourceType: "CUSTOM" as const,
      customAmountCents: null,
      customCycle: "Q1",
    };
    expect(
      resolveAutoAssignAmount({ item, cycle: "Q1", bills, personals }),
    ).toBe(0);
  });
});

describe("resolveAutoAssignAmountForPeriod", () => {
  // August 2026: Wednesdays land on 5, 12, 19, 26 → 4 pay weeks
  // P1 = Aug 5-11, P2 = Aug 12-18, P3 = Aug 19-25, P4 = Aug 26 – (Sep 1 = coord 32)
  const periods = getPayPeriodsForMonth(2026, 7, 3, new Date(2026, 7, 5), false);

  it("BILL: uses split allocation to attribute a late-due bill to an earlier period", () => {
    // Bill H due on the 17th naturally lands in P2; auto-balance wrote a
    // single-row split placing it at Pay Week 1 (weekIndex 0). Auto-assign
    // for P1 should now see it.
    const bill = { id: "billH", amount: 10.49, dueDate: 17 };
    const item = {
      id: "i-billH",
      sourceType: "BILL" as const,
      sourceBillId: "billH",
    };
    const splits = [
      { billId: "billH", monthKey: "2026-08", weekIndex: 0, amountCents: 1049 },
    ];

    expect(
      resolveAutoAssignAmountForPeriod({
        item,
        periodKey: "P1",
        periods,
        bills: [bill],
        personals: [],
        splits,
        monthKey: "2026-08",
      }),
    ).toBe(1049);

    // And P2 (the natural period) no longer claims it.
    expect(
      resolveAutoAssignAmountForPeriod({
        item,
        periodKey: "P2",
        periods,
        bills: [bill],
        personals: [],
        splits,
        monthKey: "2026-08",
      }),
    ).toBe(0);
  });

  it("BILL: split across two weeks returns cumulative cents through the target period", () => {
    // Auto-assign is a cumulative top-up so prior weeks' funding stays in
    // place — hitting Auto for P2 targets the sum of P1+P2 slices, and P3
    // targets the full split total.
    const bill = { id: "billB", amount: 200, dueDate: 15 };
    const item = {
      id: "i-billB",
      sourceType: "BILL" as const,
      sourceBillId: "billB",
    };
    const splits = [
      { billId: "billB", monthKey: "2026-08", weekIndex: 0, amountCents: 8000 },
      { billId: "billB", monthKey: "2026-08", weekIndex: 1, amountCents: 12000 },
    ];
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P1", periods,
        bills: [bill], personals: [], splits, monthKey: "2026-08",
      }),
    ).toBe(8000);
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P2", periods,
        bills: [bill], personals: [], splits, monthKey: "2026-08",
      }),
    ).toBe(20000);
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P3", periods,
        bills: [bill], personals: [], splits, monthKey: "2026-08",
      }),
    ).toBe(20000);
  });

  it("BILL: falls back to natural due-date attribution when no split matches", () => {
    const bill = { id: "billE", amount: 96, dueDate: 5 };
    const item = {
      id: "i-billE",
      sourceType: "BILL" as const,
      sourceBillId: "billE",
    };
    expect(
      resolveAutoAssignAmountForPeriod({
        item,
        periodKey: "P1",
        periods,
        bills: [bill],
        personals: [],
        splits: [],
        monthKey: "2026-08",
      }),
    ).toBe(9600);
  });

  it("PERSONAL_NAME split: uses pre-computed split allocation for this period", () => {
    // Saving is a split personal ($100/mo). The Overview computes the P1
    // slice to be $12.15 given the current room; auto-assign should return
    // that cumulative-through-P1 amount, not the full monthly total.
    const item = {
      id: "i-saving",
      sourceType: "PERSONAL_NAME" as const,
      sourcePersonalName: "Saving",
    };
    const personals = [
      {
        name: "Saving",
        amount: 100,
        dueDate: 1,
        splitAcrossWeeks: true,
        repeatWeekly: false,
      },
    ];
    expect(
      resolveAutoAssignAmountForPeriod({
        item,
        periodKey: "P1",
        periods,
        bills: [],
        personals,
        splitAllocationsByPersonalName: { Saving: 1215 },
      }),
    ).toBe(1215);
  });

  it("PERSONAL_NAME split: returns 0 when no allocation is registered", () => {
    const item = {
      id: "i-saving",
      sourceType: "PERSONAL_NAME" as const,
      sourcePersonalName: "Saving",
    };
    const personals = [
      {
        name: "Saving",
        amount: 100,
        dueDate: 1,
        splitAcrossWeeks: true,
        repeatWeekly: false,
      },
    ];
    expect(
      resolveAutoAssignAmountForPeriod({
        item,
        periodKey: "P1",
        periods,
        bills: [],
        personals,
      }),
    ).toBe(0);
  });

  it("PERSONAL_NAME weekOfMonth: attributes to Pk regardless of dueDate", () => {
    const item = {
      id: "i-gas",
      sourceType: "PERSONAL_NAME" as const,
      sourcePersonalName: "Gas",
    };
    const personals = [
      {
        name: "Gas",
        amount: 50,
        dueDate: 1,
        weekOfMonth: 3,
        repeatWeekly: false,
      },
    ];
    expect(
      resolveAutoAssignAmountForPeriod({
        item,
        periodKey: "P3",
        periods,
        bills: [],
        personals,
      }),
    ).toBe(5000);
    expect(
      resolveAutoAssignAmountForPeriod({
        item,
        periodKey: "P1",
        periods,
        bills: [],
        personals,
      }),
    ).toBe(0);
  });

  it("PERSONAL_NAME repeatWeekly still returns amount each period", () => {
    const item = {
      id: "i-spend",
      sourceType: "PERSONAL_NAME" as const,
      sourcePersonalName: "Spending",
    };
    const personals = [
      {
        name: "Spending",
        amount: 20,
        dueDate: 1,
        repeatWeekly: true,
      },
    ];
    for (const key of ["P1", "P2", "P3", "P4"]) {
      expect(
        resolveAutoAssignAmountForPeriod({
          item,
          periodKey: key,
          periods,
          bills: [],
          personals,
        }),
      ).toBe(2000);
    }
  });
});

describe("resolveAutoAssignAmountForPeriod — multi-occurrence bills (Plan ↔ Overview alignment)", () => {
  // September 2026: Wednesdays land on 2, 9, 16, 23, 30 → 5 pay weeks.
  // A monthly bill due the 5th fires TWICE in this view:
  //   - Sep 5 (coord=5)  → P1 (weekIndex 0)
  //   - Oct 5 (coord=35) → P5 (weekIndex 4, forward-extended)
  // The Overview optimizer writes BillSplit rows tagged with occurrenceCoord
  // so each firing is funded independently. Auto-assign is a CUMULATIVE
  // top-up (envelope must hold $X by end of period P), so expected totals
  // include every occurrence whose home period ≤ target.
  //
  // Regression guard: if BudgetPage.tsx ever strips occurrenceCoord from
  // its splits mapping again (or `getBillAllocationsForBill` stops
  // grouping by coord), the totals below will overshoot — because the
  // legacy-fallback path double-attributes the secondary occurrence (once
  // via natural attribution, once via the primary's legacy bucket).
  const periods = getPayPeriodsForMonth(2026, 8, 3);
  const monthKey = "2026-09";
  const bill = { id: "billC", amount: 96, dueDate: 5 };
  const item = {
    id: "i-billC",
    sourceType: "BILL" as const,
    sourceBillId: "billC",
  };

  it("REGRESSION: coord-tagged single-slice occurrences cumulate correctly", () => {
    // Both occurrences fully funded in their natural home week. The Sep 5
    // slice sits in P1 with coord=5; the Oct 5 slice sits in P5 with coord=35.
    const splits = [
      { billId: "billC", monthKey, weekIndex: 0, amountCents: 9600, occurrenceCoord: 5 },
      { billId: "billC", monthKey, weekIndex: 4, amountCents: 9600, occurrenceCoord: 35 },
    ];

    // Sep 5 needs to be funded by end of P1 → $96.
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P1", periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(9600);

    // Between P2 and P4, Sep 5 is fully funded but Oct 5 hasn't landed yet.
    // Cumulative envelope stays at $96 (NOT $192 — the bug would inflate
    // this by double-counting the secondary via legacy fallback).
    for (const key of ["P2", "P3", "P4"]) {
      expect(
        resolveAutoAssignAmountForPeriod({
          item, periodKey: key, periods,
          bills: [bill], personals: [], splits, monthKey,
        }),
      ).toBe(9600);
    }

    // By end of P5 both occurrences must be funded → $192.
    // With the pre-fix bug this returned $288 (Sep 5's $96 natural +
    // primary's stripped-coord split misattribution).
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P5", periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(19200);
  });

  it("REGRESSION: intra-occurrence splits stay isolated from other occurrences", () => {
    // Sep 5 occurrence split across P1+P2 ($50 + $51); Oct 5 lump in P5.
    const splits = [
      { billId: "billC", monthKey, weekIndex: 0, amountCents: 4800,  occurrenceCoord: 5 },
      { billId: "billC", monthKey, weekIndex: 1, amountCents: 4800,  occurrenceCoord: 5 },
      { billId: "billC", monthKey, weekIndex: 4, amountCents: 9600, occurrenceCoord: 35 },
    ];

    // P1: first Sep 5 slice → $48.
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P1", periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(4800);
    // P2: Sep 5 slices 1+2 = $96. Bug would return $144 (adding Oct 5 too
    // via legacy fallback stripping the coord tag).
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P2", periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(9600);
    // P5: Sep fully funded + Oct 5 slice = $192. Bug would return $288.
    expect(
      resolveAutoAssignAmountForPeriod({
        item, periodKey: "P5", periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(19200);
  });
});

describe("computeExpectedAssignedThroughPeriod", () => {
  // August 2026 pay-week grid — same setup as the resolveAuto tests above.
  // P1 = Aug 5-11, P2 = Aug 12-18, P3 = Aug 19-25, P4 = Aug 26 – Sep 1
  const periods = getPayPeriodsForMonth(2026, 7, 3, new Date(2026, 7, 5), false);
  const monthKey = "2026-08";

  it("returns 0 when no pay week has started (idx < 0)", () => {
    expect(
      computeExpectedAssignedThroughPeriod({
        item: { id: "x", sourceType: "BILL", sourceBillId: "b" },
        throughPeriodIdx: -1,
        periods,
        bills: [{ id: "b", amount: 100, dueDate: 5 }],
        personals: [],
        splits: [],
        monthKey,
      }),
    ).toBe(0);
  });

  it("BILL with splits: reflects cumulative slices through the current pay week", () => {
    // Bill split $80 in P1, $120 in P2. By end of P2 the envelope should
    // hold $200 total; by end of P1 only $80.
    const bill = { id: "billB", amount: 200, dueDate: 15 };
    const item = {
      id: "i-billB",
      sourceType: "BILL" as const,
      sourceBillId: "billB",
    };
    const splits = [
      { billId: "billB", monthKey, weekIndex: 0, amountCents: 8000 },
      { billId: "billB", monthKey, weekIndex: 1, amountCents: 12000 },
    ];
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 0, periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(8000);
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 1, periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(20000);
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 3, periods,
        bills: [bill], personals: [], splits, monthKey,
      }),
    ).toBe(20000);
  });

  it("BILL without splits: latches full amount once natural period passes", () => {
    // Bill E due=5 → natural attribution is P1. Before P1 the envelope
    // has no expectation; from P1 onward it should hold the full amount.
    const bill = { id: "billE", amount: 96, dueDate: 5 };
    const item = {
      id: "i-billE",
      sourceType: "BILL" as const,
      sourceBillId: "billE",
    };
    // In this test we intentionally leave splits undefined so the resolver
    // falls back to due-date attribution (mirrors an un-optimized bill).
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 0, periods,
        bills: [bill], personals: [], monthKey,
      }),
    ).toBe(9600);
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 2, periods,
        bills: [bill], personals: [], monthKey,
      }),
    ).toBe(9600);
  });

  it("PERSONAL repeatWeekly: sums flat allowance across elapsed pay weeks", () => {
    // Gas $50/wk expected: after P1 → $50, after P3 → $150, after P4 → $200.
    const item = {
      id: "i-gas",
      sourceType: "PERSONAL_NAME" as const,
      sourcePersonalName: "Gas",
    };
    const personals = [
      { name: "Gas", amount: 50, repeatWeekly: true, splitAcrossWeeks: false },
    ];
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 0, periods,
        bills: [], personals, monthKey,
      }),
    ).toBe(5000);
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 2, periods,
        bills: [], personals, monthKey,
      }),
    ).toBe(15000);
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 3, periods,
        bills: [], personals, monthKey,
      }),
    ).toBe(20000);
  });

  it("CUSTOM with null cycle: stays flat regardless of pay week", () => {
    // A custom envelope with null cycle repeats monthly (not weekly); the
    // resolver returns the same amount every period so MAX combine keeps
    // the expectation at the single monthly value, never multiplied.
    const item = {
      id: "i-custom",
      sourceType: "CUSTOM" as const,
      customAmountCents: 7500,
      customCycle: null,
    };
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 0, periods,
        bills: [], personals: [], monthKey,
      }),
    ).toBe(7500);
    expect(
      computeExpectedAssignedThroughPeriod({
        item, throughPeriodIdx: 3, periods,
        bills: [], personals: [], monthKey,
      }),
    ).toBe(7500);
  });
});

describe("moveMoney", () => {
  it("returns symmetrical deltas", () => {
    const r = moveMoney({
      sourceItemId: "a",
      destItemId: "b",
      amountCents: 5000,
    });
    expect(r.sourceDelta).toBe(-5000);
    expect(r.destDelta).toBe(5000);
  });

  it("throws when source equals dest", () => {
    expect(() =>
      moveMoney({ sourceItemId: "a", destItemId: "a", amountCents: 100 }),
    ).toThrow();
  });

  it("throws on non-positive amount", () => {
    expect(() =>
      moveMoney({ sourceItemId: "a", destItemId: "b", amountCents: 0 }),
    ).toThrow();
    expect(() =>
      moveMoney({ sourceItemId: "a", destItemId: "b", amountCents: -1 }),
    ).toThrow();
    expect(() =>
      moveMoney({ sourceItemId: "a", destItemId: "b", amountCents: NaN }),
    ).toThrow();
  });
});

describe("buildBalanceAdjustment", () => {
  it("creates inflow when new > current", () => {
    const r = buildBalanceAdjustment({
      accountId: "acc",
      currentBalanceCents: 100000,
      newBalanceCents: 150000,
    });
    expect(r).toEqual({
      accountId: "acc",
      payeeId: null,
      isAdjustment: true,
      inflowCents: 50000,
      outflowCents: 0,
      categoryItemId: null,
      cleared: true,
    });
  });

  it("creates outflow when new < current", () => {
    const r = buildBalanceAdjustment({
      accountId: "acc",
      currentBalanceCents: 100000,
      newBalanceCents: 70000,
    });
    expect(r?.inflowCents).toBe(0);
    expect(r?.outflowCents).toBe(30000);
  });

  it("returns null when balances are equal", () => {
    expect(
      buildBalanceAdjustment({
        accountId: "acc",
        currentBalanceCents: 100,
        newBalanceCents: 100,
      }),
    ).toBeNull();
  });
});

describe("hasPaycheckForPeriod", () => {
  const income = (date: string, extra: Record<string, unknown> = {}) => ({
    date: `${date}T12:00:00.000Z`,
    memo: "Income",
    inflowCents: 70000,
    categoryItemId: null,
    ...extra,
  });

  it("detects an Income-memo inflow on payday", () => {
    expect(
      hasPaycheckForPeriod({
        transactions: [income("2026-09-30")],
        periodStartISO: "2026-09-30",
        todayISO: "2026-09-30",
      }),
    ).toBe(true);
  });

  it("returns false before the paycheck is entered (only last week's)", () => {
    expect(
      hasPaycheckForPeriod({
        transactions: [income("2026-09-23")],
        periodStartISO: "2026-09-30",
        todayISO: "2026-09-30",
      }),
    ).toBe(false);
  });

  it("counts an early deposit up to PAYCHECK_EARLY_DAYS before the week starts", () => {
    // Real case: Sep 8 deposit for the Sep 9 pay week.
    expect(
      hasPaycheckForPeriod({
        transactions: [income("2026-09-08")],
        periodStartISO: "2026-09-09",
        todayISO: "2026-09-09",
      }),
    ).toBe(true);
  });

  it("ignores transfers, adjustments, and categorized inflows", () => {
    expect(
      hasPaycheckForPeriod({
        transactions: [
          income("2026-09-30", { memo: "Transfer from Savings" }),
          income("2026-09-30", { memo: "Manual Balance Adjustment" }),
          income("2026-09-30", { memo: null }),
          income("2026-09-30", { categoryItemId: "item-1" }),
          income("2026-09-30", { inflowCents: 0, outflowCents: 500 }),
        ],
        periodStartISO: "2026-09-30",
        todayISO: "2026-09-30",
      }),
    ).toBe(false);
  });

  it("matches the memo case- and whitespace-insensitively", () => {
    expect(
      hasPaycheckForPeriod({
        transactions: [income("2026-09-30", { memo: "  income " })],
        periodStartISO: "2026-09-30",
        todayISO: "2026-09-30",
      }),
    ).toBe(true);
  });
});

describe("evaluatePlanSync", () => {
  // A single-week bill whose whole $50 slice lives in the current pay week
  // (previous target $0) — the payday-morning noise case.
  const singleWeekBill = {
    sourceType: "BILL",
    expectedFullCents: 5000,
    expectedPreviousFullCents: 0,
    graceActivityCents: 0,
    availableCents: 0,
    activityCents: 0,
  };

  it("payday pending: current-week-only shortfall shows no badge and no Sync work", () => {
    const r = evaluatePlanSync({ ...singleWeekBill, paydayPending: true });
    expect(r.isUnderfunded).toBe(false);
    expect(r.needsSync).toBe(false);
  });

  it("paycheck recorded: current-week shortfall shows the badge but NOT Sync (Auto-assign's job)", () => {
    const r = evaluatePlanSync({ ...singleWeekBill, paydayPending: false });
    expect(r.isUnderfunded).toBe(true);
    expect(r.diffCents).toBe(-5000);
    expect(r.needsSync).toBe(false);
    expect(r.syncDeltaCents).toBe(0);
  });

  it("drift from earlier weeks flags badge + Sync even while payday is pending", () => {
    // Split bill: $30 due through last week, $60 through this week; only $20 funded.
    const r = evaluatePlanSync({
      sourceType: "BILL",
      expectedFullCents: 6000,
      expectedPreviousFullCents: 3000,
      graceActivityCents: 0,
      availableCents: 2000,
      activityCents: 0,
      paydayPending: true,
    });
    expect(r.isUnderfunded).toBe(true);
    expect(r.targetIsPreviousWeek).toBe(true);
    expect(r.targetCents).toBe(3000);
    expect(r.needsSync).toBe(true);
    // Sync fills to last week's target only; this week's slice is Auto's job.
    expect(r.syncDeltaCents).toBe(1000);
  });

  it("over-funding always flags and pulls back to the current target", () => {
    const r = evaluatePlanSync({
      ...singleWeekBill,
      availableCents: 5090,
      paydayPending: true,
    });
    expect(r.isOverfunded).toBe(true);
    expect(r.needsSync).toBe(true);
    expect(r.syncDeltaCents).toBe(-90);
    expect(r.targetIsPreviousWeek).toBe(false);
  });

  it("paid bill credited at plan with empty envelope is in sync (Bill M $80.50 plan / $79.60 charge)", () => {
    const r = evaluatePlanSync({
      sourceType: "BILL",
      expectedFullCents: 8050,
      expectedPreviousFullCents: 8050,
      graceActivityCents: 8050, // settled occurrence credited at plan
      availableCents: 0,
      activityCents: -7960,
      paydayPending: false,
    });
    expect(r.isOverfunded).toBe(false);
    expect(r.isUnderfunded).toBe(false);
    expect(r.needsSync).toBe(false);
  });

  it("personal envelopes are never in play", () => {
    const r = evaluatePlanSync({
      ...singleWeekBill,
      sourceType: "PERSONAL_NAME",
      availableCents: 99999,
      paydayPending: false,
    });
    expect(r.inPlay).toBe(false);
    expect(r.isOverfunded).toBe(false);
    expect(r.needsSync).toBe(false);
  });
});

describe("Pre-saving — Plan page agrees with the Overview", () => {
  // Wednesday paydays. Oct 2026 P4 = Oct 28 – Nov 3; Nov 2026 P1 = Nov 4-10.
  // A $130 bill due the 4th fires in Nov P1 (nothing earlier in Nov to level
  // into), so Optimize saved $55.31 ahead in Oct P4 (a pre-save row of
  // October tagged coord 35 = 4 + 31) and left the $74.69 remainder in Nov P1.
  const octPeriods = getPayPeriodsForMonth(2026, 9, 3);
  const novPeriods = getPayPeriodsForMonth(2026, 10, 3);
  const bill = { id: "bill4", amount: 130, dueDate: 4 };
  const item = { id: "i-bill4", sourceType: "BILL" as const, sourceBillId: "bill4" };
  const splits = [
    { billId: "bill4", monthKey: "2026-10", weekIndex: 3, amountCents: 5531, occurrenceCoord: 35 },
    { billId: "bill4", monthKey: "2026-11", weekIndex: 0, amountCents: 7469, occurrenceCoord: 4 },
  ];
  const resolve = (periods: typeof octPeriods, monthKey: string, periodKey: string) =>
    resolveAutoAssignAmountForPeriod({ item, periodKey, periods, bills: [bill], personals: [], splits, monthKey });
  const expected = (periods: typeof octPeriods, monthKey: string, throughPeriodIdx: number) =>
    computeExpectedAssignedThroughPeriod({ item, throughPeriodIdx, periods, bills: [bill], personals: [], splits, monthKey });

  it("October: Auto-assign funds the pre-save slice in P4 and nothing before", () => {
    expect(["P1", "P2", "P3"].map((k) => resolve(octPeriods, "2026-10", k))).toEqual([0, 0, 0]);
    expect(resolve(octPeriods, "2026-10", "P4")).toBe(5531);
    expect(expected(octPeriods, "2026-10", 2)).toBe(0);
    expect(expected(octPeriods, "2026-10", 3)).toBe(5531);
  });

  it("November: the P1 target is the FULL bill — prior-view cents sit in the same envelope", () => {
    // The Overview's P1 card shows the $74.69 remainder with "Saved $130.00";
    // the Plan's cumulative target through P1 must be that same $130.
    const [p1] = getBillAllocationsForBill("bill4", 4, 130, novPeriods, "2026-11", splits);
    expect(p1.amountCents + p1.priorViewSavedCents).toBe(13000);
    for (const k of ["P1", "P2", "P3", "P4"]) expect(resolve(novPeriods, "2026-11", k)).toBe(13000);
    expect(expected(novPeriods, "2026-11", 0)).toBe(13000);
  });

  it("November ⚠ badge: carried-over pre-save cents are not over-funding", () => {
    // Envelope holds the $55.31 saved in October; Nov P1's paycheck is in.
    const base = {
      sourceType: "BILL",
      expectedFullCents: expected(novPeriods, "2026-11", 0),
      expectedPreviousFullCents: expected(novPeriods, "2026-11", -1),
      graceActivityCents: 0,
      activityCents: 0,
      paydayPending: false,
    };
    // Before Auto-assign P1: short by exactly the remainder — Auto-assign's
    // job (no Sync Plan work), never flagged as over.
    const before = evaluatePlanSync({ ...base, availableCents: 5531 });
    expect(before.isOverfunded).toBe(false);
    expect(before.isUnderfunded).toBe(true);
    expect(before.diffCents).toBe(-7469);
    expect(before.needsSync).toBe(false);
    // After Auto-assign P1 topped it up to $130: in sync.
    const after = evaluatePlanSync({ ...base, availableCents: 13000 });
    expect(after.isOverfunded).toBe(false);
    expect(after.isUnderfunded).toBe(false);
    expect(after.diffCents).toBe(0);
  });

  it("November without Nov rows yet (natural fallback) gives the same full target", () => {
    const onlyOct = splits.slice(0, 1);
    expect(
      resolveAutoAssignAmountForPeriod({ item, periodKey: "P1", periods: novPeriods, bills: [bill], personals: [], splits: onlyOct, monthKey: "2026-11" }),
    ).toBe(13000);
  });
});

// ── A bill payment that is not charged (a free month, Nov 12 2026) ──────────
// Generic data: a $15 "Game pass" due the 20th. The vendor gives a free month,
// so the user moves the $15 somewhere else and marks the payment as not
// charged on the Plan page. That payment then counts as settled — exactly
// like a paid one — for the badge, Sync Plan and Auto-assign.
describe("creditBillOccurrenceCents — what one bill payment counts for", () => {
  it("unpaid and not marked: nothing credited", () => {
    expect(creditBillOccurrenceCents({ windowActivityCents: 0, plannedCents: 1500, notCharged: false })).toBe(0);
  });

  it("paid: the full planned amount, whatever was really charged (unchanged rule)", () => {
    expect(creditBillOccurrenceCents({ windowActivityCents: 1566, plannedCents: 1500, notCharged: false })).toBe(1500);
    expect(creditBillOccurrenceCents({ windowActivityCents: 1410, plannedCents: 1500, notCharged: false })).toBe(1500);
  });

  it("a refund passes through unchanged (unchanged rule)", () => {
    expect(creditBillOccurrenceCents({ windowActivityCents: -500, plannedCents: 1500, notCharged: false })).toBe(-500);
  });

  it("marked not charged: the full planned amount with no payment at all", () => {
    expect(creditBillOccurrenceCents({ windowActivityCents: 0, plannedCents: 1500, notCharged: true })).toBe(1500);
    // …and no more than that if it was charged after all, or refunded.
    expect(creditBillOccurrenceCents({ windowActivityCents: 1500, plannedCents: 1500, notCharged: true })).toBe(1500);
    expect(creditBillOccurrenceCents({ windowActivityCents: -500, plannedCents: 1500, notCharged: true })).toBe(1500);
  });

  it("no planned amount known: the raw activity, marked or not", () => {
    expect(creditBillOccurrenceCents({ windowActivityCents: 700, plannedCents: undefined, notCharged: false })).toBe(700);
    expect(creditBillOccurrenceCents({ windowActivityCents: 0, plannedCents: undefined, notCharged: true })).toBe(0);
  });
});

describe("evaluatePlanSync with a payment marked not charged", () => {
  // The bill's pay week has started and its paycheck is in: the plan expects
  // the $15 to be in the envelope by now.
  const gamePass = {
    sourceType: "BILL",
    expectedFullCents: 1500,
    expectedPreviousFullCents: 0,
    activityCents: 0,
    paydayPending: false,
  };
  const credit = (notCharged: boolean) =>
    creditBillOccurrenceCents({ windowActivityCents: 0, plannedCents: 1500, notCharged });

  it("the reported case: money moved out, not marked → out of sync (short $15)", () => {
    const r = evaluatePlanSync({ ...gamePass, graceActivityCents: credit(false), availableCents: 0 });
    expect(r.isUnderfunded).toBe(true);
    expect(r.diffCents).toBe(-1500);
  });

  it("marked not charged with the envelope empty → in sync, nothing for Sync Plan to do", () => {
    const r = evaluatePlanSync({ ...gamePass, graceActivityCents: credit(true), availableCents: 0 });
    expect(r.isUnderfunded).toBe(false);
    expect(r.isOverfunded).toBe(false);
    expect(r.targetCents).toBe(0);
    expect(r.needsSync).toBe(false);
    expect(r.syncDeltaCents).toBe(0);
  });

  it("marked while the money is still in the envelope → over-funded: Sync Plan hands it back", () => {
    const r = evaluatePlanSync({ ...gamePass, graceActivityCents: credit(true), availableCents: 1500 });
    expect(r.isOverfunded).toBe(true);
    expect(r.diffCents).toBe(1500);
    expect(r.needsSync).toBe(true);
    expect(r.syncDeltaCents).toBe(-1500);
  });

  it("a bill firing twice in the view: only the marked payment is settled", () => {
    // $15 planned for each of two payments (the 2nd of this month and of the
    // next); the first is free, the second still has to be saved for.
    const twoFirings = { ...gamePass, expectedFullCents: 3000 };
    const grace =
      creditBillOccurrenceCents({ windowActivityCents: 0, plannedCents: 1500, notCharged: true }) +
      creditBillOccurrenceCents({ windowActivityCents: 0, plannedCents: 1500, notCharged: false });
    const empty = evaluatePlanSync({ ...twoFirings, graceActivityCents: grace, availableCents: 0 });
    expect(empty.targetCents).toBe(1500);
    expect(empty.isUnderfunded).toBe(true);
    const funded = evaluatePlanSync({ ...twoFirings, graceActivityCents: grace, availableCents: 1500 });
    expect(funded.isUnderfunded).toBe(false);
    expect(funded.isOverfunded).toBe(false);
  });
});

// ── A bill charged late (Nov 13 2026) or early (Nov 25 2026) ────────────────
// Generic data: a $20 "Study app" due the 6th. A glitch on the vendor's side
// charges it on the 13th instead. The payment still belongs to the Nov 6
// occurrence, so the Plan page must treat that occurrence as paid — its
// window runs until the next occurrence takes over (it used to end 5 days
// after the due date, on the 11th). And since Nov 25 2026 the window opens
// BILL_EARLY_PAYMENT_DAYS before the due date, so a charge a few days EARLY
// (a holiday) counts for the due date it was made for, not for last month's.
describe("getBillPaymentWindow — which dates pay one bill occurrence", () => {
  // November 2026 (viewMonth is 0-based: 10 = November).
  const nov = { viewYear: 2026, viewMonth: 10 };

  it("the early lead is one week", () => {
    expect(BILL_EARLY_PAYMENT_DAYS).toBe(7);
  });

  it("runs from a week before the due date to the day before the next window opens", () => {
    expect(getBillPaymentWindow({ ...nov, billDueDay: 6, occurrenceCoord: 6 })).toEqual({
      start: "2026-10-30",
      end: "2026-11-28",
      dueDate: "2026-11-06",
      dueDateKey: 20261106,
    });
  });

  it("the due date and its key are the real due date, not the window's start", () => {
    // The "Not charged" menu shows `dueDate` and BillNoCharge is keyed by
    // `dueDateKey`: neither may move when the window opens earlier.
    const w = getBillPaymentWindow({ ...nov, billDueDay: 20, occurrenceCoord: 20 });
    expect(w.dueDate).toBe("2026-11-20");
    expect(w.dueDateKey).toBe(20261120);
    expect(w.start).toBe("2026-11-13");
  });

  it("a forward-extended occurrence (coord past the month's end) is next month's date", () => {
    // Coord 34 in a 30-day November = Dec 4.
    expect(getBillPaymentWindow({ ...nov, billDueDay: 4, occurrenceCoord: 34 })).toEqual({
      start: "2026-11-27",
      end: "2026-12-27",
      dueDate: "2026-12-04",
      dueDateKey: 20261204,
    });
  });

  it("the two occurrences of a bill firing twice in a view never overlap and leave no gap", () => {
    const first = getBillPaymentWindow({ ...nov, billDueDay: 4, occurrenceCoord: 4 });
    const second = getBillPaymentWindow({ ...nov, billDueDay: 4, occurrenceCoord: 34 });
    expect(first.end).toBe("2026-11-26");
    expect(second.start).toBe("2026-11-27");
  });

  it("consecutive months tile the calendar: every day belongs to exactly one occurrence", () => {
    // Twelve monthly occurrences of bills due on awkward days (1st, 6th,
    // 29th–31st, which clamp in short months): each window must start the
    // day after the previous one ended.
    const dayAfter = (iso: string): string => {
      const [y, m, d] = iso.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    };
    for (const billDueDay of [1, 6, 15, 28, 29, 30, 31]) {
      let previousEnd: string | null = null;
      for (let i = 0; i < 12; i++) {
        const viewYear = 2026 + Math.floor((10 + i) / 12);
        const viewMonth = (10 + i) % 12;
        const daysInView = new Date(Date.UTC(viewYear, viewMonth + 1, 0)).getUTCDate();
        const w = getBillPaymentWindow({
          viewYear,
          viewMonth,
          billDueDay,
          // The view clamps the occurrence to the month's length.
          occurrenceCoord: Math.min(billDueDay, daysInView),
        });
        if (previousEnd) expect(w.start).toBe(dayAfter(previousEnd));
        expect(w.start <= w.dueDate && w.dueDate <= w.end).toBe(true);
        previousEnd = w.end;
      }
    }
  });

  it("a bill due the 1st: the window opens in the previous month", () => {
    const w = getBillPaymentWindow({ ...nov, billDueDay: 1, occurrenceCoord: 1 });
    expect(w.start).toBe("2026-10-25");
    expect(w.end).toBe("2026-11-23");
  });

  it("a bill due the 31st in a 30-day month: fires the 30th, next due the 31st", () => {
    // The view clamps the occurrence to Nov 30; the bill's own day is still 31.
    const w = getBillPaymentWindow({ ...nov, billDueDay: 31, occurrenceCoord: 30 });
    expect(w.dueDate).toBe("2026-11-30");
    expect(w.start).toBe("2026-11-23");
    // A week before Dec 31 is Dec 24, so this window ends Dec 23.
    expect(w.end).toBe("2026-12-23");
  });

  it("a bill due the 31st: January's window ends a week before Feb 28", () => {
    const w = getBillPaymentWindow({ viewYear: 2027, viewMonth: 0, billDueDay: 31, occurrenceCoord: 31 });
    expect(w.dueDate).toBe("2027-01-31");
    expect(w.start).toBe("2027-01-24");
    expect(w.end).toBe("2027-02-20");
  });

  it("crosses the year end, in-month and forward-extended", () => {
    const dec = { viewYear: 2026, viewMonth: 11 };
    expect(getBillPaymentWindow({ ...dec, billDueDay: 20, occurrenceCoord: 20 })).toEqual({
      start: "2026-12-13",
      end: "2027-01-12",
      dueDate: "2026-12-20",
      dueDateKey: 20261220,
    });
    // Coord 35 in a 31-day December = Jan 4 2027; its window opens Dec 28.
    expect(getBillPaymentWindow({ ...dec, billDueDay: 4, occurrenceCoord: 35 })).toEqual({
      start: "2026-12-28",
      end: "2027-01-27",
      dueDate: "2027-01-04",
      dueDateKey: 20270104,
    });
  });

  it("an unreadable due day falls back to the occurrence's own day", () => {
    const w = getBillPaymentWindow({ ...nov, billDueDay: NaN, occurrenceCoord: 6 });
    expect(w.end).toBe("2026-11-28");
  });
});

describe("a bill charged a week late still settles its occurrence", () => {
  // The Plan page's own steps, on generic data: sum the envelope's net
  // outflow inside the occurrence's window, credit it, evaluate the envelope.
  const window = getBillPaymentWindow({ viewYear: 2026, viewMonth: 10, billDueDay: 6, occurrenceCoord: 6 });
  const netOutflowInWindow = (txns: Array<{ date: string; outflowCents: number; inflowCents: number }>) =>
    txns
      .filter((t) => t.date.slice(0, 10) >= window.start && t.date.slice(0, 10) <= window.end)
      .reduce((s, t) => s + t.outflowCents - t.inflowCents, 0);
  // The $20 was saved in the bill's pay week; paying it empties the envelope.
  const studyApp = {
    sourceType: "BILL",
    expectedFullCents: 2000,
    expectedPreviousFullCents: 2000,
    activityCents: 2000,
    availableCents: 0,
    paydayPending: false,
  };
  const evaluate = (paidOn: string) =>
    evaluatePlanSync({
      ...studyApp,
      graceActivityCents: creditBillOccurrenceCents({
        windowActivityCents: netOutflowInWindow([{ date: paidOn, outflowCents: 2000, inflowCents: 0 }]),
        plannedCents: 2000,
        notCharged: false,
      }),
    });

  it("the reported case: due the 6th, charged the 13th → in sync", () => {
    const r = evaluate("2026-11-13T12:00:00.000Z");
    expect(r.isUnderfunded).toBe(false);
    expect(r.isOverfunded).toBe(false);
    expect(r.needsSync).toBe(false);
    expect(r.targetCents).toBe(0);
  });

  it("paid on time, or on the last day of the window (three weeks late) → in sync", () => {
    expect(evaluate("2026-11-06T12:00:00.000Z").isUnderfunded).toBe(false);
    expect(evaluate("2026-11-28T12:00:00.000Z").isUnderfunded).toBe(false);
  });

  it("paid up to a week early → in sync (it used to count for last month's occurrence)", () => {
    expect(evaluate("2026-11-05T12:00:00.000Z").isUnderfunded).toBe(false);
    expect(evaluate("2026-10-30T12:00:00.000Z").isUnderfunded).toBe(false);
  });

  it("a payment more than a week before the due date is the previous occurrence's", () => {
    // Oct 29 belongs to the Oct 6 occurrence's window (Sep 29 – Oct 29).
    const r = evaluate("2026-10-29T12:00:00.000Z");
    expect(r.isUnderfunded).toBe(true);
    expect(r.diffCents).toBe(-2000);
  });

  it("a week before the next due date starts the next occurrence's window", () => {
    expect(netOutflowInWindow([{ date: "2026-11-29T12:00:00.000Z", outflowCents: 2000, inflowCents: 0 }])).toBe(0);
  });
});

// ── A bill charged early, before its pay week (Nov 25 2026) ─────────────────
// Generic data: a $30 "Phone plan" due Nov 26 (Thanksgiving), planned whole in
// the pay week that starts Nov 25. The vendor charges it two days early, on
// Nov 24, and a little more than planned ($30.20), so the still-empty
// envelope goes to -$30.20. What the Plan page then did: the payment counted
// for OCTOBER's occurrence, so on payday Auto-assign saw an unpaid $30 bill
// AND a $30.20 hole, assigned $60.20 and left $30 sitting in the envelope;
// with that $30 moved away the envelope read "Out of sync with plan".
// These tests replay the Plan page's own steps (BudgetPage's enrich pass and
// handleAutoAssign's BILL branch) on that data.
describe("a bill charged early, before its own pay week's payday", () => {
  const PLANNED = 3000; // the bill's amount in the plan
  const CHARGED = 3020; // what the vendor really took
  const window = getBillPaymentWindow({ viewYear: 2026, viewMonth: 10, billDueDay: 26, occurrenceCoord: 26 });
  // BudgetPage's enrich pass: net outflow inside the window, credited.
  const creditFor = (paidOn: string): number =>
    creditBillOccurrenceCents({
      windowActivityCents: paidOn.slice(0, 10) >= window.start && paidOn.slice(0, 10) <= window.end ? CHARGED : 0,
      plannedCents: PLANNED,
      notCharged: false,
    });
  const graceActivityCents = creditFor("2026-11-24T21:30:00.000Z");
  // handleAutoAssign's BILL branch, for the bill's own pay week.
  const autoAssignNeeded = (availableCents: number): number =>
    Math.max(0, Math.max(0, PLANNED - Math.max(0, graceActivityCents)) - availableCents);
  const evaluate = (availableCents: number, paydayPending: boolean) =>
    evaluatePlanSync({
      sourceType: "BILL",
      expectedFullCents: PLANNED, // through the bill's pay week
      expectedPreviousFullCents: 0, // nothing was planned in earlier weeks
      graceActivityCents,
      activityCents: CHARGED,
      availableCents,
      paydayPending,
    });

  it("the Nov 24 charge is inside the Nov 26 occurrence's window", () => {
    expect(window.start).toBe("2026-11-19");
    expect(window.end).toBe("2026-12-18");
    // Paid = settled at the PLANNED amount, whatever was charged.
    expect(graceActivityCents).toBe(PLANNED);
  });

  it("on payday Auto-assign only refills the hole — it does not fund the bill a second time", () => {
    // Before the fix this was 3000 + 3020 = 6020.
    expect(autoAssignNeeded(-CHARGED)).toBe(CHARGED);
  });

  it("after that Auto-assign the envelope is empty and in sync", () => {
    const r = evaluate(-CHARGED + autoAssignNeeded(-CHARGED), false);
    expect(r.fundedCents).toBe(0);
    expect(r.targetCents).toBe(0);
    expect(r.isUnderfunded).toBe(false);
    expect(r.isOverfunded).toBe(false);
    expect(r.needsSync).toBe(false);
  });

  it("money left in the paid envelope reads as over-funded, never as still owed", () => {
    // The state the old rule produced: $30 too much assigned. The plan has
    // nothing left to save for this bill, so Sync Plan hands the $30 back.
    const r = evaluate(PLANNED, false);
    expect(r.isOverfunded).toBe(true);
    expect(r.syncDeltaCents).toBe(-PLANNED);
  });

  it("the same charge made on the due date gives the same credit", () => {
    expect(creditFor("2026-11-26T12:00:00.000Z")).toBe(graceActivityCents);
  });
});
