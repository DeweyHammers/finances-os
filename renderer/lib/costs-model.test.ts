/**
 * costs-model — the words of the Bills, Personal and Yearly Costs lists.
 *
 * The desktop's three list pages and the phone's Costs tab print whatever
 * these functions return, so this file is what pins the wording of both.
 * Generic data only (the repo is public).
 */
import { describe, expect, it } from "vitest";
import {
  COSTS_EMPTY_WORDS,
  billTemporaryAmountLine,
  compareYearlyCosts,
  dayWithOrdinal,
  personalSchedule,
  yearlyCostDate,
} from "./costs-model";

describe("dayWithOrdinal", () => {
  it("adds the ordinal suffix to a day of the month", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(dayWithOrdinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "31st",
    ]);
  });

  it("reads a day that arrives as text", () => {
    expect(dayWithOrdinal("15")).toBe("15th");
  });
});

describe("billTemporaryAmountLine", () => {
  const overrides = [
    { id: "o1", billId: "loan", dueMonth: 202612, amount: 50 },
    { id: "o2", billId: "loan", dueMonth: 202701, amount: 50 },
    { id: "o3", billId: "loan", dueMonth: 202702, amount: 50 },
    { id: "o4", billId: "storage", dueMonth: 202612, amount: 0 },
    { id: "o5", billId: "old", dueMonth: 202610, amount: 20 },
  ];

  it("spells out a run of months: amount · first – last", () => {
    expect(billTemporaryAmountLine(overrides, "loan", 202612)).toBe("$50.00 · Dec 2026 – Feb 2027");
  });

  it("names a single month, and shows a $0 month as $0.00", () => {
    expect(billTemporaryAmountLine(overrides, "storage", 202612)).toBe("$0.00 · Dec 2026");
  });

  it("starts at the current month: months already behind are left out", () => {
    expect(billTemporaryAmountLine(overrides, "loan", 202701)).toBe("$50.00 · Jan 2027 – Feb 2027");
  });

  it("is null for a bill at its regular amount from this month on", () => {
    expect(billTemporaryAmountLine(overrides, "rent", 202612)).toBeNull();
    // Its only temporary amount was in October.
    expect(billTemporaryAmountLine(overrides, "old", 202612)).toBeNull();
    expect(billTemporaryAmountLine(undefined, "loan", 202612)).toBeNull();
  });

  it("counts further runs instead of listing them", () => {
    const two = [...overrides, { id: "o6", billId: "loan", dueMonth: 202705, amount: 75 }];
    expect(billTemporaryAmountLine(two, "loan", 202612)).toBe("$50.00 · Dec 2026 – Feb 2027 +1 more");
  });
});

describe("personalSchedule", () => {
  it("names each cadence, the pay-week ones as chips", () => {
    expect(personalSchedule({ splitAcrossWeeks: true, repeatWeekly: false, weekOfMonth: null, dueDate: 1 })).toEqual({ text: "Split Monthly", chip: true });
    expect(personalSchedule({ splitAcrossWeeks: false, repeatWeekly: true, weekOfMonth: null, dueDate: 1 })).toEqual({ text: "Every Week", chip: true });
    expect(personalSchedule({ splitAcrossWeeks: false, repeatWeekly: false, weekOfMonth: 2, dueDate: 1 })).toEqual({ text: "Week 2", chip: true });
    expect(personalSchedule({ splitAcrossWeeks: false, repeatWeekly: false, weekOfMonth: null, dueDate: 5 })).toEqual({ text: "Due 5th", chip: false });
  });

  it("decides in the order split > weekly > pay week > day when a row carries several", () => {
    expect(personalSchedule({ splitAcrossWeeks: true, repeatWeekly: true, weekOfMonth: 3, dueDate: 9 }).text).toBe("Split Monthly");
    expect(personalSchedule({ repeatWeekly: true, weekOfMonth: 3, dueDate: 9 }).text).toBe("Every Week");
    expect(personalSchedule({ weekOfMonth: 3, dueDate: 9 }).text).toBe("Week 3");
  });

  it("reads the database's 0 / 1 as no / yes", () => {
    expect(personalSchedule({ splitAcrossWeeks: 0, repeatWeekly: 1, dueDate: 1 }).text).toBe("Every Week");
    expect(personalSchedule({ splitAcrossWeeks: 0, repeatWeekly: 0, dueDate: 22 }).text).toBe("Due 22nd");
  });
});

describe("yearly costs", () => {
  it("shows the date as short month + day", () => {
    expect(yearlyCostDate({ month: 3, day: 15 })).toBe("Mar 15");
    expect(yearlyCostDate({ month: 12, day: 1 })).toBe("Dec 1");
  });

  it("shows a dash while the month or the day is missing", () => {
    expect(yearlyCostDate({ month: null, day: 15 })).toBe("-");
    expect(yearlyCostDate({ month: 3 })).toBe("-");
  });

  it("orders by month, then by day; a missing month comes first", () => {
    const rows = [
      { name: "c", month: 11, day: 2 },
      { name: "a", month: 3, day: 20 },
      { name: "none", month: null, day: 9 },
      { name: "b", month: 3, day: 15 },
    ];
    expect([...rows].sort(compareYearlyCosts).map((row) => row.name)).toEqual(["none", "b", "a", "c"]);
  });
});

describe("the empty-state words", () => {
  it("has a headline and an explanation for each list", () => {
    expect(COSTS_EMPTY_WORDS.bills.title).toBe("No bills yet");
    expect(COSTS_EMPTY_WORDS.personal.title).toBe("No personal expenses yet");
    expect(COSTS_EMPTY_WORDS.yearly.title).toBe("No yearly costs yet");
    for (const words of Object.values(COSTS_EMPTY_WORDS)) expect(words.description.length).toBeGreaterThan(40);
  });
});
