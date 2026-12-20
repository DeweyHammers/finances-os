// @vitest-environment node
/**
 * The phone's bank inbox (inbox.ts), pinned.
 *
 * The one promise that matters: an answer given on the phone is stored
 * EXACTLY as the same answer given in the desktop's inbox — the same row, the
 * same BankRule under the same key, the same other waiting rows answered with
 * it, the same payee — and as ONE transaction. The "parity" tests give every
 * kind of answer both ways into two real databases (node:sqlite, the app's
 * own schema, the shared DataStore) that start with the same rows, and
 * compare the tables afterwards:
 *
 *   the desktop's way  what components/accounts/BankInbox.tsx does: the payee
 *                      (when new) through the API, then `planAssign` /
 *                      `planAcceptSuggestion` / the dropped-row operations as
 *                      one `POST /api/batch` — which is `DataStore.batch`
 *                      with each resource's model (main/api-server.ts);
 *   the phone's way    inbox.ts on a writer that runs the app's own batch
 *                      code (queries.ts → runBatch).
 *
 * Also pinned: the form the Assign screen starts with, the payee behind what
 * is typed, the counts, and that a batch that cannot finish leaves nothing.
 *
 * ALL DATA IS MADE UP: Corner Market, Bright Pharmacy, Side Gig Co.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { DataStore, createDatabase, resolveModel } from "../../../shared/data";
import type { Record_, Row, SqlConnection, SqlValue } from "../../../shared/data";
import {
  defaultPayee,
  deleteDroppedOperations,
  describeInboxRow,
  inboxRows,
  keepDroppedOperations,
  planAcceptSuggestion,
  planAssign,
  type AssignChoice,
  type InboxEntry,
  type ItemNamer,
} from "../../../renderer/lib/bank-inbox";
import { bankRuleValues, type BankRuleRow, type LedgerRow } from "../../../renderer/lib/bank-matching";
import type { BatchOperation } from "../../../renderer/lib/batch-api";
import {
  INCOME_PICK,
  acceptInboxSuggestion,
  answerOf,
  assignProblem,
  assignWaitingRow,
  pickedLabel,
  rememberOf,
  settleDroppedRow,
  startAssignForm,
  targetOf,
  waitingCounts,
  type AssignForm,
  type InboxContext,
  type InboxWriter,
} from "./inbox";
import { asApiRows, runBatch, toStoreOperations } from "./queries";
import type { PayeeRow } from "./transaction-form";

// ── Two real databases with the same rows ───────────────────────────────────

const model = (name: string) => resolveModel(name)!;
const IMPORTED_AT = "2026-12-18T15:00:00.000Z";

/** One imported row, exactly as the import writes one that no rule covers: nothing chosen, the memo the bank's own line, waiting. */
function imported(id: string, accountId: string, merchant: string | null, line: string, cents: number, rest: Record<string, unknown> = {}) {
  return {
    id,
    values: {
      accountId,
      date: "2026-12-18T12:00:00.000Z",
      payeeId: null,
      categoryItemId: null,
      memo: line,
      inflowCents: cents > 0 ? cents : 0,
      outflowCents: cents < 0 ? -cents : 0,
      isAdjustment: false,
      cleared: true,
      bankTransactionId: `bank-${id}`,
      bankDescription: line,
      bankMerchant: merchant,
      importedAt: IMPORTED_AT,
      needsReview: true,
      ...rest,
    },
  };
}

