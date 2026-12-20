/**
 * inbox.ts — the phone's bank inbox, with no React in it
 * (plans/bank-import.md → step 5 part 2).
 *
 * A bank transaction the import could not assign waits for the user
 * (`AccountTransaction.needsReview`). On the desktop it is answered in the
 * block above an account's table; on the phone in the block at the top of the
 * Cash tab and of an account's ledger, and on the Assign screen.
 *
 * NOTHING HERE DECIDES WHAT AN ANSWER WRITES. Which rows wait, what a row
 * offers, and the writes behind every answer come from the desktop's own
 * file, renderer/lib/bank-inbox.ts (`describeInboxRow`, `planAssign`,
 * `planAcceptSuggestion`, `keepDroppedOperations`, `deleteDroppedOperations`).
 * This file is the phone's hands around it:
 *
 *   - the phone's form holds the payee as TEXT (like its transaction form),
 *     so the name is turned into a payee id — or a new Payee — first;
 *   - the planned operations go to the database as ONE batch, one
 *     transaction, exactly like the desktop's `POST /api/batch`
 *     (queries.ts → Writer.batch).
 *
 * So an answer given on the phone is the answer the desktop would have
 * written: the same row values, the same BankRule under the same key, the
 * same other waiting rows answered with it. Pinned by inbox.test.ts, which
 * gives every kind of answer both ways into two real databases and compares
 * the tables.
 */
import {
  INCOME_CHOICE_LABEL,
  defaultPayee,
  deleteDroppedOperations,
  droppedSettledMessage,
  inboxCounts,
  keepDroppedOperations,
  planAcceptSuggestion,
  planAssign,
  rememberFor,
  type AssignPlan,
  type InboxAnswer,
  type InboxEntry,
  type InboxRemember,
  type ItemNamer,
} from "../../../renderer/lib/bank-inbox";
import type { BankRuleRow, LedgerRow } from "../../../renderer/lib/bank-matching";
import type { BatchOperation } from "../../../renderer/lib/batch-api";
import { findPayeeByName, type AccountRow, type PayeeRow } from "./transaction-form";

// ── Which rows the phone counts ─────────────────────────────────────────────

/**
 * How many transactions wait, per account and in all — the pill on an account
 * and the badge on the Cash tab. Only OPEN accounts count: the phone lists no
 * closed ones, so a number for a row nobody can reach there would never go
 * away. (Such a row still waits on the desktop.)
 */
export function waitingCounts(transactions: readonly LedgerRow[], accounts: readonly AccountRow[]): { total: number; byAccount: Map<string, number> } {
  const open = new Set(accounts.filter((account) => !account.closed).map((account) => account.id));
  const byAccount = new Map<string, number>();
  let total = 0;
  for (const [accountId, count] of inboxCounts(transactions)) {
    if (!open.has(accountId)) continue;
    byAccount.set(accountId, count);
    total += count;
  }
  return { total, byAccount };
}

// ── The Assign screen's form ────────────────────────────────────────────────

/** The picker's value for "this is a paycheck" (never a Plan item's id). */
export const INCOME_PICK = "__income";

/** What the Assign screen holds while the user chooses. */
export interface AssignForm {
  /** "" = nothing picked yet, INCOME_PICK, or a Plan item's id. */
  picked: string;
  /** The payee's NAME, as on the phone's transaction form; resolved (or created) on save. */
  payeeText: string;
  /** The switch: learn the rule. */
  fromNowOn: boolean;
  /** With the switch off: never assign this name by itself. */
  alwaysAsk: boolean;
}

/**
 * The form a waiting row opens with — the desktop dialog's starting state:
 * nothing picked, "From now on" ON (off for a name whose rule is "always
 * ask": that rule exists, and this is one more choice by hand), and the payee
 * the desktop would start with (`defaultPayee`), here as its name: the payee
 * the row carries, a payee of the user's with the merchant's name, or the
 * merchant's name itself, which saving then adds as a new payee.
 */
export function startAssignForm(entry: InboxEntry, payees: readonly PayeeRow[]): AssignForm {
  const start = defaultPayee(entry.row, payees);
  const known = start.payeeId ? payees.find((payee) => payee.id === start.payeeId) : undefined;
  const asks = entry.ruleState === "ask";
  return { picked: "", payeeText: known?.name ?? start.newName ?? "", fromNowOn: !asks, alwaysAsk: asks };
}

/** The picked value as the answer the shared code takes; null while nothing is picked. */
export function answerOf(picked: string): InboxAnswer | null {
  if (!picked) return null;
  return picked === INCOME_PICK ? { kind: "INCOME" } : { kind: "CATEGORY", categoryItemId: picked };
}

