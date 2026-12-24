/**
 * transaction-form.ts — the logic of the phone's Add / Edit Transaction form,
 * with no React in it (plans/phone-app.md, piece 4).
 *
 * The phone's form LOOKS different from the desktop's (an Outflow / Inflow
 * switch and one amount, instead of the category deciding which of two amount
 * fields shows), but it must WRITE the same row. So everything that decides
 * what is written goes through the desktop's own functions in
 * renderer/lib/transaction-form.ts: this file only translates the phone's
 * fields into the desktop's form state and hands that to `stateToValues`.
 * Pinned by transaction-form.test.ts, which writes the same purchase both
 * ways into a real database and compares the rows.
 *
 * The rules the desktop's form enforces through its layout, kept here:
 *   - an inflow has no category (it funds Ready to Assign);
 *   - an outflow has one;
 *   - a new payee name becomes a Payee row, matched case-insensitively
 *     against the existing ones first.
 * Transfers and balance adjustments are shown on the phone but never created
 * or edited there (the plan: transactions only; a transfer is two rows and an
 * adjustment belongs to the account dialogs on the desktop).
 */
import { bankEditPatch, rowBadges } from "../../../renderer/lib/bank-inbox";
import type { LedgerRow } from "../../../renderer/lib/bank-matching";
import {
  emptyTransactionState,
  stateToValues,
  valuesToState,
  type TransactionFormState,
} from "../../../renderer/lib/transaction-form";
import { toCents } from "../../../renderer/lib/cents";
import { cuid } from "../../../shared/data";

export type Direction = "out" | "in";

/** What the phone's form holds while the user types. */
export interface PhoneTransactionForm {
  direction: Direction;
  /** As typed: digits and at most one dot ("12.5"). */
  amount: string;
  /** The payee's NAME as typed or picked; resolved to an id (or a new Payee) on Save. */
  payeeText: string;
  categoryItemId: string | null;
  memo: string;
  /** Local calendar date, YYYY-MM-DD (what `<input type="date">` holds). */
  date: string;
  accountId: string;
  /** Editing only: the row's stored timestamp, so an unchanged date keeps its time of day. */
  originalDateIso?: string;
}

export interface PayeeRow {
  id: string;
  name: string;
}

export interface AccountRow {
  id: string;
  name: string;
  closed?: boolean;
  sortOrder?: number;
}

/** The fields of an AccountTransaction row this file reads. */
export interface TransactionRow {
  id: string;
  accountId: string;
  date: string;
  payeeId: string | null;
  categoryItemId: string | null;
  categoryName?: string | null;
  memo: string | null;
  inflowCents: number;
  outflowCents: number;
  isAdjustment?: boolean;
}

// ── Which rows the phone may edit ───────────────────────────────────────────

export type RowKind = "normal" | "transfer" | "adjustment";

/**
 * The desktop's ledger tells the three kinds apart exactly like this
 * (AccountLedger.tsx): an adjustment carries the flag; a transfer leg has no
 * category and a memo that starts with "Transfer to " / "Transfer from ".
 */
export function rowKind(txn: Pick<TransactionRow, "isAdjustment" | "categoryItemId" | "memo">): RowKind {
  if (txn.isAdjustment) return "adjustment";
  const memo = txn.memo ?? "";
  if (!txn.categoryItemId && (memo.startsWith("Transfer to ") || memo.startsWith("Transfer from "))) return "transfer";
  return "normal";
}

// ── Accounts ────────────────────────────────────────────────────────────────