/** The household both databases start with. Ids are fixed, so the two can be compared row for row. */
const SEED: { resource: string; id: string; values: Record<string, unknown> }[] = [
  { resource: "Account", id: "acc-checking", values: { name: "Checking", sortOrder: 0, bankAccountId: "bank-checking" } },
  { resource: "Account", id: "acc-savings", values: { name: "Savings", sortOrder: 1, bankAccountId: "bank-savings" } },
  { resource: "Account", id: "acc-closed", values: { name: "Old card", sortOrder: 2, closed: true } },
  { resource: "BudgetCategoryGroup", id: "group", values: { name: "Everyday", sortOrder: 0 } },
  { resource: "BudgetCategoryItem", id: "item-groceries", values: { groupId: "group", name: "Groceries", sourceType: "CUSTOM", sortOrder: 0 } },
  { resource: "BudgetCategoryItem", id: "item-gas", values: { groupId: "group", name: "Gas", sourceType: "CUSTOM", sortOrder: 1 } },
  { resource: "BudgetCategoryItem", id: "item-health", values: { groupId: "group", name: "Health", sourceType: "CUSTOM", sortOrder: 2 } },
  { resource: "Payee", id: "payee-market", values: { name: "Corner Market" } },
  { resource: "Payee", id: "payee-kiosk", values: { name: "Station Kiosk" } },
  // What the user taught already: the shop goes to Groceries; the kiosk always asks.
  { resource: "BankRule", id: "rule-market", values: bankRuleValues({ merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: "payee-market", categoryItemId: "item-groceries" }) },
  { resource: "BankRule", id: "rule-kiosk", values: bankRuleValues({ merchantName: "Station Kiosk", direction: "OUT", kind: "ASK", payeeId: "payee-kiosk", categoryItemId: null }) },
  // A purchase typed by hand, and one a rule assigned: neither waits.
  { resource: "AccountTransaction", id: "t-typed", values: { accountId: "acc-checking", date: "2026-12-17T12:00:00.000Z", payeeId: null, categoryItemId: "item-groceries", memo: "milk", inflowCents: 0, outflowCents: 450, isAdjustment: false, cleared: true } },
  { resource: "AccountTransaction", ...imported("t-market", "acc-checking", "Corner Market", "CORNER MARKET #2409", -2340, { payeeId: "payee-market", categoryItemId: "item-groceries", needsReview: false }) },
  // Waiting: a pharmacy nobody taught, twice — once in checking, once (still pending) in savings.
  { resource: "AccountTransaction", ...imported("w-pharmacy-1", "acc-checking", "Bright Pharmacy", "BRIGHT PHARMACY #114", -1249) },
  { resource: "AccountTransaction", ...imported("w-pharmacy-2", "acc-savings", "Bright Pharmacy", "BRIGHT PHARMACY #114", -815, { cleared: false, date: "2026-12-19T12:00:00.000Z" }) },
  // …and a third the user already wrote a memo on: it is theirs, a new rule must leave it alone.
  { resource: "AccountTransaction", ...imported("w-pharmacy-3", "acc-checking", "Bright Pharmacy", "BRIGHT PHARMACY #114", -300, { memo: "for the neighbour" }) },
  // Waiting: fuel at the shop's chain — the shop's rule is the suggestion, never applied by itself.
  { resource: "AccountTransaction", ...imported("w-fuel", "acc-checking", "Corner Market Fuel", "CORNER MARKET FUEL2409", -4180) },
  // Waiting: money in from a new name (a paycheck?).
  { resource: "AccountTransaction", ...imported("w-gig", "acc-checking", "Side Gig Co", "SIDE GIG CO DIRECT DEP", 12000) },
  // Waiting: the kiosk, whose rule always asks (the import put the rule's payee on it).
  { resource: "AccountTransaction", ...imported("w-kiosk", "acc-checking", "Station Kiosk", "STATION KIOSK 77", -615, { payeeId: "payee-kiosk" }) },
  // Waiting: a line the import found no stable name in.
  { resource: "AccountTransaction", ...imported("w-noname", "acc-checking", null, "CHECK 1042", -8000) },
  // Waiting for a decision, not a category: a hold the user edited and the bank then dropped (no bank id any more).
  { resource: "AccountTransaction", ...imported("w-hotel", "acc-checking", "Night Owl Hotel", "NIGHT OWL HOTEL 0417", -9000, { bankTransactionId: null, memo: "deposit for the trip", cleared: false }) },
  // Waiting in an account the phone does not show.
  { resource: "AccountTransaction", ...imported("w-closed", "acc-closed", "Bright Pharmacy", "BRIGHT PHARMACY #114", -100, { memo: "kept by hand" }) },
];