/** What the form's switch and checkbox mean together (the shared rule, for this form). */
export function rememberOf(entry: InboxEntry, form: AssignForm): InboxRemember {
  return rememberFor(entry, form.fromNowOn, form.alwaysAsk);
}

/** The name of what is picked, for the card's sentence: "Income", a Plan item's name, or null. */
export function targetOf(picked: string, itemName: ItemNamer): string | null {
  if (!picked) return null;
  return picked === INCOME_PICK ? "Income" : itemName(picked);
}

/** What the Plan item field shows for the picked value. */
export function pickedLabel(picked: string, itemName: ItemNamer): string | null {
  if (!picked) return null;
  return picked === INCOME_PICK ? INCOME_CHOICE_LABEL : itemName(picked);
}

/** Why the form cannot be saved yet, or null when it can. */
export function assignProblem(entry: InboxEntry, form: AssignForm): string | null {
  if (!form.picked) return "Pick a Plan item.";
  // The picker only offers Income for money coming in; this is the lock behind it.
  if (form.picked === INCOME_PICK && entry.direction !== "IN") return "Only money coming in can be Income.";
  return null;
}

// ── Writing ─────────────────────────────────────────────────────────────────

/** What the inbox writes with (queries.ts → useWriter; injected so the tests run on a real store). */
export interface InboxWriter {
  create(resource: string, values: Record<string, unknown>): Promise<Record<string, unknown>>;
  batch(operations: readonly BatchOperation[]): Promise<unknown[]>;
}

/** Everything the shared planning reads beside the row itself. */
export interface InboxContext {
  rules: readonly BankRuleRow[];
  /** EVERY transaction, of every account: a rule belongs to the app, so the other waiting rows of a name are looked for everywhere. */
  transactions: readonly LedgerRow[];
  payees: readonly PayeeRow[];
  itemName: ItemNamer;
}

/**
 * The payee id behind the form's text.
 *
 *   - text that names a payee of the user's (ignoring case) → that payee;
 *   - other text → a new Payee of that name, created now;
 *   - nothing typed → what the desktop does with its Payee field left empty:
 *     the payee the row starts with, or the merchant added as a new payee
 *     (or no payee at all for a row the bank gave no name).
 *
 * A new payee is created BEFORE the batch (a create cannot be referred to
 * inside its own batch — the desktop's inbox does the same). If the batch
 * then fails, an unused payee is all that is left behind, and the retry finds
 * it by name.
 */
async function resolvePayee(writer: InboxWriter, entry: InboxEntry, payeeText: string, payees: readonly PayeeRow[]): Promise<string | null> {
  const typed = payeeText.replace(/\s+/g, " ").trim();
  if (typed) {
    const known = findPayeeByName(payees, typed);
    return known ? known.id : String((await writer.create("Payee", { name: typed })).id);
  }
  const start = defaultPayee(entry.row, payees);
  if (start.payeeId) return start.payeeId;
  return start.newName ? String((await writer.create("Payee", { name: start.newName })).id) : null;
}

/**
 * "Assign" on the Assign screen: the payee, then the shared plan as one
 * batch. Returns the plan (its `message` is the toast). Throws when the form
 * is not complete or the database refuses — nothing is half-saved then, the
 * batch is all or nothing.
 */
export async function assignWaitingRow(writer: InboxWriter, entry: InboxEntry, form: AssignForm, context: InboxContext): Promise<AssignPlan> {
  const problem = assignProblem(entry, form);
  const answer = answerOf(form.picked);
  if (problem || !answer) throw new Error(problem ?? "Pick a Plan item.");
  const payeeId = await resolvePayee(writer, entry, form.payeeText, context.payees);
  const plan = planAssign({
    row: entry.row,
    choice: { answer, payeeId, remember: rememberOf(entry, form) },
    rules: context.rules,
    transactions: context.transactions,
    itemName: context.itemName,
  });
  await writer.batch(plan.operations);
  return plan;
}

/** The one-tap answer ("Same as Corner Market → Groceries"): its rule's answer and payee, remembered from now on. */
export async function acceptInboxSuggestion(writer: InboxWriter, entry: InboxEntry, context: Omit<InboxContext, "payees">): Promise<AssignPlan> {
  if (!entry.suggestion) throw new Error("There is no suggestion for this transaction.");
  const plan = planAcceptSuggestion({ row: entry.row, suggestion: entry.suggestion, rules: context.rules, transactions: context.transactions, itemName: context.itemName });
  await writer.batch(plan.operations);
  return plan;
}

/** A row the bank dropped: keep it as the user made it, or delete it. Returns the toast's words. */
export async function settleDroppedRow(writer: InboxWriter, entry: InboxEntry, keep: boolean): Promise<string> {
  await writer.batch(keep ? keepDroppedOperations(entry.row) : deleteDroppedOperations(entry.row));
  return droppedSettledMessage(entry.name, keep);
}