/** Open accounts in the sider's order. */
export function openAccounts<T extends AccountRow>(accounts: readonly T[]): T[] {
  return accounts.filter((a) => !a.closed).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

/**
 * The account the "+" starts on outside a ledger: the one called "Checking"
 * (the user's decision of Nov 2 2026), else the first open account.
 */
export function defaultAccountId(accounts: readonly AccountRow[]): string | null {
  const open = openAccounts(accounts);
  const checking = open.find((a) => a.name.trim().toLowerCase() === "checking");
  return (checking ?? open[0])?.id ?? null;
}

// ── The form ────────────────────────────────────────────────────────────────

/** A blank form: an outflow, today, on the given account. */
export function emptyForm(accountId: string): PhoneTransactionForm {
  return {
    direction: "out",
    amount: "",
    payeeText: "",
    categoryItemId: null,
    memo: "",
    date: emptyTransactionState().date,
    accountId,
  };
}

/** Cents → what the amount field shows when a row is opened ("12.50"). */
function amountText(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** An existing row → the form (Edit). Goes through the desktop's `valuesToState` for the date handling. */
export function formFromRow(txn: TransactionRow, payees: readonly PayeeRow[]): PhoneTransactionForm {
  const state = valuesToState(txn);
  const direction: Direction = txn.inflowCents > 0 && !(txn.outflowCents > 0) ? "in" : "out";
  return {
    direction,
    amount: amountText(direction === "in" ? txn.inflowCents : txn.outflowCents),
    payeeText: payees.find((p) => p.id === txn.payeeId)?.name ?? "",
    categoryItemId: state.categoryItemId,
    memo: state.memo,
    date: state.date,
    accountId: txn.accountId,
    originalDateIso: state.originalDateIso,
  };
}

/**
 * Keep what is typed into the amount field a plain positive number: digits,
 * one dot, two decimals. The field uses the phone's decimal keypad, but a
 * paste or a hardware keyboard can still bring anything.
 */
export function sanitizeAmount(text: string): string {
  let out = "";
  let dot = false;
  let decimals = 0;
  for (const ch of text.replace(",", ".")) {
    if (ch >= "0" && ch <= "9") {
      if (dot && decimals >= 2) continue;
      if (dot) decimals += 1;
      out += ch;
    } else if (ch === "." && !dot) {
      dot = true;
      out += out === "" ? "0." : ".";
    }
  }
  return out;
}

/** Why the form cannot be saved yet, or null when it can. The first problem only. */
export function formProblem(form: PhoneTransactionForm): string | null {
  if (toCents(form.amount) <= 0) return "Enter an amount.";
  if (!form.accountId) return "Pick an account.";
  if (form.direction === "out" && !form.categoryItemId) return "Pick a category.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return "Pick a date.";
  return null;
}

// ── Payees ──────────────────────────────────────────────────────────────────

/** The existing payee a typed name means: same name, ignoring case and outer spaces. */
export function findPayeeByName<T extends PayeeRow>(payees: readonly T[], text: string): T | null {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return null;
  return payees.find((p) => p.name.trim().toLowerCase() === wanted) ?? null;
}

/**
 * Payees to offer under the field. With nothing typed: the ones used most
 * recently (newest transaction first). While typing: names that START with
 * the text, then names that contain it. Never the exact name already typed.
 */
export function suggestPayees<T extends PayeeRow>(
  payees: readonly T[],
  transactions: readonly Pick<TransactionRow, "payeeId" | "date">[],
  text: string,
  limit = 6,
): T[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) {
    const lastUsed = new Map<string, string>();
    for (const t of transactions) {
      if (!t.payeeId) continue;
      const seen = lastUsed.get(t.payeeId);
      if (!seen || String(t.date) > seen) lastUsed.set(t.payeeId, String(t.date));
    }
    return payees
      .filter((p) => lastUsed.has(p.id))
      .sort((a, b) => (lastUsed.get(b.id)! > lastUsed.get(a.id)! ? 1 : -1))
      .slice(0, limit);
  }
  const starts: T[] = [];
  const contains: T[] = [];
  for (const p of payees) {
    const name = p.name.toLowerCase();
    if (name === wanted) continue;
    if (name.startsWith(wanted)) starts.push(p);
    else if (name.includes(wanted)) contains.push(p);
  }
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  return [...starts.sort(byName), ...contains.sort(byName)].slice(0, limit);
}

// ── What gets written ───────────────────────────────────────────────────────

/** The phone's form as the desktop's form state (the payee already resolved to an id). */
export function toDesktopState(form: PhoneTransactionForm, payeeId: string | null): TransactionFormState {
  const out = form.direction === "out";
  return {
    date: form.date,
    payeeId,
    // The desktop's rule: only an outflow carries a category.
    categoryItemId: out ? form.categoryItemId : null,
    transferAccountId: null,
    memo: form.memo,
    inflow: out ? "" : form.amount,
    outflow: out ? form.amount : "",
    originalDateIso: form.originalDateIso,
  };
}

/**
 * The AccountTransaction values to create or update — exactly what the
 * desktop's Add / Edit Transaction dialogs send (`stateToValues`).
 */
export function transactionValues(form: PhoneTransactionForm, payeeId: string | null) {
  return stateToValues(toDesktopState(form, payeeId), form.accountId);
}

/** The functions `saveTransaction` writes with (the data layer, injected so tests can run it on a real store). */
export interface TransactionWriter {
  create(resource: string, values: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Create under an id chosen here; the same id again changes that row instead of adding another (queries.ts). */
  createOnce(resource: string, id: string, values: Record<string, unknown>): Promise<Record<string, unknown>>;
  update(resource: string, id: string, values: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/**
 * Save the form: create the payee first when the typed name is new (the
 * desktop does the same, when its payee field loses focus), then create or
 * update the transaction. Returns the saved row.
 *
 * A new payee that was created before a failing transaction write stays —
 * harmless (it is a name in a list), and the retry then finds it by name.
 *
 * `newId` is the id a NEW transaction gets: one per opened form, made when it
 * opens. On a weak connection the row can be stored while its answer is lost;
 * the form then says "Not saved" and Save is tapped again. With the same id
 * the second save lands on the same row, where it used to make a second
 * purchase.
 *
 * `before` is the row being edited, as it was WHEN THE FORM WAS FILLED. It
 * matters for a row that came from the BANK (plans/bank-import.md): only what
 * was changed in the form is written, so a posting that arrived meanwhile
 * keeps its final amount, and a waiting row that gets its Plan item here
 * leaves the inbox — the desktop's edit form does the same, with the same
 * function (`bankEditPatch`). A typed row is saved whole.
 */
export async function saveTransaction(
  writer: TransactionWriter,
  form: PhoneTransactionForm,
  payees: readonly PayeeRow[],
  editingId: string | null,
  before: TransactionRow | null = null,
  newId: string = cuid(),
): Promise<Record<string, unknown>> {
  const problem = formProblem(form);
  if (problem) throw new Error(problem);

  let payeeId: string | null = null;
  const name = form.payeeText.trim();
  if (name) {
    const existing = findPayeeByName(payees, name);
    payeeId = existing ? existing.id : String((await writer.create("Payee", { name })).id);
  }
  const values = transactionValues(form, payeeId);
  if (!editingId) return writer.createOnce("AccountTransaction", newId, values);
  const row = before as unknown as LedgerRow | null;
  if (!before || !row || !rowBadges(row).bank) return writer.update("AccountTransaction", editingId, values);
  const opened = transactionValues(formFromRow(before, payees), before.payeeId);
  return writer.update("AccountTransaction", editingId, bankEditPatch(row, opened, values));
}