/** An in-memory database with the app's schema, the shared DataStore on top, and the seed in it. */
async function seededStore() {
  const db = new DatabaseSync(":memory:");
  const connection: SqlConnection = {
    exec: async (sql: string, params: SqlValue[] = []) => db.prepare(sql).all(...(params as never[])) as Row[],
    close: async () => db.close(),
  };
  await createDatabase(connection);
  const store = new DataStore(connection);
  // Replay mode is the one way to create rows under chosen ids (shared/data/store.ts).
  await store.batch(
    SEED.map((row) => ({ op: "create" as const, model: model(row.resource), id: row.id, values: row.values as Record_ })),
    { replay: true },
  );
  const list = async <T>(resource: string) => asApiRows<T>((await store.list(model(resource))).items);
  /** A table's rows exactly as stored (booleans as 0 / 1, dates as milliseconds). */
  const raw = (table: string) => db.prepare(`SELECT * FROM "${table}"`).all() as Row[];
  return { store, list, raw };
}
type Seeded = Awaited<ReturnType<typeof seededStore>>;

/** What a screen has read when an answer is given (the lists, through JSON like the app's). */
async function read(db: Seeded) {
  const transactions = await db.list<LedgerRow>("AccountTransaction");
  const rules = await db.list<BankRuleRow>("BankRule");
  const payees = await db.list<PayeeRow>("Payee");
  const items = await db.list<{ id: string; name: string }>("BudgetCategoryItem");
  const itemName: ItemNamer = (id) => items.find((item) => item.id === id)?.name ?? null;
  const context: InboxContext = { rules, transactions, payees, itemName };
  const entry = (id: string): InboxEntry => describeInboxRow(transactions.find((row) => row.id === id)!, rules, itemName);
  return { ...context, context, entry };
}

// ── The two ways of answering ───────────────────────────────────────────────

/** `POST /api/batch` as main/api-server.ts runs it: the model for each resource's name, then `DataStore.batch`. */
const postBatch = (db: Seeded, operations: readonly BatchOperation[]) =>
  db.store.batch(
    operations.map((op) =>
      op.op === "create"
        ? { op: "create" as const, model: model(op.resource), values: op.values as Record_ }
        : op.op === "update"
          ? { op: "update" as const, model: model(op.resource), id: op.id, values: op.values as Record_ }
          : { op: "delete" as const, model: model(op.resource), id: op.id },
    ),
  );

/** The desktop's inbox block (BankInbox.tsx), step for step. */
const desktop = {
  /** "Assign" in the dialog: `picked` is the Plan item or Income; the Payee field is left as the dialog filled it. */
  async assign(db: Seeded, rowId: string, answer: AssignChoice["answer"], remember: AssignChoice["remember"]) {
    const { entry, rules, transactions, payees, itemName } = await read(db);
    const row = entry(rowId).row;
    const start = defaultPayee(row, payees);
    let payeeId = start.payeeId;
    // The field was left empty: the merchant becomes a payee, added first.
    if (!payeeId && start.newName) payeeId = String((await db.store.create(model("Payee"), { name: start.newName })).id);
    const plan = planAssign({ row, choice: { answer, payeeId, remember }, rules, transactions, itemName });
    await postBatch(db, plan.operations);
    return plan;
  },
  async suggestion(db: Seeded, rowId: string) {
    const { entry, rules, transactions, itemName } = await read(db);
    const found = entry(rowId);
    const plan = planAcceptSuggestion({ row: found.row, suggestion: found.suggestion!, rules, transactions, itemName });
    await postBatch(db, plan.operations);
    return plan;
  },
  async dropped(db: Seeded, rowId: string, keep: boolean) {
    const { entry } = await read(db);
    await postBatch(db, keep ? keepDroppedOperations(entry(rowId).row) : deleteDroppedOperations(entry(rowId).row));
  },
};

/** What `useWriter` gives the phone's screens, without React: the same store calls, the app's own batch code. */
function phoneWriter(db: Seeded) {
  const calls: string[] = [];
  const writer: InboxWriter = {
    async create(resource, values) {
      calls.push(`create ${resource}`);
      return db.store.create(model(resource), values as Record_);
    },
    async batch(operations) {
      calls.push(`batch ${operations.length}`);
      return runBatch(db.store, operations);
    },
  };
  return { writer, calls };
}

