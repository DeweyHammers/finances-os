/**
 * bank-inbox — what the desktop does with an imported transaction that waits
 * for the user (plans/bank-import.md → "The Bank page", last paragraph, and
 * "How a rule is learned"). Pure: no React, no Refine, no fetch, no clock.
 * The ledger's inbox block, its Assign dialog, the "Use this from now on?"
 * question and the sider's count all read rows, call these, and draw.
 *
 * THE INBOX is every AccountTransaction with `needsReview` — rows the import
 * created and no rule covered (or a rule said "always ask"), plus rows the
 * bank DROPPED after the user had touched them. It is a block above an
 * account's table, there only while something waits.
 *
 * WHAT ASSIGNING WRITES — always ONE `POST /api/batch`, all or nothing:
 *
 *   1. the row: payee, Plan item (or, for a paycheck, no Plan item and the
 *      memo "Income"), and `needsReview: false`;
 *   2. the rule, unless the user said "just this once": a BankRule under the
 *      row's own name — the SPECIFIC one when the bank's line said more than
 *      the merchant's ("Corner Market Fuel"), because that is the name the
 *      import stored on the row. Built by `bankRuleValues`, so the key is made
 *      the one way a key is made. A rule that already exists for that name and
 *      direction is changed instead (the pair is unique in the database);
 *   3. with a new rule: the OTHER rows of that same name that still wait
 *      exactly as imported get the same answer in the same batch. "Assign
 *      once, never again" — two purchases at one new shop are one question.
 *      (The import does the same when the bank reports such a row again; this
 *      only does not make the user wait for that.)
 *
 * ONE MERCHANT, SEVERAL ENVELOPES. A fuel purchase at a chain whose shop has
 * a rule arrives here unassigned, with that rule as the SUGGESTION ("Same as
 * Corner Market → Groceries"). One click on it stores a second rule under the
 * fuel's own name with the shop's target, so it is asked once; picking another
 * Plan item stores "Corner Market Fuel → Gas". Either way the two names go
 * their own way from then on. Nothing here knows about "specific" keys: the
 * row's `bankMerchant` already is the specific name (bank-matching.ts).
 *
 * THE PHONE'S INBOX (phone/src/data/inbox.ts, plan step 5 part 2) calls this
 * same file: the same rows wait, the same batch is written, and the sentences
 * both apps show about a choice are the ones at the end of "Assigning" below.
 */
import {
  INCOME_MEMO,
  bankRuleValues,
  closestBankRule,
  dayOf,
  findBankRule,
  isBankLinked,
  isDroppedByBank,
  isImportedRow,
  isPendingRow,
  memoIsBankLine,
  rowDirection,
  rowMerchantKey,
  type BankDirection,
  type BankRuleRow,
  type LedgerRow,
} from "./bank-matching";
import { normalizeMerchantKey } from "./bank-merchant-key";
import type { BatchOperation } from "./batch-api";

/** A Plan item's name as the Plan shows it; null when there is no such item (it was deleted). */
export type ItemNamer = (id: string) => string | null;

// ── Which rows wait ─────────────────────────────────────────────────────────

/** The row waits in the inbox. `needsReview` may be null on a row from an older export: that is "no". */
export const isWaitingRow = (row: Pick<LedgerRow, "needsReview">): boolean => row.needsReview === true;

/** The stored date as one comparable string (the API sends ISO strings; the data layer Dates). */
const dateText = (date: string | Date): string => (typeof date === "string" ? date : date.toISOString());

/**
 * The rows that wait — of one account, or of all when no account is given —
 * newest first. Rows of the same moment keep a fixed order (by id), so the
 * block does not shuffle between two renders.
 */
export function inboxRows<T extends LedgerRow>(transactions: readonly T[], accountId?: string | null): T[] {
  return transactions
    .filter((row) => isWaitingRow(row) && (!accountId || row.accountId === accountId))
    .slice()
    .sort((a, b) => dateText(b.date).localeCompare(dateText(a.date)) || a.id.localeCompare(b.id));
}

/** How many rows wait in each account — the count badge on the account in the sider. Accounts with none are absent. */
export function inboxCounts(transactions: readonly LedgerRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of transactions) {
    if (isWaitingRow(row)) counts.set(row.accountId, (counts.get(row.accountId) ?? 0) + 1);
  }
  return counts;
}

