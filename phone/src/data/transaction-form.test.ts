// @vitest-environment node
/**
 * The phone's transaction form (transaction-form.ts), pinned.
 *
 * The one promise that matters: a purchase logged on the phone is stored
 * EXACTLY as the same purchase entered in the desktop's Add Transaction
 * dialog — same columns, same cents, same date encoding — so every number
 * the desktop and the phone compute from it agrees. The "parity" tests write
 * both ways into a real database (node:sqlite, the app's own schema, the
 * shared DataStore) and compare the stored rows byte for byte.
 *
 * Also pinned: the form's rules (an inflow has no category, an outflow needs
 * one), payees by name, which rows the phone will not edit, and the shared
 * category list the form's picker shows.
 *
 * Generic data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { DataStore, createDatabase, resolveModel } from "../../../shared/data";
import type { Record_, Row, SqlConnection, SqlValue } from "../../../shared/data";
import { computeAvailableByItemId, groupCategoryItems } from "../../../renderer/lib/category-picker";
import { emptyTransactionState, stateToValues, valuesToState } from "../../../renderer/lib/transaction-form";
import { asApiRows, runCreateOnce } from "./queries";
import {
  defaultAccountId,
  emptyForm,
  findPayeeByName,
  formFromRow,
  formProblem,
  openAccounts,
  rowKind,
  sanitizeAmount,
  saveTransaction,
  suggestPayees,
  transactionValues,
  type PhoneTransactionForm,
  type TransactionRow,
  type TransactionWriter,
} from "./transaction-form";

// ── A real database to write into ───────────────────────────────────────────

const model = (name: string) => resolveModel(name)!;

/** An in-memory database with the app's schema and the shared DataStore on top. */
async function freshStore() {
  const db = new DatabaseSync(":memory:");
  const connection: SqlConnection = {
    exec: async (sql: string, params: SqlValue[] = []) => db.prepare(sql).all(...(params as never[])) as Row[],
    close: async () => db.close(),
  };
  await createDatabase(connection);
  const store = new DataStore(connection);
  /** What `useWriter` gives the form, without React. */
  const writer: TransactionWriter & { remove(resource: string, id: string): Promise<void> } = {
    create: (resource, values) => store.create(model(resource), values),
    createOnce: (resource, id, values) => runCreateOnce(store, resource, id, values),
    update: (resource, id, values) => store.update(model(resource), id, values),
    remove: (resource, id) => store.remove(model(resource), id),
  };
  /** The stored row, raw: exactly the bytes in the table. */
  const stored = (table: string, id: string) => db.prepare(`SELECT * FROM "${table}" WHERE "id" = ?`).get(id) as Row;
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS n FROM "${table}"`).get() as Row).n);
  const list = async <T>(resource: string) => asApiRows<T>((await store.list(model(resource))).items);
  return { store, writer, stored, count, list };
}

/** A stored row without its id (two rows written separately never share one). */
const withoutId = (row: Row) => {
  const { id, ...rest } = row;
  void id;
  return rest;
};

let ctx: Awaited<ReturnType<typeof freshStore>>;
let checking: Record_;
let savings: Record_;
let groceries: Record_;

beforeEach(async () => {
  // One fixed moment, so "today" and the time of day are the same on both paths.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 5, 14, 30, 15));
  ctx = await freshStore();
  savings = await ctx.store.create(model("Account"), { name: "Savings", sortOrder: 1 });
  checking = await ctx.store.create(model("Account"), { name: "Checking", sortOrder: 2 });
  const group = await ctx.store.create(model("BudgetCategoryGroup"), { name: "Everyday", sortOrder: 0 });
  groceries = await ctx.store.create(model("BudgetCategoryItem"), { groupId: group.id, name: "Groceries", sourceType: "CUSTOM", sortOrder: 0 });
});

afterEach(() => {
  vi.useRealTimers();
});

const form = (patch: Partial<PhoneTransactionForm> = {}): PhoneTransactionForm => ({
  ...emptyForm(String(checking.id)),
  amount: "23.40",
  categoryItemId: String(groceries.id),
  ...patch,
});

// ── Parity with the desktop ─────────────────────────────────────────────────

describe("a transaction saved on the phone is the row the desktop's dialog writes", () => {
  it("an outflow with an existing payee, a category and a memo", async () => {
    const payee = await ctx.store.create(model("Payee"), { name: "Corner shop" });

    // The desktop: Add Transaction → category picked, Outflow typed → stateToValues → POST → store.create.
    const desktop = await ctx.store.create(
      model("AccountTransaction"),
      stateToValues(
        { ...emptyTransactionState(), payeeId: String(payee.id), categoryItemId: String(groceries.id), memo: " milk and bread ", outflow: "23.40" },
        String(checking.id),
      ),
    );
    // The phone: the same purchase through its own form.
    const phone = await saveTransaction(ctx.writer, form({ payeeText: "corner SHOP", memo: " milk and bread " }), await ctx.list("Payee"), null);

    const a = ctx.stored("AccountTransaction", String(desktop.id));
    const b = ctx.stored("AccountTransaction", String(phone.id));
    expect(withoutId(b)).toEqual(withoutId(a));
    // …and it is the row one expects: cents, the trimmed memo, the flags.
    expect(b).toMatchObject({
      accountId: checking.id,
      payeeId: payee.id,
      categoryItemId: groceries.id,
      memo: "milk and bread",
      inflowCents: 0,
      outflowCents: 2340,
      isAdjustment: 0,
      cleared: 1,
    });
    // The date is stored as milliseconds: the chosen day with the time of entry.
    expect(typeof b.date).toBe("number");
    expect(new Date(Number(b.date)).toISOString()).toBe(`2026-12-05T${new Date().toISOString().slice(11)}`);
    // No second payee was made for a name that only differs in case.
    expect(ctx.count("Payee")).toBe(1);
  });

  it("an inflow (a paycheck): no category, whatever the form held before the switch", async () => {
    const desktop = await ctx.store.create(
      model("AccountTransaction"),
      stateToValues({ ...emptyTransactionState(), memo: "Income", inflow: "700" }, String(checking.id)),
    );
    const phone = await saveTransaction(ctx.writer, form({ direction: "in", amount: "700", memo: "Income" }), [], null);
    expect(withoutId(ctx.stored("AccountTransaction", String(phone.id)))).toEqual(withoutId(ctx.stored("AccountTransaction", String(desktop.id))));
    expect(ctx.stored("AccountTransaction", String(phone.id))).toMatchObject({ inflowCents: 70000, outflowCents: 0, categoryItemId: null, payeeId: null });
  });

  it("an edit: the same UPDATE values, and an unchanged date keeps its time of day", async () => {
    const original = (await ctx.store.create(model("AccountTransaction"), {
      accountId: checking.id,
      date: "2026-12-01T09:15:00.000Z",
      categoryItemId: groceries.id,
      outflowCents: 1000,
    })) as Record_;
    const [row] = (await ctx.list<TransactionRow>("AccountTransaction")).filter((t) => t.id === original.id);

    // The desktop's Edit dialog: valuesToState → change the amount → stateToValues.
    const desktopValues = stateToValues({ ...valuesToState(row), outflow: "12.5" }, String(checking.id));
    // The phone's: formFromRow → change the amount → transactionValues.
    const phoneForm = { ...formFromRow(row, []), amount: "12.5" };
    expect(transactionValues(phoneForm, null)).toEqual(desktopValues);
    expect(desktopValues.date).toBe("2026-12-01T09:15:00.000Z");

    await saveTransaction(ctx.writer, phoneForm, [], String(original.id));
    expect(ctx.stored("AccountTransaction", String(original.id))).toMatchObject({ outflowCents: 1250, date: Date.parse("2026-12-01T09:15:00.000Z") });
    expect(ctx.count("AccountTransaction")).toBe(1);

    // Moving it to another day takes the time of the edit, as on the desktop.
    const moved = { ...formFromRow(row, []), date: "2026-12-03" };
    expect(transactionValues(moved, null)).toEqual(stateToValues({ ...valuesToState(row), date: "2026-12-03" }, String(checking.id)));
    expect(transactionValues(moved, null).date).toBe(`2026-12-03T${new Date().toISOString().slice(11)}`);
  });

  it("an edit can move the transaction to another account", async () => {
    const original = await ctx.store.create(model("AccountTransaction"), { accountId: checking.id, categoryItemId: groceries.id, outflowCents: 500 });
    const [row] = await ctx.list<TransactionRow>("AccountTransaction");
    await saveTransaction(ctx.writer, { ...formFromRow(row, []), accountId: String(savings.id) }, [], String(original.id));
    expect(ctx.stored("AccountTransaction", String(original.id)).accountId).toBe(savings.id);
  });

  it("a purchase the bank still shows as pending stays pending when it is edited here", async () => {
    // As the bank import writes it (made-up): pending = cleared false, linked by the bank's id.
    const imported = await ctx.store.create(model("AccountTransaction"), {
      accountId: checking.id,
      date: "2026-12-19T18:00:00.000Z",
      memo: "CORNER MARKET #2409",
      outflowCents: 2340,
      cleared: false,
      bankTransactionId: "made-up-bank-id",
      bankDescription: "CORNER MARKET #2409",
      bankMerchant: "Corner Market",
      importedAt: "2026-12-19T18:00:00.000Z",
      needsReview: true,
    });
    const [row] = (await ctx.list<TransactionRow>("AccountTransaction")).filter((t) => t.id === imported.id);
    // The form alone would say "posted": that is what a typed row gets.
    expect(transactionValues(formFromRow(row, []), null).cleared).toBe(true);

    await saveTransaction(ctx.writer, { ...formFromRow(row, []), categoryItemId: String(groceries.id) }, [], String(imported.id), row);
    // Still pending, still the bank's row — and out of the inbox, because it has its Plan item now.
    expect(ctx.stored("AccountTransaction", String(imported.id))).toMatchObject({ cleared: 0, needsReview: 0, categoryItemId: groceries.id, bankTransactionId: "made-up-bank-id" });
  });

  it("a purchase the bank posts while the form is open keeps its final amount and stays posted", async () => {
    const pending = await ctx.store.create(model("AccountTransaction"), {
      accountId: checking.id,
      outflowCents: 4000,
      memo: "CITY DINER 12",
      cleared: false,
      bankTransactionId: "made-up-pending",
      bankDescription: "CITY DINER 12",
      importedAt: new Date(2026, 11, 5).toISOString(),
      needsReview: true,
    });
    const [opened] = await ctx.list<TransactionRow>("AccountTransaction");
    const typing = { ...formFromRow(opened, []), categoryItemId: String(groceries.id) };
    // The posting arrives with the tip, under its own id.
    await ctx.store.update(model("AccountTransaction"), String(pending.id), { outflowCents: 4800, cleared: true, bankTransactionId: "made-up-posted" });

    await saveTransaction(ctx.writer, typing, [], String(pending.id), opened);
    expect(ctx.stored("AccountTransaction", String(pending.id))).toMatchObject({ outflowCents: 4800, cleared: 1, categoryItemId: groceries.id, needsReview: 0 });
  });

  it("a typed row is saved exactly as before when the row is passed along", async () => {
    const typed = await ctx.store.create(model("AccountTransaction"), { accountId: checking.id, categoryItemId: groceries.id, outflowCents: 500 });
    const [row] = (await ctx.list<TransactionRow>("AccountTransaction")).filter((t) => t.id === typed.id);
    const form = { ...formFromRow(row, []), amount: "6" };
    await saveTransaction(ctx.writer, form, [], String(typed.id), row);
    expect(ctx.stored("AccountTransaction", String(typed.id))).toMatchObject({ outflowCents: 600, cleared: 1 });
  });
});

// ── A save whose answer got lost ────────────────────────────────────────────

describe("saving again after the answer got lost", () => {
  it("lands on the row the first save already stored, with what the form says now", async () => {
    const id = "form-1";
    // The first save is stored, but the phone never hears back.
    const lossy: TransactionWriter = {
      ...ctx.writer,
      createOnce: async (resource, rowId, values) => {
        await ctx.writer.createOnce(resource, rowId, values);
        throw new Error("Failed to fetch");
      },
    };
    await expect(saveTransaction(lossy, form(), [], null, null, id)).rejects.toThrow("Failed to fetch");
    expect(ctx.count("AccountTransaction")).toBe(1);

    await saveTransaction(ctx.writer, form({ amount: "24.40" }), [], null, null, id);
    expect(ctx.count("AccountTransaction")).toBe(1);
    expect(ctx.stored("AccountTransaction", id)).toMatchObject({ outflowCents: 2440 });
  });

  it("two forms are two purchases", async () => {
    await saveTransaction(ctx.writer, form(), [], null);
    await saveTransaction(ctx.writer, form(), [], null);
    expect(ctx.count("AccountTransaction")).toBe(2);
  });
});

// ── Payees ──────────────────────────────────────────────────────────────────

describe("payees", () => {
  it("a new name becomes a Payee on save; the same name later is found, not made again", async () => {
    const first = await saveTransaction(ctx.writer, form({ payeeText: "  Farm stand " }), await ctx.list("Payee"), null);
    const payees = await ctx.list<{ id: string; name: string }>("Payee");
    expect(payees.map((p) => p.name)).toEqual(["Farm stand"]);
    expect(first.payeeId).toBe(payees[0].id);

    const second = await saveTransaction(ctx.writer, form({ payeeText: "farm STAND" }), payees, null);
    expect(second.payeeId).toBe(payees[0].id);
    expect(ctx.count("Payee")).toBe(1);
  });

  it("no payee typed: none is made and the row has none", async () => {
    const saved = await saveTransaction(ctx.writer, form({ payeeText: "   " }), [], null);
    expect(saved.payeeId).toBeNull();
    expect(ctx.count("Payee")).toBe(0);
  });

  it("a form that cannot be saved writes nothing — not even the new payee", async () => {
    await expect(saveTransaction(ctx.writer, form({ payeeText: "Never saved", amount: "" }), [], null)).rejects.toThrow("Enter an amount.");
    expect(ctx.count("Payee")).toBe(0);
    expect(ctx.count("AccountTransaction")).toBe(0);
  });

  it("finds by name ignoring case and outer spaces", () => {
    const payees = [{ id: "1", name: "Corner shop" }];
    expect(findPayeeByName(payees, " corner SHOP ")?.id).toBe("1");
    expect(findPayeeByName(payees, "Corner")).toBeNull();
    expect(findPayeeByName(payees, "")).toBeNull();
  });

  it("suggests the most recently used first, then by what is typed", () => {
    const payees = [
      { id: "a", name: "Bakery" },
      { id: "b", name: "Corner shop" },
      { id: "c", name: "Bike shop" },
      { id: "d", name: "Never used" },
    ];
    const txns = [
      { payeeId: "a", date: "2026-11-01T10:00:00.000Z" },
      { payeeId: "b", date: "2026-12-04T10:00:00.000Z" },
      { payeeId: "c", date: "2026-11-20T10:00:00.000Z" },
      { payeeId: "a", date: "2026-11-25T10:00:00.000Z" },
      { payeeId: null, date: "2026-12-05T10:00:00.000Z" },
    ];
    // Nothing typed: by last use, unused payees left out.
    expect(suggestPayees(payees, txns, "").map((p) => p.name)).toEqual(["Corner shop", "Bakery", "Bike shop"]);
    expect(suggestPayees(payees, txns, "", 2)).toHaveLength(2);
    // Typing: names that start with it first, then names that contain it.
    expect(suggestPayees(payees, txns, "b").map((p) => p.name)).toEqual(["Bakery", "Bike shop"]);
    expect(suggestPayees(payees, txns, "shop").map((p) => p.name)).toEqual(["Bike shop", "Corner shop"]);
    // The exact name is already typed: nothing more to offer for it.
    expect(suggestPayees(payees, txns, "bakery")).toEqual([]);
  });
});

// ── The form's rules ────────────────────────────────────────────────────────

describe("the form", () => {
  it("starts as an outflow, today, on the given account", () => {
    expect(emptyForm("acc-1")).toEqual({ direction: "out", amount: "", payeeText: "", categoryItemId: null, memo: "", date: "2026-12-05", accountId: "acc-1" });
  });

  it("names the first thing that is missing", () => {
    expect(formProblem(form())).toBeNull();
    expect(formProblem(form({ amount: "" }))).toBe("Enter an amount.");
    expect(formProblem(form({ amount: "0.00" }))).toBe("Enter an amount.");
    expect(formProblem(form({ accountId: "" }))).toBe("Pick an account.");
    expect(formProblem(form({ categoryItemId: null }))).toBe("Pick a category.");
    expect(formProblem(form({ date: "" }))).toBe("Pick a date.");
    // An inflow needs no category.
    expect(formProblem(form({ direction: "in", categoryItemId: null }))).toBeNull();
  });

  it("an inflow never carries a category, even when one was picked before the switch", () => {
    const values = transactionValues(form({ direction: "in", amount: "50" }), null);
    expect(values).toMatchObject({ categoryItemId: null, inflowCents: 5000, outflowCents: 0 });
  });

  it("keeps the amount field a plain positive number with two decimals", () => {
    expect(sanitizeAmount("12.345")).toBe("12.34");
    expect(sanitizeAmount("1,5")).toBe("1.5");
    expect(sanitizeAmount("-7")).toBe("7");
    expect(sanitizeAmount(".5")).toBe("0.5");
    expect(sanitizeAmount("1.2.3")).toBe("1.23");
    expect(sanitizeAmount("$ 40 dollars")).toBe("40");
    expect(sanitizeAmount("")).toBe("");
  });

  it("opens an existing row with its payee's name, its amount to the cent and its direction", () => {
    const row: TransactionRow = { id: "t1", accountId: "acc-1", date: "2026-12-01T09:15:00.000Z", payeeId: "p1", categoryItemId: "c1", memo: "weekly shop", inflowCents: 0, outflowCents: 2350 };
    expect(formFromRow(row, [{ id: "p1", name: "Corner shop" }])).toEqual({
      direction: "out",
      amount: "23.50",
      payeeText: "Corner shop",
      categoryItemId: "c1",
      memo: "weekly shop",
      date: "2026-12-01",
      accountId: "acc-1",
      originalDateIso: "2026-12-01T09:15:00.000Z",
    });
    expect(formFromRow({ ...row, inflowCents: 70000, outflowCents: 0, categoryItemId: null, payeeId: null }, [])).toMatchObject({ direction: "in", amount: "700.00", payeeText: "" });
  });
});

// ── Accounts and row kinds ──────────────────────────────────────────────────

describe("accounts and rows", () => {
  it("the + starts on Checking; without one, on the first open account", () => {
    const accounts = [
      { id: "s", name: "Savings", sortOrder: 0 },
      { id: "c", name: " checking ", sortOrder: 1 },
      { id: "x", name: "Old", sortOrder: 2, closed: true },
    ];
    expect(defaultAccountId(accounts)).toBe("c");
    expect(defaultAccountId(accounts.filter((a) => a.id !== "c"))).toBe("s");
    expect(defaultAccountId([{ id: "x", name: "Checking", closed: true }])).toBeNull();
    expect(openAccounts(accounts).map((a) => a.id)).toEqual(["s", "c"]);
  });

  it("tells transfers and balance adjustments from ordinary rows the way the desktop's ledger does", () => {
    expect(rowKind({ isAdjustment: true, categoryItemId: null, memo: null })).toBe("adjustment");
    expect(rowKind({ categoryItemId: null, memo: "Transfer to Savings" })).toBe("transfer");
    expect(rowKind({ categoryItemId: null, memo: "Transfer from Checking: rent" })).toBe("transfer");
    // A categorised row is never a transfer, whatever its memo says.
    expect(rowKind({ categoryItemId: "c1", memo: "Transfer to the landlord" })).toBe("normal");
    expect(rowKind({ categoryItemId: null, memo: "Income" })).toBe("normal");
    expect(rowKind({ categoryItemId: null, memo: null })).toBe("normal");
  });
});

// ── The shared category list ────────────────────────────────────────────────

describe("the category picker's data (renderer/lib/category-picker.ts, shared with the desktop)", () => {
  const groups = [
    { id: "g1", name: "Bills", sortOrder: 0 },
    { id: "g2", name: "Everyday", sortOrder: 1 },
    { id: "g3", name: "Empty group", sortOrder: 2 },
  ];
  const subsections = [
    { id: "s1", groupId: "g2", name: "Food", sortOrder: 1 },
    { id: "s2", groupId: "g2", name: "Nothing in it", sortOrder: 3 },
  ];
  const items = [
    { id: "i1", groupId: "g1", subsectionId: null, name: "Rent", sortOrder: 0 },
    { id: "i2", groupId: "g2", subsectionId: null, name: "Fuel", sortOrder: 2 },
    { id: "i3", groupId: "g2", subsectionId: "s1", name: "Groceries", sortOrder: 1 },
    { id: "i4", groupId: "g2", subsectionId: "s1", name: "Lunch", sortOrder: 0 },
    { id: "i5", groupId: "g2", subsectionId: null, name: "Pocket money", sortOrder: 0 },
  ];

  it("lists the Plan's items in the Plan's order: direct items and subsections by sortOrder, empty groups left out", () => {
    const sections = groupCategoryItems(groups, items, subsections);
    expect(sections.map((s) => s.groupName)).toEqual(["Bills", "Everyday"]);
    const everyday = sections[1].rows.map((row) =>
      row.kind === "item" ? row.item.name : `${row.subsection.name}: ${row.items.map((i: { name: string }) => i.name).join(", ")}`,
    );
    expect(everyday).toEqual(["Pocket money", "Food: Lunch, Groceries", "Fuel", "Nothing in it: "]);
  });

  it("available = what was assigned, month after month, minus what was spent — as of this month", () => {
    const months = [
      { categoryItemId: "i3", month: "2026-11-01T00:00:00.000Z", assignedCents: 20000 },
      { categoryItemId: "i3", month: "2026-12-01T00:00:00.000Z", assignedCents: 10000 },
      { categoryItemId: "i2", month: "2026-12-01T00:00:00.000Z", assignedCents: 4000 },
    ];
    const txns = [
      { categoryItemId: "i3", date: "2026-11-10T12:00:00.000Z", inflowCents: 0, outflowCents: 15000 },
      { categoryItemId: "i3", date: "2026-12-02T12:00:00.000Z", inflowCents: 0, outflowCents: 2500 },
      { categoryItemId: "i2", date: "2026-12-03T12:00:00.000Z", inflowCents: 0, outflowCents: 5500 },
    ];
    const available = computeAvailableByItemId(items, months, txns, new Date(Date.UTC(2026, 11, 5)));
    // Groceries: 200 − 150 = 50 carried into December, + 100 − 25.
    expect(available.get("i3")).toBe(12500);
    // Fuel: overspent this month.
    expect(available.get("i2")).toBe(-1500);
    // Nothing assigned, nothing spent.
    expect(available.get("i1")).toBe(0);
  });
});