/** The phone's Assign screen: the form it opens with, then what the user changes on it. */
async function phoneAssign(db: Seeded, rowId: string, change: Partial<AssignForm>) {
  const { entry, context } = await read(db);
  const found = entry(rowId);
  const { writer, calls } = phoneWriter(db);
  const plan = await assignWaitingRow(writer, found, { ...startAssignForm(found, context.payees), ...change }, context);
  return { plan, calls };
}

// ── Comparing two databases ─────────────────────────────────────────────────

/**
 * Everything an answer can touch, in a form two databases can be compared in:
 * ids the store made up on the spot (a new rule's, a new payee's) are left
 * out, and a payee is named instead of pointed at — a payee created on each
 * side has two different ids and is still the same payee.
 */
function picture(db: Seeded) {
  const payeeNames = new Map(db.raw("Payee").map((row) => [row.id, row.name]));
  const named = (row: Row) => ({ ...row, payeeId: row.payeeId == null ? null : `payee:${payeeNames.get(row.payeeId)}` });
  const by = (key: string) => (a: Row, b: Row) => String(a[key]).localeCompare(String(b[key]));
  const withoutId = ({ id, ...rest }: Row) => (void id, rest);
  return {
    transactions: db.raw("AccountTransaction").map(named).sort(by("id")),
    rules: db
      .raw("BankRule")
      .map(named)
      .map(withoutId)
      .sort((a, b) => `${a.merchantKey} ${a.direction}`.localeCompare(`${b.merchantKey} ${b.direction}`)),
    payees: db.raw("Payee").map(withoutId).sort(by("name")),
  };
}

let a: Seeded; // answered the desktop's way
let b: Seeded; // answered the phone's way

beforeEach(async () => {
  // One fixed moment: a rule created on either side carries the same createdAt.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 14, 30, 15));
  a = await seededStore();
  b = await seededStore();
});

afterEach(() => {
  vi.useRealTimers();
});

const transaction = (db: Seeded, id: string) => db.raw("AccountTransaction").find((row) => row.id === id)!;
const ruleFor = (db: Seeded, merchantKey: string, direction = "OUT") => db.raw("BankRule").find((row) => row.merchantKey === merchantKey && row.direction === direction);
const payeeNamed = (db: Seeded, name: string) => db.raw("Payee").find((row) => row.name === name);

// ── Parity with the desktop ─────────────────────────────────────────────────