/** "1 transaction needs a category" / "3 transactions need a category" — the badge's words for a screen reader and its tooltip. */
export function waitingCountLabel(count: number): string {
  return count === 1 ? "1 transaction needs a category" : `${count} transactions need a category`;
}

/**
 * What a waiting row says where its category would stand (the desktop table's
 * Category cell, the phone ledger's second line): it needs one, or the bank
 * took the purchase away and the user decides what becomes of the row.
 */
export function waitingLabel(row: LedgerRow): string {
  return isDroppedByBank(row) ? "Dropped by your bank" : "Needs a category";
}

// ── The badges ──────────────────────────────────────────────────────────────

/**
 * The two small marks on a ledger row (plan → "How an imported row is marked"):
 *
 *   bank     the row came from, or is linked to, the bank: the import created
 *            it, or it mirrors a bank transaction (a row the user typed that
 *            the import later recognised as the same purchase);
 *   pending  the bank has not posted it yet — the amount can still change.
 */
export function rowBadges(row: LedgerRow): { bank: boolean; pending: boolean } {
  return { bank: isImportedRow(row) || isBankLinked(row), pending: isPendingRow(row) };
}

// ── The ledger's quick filters ──────────────────────────────────────────────

/**
 * The chips beside the ledger's search field (All · Bank · Pending · Not from
 * bank): one click narrows the table by where a row came from.
 *
 *   all      every row;
 *   bank     the rows that carry the BANK badge — exactly `rowBadges().bank`,
 *            so the chip and the badge can never disagree;
 *   pending  the rows that carry the PENDING badge (`rowBadges().pending`);
 *   manual   everything else: typed by hand and never matched by the import.
 *            Once a bank feeds the account this is the list worth a look now
 *            and then — a row the bank never reported is a typo, a duplicate,
 *            or simply older than the day the bank was connected (such rows
 *            are never linked, by design: BankSync.importFromDay).
 *
 * `bank` and `manual` split the ledger in two with nothing left over; `pending`
 * is a part of `bank`. There is no "posted" filter because there is no
 * "posted" badge: posted is BANK without PENDING.
 */
export type LedgerSourceFilter = "all" | "bank" | "pending" | "manual";

/** The chips, in the order they are drawn, with the words on them. */
export const LEDGER_SOURCE_FILTERS: readonly { id: LedgerSourceFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "bank", label: "Bank" },
  { id: "pending", label: "Pending" },
  { id: "manual", label: "Not from bank" },
];

/** Does the row belong under this chip? */
export function matchesSourceFilter(row: LedgerRow, filter: LedgerSourceFilter): boolean {
  if (filter === "all") return true;
  const { bank, pending } = rowBadges(row);
  if (filter === "bank") return bank;
  if (filter === "pending") return pending;
  return !bank;
}

/** How many of these rows each chip would show — the number on the chip. */
export function sourceFilterCounts(rows: readonly LedgerRow[]): Record<LedgerSourceFilter, number> {
  const counts: Record<LedgerSourceFilter, number> = { all: rows.length, bank: 0, pending: 0, manual: 0 };
  for (const row of rows) {
    const { bank, pending } = rowBadges(row);
    if (bank) counts.bank += 1;
    else counts.manual += 1;
    if (pending) counts.pending += 1;
  }
  return counts;
}

/**
 * Are the chips drawn at all? Only for an account a bank feeds
 * (`Account.bankAccountId`) or one that still holds a row from the bank (the
 * bank was removed, the rows stayed). The rule of the whole bank UI: an
 * account no bank has anything to do with looks exactly as it always did.
 */
export function showsSourceFilters(account: { bankAccountId?: string | null } | null | undefined, rows: readonly LedgerRow[]): boolean {
  return !!account?.bankAccountId || rows.some((row) => rowBadges(row).bank);
}

// ── One row of the inbox ────────────────────────────────────────────────────

/** What assigning means: a Plan item, or "this is a paycheck" (no Plan item, memo "Income"). */
export type InboxAnswer = { kind: "CATEGORY"; categoryItemId: string } | { kind: "INCOME" };

