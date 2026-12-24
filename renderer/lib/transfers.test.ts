/**
 * transfers.ts — a transfer is TWO rows. These pin the pair that is written
 * and, for deleting, how the other half of a pair is recognised (and when the
 * app says it cannot tell instead of guessing). Made-up data only.
 */
import { describe, expect, it } from "vitest";
import { makeAccount, makeTransaction } from "../../tests/helpers/factories";
import { findTransferPartner, transferPairOperations } from "./transfers";

const checking = makeAccount({ id: "a-check", name: "Checking" });
const savings = makeAccount({ id: "a-save", name: "Savings" });
const travel = makeAccount({ id: "a-trip", name: "Savings: Travel" });
const ACCOUNTS = [checking, savings, travel];
const AT = "2026-12-10T18:00:00.000Z";

const out = (over: Record<string, unknown> = {}) => makeTransaction({ id: "out", accountId: "a-check", date: AT, memo: "Transfer to Savings", outflowCents: 5000, ...over });
const into = (over: Record<string, unknown> = {}) => makeTransaction({ id: "in", accountId: "a-save", date: AT, memo: "Transfer from Checking", inflowCents: 5000, ...over });
const partner = (row: any, all: any[]) => findTransferPartner(row, all, ACCOUNTS);

describe("the pair that is written", () => {
  it("money out of one account and into the other, with the same moment and the same note", () => {
    const [a, b] = transferPairOperations({ from: checking, to: savings, cents: 5000, dateIso: AT, note: " holiday " });
    expect(a).toMatchObject({ op: "create", resource: "AccountTransaction", values: { accountId: "a-check", outflowCents: 5000, inflowCents: 0, memo: "Transfer to Savings: holiday", date: AT, categoryItemId: null, payeeId: null } });
    expect(b).toMatchObject({ op: "create", resource: "AccountTransaction", values: { accountId: "a-save", outflowCents: 0, inflowCents: 5000, memo: "Transfer from Checking: holiday", date: AT } });
  });
});

describe("finding the other half", () => {
  it("works from either side", () => {
    expect(partner(out(), [out(), into()])).toEqual({ kind: "partner", row: into() });
    expect(partner(into(), [out(), into()])).toEqual({ kind: "partner", row: out() });
  });

  it("an ordinary transaction, a categorised one and an adjustment are no transfers", () => {
    expect(partner(makeTransaction({ memo: "Groceries", outflowCents: 5000 }), [into()]).kind).toBe("none");
    expect(partner(out({ categoryItemId: "i-1" }), [into()]).kind).toBe("none");
    expect(partner(out({ isAdjustment: true }), [into()]).kind).toBe("none");
  });

  it("the same amount every week: only the half of the same moment", () => {
    const rows = [out(), into(), out({ id: "out2", date: "2026-12-12T18:00:00.000Z" }), into({ id: "in2", date: "2026-12-12T18:00:00.000Z" })];
    expect(partner(rows[2], rows)).toMatchObject({ kind: "partner", row: { id: "in2" } });
  });

  it("the half that is left of a broken pair never claims another pair's half", () => {
    const rows = [out(), out({ id: "out2", date: "2026-12-12T18:00:00.000Z" }), into({ id: "in2", date: "2026-12-12T18:00:00.000Z" })];
    expect(partner(rows[0], rows).kind).toBe("unclear");
  });

  it("two sides the bank dated a day apart still belong together", () => {
    const later = into({ date: "2026-12-11T12:00:00.000Z" });
    expect(partner(out(), [out(), later])).toEqual({ kind: "partner", row: later });
  });

  it("two possible halves: it says it cannot tell", () => {
    const rows = [out(), into({ date: "2026-12-11T12:00:00.000Z" }), into({ id: "in2", date: "2026-12-09T12:00:00.000Z" })];
    expect(partner(rows[0], rows).kind).toBe("unclear");
  });

  it("another amount, another account or the same direction is not the other half", () => {
    expect(partner(out(), [out(), into({ inflowCents: 4999 })]).kind).toBe("unclear");
    expect(partner(out(), [out(), into({ accountId: "a-trip" })]).kind).toBe("unclear");
    expect(partner(out(), [out(), out({ id: "x", accountId: "a-save" })]).kind).toBe("unclear");
  });

  it("an account renamed since: the pair is still found by its moment", () => {
    const renamed = [{ ...checking, name: "Everyday" }, { ...savings, name: "Rainy day" }];
    expect(findTransferPartner(out(), [out(), into()], renamed)).toMatchObject({ kind: "partner" });
  });

  it("an account whose own name holds a colon is read whole", () => {
    const a = out({ memo: "Transfer to Savings: Travel" });
    const b = into({ accountId: "a-trip" });
    expect(partner(a, [a, b])).toEqual({ kind: "partner", row: b });
  });
});