describe("an answer given on the phone is what the desktop's inbox writes", () => {
  it("the two databases start out the same (so every difference below would be the answer's)", () => {
    expect(picture(b)).toEqual(picture(a));
  });

  it("Assign with 'From now on': the row, the rule under the row's own name, the other untouched waiting rows, a new payee", async () => {
    await desktop.assign(a, "w-pharmacy-1", { kind: "CATEGORY", categoryItemId: "item-health" }, "rule");
    const { plan, calls } = await phoneAssign(b, "w-pharmacy-1", { picked: "item-health" });

    expect(picture(b)).toEqual(picture(a));
    // …and it is what one expects. The merchant became a payee, first; then ONE batch: the row, the rule, the other row.
    expect(calls).toEqual(["create Payee", "batch 3"]);
    const payee = payeeNamed(b, "Bright Pharmacy")!;
    expect(transaction(b, "w-pharmacy-1")).toMatchObject({ payeeId: payee.id, categoryItemId: "item-health", needsReview: 0, memo: "BRIGHT PHARMACY #114", cleared: 1 });
    expect(ruleFor(b, "bright pharmacy")).toMatchObject({ kind: "CATEGORY", merchantName: "Bright Pharmacy", payeeId: payee.id, categoryItemId: "item-health" });
    // The same merchant waiting in ANOTHER account got the same answer; still pending, as the bank has it.
    expect(transaction(b, "w-pharmacy-2")).toMatchObject({ payeeId: payee.id, categoryItemId: "item-health", needsReview: 0, cleared: 0 });
    // The one the user had written a memo on is theirs: it still waits, untouched.
    expect(transaction(b, "w-pharmacy-3")).toMatchObject({ payeeId: null, categoryItemId: null, needsReview: 1, memo: "for the neighbour" });
    expect(plan.message).toBe("From now on: Bright Pharmacy → Health · 1 more waiting transaction assigned");
  });

  it("Assign with the switch off: just this once — no rule, the other rows keep waiting", async () => {
    await desktop.assign(a, "w-pharmacy-1", { kind: "CATEGORY", categoryItemId: "item-health" }, "once");
    const { plan, calls } = await phoneAssign(b, "w-pharmacy-1", { picked: "item-health", fromNowOn: false });

    expect(picture(b)).toEqual(picture(a));
    expect(calls).toEqual(["create Payee", "batch 1"]);
    expect(transaction(b, "w-pharmacy-1")).toMatchObject({ categoryItemId: "item-health", needsReview: 0 });
    expect(ruleFor(b, "bright pharmacy")).toBeUndefined();
    expect(transaction(b, "w-pharmacy-2")).toMatchObject({ categoryItemId: null, needsReview: 1 });
    expect(plan.message).toBe("Assigned to Health, just this once");
  });

  it("Assign with 'Always ask': the row, and a rule that assigns nothing", async () => {
    await desktop.assign(a, "w-pharmacy-1", { kind: "CATEGORY", categoryItemId: "item-health" }, "ask");
    const { plan } = await phoneAssign(b, "w-pharmacy-1", { picked: "item-health", fromNowOn: false, alwaysAsk: true });

    expect(picture(b)).toEqual(picture(a));
    expect(ruleFor(b, "bright pharmacy")).toMatchObject({ kind: "ASK", categoryItemId: null });
    expect(transaction(b, "w-pharmacy-2")).toMatchObject({ needsReview: 1 });
    expect(plan.message).toBe("Assigned to Health. Bright Pharmacy will always ask.");
  });

  it("the one-tap suggestion: the shop's answer, stored as a second rule under the fuel's own name", async () => {
    await desktop.suggestion(a, "w-fuel");
    const { entry, context } = await read(b);
    const fuel = entry("w-fuel");
    expect(fuel.suggestion).toMatchObject({ match: "close", label: "Same as Corner Market → Groceries" });
    const { writer, calls } = phoneWriter(b);
    const plan = await acceptInboxSuggestion(writer, fuel, context);

    expect(picture(b)).toEqual(picture(a));
    // One batch and nothing before it: the rule's own payee is used, none is made.
    expect(calls).toEqual(["batch 2"]);
    expect(transaction(b, "w-fuel")).toMatchObject({ payeeId: "payee-market", categoryItemId: "item-groceries", needsReview: 0 });
    expect(ruleFor(b, "corner market fuel")).toMatchObject({ kind: "CATEGORY", merchantName: "Corner Market Fuel", payeeId: "payee-market", categoryItemId: "item-groceries" });
    // The shop's own rule is as it was.
    expect(ruleFor(b, "corner market")).toMatchObject({ categoryItemId: "item-groceries" });
    expect(plan.message).toBe("From now on: Corner Market Fuel → Groceries");
  });

  it("…or another Plan item for the fuel: its own rule, the shop's untouched", async () => {
    await desktop.assign(a, "w-fuel", { kind: "CATEGORY", categoryItemId: "item-gas" }, "rule");
    await phoneAssign(b, "w-fuel", { picked: "item-gas" });

    expect(picture(b)).toEqual(picture(a));
    expect(ruleFor(b, "corner market fuel")).toMatchObject({ categoryItemId: "item-gas", payeeId: payeeNamed(b, "Corner Market Fuel")!.id });
    expect(ruleFor(b, "corner market")).toMatchObject({ categoryItemId: "item-groceries", payeeId: "payee-market" });
  });

  it("a paycheck: no Plan item, the memo the Plan reads as payday, and an Income rule for money IN", async () => {
    await desktop.assign(a, "w-gig", { kind: "INCOME" }, "rule");
    const { plan } = await phoneAssign(b, "w-gig", { picked: INCOME_PICK });

    expect(picture(b)).toEqual(picture(a));
    expect(transaction(b, "w-gig")).toMatchObject({ categoryItemId: null, memo: "Income", needsReview: 0, inflowCents: 12000, payeeId: payeeNamed(b, "Side Gig Co")!.id });
    expect(ruleFor(b, "side gig co", "IN")).toMatchObject({ kind: "INCOME", categoryItemId: null });
    expect(plan.message).toBe("From now on: Side Gig Co → Income");
  });

  it("a name that always asks: assigned by hand again, its rule left as it is", async () => {
    await desktop.assign(a, "w-kiosk", { kind: "CATEGORY", categoryItemId: "item-gas" }, "ask");
    // The form opens with the switch OFF and "always ask" ticked for such a name; only the Plan item is picked.
    const { plan, calls } = await phoneAssign(b, "w-kiosk", { picked: "item-gas" });

    expect(picture(b)).toEqual(picture(a));
    // The rule already says "ask" with this payee: nothing is written to it.
    expect(calls).toEqual(["batch 1"]);
    expect(transaction(b, "w-kiosk")).toMatchObject({ payeeId: "payee-kiosk", categoryItemId: "item-gas", needsReview: 0 });
    expect(ruleFor(b, "station kiosk")).toMatchObject({ kind: "ASK", payeeId: "payee-kiosk" });
    expect(plan.learned).toBe(false);
  });

  it("…and turning the switch on for it changes that rule instead of making a second one", async () => {
    await desktop.assign(a, "w-kiosk", { kind: "CATEGORY", categoryItemId: "item-gas" }, "rule");
    await phoneAssign(b, "w-kiosk", { picked: "item-gas", fromNowOn: true });

    expect(picture(b)).toEqual(picture(a));
    expect(b.raw("BankRule").filter((rule) => rule.merchantKey === "station kiosk")).toHaveLength(1);
    expect(ruleFor(b, "station kiosk")).toMatchObject({ id: "rule-kiosk", kind: "CATEGORY", categoryItemId: "item-gas" });
  });

  it("a line without a name: assigned, no payee, and it teaches nothing whatever the switch says", async () => {
    await desktop.assign(a, "w-noname", { kind: "CATEGORY", categoryItemId: "item-health" }, "rule");
    const { plan, calls } = await phoneAssign(b, "w-noname", { picked: "item-health" });

    expect(picture(b)).toEqual(picture(a));
    expect(calls).toEqual(["batch 1"]);
    expect(transaction(b, "w-noname")).toMatchObject({ payeeId: null, categoryItemId: "item-health", needsReview: 0 });
    expect(b.raw("BankRule")).toHaveLength(2);
    expect(plan.message).toBe("Assigned to Health");
  });

  it("a row the bank dropped — Keep: it leaves the inbox and stops being 'pending'", async () => {
    await desktop.dropped(a, "w-hotel", true);
    const { entry } = await read(b);
    const { writer, calls } = phoneWriter(b);
    expect(entry("w-hotel").kind).toBe("dropped");
    expect(await settleDroppedRow(writer, entry("w-hotel"), true)).toBe("Night Owl Hotel was kept.");

    expect(picture(b)).toEqual(picture(a));
    expect(calls).toEqual(["batch 1"]);
    expect(transaction(b, "w-hotel")).toMatchObject({ needsReview: 0, cleared: 1, memo: "deposit for the trip" });
  });

  it("a row the bank dropped — Delete: the row is gone", async () => {
    await desktop.dropped(a, "w-hotel", false);
    const { entry } = await read(b);
    expect(await settleDroppedRow(phoneWriter(b).writer, entry("w-hotel"), false)).toBe("Night Owl Hotel was deleted.");

    expect(picture(b)).toEqual(picture(a));
    expect(transaction(b, "w-hotel")).toBeUndefined();
  });
});