/** The one-click answer beside Assign. */
export interface InboxSuggestion {
  /** The rule the answer is taken from. */
  rule: BankRuleRow;
  /**
   *   close  a rule for ANOTHER name that is close to this one — another
   *          spelling, or the merchant of a line that says more ("Corner
   *          Market" for "Corner Market Fuel"). Accepting stores a rule under
   *          this row's own name;
   *   exact  a rule for exactly this name that can assign (it was made or
   *          changed after the row arrived). Accepting only assigns the row.
   */
  match: "close" | "exact";
  answer: InboxAnswer;
  /** The payee the rule gives. */
  payeeId: string | null;
  /** The button's words: "Same as Corner Market → Groceries". */
  label: string;
}

export interface InboxEntry<T extends LedgerRow = LedgerRow> {
  row: T;
  /** The name to show: the import's name for the other party (the specific one when there is one), else the bank's line. */
  name: string;
  /** The bank's own line, shown small underneath; null when `name` already is that line (or there is none). */
  bankLine: string | null;
  /** The calendar day, "YYYY-MM-DD" (the purchase day — see bank-matching.ts on dates). */
  day: string;
  /** Money in or out; null only for a $0 row. */
  direction: BankDirection | null;
  /** Always positive. */
  amountCents: number;
  /** Not posted at the bank yet. */
  pending: boolean;
  /**
   *   category  needs a category (the normal case);
   *   dropped   the bank took this purchase away after the user had edited the
   *             row (a cancelled order, a released hold). Nothing to assign:
   *             the user deletes it or keeps it.
   */
  kind: "category" | "dropped";
  /** The key a rule for this row is stored under; null = the import found no stable name, so the row cannot teach a rule. */
  merchantKey: string | null;
  /** The rule for exactly this name and direction, whatever it says (it may be "always ask", or point at a deleted Plan item). */
  rule: BankRuleRow | null;
  /** Why it waits although a rule exists, for the dialog's wording. */
  ruleState: "none" | "ask" | "broken" | "assigns";
  suggestion: InboxSuggestion | null;
}

/** What a rule would assign, if it can assign at all: a Plan item that still exists, or Income for money coming in. */
function ruleAnswer(rule: BankRuleRow, direction: BankDirection | null, itemName: ItemNamer): { answer: InboxAnswer; target: string } | null {
  if (rule.kind === "INCOME") return direction === "IN" ? { answer: { kind: "INCOME" }, target: "Income" } : null;
  if (rule.kind !== "CATEGORY" || !rule.categoryItemId) return null;
  const target = itemName(rule.categoryItemId);
  return target ? { answer: { kind: "CATEGORY", categoryItemId: rule.categoryItemId }, target } : null;
}

/**
 * Everything the inbox block shows about one waiting row, and the one-click
 * answer it may offer. `itemName` decides what counts as a Plan item that
 * still exists (a suggestion that points at a deleted one is not offered).
 */
export function describeInboxRow<T extends LedgerRow>(row: T, rules: readonly BankRuleRow[], itemName: ItemNamer): InboxEntry<T> {
  const direction = rowDirection(row);
  const merchantKey = rowMerchantKey(row);
  const line = (row.bankDescription ?? "").trim();
  const name = (row.bankMerchant ?? "").trim() || line || (row.memo ?? "").trim() || "Bank transaction";
  const dropped = isDroppedByBank(row);
  const rule = findBankRule(rules, merchantKey, direction);

  let ruleState: InboxEntry["ruleState"] = "none";
  let suggestion: InboxSuggestion | null = null;
  if (rule) {
    const own = ruleAnswer(rule, direction, itemName);
    ruleState = own ? "assigns" : rule.kind === "ASK" ? "ask" : "broken";
    // A rule for exactly this name that can assign: offer it as it is.
    if (own && !dropped) {
      suggestion = { rule, match: "exact", answer: own.answer, payeeId: rule.payeeId ?? null, label: `${rule.merchantName} → ${own.target}` };
    }
  } else if (!dropped) {
    // No rule of its own: is another name's rule close? (Never applied by the
    // import — only ever offered here.)
    const close = closestBankRule(rules, merchantKey, direction);
    const answer = close ? ruleAnswer(close.rule, direction, itemName) : null;
    if (close && answer) {
      suggestion = { rule: close.rule, match: "close", answer: answer.answer, payeeId: close.rule.payeeId ?? null, label: `Same as ${close.rule.merchantName} → ${answer.target}` };
    }
  }

  return {
    row,
    name,
    bankLine: line && line !== name ? line : null,
    day: dayOf(row.date),
    direction,
    amountCents: Math.abs((row.inflowCents ?? 0) - (row.outflowCents ?? 0)),
    pending: isPendingRow(row),
    kind: dropped ? "dropped" : "category",
    merchantKey,
    rule,
    ruleState,
    suggestion,
  };
}

