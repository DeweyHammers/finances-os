/**
 * plan.fixture.ts — the Overview tests' MADE-UP household (overview.fixture.ts)
 * with a Plan on top: groups, envelopes, what was assigned and what was spent.
 * Generic names and round amounts only — the repo is public.
 *
 * "Today" is the same Wed Nov 18 2026, a payday; November's pay weeks are
 *   P1 Nov 4–10 · P2 11–17 · P3 18–24 (NOW) · P4 Nov 25 – Dec 1
 *
 * One envelope per case the Plan has to get right:
 *
 *   Bills
 *     Streaming      paid on the 4th. Part of it was saved in October (a
 *                    pre-save), so the BillSplit rows of the month BEFORE
 *                    matter: settled, $0.00, no ⚠.
 *     Home (a subsection, between two direct items)
 *       Rent         due Dec 1, saved in three $300 slices (P2–P4). October's
 *                    $900 paid the Nov 1 rent; November has P2's slice only,
 *                    so it is short of THIS week's — a ⚠ once the paycheck is
 *                    recorded, none while payday is pending. Its item still
 *                    carries an old name: the Plan shows the bill's live one.
 *       Internet     a temporary amount, $40 instead of $65 (BillOverride):
 *                    funded with the regular $65 → ⚠ "Extra $25.00".
 *     Phone plan     due the 12th, only $25 of $60 funded: ⚠ short of an
 *                    EARLIER week's target (real drift).
 *     Gym            the optimizer's $0 "skipped" marker: nothing expected.
 *     Storage unit   a temporary $0 this month: nothing expected.
 *     Game pass      due the 10th, never funded, but marked "not charged"
 *                    (BillNoCharge): settled, no ⚠ — "Not charged · Nov 10".
 *     Old loan       its bill was deleted: the item's own name, nothing expected.
 *   Everyday (personal envelopes are never flagged)
 *     Gas            $15 carried over from October.
 *     Haircut        spent exactly.
 *     Fun money      overspent: a NEGATIVE available. (October's overspending
 *                    is not carried — a month starts from zero at worst.)
 *   Goals
 *     Vacation       a custom $50 envelope, funded and partly spent: in sync.
 *
 * Ready to Assign: seven paychecks ($4,756.00) minus everything ever assigned
 * ($1,845.00) = $2,911.00.
 */
import { FIXTURE_ROWS, FIXTURE_TODAY } from "./overview.fixture";

type Row = Record<string, unknown>;

export { FIXTURE_TODAY };

const OCT = "2026-10-01T00:00:00.000Z";
const NOV = "2026-11-01T00:00:00.000Z";

/** A transaction dated at midday UTC, so its calendar date is the same in every time zone the tests run in. */
const txn = (id: string, date: string, fields: Row): Row => ({
  id,
  accountId: "acc-check",
  date: `${date}T18:00:00.000Z`,
  payeeId: null,
  categoryItemId: null,
  categoryName: null,
  memo: null,
  inflowCents: 0,
  outflowCents: 0,
  isAdjustment: false,
  cleared: true,
  ...fields,
});
const paycheck = (id: string, date: string, cents: number) => txn(id, date, { memo: "Income", inflowCents: cents });
const spent = (id: string, date: string, itemId: string, cents: number) =>
  txn(id, date, { categoryItemId: itemId, outflowCents: cents });

const item = (id: string, groupId: string, subsectionId: string | null, sortOrder: number, fields: Row): Row => ({
  id,
  groupId,
  subsectionId,
  sortOrder,
  sourceBillId: null,
  sourcePersonalName: null,
  customAmountCents: null,
  customCycle: null,
  ...fields,
});
const billItem = (id: string, subsectionId: string | null, sortOrder: number, billId: string, name: string) =>
  item(id, "g-bills", subsectionId, sortOrder, { name, sourceType: "BILL", sourceBillId: billId });
const personalItem = (id: string, sortOrder: number, name: string) =>
  item(id, "g-every", null, sortOrder, { name, sourceType: "PERSONAL_NAME", sourcePersonalName: name });

/** The id of the Nov 18 paycheck — tests take it out to make payday "pending". */
export const TODAYS_PAYCHECK_ID = "t-pay-7";