// ── One transaction ─────────────────────────────────────────────────────────

describe("an answer is one transaction", () => {
  it("the batch the phone runs is the API's own translation of the shared plan, operation for operation", async () => {
    const { entry, rules, transactions, itemName } = await read(b);
    const plan = planAssign({ row: entry("w-pharmacy-1").row, choice: { answer: { kind: "CATEGORY", categoryItemId: "item-health" }, payeeId: null, remember: "rule" }, rules, transactions, itemName });
    expect(plan.operations.map((op) => `${op.op} ${op.resource}`)).toEqual(["update AccountTransaction", "create BankRule", "update AccountTransaction"]);
    expect(toStoreOperations(plan.operations).map((op) => `${op.op} ${op.model.name}`)).toEqual(["update AccountTransaction", "create BankRule", "update AccountTransaction"]);
    // A name the data layer does not know is refused before anything is sent.
    expect(() => toStoreOperations([{ op: "delete", resource: "NoSuchThing", id: "x" }])).toThrow(/no model/);
  });

  it("when one of its writes cannot be made, none is: no row changed, no rule left behind", async () => {
    const { entry, context } = await read(b);
    const pharmacy = entry("w-pharmacy-1");
    // Another device deleted the second pharmacy row after this phone read its lists.
    await b.store.remove(model("AccountTransaction"), "w-pharmacy-2");
    const before = picture(b);
    const { writer } = phoneWriter(b);
    // The payee exists already here, so the batch is the only write.
    await b.store.create(model("Payee"), { name: "Bright Pharmacy" });
    const withPayee = picture(b);
    expect(withPayee.transactions).toEqual(before.transactions);

    await expect(assignWaitingRow(writer, pharmacy, { ...startAssignForm(pharmacy, context.payees), picked: "item-health" }, { ...context, payees: await b.list<PayeeRow>("Payee") })).rejects.toThrow();
    // The first row was updated and the rule created INSIDE the transaction — and both were rolled back.
    expect(picture(b)).toEqual(withPayee);
    expect(transaction(b, "w-pharmacy-1")).toMatchObject({ categoryItemId: null, needsReview: 1 });
    expect(ruleFor(b, "bright pharmacy")).toBeUndefined();
  });

  it("an answer that is not complete writes nothing at all — not even the payee", async () => {
    const { entry, context } = await read(b);
    const before = picture(b);
    const { writer, calls } = phoneWriter(b);
    await expect(assignWaitingRow(writer, entry("w-pharmacy-1"), startAssignForm(entry("w-pharmacy-1"), context.payees), context)).rejects.toThrow("Pick a Plan item.");
    // Income for money going out is refused here too, before the shared code would.
    await expect(assignWaitingRow(writer, entry("w-pharmacy-1"), { ...startAssignForm(entry("w-pharmacy-1"), context.payees), picked: INCOME_PICK }, context)).rejects.toThrow("Only money coming in can be Income.");
    expect(calls).toEqual([]);
    expect(picture(b)).toEqual(before);
  });
});