/** Every waiting row of an account (or of all), described, newest first. */
export function inboxEntries<T extends LedgerRow>(transactions: readonly T[], rules: readonly BankRuleRow[], itemName: ItemNamer, accountId?: string | null): InboxEntry<T>[] {
  return inboxRows(transactions, accountId).map((row) => describeInboxRow(row, rules, itemName));
}

// ── Assigning ───────────────────────────────────────────────────────────────

/**
 * What the user chose besides the answer itself:
 *
 *   rule  "From now on" — learn the rule (the default);
 *   once  "Just this once" — assign this row and learn nothing;
 *   ask   "Always ask" — assign this row, and store that this name is never
 *         assigned by itself (a shop where one name covers many envelopes).
 */
export type InboxRemember = "rule" | "once" | "ask";

export interface AssignChoice {
  answer: InboxAnswer;
  /** The payee for the row (and for the rule). */
  payeeId: string | null;
  remember: InboxRemember;
}

export interface AssignPlan {
  /** The writes, as ONE batch. */
  operations: BatchOperation[];
  /** What the toast says afterwards ("From now on: Corner Market → Groceries"). */
  message: string;
  /** A rule was created or changed. */
  learned: boolean;
  /** How many OTHER waiting rows of the same name got the same answer. */
  alsoAssigned: number;
}

/** The columns an answer puts on a row. A paycheck gets no Plan item and exactly the memo the Plan reads as "payday has come". */
function rowValuesFor(answer: InboxAnswer, payeeId: string | null): Record<string, unknown> {
  return answer.kind === "INCOME"
    ? { payeeId, categoryItemId: null, memo: INCOME_MEMO, needsReview: false }
    : { payeeId, categoryItemId: answer.categoryItemId, needsReview: false };
}

/**
 * True for a row that still waits exactly as the import wrote it: nothing
 * chosen, the memo still the bank's line, still linked to the bank. Only such
 * a row may be given a new rule's answer without asking — anything the user
 * set stays theirs. `rulePayeeId` is the payee an "always ask" rule put on the
 * row when it sent it here (that is the import's doing, not the user's).
 */
function isStillAsImported(row: LedgerRow, rulePayeeId: string | null): boolean {
  if (!isWaitingRow(row) || row.importedAt == null || !row.bankTransactionId) return false;
  if (row.categoryItemId) return false;
  if (!memoIsBankLine(row)) return false;
  const payeeId = row.payeeId ?? null;
  return payeeId === null || payeeId === rulePayeeId;
}

/**
 * The writes behind "Assign" (and behind the one-click suggestion, which is
 * the same thing with the suggested rule's answer and "from now on").
 *
 * `transactions` is every row the app has (any account): a rule belongs to
 * the app, not to one account, so the other waiting rows of the same name are
 * looked for everywhere.
 *
 * Throws for a choice that makes no sense — Income for money going out, a
 * Plan item that is not given. A row without a merchant name can be assigned
 * but cannot teach a rule: `remember` is then treated as "once".
 */