export const PLAN_FIXTURE_ROWS: Record<string, Row[]> = {
  ...FIXTURE_ROWS,

  Account: [{ id: "acc-check", name: "Checking", notes: null, closed: false, sortOrder: 0 }],

  Bill: [
    ...FIXTURE_ROWS.Bill,
    { id: "bill-game", name: "Game pass", amount: 15, dueDate: 10, withdrawalCycle: "Q1", isAutoPay: true, neverSplit: false },
  ],

  BillNoCharge: [{ id: "nc-1", billId: "bill-game", dueDateKey: 20261110 }],

  BudgetCategoryGroup: [
    { id: "g-bills", name: "Bills", sortOrder: 0 },
    { id: "g-every", name: "Everyday", sortOrder: 1 },
    { id: "g-goals", name: "Goals", sortOrder: 2 },
  ],

  // "Home" has sortOrder 1 among the group's top-level rows: it sits BETWEEN
  // Streaming (0) and Phone plan (2).
  BudgetCategorySubsection: [{ id: "sub-home", groupId: "g-bills", name: "Home", sortOrder: 1 }],

  BudgetCategoryItem: [
    billItem("it-stream", null, 0, "bill-stream", "Streaming"),
    billItem("it-rent", "sub-home", 0, "bill-rent", "Rent (old name)"),
    billItem("it-net", "sub-home", 1, "bill-net", "Internet"),
    billItem("it-phone", null, 2, "bill-phone", "Phone plan"),
    billItem("it-gym", null, 3, "bill-gym", "Gym"),
    billItem("it-store", null, 4, "bill-store", "Storage unit"),
    billItem("it-game", null, 5, "bill-game", "Game pass"),
    billItem("it-old", null, 6, "bill-gone", "Old loan"),
    personalItem("it-gas", 0, "Gas"),
    personalItem("it-hair", 1, "Haircut"),
    personalItem("it-fun", 2, "Fun money"),
    item("it-vac", "g-goals", null, 0, { name: "Vacation", sourceType: "CUSTOM", customAmountCents: 5000 }),
  ],

  BudgetMonth: [
    // October
    { id: "bm-01", month: OCT, categoryItemId: "it-rent", assignedCents: 90000 },
    { id: "bm-02", month: OCT, categoryItemId: "it-stream", assignedCents: 500 },
    { id: "bm-03", month: OCT, categoryItemId: "it-gas", assignedCents: 16000 },
    { id: "bm-04", month: OCT, categoryItemId: "it-fun", assignedCents: 12000 },
    // November
    { id: "bm-05", month: NOV, categoryItemId: "it-rent", assignedCents: 30000 },
    { id: "bm-06", month: NOV, categoryItemId: "it-stream", assignedCents: 1000 },
    { id: "bm-07", month: NOV, categoryItemId: "it-phone", assignedCents: 2500 },
    { id: "bm-08", month: NOV, categoryItemId: "it-net", assignedCents: 6500 },
    { id: "bm-09", month: NOV, categoryItemId: "it-gas", assignedCents: 12000 },
    { id: "bm-10", month: NOV, categoryItemId: "it-hair", assignedCents: 3000 },
    { id: "bm-11", month: NOV, categoryItemId: "it-fun", assignedCents: 6000 },
    { id: "bm-12", month: NOV, categoryItemId: "it-vac", assignedCents: 5000 },
  ],

  AccountTransaction: [
    // Paychecks: uncategorized inflows with the memo "Income".
    paycheck("t-pay-1", "2026-10-07", 70000),
    paycheck("t-pay-2", "2026-10-14", 70000),
    paycheck("t-pay-3", "2026-10-21", 70000),
    paycheck("t-pay-4", "2026-10-28", 70000),
    paycheck("t-pay-5", "2026-11-04", 70000),
    paycheck("t-pay-6", "2026-11-11", 55600),
    paycheck(TODAYS_PAYCHECK_ID, "2026-11-18", 70000),
    // October's spending
    spent("t-01", "2026-10-09", "it-gas", 7000),
    spent("t-02", "2026-10-23", "it-gas", 7500),
    spent("t-03", "2026-10-15", "it-fun", 13000),
    // November's
    spent("t-04", "2026-11-01", "it-rent", 90000),
    spent("t-05", "2026-11-04", "it-stream", 1500),
    spent("t-06", "2026-11-06", "it-gas", 3550),
    spent("t-07", "2026-11-13", "it-gas", 3000),
    spent("t-08", "2026-11-12", "it-hair", 3000),
    spent("t-09", "2026-11-07", "it-fun", 4250),
    spent("t-10", "2026-11-14", "it-fun", 3000),
    spent("t-11", "2026-11-10", "it-vac", 1200),
  ],
};

/**
 * The same household with some resources' rows changed — how a test makes
 * "payday is pending", "the temporary amount is gone", and so on.
 */
export function planRowsWith(changes: Record<string, (rows: Row[]) => Row[]>): Record<string, Row[]> {
  const rows = { ...PLAN_FIXTURE_ROWS };
  for (const [resource, change] of Object.entries(changes)) rows[resource] = change(rows[resource] ?? []);
  return rows;
}

/**
 * What `useList(resource, query)` answers from a set of rows: the resource's
 * rows, narrowed by the query's `field: value` pairs the way the data layer
 * narrows them (`{ monthKey: "2026-11" }`); `_sort` / `_order` are ignored —
 * the rows are already listed in the order the API would return them.
 */
export function listFrom(rows: Record<string, Row[]>, resource: string, query: Record<string, unknown> = {}): Row[] {
  const filters = Object.entries(query).filter(([field]) => !field.startsWith("_"));
  return (rows[resource] ?? []).filter((row) => filters.every(([field, value]) => row[field] === value));
}