// ── The form ────────────────────────────────────────────────────────────────

describe("the Assign screen's form", () => {
  it("opens with nothing picked, 'From now on' ON, and the merchant as the payee to add", async () => {
    const { entry, payees } = await read(b);
    expect(startAssignForm(entry("w-pharmacy-1"), payees)).toEqual({ picked: "", payeeText: "Bright Pharmacy", fromNowOn: true, alwaysAsk: false });
    // A row that carries a payee (the "always ask" rule's) opens with it — and with the switch off, the box ticked.
    expect(startAssignForm(entry("w-kiosk"), payees)).toEqual({ picked: "", payeeText: "Station Kiosk", fromNowOn: false, alwaysAsk: true });
    // No name from the bank: no payee to start with.
    expect(startAssignForm(entry("w-noname"), payees).payeeText).toBe("");
  });

  it("a payee of the user's whose name is the merchant's is used as it is, whatever its case", async () => {
    await b.store.create(model("Payee"), { name: "BRIGHT pharmacy" });
    const { entry, context } = await read(b);
    expect(startAssignForm(entry("w-pharmacy-1"), context.payees).payeeText).toBe("BRIGHT pharmacy");
    const { plan, calls } = await phoneAssign(b, "w-pharmacy-1", { picked: "item-health" });
    expect(calls).toEqual(["batch 3"]);
    expect(b.raw("Payee").filter((payee) => String(payee.name).toLowerCase() === "bright pharmacy")).toHaveLength(1);
    expect(plan.learned).toBe(true);
  });

  it("what is typed into Payee decides: an existing name is found, a new one is added, an emptied field falls back to the merchant", async () => {
    // Typed: an existing payee, in another case.
    await phoneAssign(b, "w-pharmacy-1", { picked: "item-health", payeeText: "  corner MARKET ", fromNowOn: false });
    expect(transaction(b, "w-pharmacy-1")).toMatchObject({ payeeId: "payee-market" });
    expect(b.raw("Payee")).toHaveLength(2);

    // Typed: a name nobody has yet.
    await phoneAssign(b, "w-fuel", { picked: "item-gas", payeeText: "Pump  No 4", fromNowOn: false });
    expect(transaction(b, "w-fuel")).toMatchObject({ payeeId: payeeNamed(b, "Pump No 4")!.id });

    // Emptied: what the desktop does with its field left empty — the merchant is added.
    await phoneAssign(b, "w-gig", { picked: INCOME_PICK, payeeText: "   ", fromNowOn: false });
    expect(transaction(b, "w-gig")).toMatchObject({ payeeId: payeeNamed(b, "Side Gig Co")!.id });

    // Emptied, and the row carries a payee: that one stays.
    await phoneAssign(b, "w-kiosk", { picked: "item-gas", payeeText: "" });
    expect(transaction(b, "w-kiosk")).toMatchObject({ payeeId: "payee-kiosk" });
  });

  it("says what is picked, what it will be called, and what is still missing", async () => {
    const { entry, itemName, payees } = await read(b);
    const form = startAssignForm(entry("w-gig"), payees);
    expect(assignProblem(entry("w-gig"), form)).toBe("Pick a Plan item.");
    expect(answerOf("")).toBeNull();
    expect(pickedLabel("", itemName)).toBeNull();

    expect(answerOf(INCOME_PICK)).toEqual({ kind: "INCOME" });
    expect(pickedLabel(INCOME_PICK, itemName)).toBe("Income (a paycheck)");
    expect(targetOf(INCOME_PICK, itemName)).toBe("Income");
    expect(assignProblem(entry("w-gig"), { ...form, picked: INCOME_PICK })).toBeNull();
    // Income is for money coming in only.
    expect(assignProblem(entry("w-pharmacy-1"), { ...form, picked: INCOME_PICK })).toBe("Only money coming in can be Income.");

    expect(answerOf("item-gas")).toEqual({ kind: "CATEGORY", categoryItemId: "item-gas" });
    expect(pickedLabel("item-gas", itemName)).toBe("Gas");
    expect(targetOf("item-gas", itemName)).toBe("Gas");

    // The switch and the checkbox together; a row without a name can only be "once".
    expect(rememberOf(entry("w-gig"), { ...form, fromNowOn: true, alwaysAsk: true })).toBe("rule");
    expect(rememberOf(entry("w-gig"), { ...form, fromNowOn: false, alwaysAsk: true })).toBe("ask");
    expect(rememberOf(entry("w-gig"), { ...form, fromNowOn: false, alwaysAsk: false })).toBe("once");
    expect(rememberOf(entry("w-noname"), { ...form, fromNowOn: true })).toBe("once");
  });
});

// ── The counts ──────────────────────────────────────────────────────────────

describe("how many wait", () => {
  it("per open account and in all — a closed account's rows are not counted on the phone", async () => {
    const transactions = await b.list<LedgerRow>("AccountTransaction");
    const accounts = await b.list<{ id: string; name: string; closed?: boolean }>("Account");
    const counts = waitingCounts(transactions, accounts);
    // Checking: pharmacy 1 and 3, fuel, gig, kiosk, no-name, hotel. Savings: pharmacy 2. The closed card's row: left out.
    expect(Object.fromEntries(counts.byAccount)).toEqual({ "acc-checking": 7, "acc-savings": 1 });
    expect(counts.total).toBe(8);
    // The shared rule would count it (the desktop shows closed accounts' rows where it lists them).
    expect(inboxRows(transactions)).toHaveLength(9);

    await phoneAssign(b, "w-pharmacy-1", { picked: "item-health" });
    const after = waitingCounts(await b.list<LedgerRow>("AccountTransaction"), accounts);
    // The answer took the checking row AND the savings row out; the savings account has nothing left.
    expect(Object.fromEntries(after.byAccount)).toEqual({ "acc-checking": 6 });
    expect(after.total).toBe(6);
  });
});