export function planAssign(input: {
  row: LedgerRow;
  choice: AssignChoice;
  rules: readonly BankRuleRow[];
  transactions: readonly LedgerRow[];
  itemName: ItemNamer;
}): AssignPlan {
  const { row, choice, rules, transactions, itemName } = input;
  const direction = rowDirection(row);
  const { answer } = choice;
  if (answer.kind === "INCOME" && direction !== "IN") throw new Error("Only money coming in can be Income");
  if (answer.kind === "CATEGORY" && !answer.categoryItemId) throw new Error("Pick a Plan item");

  const merchantName = (row.bankMerchant ?? "").replace(/\s+/g, " ").trim();
  const merchantKey = rowMerchantKey(row);
  const target = answer.kind === "INCOME" ? "Income" : (itemName(answer.categoryItemId) ?? "the Plan item");
  // No stable name, no rule: such a row is assigned just this once.
  const remember: InboxRemember = merchantKey && direction ? choice.remember : "once";

  const operations: BatchOperation[] = [{ op: "update", resource: "AccountTransaction", id: row.id, values: rowValuesFor(answer, choice.payeeId) }];
  let learned = false;
  let alsoAssigned = 0;

  if (remember !== "once" && merchantKey && direction) {
    const existing = findBankRule(rules, merchantKey, direction);
    const values = bankRuleValues({
      merchantName,
      direction,
      kind: remember === "ask" ? "ASK" : answer.kind,
      payeeId: choice.payeeId,
      categoryItemId: answer.kind === "CATEGORY" ? answer.categoryItemId : null,
    });
    if (!existing) {
      operations.push({ op: "create", resource: "BankRule", values });
      learned = true;
    } else {
      // The name and direction already have a rule (they are unique together):
      // change what it does — and write nothing when it already says this.
      const change = { kind: values.kind, payeeId: values.payeeId, categoryItemId: values.categoryItemId };
      const same = existing.kind === change.kind && (existing.payeeId ?? null) === change.payeeId && (existing.categoryItemId ?? null) === change.categoryItemId;
      if (!same) {
        operations.push({ op: "update", resource: "BankRule", id: existing.id, values: change });
        learned = true;
      }
    }

    // The other rows of this name that still wait untouched: one question,
    // one answer. Not for "always ask" — that rule assigns nothing.
    if (remember === "rule") {
      for (const other of transactions) {
        if (other.id === row.id || rowMerchantKey(other) !== merchantKey || rowDirection(other) !== direction) continue;
        if (!isStillAsImported(other, existing?.payeeId ?? null)) continue;
        operations.push({ op: "update", resource: "AccountTransaction", id: other.id, values: rowValuesFor(answer, choice.payeeId) });
        alsoAssigned += 1;
      }
    }
  }

  let message: string;
  if (remember === "rule") {
    message = `From now on: ${merchantName} → ${target}`;
    if (alsoAssigned > 0) message += ` · ${alsoAssigned} more waiting ${alsoAssigned === 1 ? "transaction" : "transactions"} assigned`;
  } else if (remember === "ask") {
    message = `Assigned to ${target}. ${merchantName} will always ask.`;
  } else {
    message = merchantKey ? `Assigned to ${target}, just this once` : `Assigned to ${target}`;
  }
  return { operations, message, learned, alsoAssigned };
}

// ── The words of the Assign form (the desktop's dialog and the phone's screen) ──

/** The picker's first row for money coming in: "this is a paycheck". */
export const INCOME_CHOICE_LABEL = "Income (a paycheck)";

/**
 * What the form's two controls mean together. The switch is "From now on";
 * with it off, the checkbox is "Always ask about <name>". A row the import
 * found no stable name for cannot teach anything: always "once".
 */
export function rememberFor(entry: Pick<InboxEntry, "merchantKey">, fromNowOn: boolean, alwaysAsk: boolean): InboxRemember {
  if (!entry.merchantKey) return "once";
  return fromNowOn ? "rule" : alwaysAsk ? "ask" : "once";
}

/** The switch's name for a screen reader, which is also what the toast says afterwards. */
export function fromNowOnLabel(name: string, target: string | null): string {
  return `From now on: ${name} → ${target ?? "…"}`;
}

/** The line under the "FROM NOW ON" heading: the rule in short, or what the card is for while nothing is picked. */
export function fromNowOnDescription(name: string, target: string | null): string {
  return target ? `${name} → ${target}` : `Teach the app what ${name} is, so you are asked only once.`;
}

/**
 * The sentence in the card's strip: what the choice will do, in words.
 * `target` is the picked Plan item's name ("Income" for a paycheck), null
 * while nothing is picked.
 */
export function assignSentence(input: { name: string; moneyIn: boolean; remember: InboxRemember; target: string | null; income: boolean }): string {
  const { name, moneyIn, remember, target, income } = input;
  if (remember === "ask") return `${name} is never assigned by itself. It waits here for you every time.`;
  if (remember === "once") return `Only this one. The next time ${name} shows up, it waits here again.`;
  if (!target) return "Pick a Plan item above.";
  if (income) return `Money from ${name} counts as a paycheck by itself: no Plan item, and the Plan sees that payday has come.`;
  return `${moneyIn ? `Money from ${name}` : `Every payment to ${name}`} goes to ${target} by itself. You are not asked again.`;
}

/** Said in place of the "FROM NOW ON" card for a row that cannot teach a rule. */
export const NO_RULE_NOTE = "The bank gave no name the app can recognise again, so this one cannot teach a rule. It is assigned just this once.";

/**
 * The payee the Assign dialog starts with, so that assigning is "pick the
 * Plan item, save":
 *
 *   1. the payee the row already carries (an "always ask" rule put it there);
 *   2. a payee of the user's whose name is this merchant's — compared the way
 *      rule keys are, so "CORNER MARKET" and "Corner Market" are one;
 *   3. none yet: `newName` is the merchant's name, and saving with the field
 *      left empty adds it as a payee (what the phone's form does with a new
 *      payee: it is created on save).
 */
export function defaultPayee(row: LedgerRow, payees: readonly { id: string; name: string }[]): { payeeId: string | null; newName: string | null } {
  if (row.payeeId) return { payeeId: row.payeeId, newName: null };
  const merchantName = (row.bankMerchant ?? "").replace(/\s+/g, " ").trim();
  const merchantKey = rowMerchantKey(row);
  if (!merchantName || !merchantKey) return { payeeId: null, newName: null };
  const match = payees.find((p) => normalizeMerchantKey(p.name ?? "") === merchantKey || (p.name ?? "").trim().toLowerCase() === merchantName.toLowerCase());
  return match ? { payeeId: match.id, newName: null } : { payeeId: null, newName: merchantName };
}

/** The writes behind the one-click suggestion: its rule's answer and payee, remembered from now on. */
export function planAcceptSuggestion(input: {
  row: LedgerRow;
  suggestion: InboxSuggestion;
  rules: readonly BankRuleRow[];
  transactions: readonly LedgerRow[];
  itemName: ItemNamer;
}): AssignPlan {
  const { suggestion, ...rest } = input;
  return planAssign({ ...rest, choice: { answer: suggestion.answer, payeeId: suggestion.payeeId, remember: "rule" } });
}

// ── A row the bank dropped ──────────────────────────────────────────────────

/**
 * "Keep it": the row stays as the user made it and leaves the inbox. It also
 * stops being "not posted yet": the import left `cleared: false` on it when the
 * bank took the purchase away, and with no bank id nothing would ever clear it
 * again — it would sit under Uncleared in the ledger's header for good. A row
 * the user decides to keep is an ordinary transaction of theirs from here on.
 */
export function keepDroppedOperations(row: Pick<LedgerRow, "id">): BatchOperation[] {
  return [{ op: "update", resource: "AccountTransaction", id: row.id, values: { needsReview: false, cleared: true } }];
}

/** Under a dropped row: why it is here and has nothing to assign. */
export const DROPPED_NOTE = "Your bank dropped this purchase (a cancelled order or a released hold). You had edited it, so it was kept for you to decide.";

/** The confirm before a dropped row is deleted. */
export const DROPPED_DELETE_NOTE = "Your bank dropped this purchase, so it most likely did not happen. Deleting it cannot be undone.";

/** The toast after Keep / Delete. */
export function droppedSettledMessage(name: string, keep: boolean): string {
  return keep ? `${name} was kept.` : `${name} was deleted.`;
}

/** "Delete it": the purchase did not happen. */
export function deleteDroppedOperations(row: Pick<LedgerRow, "id">): BatchOperation[] {
  return [{ op: "delete", resource: "AccountTransaction", id: row.id }];
}

// ── The ledger's ordinary edit form, on a row from the bank ─────────────────

/** The saved values of the edit form, as far as this file reads them (lib/transaction-form.ts → stateToValues). */
export interface EditedValues {
  payeeId?: string | null;
  categoryItemId?: string | null;
  memo?: string | null;
}

/**
 * What the edit form writes on a row from the bank: ONLY what the user
 * changed in it (Dec 2026, audit D3). `opened` is what the untouched form
 * would have saved, `saved` what it saves now — both from
 * lib/transaction-form.ts → stateToValues.
 *
 * Why not every field, as for a typed row: the import may touch the same row
 * while the form is open — the purchase is posted, with its final amount (a
 * restaurant's tip, a petrol pump's real total). A save of every field put the
 * old amount and "still pending" back over that, and nothing ever corrected
 * them: the bank reports a posting once.
 *
 *   - `cleared` belongs to the import, so the form leaves it alone. The one
 *     exception is a row the bank dropped: it has no bank id any more, so no
 *     import will ever clear it, and an edit does, as it always did;
 *   - a waiting row that the user gave a Plan item, made a transfer or
 *     labelled Income in the form has been dealt with: it leaves the inbox.
 *
 * Empty = nothing was changed and there is nothing to write.
 */
export function bankEditPatch(before: LedgerRow, opened: EditedValues, saved: EditedValues): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const was = opened as Record<string, unknown>;
  for (const [key, value] of Object.entries(saved)) {
    if (key !== "cleared" && value !== was[key]) patch[key] = value;
  }
  if (before.cleared === false && !isPendingRow(before)) patch.cleared = true;
  if (isWaitingRow(before)) {
    const memo = (saved.memo ?? "").trim();
    const dealtWith = !!saved.categoryItemId || memo === INCOME_MEMO || memo.startsWith("Transfer to ") || memo.startsWith("Transfer from ");
    if (dealtWith) patch.needsReview = false;
  }
  return patch;
}

/** The question after the edit form changed the Plan item of a row from the bank. */
export interface RuleQuestion {
  /** update = a rule for this name says something else; create = it has no rule yet. */
  action: "update" | "create";
  merchantName: string;
  /** What is asked, in a sentence. */
  body: string;
  /** What "yes" writes (one batch). */
  operations: BatchOperation[];
  /** The toast after "yes". */
  message: string;
}

/**
 * Plan → "How a rule is learned": changing the Plan item of a row a rule
 * assigned asks "Use this from now on?". Returns the question, or null when
 * there is nothing to ask:
 *
 *   - the row has no name from the bank (typed by hand, or the import found
 *     no stable name);
 *   - the Plan item was not changed, or was taken away;
 *   - the name's rule already says exactly this;
 *   - the name's rule is "always ask" — the user decided it is never assigned
 *     by itself, so one more choice by hand teaches nothing.
 *
 * With no rule yet (the row was assigned "just this once", or in this form
 * straight from the inbox) the question offers to make one.
 */
export function ruleQuestionAfterEdit(input: { before: LedgerRow; saved: EditedValues; rules: readonly BankRuleRow[]; itemName: ItemNamer }): RuleQuestion | null {
  const { before, saved, rules, itemName } = input;
  const merchantKey = rowMerchantKey(before);
  const direction = rowDirection(before);
  const merchantName = (before.bankMerchant ?? "").replace(/\s+/g, " ").trim();
  if (!merchantKey || !direction || !merchantName) return null;

  const categoryItemId = saved.categoryItemId ?? null;
  if (!categoryItemId || categoryItemId === (before.categoryItemId ?? null)) return null;
  const target = itemName(categoryItemId);
  if (!target) return null;

  const who = direction === "IN" ? `money from ${merchantName}` : `payments to ${merchantName}`;
  const message = `From now on: ${merchantName} → ${target}`;
  const rule = findBankRule(rules, merchantKey, direction);

  if (!rule) {
    return {
      action: "create",
      merchantName,
      body: `Send all ${who} to ${target} from now on? Without a rule the next one waits for you again.`,
      operations: [{ op: "create", resource: "BankRule", values: bankRuleValues({ merchantName, direction, kind: "CATEGORY", payeeId: saved.payeeId ?? null, categoryItemId }) }],
      message,
    };
  }
  if (rule.kind === "ASK") return null;
  if (rule.kind === "CATEGORY" && rule.categoryItemId === categoryItemId) return null;

  // What the rule does today, for the sentence.
  const today = rule.kind === "INCOME" ? "counts as Income" : rule.categoryItemId && itemName(rule.categoryItemId) ? `goes to ${itemName(rule.categoryItemId)}` : "waits for you (its Plan item was deleted)";
  const subject = direction === "IN" ? `Money from ${merchantName}` : `A payment to ${merchantName}`;
  return {
    action: "update",
    merchantName,
    body: `${subject} ${today} by rule. Send it to ${target} from now on?`,
    // The payee the user left on the row goes with it; a row without one keeps the rule's.
    operations: [{ op: "update", resource: "BankRule", id: rule.id, values: { kind: "CATEGORY", categoryItemId, payeeId: saved.payeeId ?? rule.payeeId ?? null } }],
    message,
  };
}
