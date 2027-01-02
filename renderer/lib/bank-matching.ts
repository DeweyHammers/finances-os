/**
 * bank-matching — what to do with a transaction the bank reports.
 *
 * The heart of the bank import ("assign once, never again",
 * plans/bank-import.md → "Proposed: matching"). Given ONE transaction in the
 * connector's shape and the rows the app already has, it answers: is this
 * already here, is it the final version of something pending, did the user
 * type it in by hand, is it half of a transfer, does a learned rule cover it
 * — or does it go to the inbox for the user to assign once.
 *
 * PURE: no database, no network, no clock, no React. It reads rows and
 * returns what to write. The cloud job (the one importer) runs it against the
 * cloud database; the desktop and the phone import the same file for the
 * inbox ("what would a rule do with this row?") and for learning a rule, so
 * the three can never disagree. It lives in renderer/lib because that is
 * where the phone already takes shared pure code from (transaction-form.ts).
 *
 * THE EIGHT STEPS, in order — the first that applies wins:
 *
 *   1. GONE        a pending transaction the bank dropped (a cancelled order,
 *                  a released hold): its row is deleted when the user never
 *                  touched it, flagged for the inbox otherwise.
 *   2. KNOWN       a bank id the app already has: amount and pending / posted
 *                  follow the bank. The payee, category and memo the user set
 *                  are never touched.
 *   3. POSTED      the final version of a pending transaction the app has:
 *                  the SAME row gets the new id and the final amount.
 *   4. TYPED       the user typed it in already: same account, direction and
 *                  amount, dated within 3 days, not yet linked to the bank →
 *                  link it, add nothing, keep everything typed.
 *   5. TRANSFER    both sides of a move between two connected accounts become
 *                  the app's transfer pair, not a purchase plus a deposit.
 *   6. RULE        a learned rule for this merchant AND direction: a Plan item
 *                  (and payee), Income, or "always ask". Looked up by the
 *                  SPECIFIC key first ("corner market fuel") — see "One
 *                  merchant, several envelopes" below.
 *   7. SUGGESTION  close to a rule but not equal: NEVER assigned silently —
 *                  the inbox, with "Same as Corner Market?". Also where a
 *                  line that says more than its merchant's name goes when
 *                  only the merchant has a rule.
 *   8. INBOX       nothing known: the inbox, uncategorised.
 *
 * FACTS FROM THE SPIKE THAT SHAPE THIS FILE (all in the plan, Dec 2026):
 *
 *   - Pending and posted are joined by the connector's pointer
 *     (`pending_transaction_id`) and by NOTHING else. It was right every time
 *     on the real connection. Three attempts to pair them by amount were
 *     wrong and were removed: the user buys the same small thing every day,
 *     so "a posted one and a pending one of the same amount" is the normal
 *     state, not a duplicate. Step 4 therefore only ever looks at rows that
 *     have NO bank id — a row that mirrors a bank transaction (pending rows
 *     always do) is found by its id or not at all.
 *   - A purchase posts about two days after it is made and the posted record
 *     carries the POSTING day. The pending record carries the purchase day.
 *     So step 3 keeps the row's date, and step 2 moves a date only while the
 *     transaction is still pending.
 *   - The posted version and the removal of the pending one arrive in the
 *     same answer. `planBankSync` therefore works through an answer's added
 *     and modified transactions BEFORE its removed ones: by then the row
 *     carries the posted id and the removal finds nothing to delete.
 *
 * ONE MERCHANT, SEVERAL ENVELOPES (Dec 16 2026, plan section of that name).
 * A chain's shop and its pumps reach the bank under one merchant name; only
 * the bank's line tells them apart ("… MARKET FUEL2409"). A transaction
 * therefore has a GENERAL key (the merchant: "corner market") and, when the
 * line says more, a SPECIFIC one ("corner market fuel"); a BankRule may be
 * stored under either — it is just another `merchantKey`. The lookup:
 *
 *   1. the specific key (or the general one when there is no specific);
 *   2. if that has no rule and the transaction HAS a specific key, the
 *      merchant's own rule is NOT applied: the row goes to the inbox with
 *      that rule as the suggestion ("Same as Corner Market?"). Only an
 *      "always ask" rule of the merchant still applies — it asks anyway.
 *
 * The row's `bankMerchant` is the specific name ("Corner Market Fuel"), so
 * everything that works from a row — `rowMerchantKey`, rule learning with
 * `bankRuleValues`, the inbox's `closestBankRule` — works with the specific
 * key without knowing about any of this: a rule learned from the row is
 * stored under the specific key, whether the user picked another Plan item
 * ("Corner Market Fuel → Gas") or said "same" (another row with the
 * merchant rule's target, the way step 7 saves another spelling).
 *
 * NOT VERIFIED (written against invented data): the wording of real bank
 * lines (bank-merchant-key.ts), a transfer whose two sides arrive in
 * different answers, a bank fee, a returned item, a refund.
 */
import {
  merchantIdentity,
  merchantKeySimilarity,
  normalizeMerchantKey,
  ruleLookupKey,
  shownMerchantName,
  MERCHANT_SUGGESTION_THRESHOLD,
  type MerchantIdentity,
} from "./bank-merchant-key";

// ── Constants ───────────────────────────────────────────────────────────────

/** Step 4: how many days a typed row's date may be from the bank's. Posting lags a purchase by about two. */
export const TYPED_MATCH_DAYS = 3;
/** Step 5: how many days the two sides of a transfer may be apart. */
export const TRANSFER_MATCH_DAYS = 3;
/**
 * The memo that makes an uncategorised inflow a PAYCHECK for the Plan page
 * (budget-utils.ts → hasPaycheckForPeriod, which compares it ignoring case
 * and surrounding spaces). An imported paycheck gets exactly this memo, so
 * the Plan leaves "waiting for payday" by itself the moment it arrives.
 */
export const INCOME_MEMO = "Income";
/** The bank's line is copied into the memo; anything longer than this is cut. */
const MEMO_MAX_LENGTH = 140;
/**
 * Is the memo still the bank's own line, as the import copied it (cut at
 * MEMO_MAX_LENGTH), and not something the user wrote? `bankDescription` keeps
 * the whole line, so a long one never equals its memo by itself.
 */
export const memoIsBankLine = (row: { memo?: string | null; bankDescription?: string | null }): boolean =>
  (row.memo ?? null) === (row.bankDescription ? row.bankDescription.slice(0, MEMO_MAX_LENGTH) : null) || (row.memo ?? null) === (row.bankDescription ?? null);

/** Id prefix of a row that `planBankSync` is about to create in the same batch. */
const DRAFT_PREFIX = "draft:";

export type BankDirection = "IN" | "OUT";
export type BankRuleKind = "CATEGORY" | "INCOME" | "ASK";

// ── What comes in ───────────────────────────────────────────────────────────

/**
 * A transaction as the connector reports it — the fields this file reads, in
 * the connector's own names (its "what changed" answer: added / modified).
 * Positive `amount` = money OUT of the account.
 *
 * Everything connector-specific is read in ONE place (`readConnectorTransaction`),
 * so swapping the connector means writing another reader, not another matcher.
 */
export interface ConnectorTransaction {
  transaction_id: string;
  account_id: string;
  pending?: boolean | null;
  /** On a posted transaction: the id of the pending one it replaces. THE join. */
  pending_transaction_id?: string | null;
  amount: number;
  /** YYYY-MM-DD. The purchase day while pending; the POSTING day once posted. */
  date: string;
  /** YYYY-MM-DD, when the connector knows the day the purchase was made. */
  authorized_date?: string | null;
  name?: string | null;
  merchant_name?: string | null;
  /** The bank's own line, when the connector passes it on. */
  original_description?: string | null;
  counterparties?: ReadonlyArray<{ name?: string | null; type?: string | null }> | null;
  personal_finance_category?: { primary?: string | null; detailed?: string | null } | null;
}

/** An entry of the connector's "removed" list. */
export interface ConnectorRemoved {
  transaction_id: string;
  account_id?: string | null;
}

/** An AccountTransaction row, as the data layer returns it (Dates) or as the API sends it (ISO strings). */
export interface LedgerRow {
  id: string;
  accountId: string;
  date: string | Date;
  payeeId?: string | null;
  categoryItemId?: string | null;
  memo?: string | null;
  inflowCents: number;
  outflowCents: number;
  isAdjustment?: boolean | null;
  cleared?: boolean | null;
  bankTransactionId?: string | null;
  bankDescription?: string | null;
  bankMerchant?: string | null;
  importedAt?: string | Date | null;
  needsReview?: boolean | null;
}

/** An Account row: which bank account it mirrors, and its name for transfer memos. */
export interface AccountRow {
  id: string;
  name: string;
  bankAccountId?: string | null;
}

/** A BankRule row. */
export interface BankRuleRow {
  id: string;
  merchantKey: string;
  direction: string;
  kind: string;
  merchantName: string;
  payeeId?: string | null;
  categoryItemId?: string | null;
}

/**
 * Everything the matching may look at. The rows do not have to be the whole
 * ledger — `rowsToLoadFor` says which ones an answer needs.
 */
export interface BankMatchContext {
  accounts: readonly AccountRow[];
  transactions: readonly LedgerRow[];
  rules: readonly BankRuleRow[];
  /**
   * BankSync.importFromDay (YYYYMMDD): nothing POSTED before this day is
   * imported, so what the user typed before connecting is not doubled.
   * Pending transactions are always taken — the import begins by reading what
   * is pending now, so that their postings find their rows.
   */
  importFromDay?: number | null;
  /** The moment of the import as an ISO string ("2026-12-15T20:10:00.000Z"). Passed in: this file has no clock. */
  now: string;
  /**
   * SUGGEST-ONLY (plan → "Order of work", step 4: the import's first week).
   * A rule that would assign a Plan item or Income does NOT assign: the row
   * goes to the inbox exactly like one no rule covers, and the decision
   * carries the rule as its suggestion — the inbox finds the same rule by the
   * row's name and offers it as one click. So a wrong match (the description
   * clean-up was never tried on real bank lines) costs a glance, not a wrong
   * envelope. "Always ask" rules, typed-in matches, transfers and the
   * pending → posted hand-over are not affected: none of them assigns by rule.
   */
  suggestOnly?: boolean;
}

// ── What comes out ──────────────────────────────────────────────────────────

/** The columns the import writes on a new row — exactly an AccountTransaction body. */
export interface BankRowValues {
  accountId: string;
  date: string;
  payeeId: string | null;
  categoryItemId: string | null;
  memo: string | null;
  inflowCents: number;
  outflowCents: number;
  isAdjustment: false;
  cleared: boolean;
  bankTransactionId: string | null;
  bankDescription: string | null;
  bankMerchant: string | null;
  importedAt: string;
  needsReview: boolean;
}

/** A change to an existing row: only the columns that change. */
export type BankRowPatch = Partial<Omit<BankRowValues, "accountId" | "isAdjustment" | "importedAt">>;

export type BankStep = "ignored" | "gone" | "known" | "posted" | "typed" | "transfer" | "rule" | "suggestion" | "inbox";

/**
 * What to do with one reported transaction. At most one of `create`,
 * `update`, `remove` is set (plus `other` for a transfer's second row);
 * none of them = nothing to write.
 */
export interface BankDecision {
  /** The connector's id of the transaction this is about. */
  transactionId: string;
  /** Which of the eight steps applied ("ignored" = none: not an imported account, $0, before the import began). */
  step: BankStep;
  /**
   * The step's finer outcome, for logs, tests and the inbox:
   *   ignored     account-not-imported | zero-amount | before-import | unreadable
   *   gone        deleted | flagged | unlinked | unknown
   *   known       unchanged | updated
   *   posted      same-amount | amount-changed
   *   typed       linked | relinked (a row the bank had dropped)
   *   transfer    paired
   *   rule        category | income | ask | refund
   *   suggestion  close-name | general-rule (the line says more than the merchant's name, and only the merchant has a rule)
 *               | suggest-only (a rule covers it, and the import was told not to assign yet)
   *   inbox       no-rule | no-merchant | rule-without-item
   */
  detail: string;
  /** The existing row this is about (a "draft:…" id for a row created earlier in the same batch); null when a row is created. */
  rowId: string | null;
  create: BankRowValues | null;
  update: BankRowPatch | null;
  remove: boolean;
  /** Step 5: the change to the transfer's OTHER row. */
  other: { rowId: string; update: BankRowPatch } | null;
  /** The rule that decided (step 6), or that was re-applied to a waiting row (steps 2 and 3). */
  ruleId: string | null;
  /** Step 7: the rule the inbox should offer ("Same as Corner Market?"). Never applied by the import. */
  suggestion: { ruleId: string; merchantName: string; score: number } | null;
  /** Steps 2 and 3: the amount the row had and the one it has now, in signed cents (money in is positive). */
  amountChange: { fromCents: number; toCents: number } | null;
  /**
   * What the phone should hear (plan → "The notification": one per purchase,
   * when first seen; posting at the same amount is silent; a changed amount
   * gets a second, quiet one; a transfer never asks for a Plan item).
   * About ONE transaction: a completed transfer pair is "none" on both sides
   * and is told as one thing, from `transfer` below.
   */
  announce: "new" | "amount-changed" | "none";
  /**
   * Step 5: the move this decision completed, by the app's account names. Set
   * on the side that found its partner and never on the partner, so a move is
   * told once, whether its two sides came in one answer or in two.
   */
  transfer?: { from: string; to: string };
  /** For the notification's text and the inbox. */
  merchant: string | null;
  direction: BankDirection | null;
  amountCents: number;
  pending: boolean;
  /** The connector calls this an income deposit and no rule covers it: the inbox may offer "Is this your paycheck?". */
  looksLikeIncome: boolean;
  /** A posted transaction that named a pending one the app does not have (pending before the import began, or its row was deleted). */
  pointerUnknown: boolean;
}

/**
 * One write of a plan, in the shape `POST /api/batch` takes. For
 * `DataStore.batch` put the resource's model in place of its name
 * (`resolveModel(op.resource)`), as bank-matching.store.test.ts does.
 */
export interface BankOperation {
  op: "create" | "update" | "delete";
  resource: "AccountTransaction";
  id?: string;
  values?: Record<string, unknown>;
}

export interface BankSyncPlan {
  /** One per reported transaction, in the order they were worked through. */
  decisions: BankDecision[];
  /** The writes that carry them out, already folded together: ONE batch. */
  operations: BankOperation[];
}

// ── Small helpers ───────────────────────────────────────────────────────────

/**
 * The calendar day of a stored date, "YYYY-MM-DD". Rows keep the user's (or
 * the bank's) calendar day in the first ten characters of the ISO string —
 * the convention the whole app compares days by (see hasPaycheckForPeriod).
 */
export function dayOf(date: string | Date): string {
  return (typeof date === "string" ? date : date.toISOString()).slice(0, 10);
}

/** Whole days from one "YYYY-MM-DD" to another (positive when `to` is later). */
function daysBetween(from: string, to: string): number {
  const utc = (day: string) => {
    const [y, m, d] = day.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** "2026-12-15" → 20261215, the form BankSync.importFromDay is stored in. */
export function dayKey(day: string): number {
  return Number(day.slice(0, 10).replace(/-/g, ""));
}

const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);

/** A row's amount as one signed number: money in is positive, money out negative. */
function signedCents(row: Pick<LedgerRow, "inflowCents" | "outflowCents">): number {
  return (row.inflowCents ?? 0) - (row.outflowCents ?? 0);
}

/** True for a memo the app's transfer pair carries ("Transfer to Savings", "Transfer from Checking: rent"). */
function isTransferMemo(memo: string | null | undefined): boolean {
  return !!memo && (memo.startsWith("Transfer to ") || memo.startsWith("Transfer from "));
}

/** A row the import is about to create in this batch (it has no real id yet). */
export function isDraftRowId(id: string): boolean {
  return id.startsWith(DRAFT_PREFIX);
}

// ── Reading rows (for the inbox, the badges and rule learning) ──────────────

/** The row mirrors a bank transaction (found by its bank id from now on). */
export const isBankLinked = (row: LedgerRow): boolean => !!row.bankTransactionId;
/** The import created the row (the ledger's "Bank" badge); false for a typed row, linked or not. */
export const isImportedRow = (row: LedgerRow): boolean => row.importedAt != null;
/** Still pending at the bank (the ledger's "Pending" badge). Only the import writes `cleared: false`. */
export const isPendingRow = (row: LedgerRow): boolean => row.cleared === false && !!row.bankTransactionId;
/**
 * The bank dropped a purchase the user had already edited (step 1,
 * "flagged"): the import created it, it is no longer linked, and it waits in
 * the inbox for the user to delete or keep. Derived, not stored: it is the
 * only way a row can have `importedAt` and no bank id.
 */
export const isDroppedByBank = (row: LedgerRow): boolean => row.importedAt != null && !row.bankTransactionId && row.needsReview === true;

/** Money in or out. Null for a $0 row. */
export function rowDirection(row: Pick<LedgerRow, "inflowCents" | "outflowCents">): BankDirection | null {
  const cents = signedCents(row);
  return cents > 0 ? "IN" : cents < 0 ? "OUT" : null;
}

/** The key a rule for this row is found (or learned) by; null when the import found no stable name. */
export function rowMerchantKey(row: Pick<LedgerRow, "bankMerchant">): string | null {
  return row.bankMerchant ? normalizeMerchantKey(row.bankMerchant) || null : null;
}

// ── Rules ───────────────────────────────────────────────────────────────────

/** The rule for exactly this merchant key and direction. */
export function findBankRule(rules: readonly BankRuleRow[], key: string | null, direction: BankDirection | null): BankRuleRow | null {
  if (!key || !direction) return null;
  return rules.find((r) => r.merchantKey === key && r.direction === direction) ?? null;
}

/**
 * Step 7: the rule whose merchant is CLOSE to this key (same direction), for
 * the inbox to offer — never to apply. Null when an exact rule exists (that
 * is step 6) or nothing is close enough. Ties go to the alphabetically first
 * key, so the answer does not depend on the order the rules were read in.
 */
export function closestBankRule(
  rules: readonly BankRuleRow[],
  key: string | null,
  direction: BankDirection | null,
): { rule: BankRuleRow; score: number } | null {
  if (!key || !direction || findBankRule(rules, key, direction)) return null;
  let best: { rule: BankRuleRow; score: number } | null = null;
  for (const rule of rules) {
    if (rule.direction !== direction) continue;
    const score = merchantKeySimilarity(key, rule.merchantKey);
    if (score < MERCHANT_SUGGESTION_THRESHOLD) continue;
    if (!best || score > best.score || (score === best.score && rule.merchantKey < best.rule.merchantKey)) best = { rule, score };
  }
  return best;
}

/**
 * The body of a new BankRule, with the key made the one way a key is made.
 * For rule learning (the user assigns an imported row; or says yes to
 * "Same as …?", which saves the new spelling as another row with the same
 * target): pass the row's `bankMerchant` as `merchantName`.
 */
export function bankRuleValues(input: {
  merchantName: string;
  direction: BankDirection;
  kind: BankRuleKind;
  payeeId?: string | null;
  categoryItemId?: string | null;
}) {
  const merchantName = input.merchantName.replace(/\s+/g, " ").trim();
  const merchantKey = normalizeMerchantKey(merchantName);
  if (!merchantKey) throw new Error("A bank rule needs a merchant name");
  // An Income rule carries no category (the Plan recognises a paycheck by an
  // uncategorised inflow), and only money coming IN can be income.
  if (input.kind === "INCOME" && input.direction !== "IN") throw new Error("Only money coming in can be Income");
  return {
    merchantKey,
    direction: input.direction,
    kind: input.kind,
    merchantName,
    payeeId: input.payeeId ?? null,
    categoryItemId: input.kind === "CATEGORY" ? (input.categoryItemId ?? null) : null,
  };
}

/** What the rules say about one merchant + direction. */
interface Assignment {
  /** category / income = assigned by itself; ask = a rule says "always ask"; broken = a rule whose Plan item is gone; none = no rule. */
  outcome: "category" | "income" | "ask" | "broken" | "none";
  rule: BankRuleRow | null;
  /** Money coming back from a merchant that only has a rule for money going out. */
  refund: boolean;
  payeeId: string | null;
  categoryItemId: string | null;
}

/**
 * Step 6. Looked up by the merchant key AND the direction:
 *
 *   - money OUT to "corner market" → its OUT rule;
 *   - money IN from "acme payroll" → its IN rule (Income);
 *   - money IN from "corner market" with no IN rule of its own is a REFUND:
 *     it goes back into the envelope the purchases come out of (the OUT
 *     rule's Plan item) — never to Income. That is why rules carry the
 *     direction. An IN rule for the merchant, when the user made one, wins.
 *
 * `refunds: false` switches that last fallback off. It is for a PERSON: money
 * coming from someone the user also sends money to is not a refund of a
 * purchase (they may be paying their half of dinner back), so money in and
 * money out never share a rule there — the first payment FROM a person asks
 * once, like the first payment TO them (plan → "Person-to-person payments").
 */
function assignmentFor(rules: readonly BankRuleRow[], key: string | null, direction: BankDirection | null, options: { refunds?: boolean } = {}): Assignment {
  const none: Assignment = { outcome: "none", rule: null, refund: false, payeeId: null, categoryItemId: null };
  if (!key || !direction) return none;

  let rule = findBankRule(rules, key, direction);
  let refund = false;
  if (!rule && direction === "IN" && options.refunds !== false) {
    const purchases = findBankRule(rules, key, "OUT");
    // Only a rule that names an envelope (or says "always ask") says anything
    // about a refund.
    if (purchases && (purchases.kind === "CATEGORY" || purchases.kind === "ASK")) {
      rule = purchases;
      refund = true;
    }
  }
  if (!rule) return none;

  const payeeId = rule.payeeId ?? null;
  switch (rule.kind) {
    case "CATEGORY":
      // The Plan item was deleted (the column is emptied by the database):
      // the rule still knows the payee but can no longer assign.
      return rule.categoryItemId
        ? { outcome: "category", rule, refund, payeeId, categoryItemId: rule.categoryItemId }
        : { outcome: "broken", rule, refund, payeeId, categoryItemId: null };
    case "INCOME":
      // Money going OUT is never income, whatever a rule row says.
      return direction === "IN" ? { outcome: "income", rule, refund: false, payeeId, categoryItemId: null } : none;
    case "ASK":
      return { outcome: "ask", rule, refund, payeeId, categoryItemId: null };
    default:
      return none; // a kind this build does not know: say nothing
  }
}

// ── Reading the connector's transaction ─────────────────────────────────────

/** A bank transaction with everything connector-specific already read. */
export interface BankTransaction {
  id: string;
  bankAccountId: string;
  pending: boolean;
  /** The pending transaction this posted one replaces (the connector's pointer). */
  replacesId: string | null;
  direction: BankDirection | null;
  /** Always positive; 0 for a $0 entry. */
  amountCents: number;
  /** The day the purchase was made, as far as the connector knows. */
  day: string;
  /** The connector's own `date`: the purchase day while pending, the posting day once posted. */
  reportedDay: string;
  /** The bank's line, spaces collapsed. */
  description: string;
  identity: MerchantIdentity | null;
  /** The connector files it under transfers. */
  transferHint: boolean;
  /** The connector files it under income, and it is money coming in. */
  incomeHint: boolean;
}

/**
 * The one place that knows the connector's field names. Null for an entry
 * that cannot be used (no id, no account, no readable date or amount).
 */
export function readConnectorTransaction(raw: ConnectorTransaction): BankTransaction | null {
  if (!raw || typeof raw.transaction_id !== "string" || !raw.transaction_id) return null;
  if (typeof raw.account_id !== "string" || !raw.account_id) return null;
  if (typeof raw.amount !== "number" || !Number.isFinite(raw.amount) || !isDay(raw.date)) return null;

  // Cents, rounded once: 4.35 * 100 is 434.99999999999994 in floating point.
  const cents = Math.round(Math.abs(raw.amount) * 100);
  // The connector's sign: positive = money OUT of the account.
  const direction: BankDirection | null = cents === 0 ? null : raw.amount > 0 ? "OUT" : "IN";
  const description = (raw.original_description ?? raw.name ?? "").replace(/\s+/g, " ").trim();
  const primary = (raw.personal_finance_category?.primary ?? "").toUpperCase();

  return {
    id: raw.transaction_id,
    bankAccountId: raw.account_id,
    pending: raw.pending === true,
    replacesId: raw.pending_transaction_id || null,
    direction,
    amountCents: cents,
    day: (isDay(raw.authorized_date) ? raw.authorized_date : raw.date).slice(0, 10),
    reportedDay: raw.date.slice(0, 10),
    description,
    identity: merchantIdentity({
      merchantName: raw.merchant_name,
      // The cleaned name is tried on the bank's own line first; the
      // connector's shorter `name` is the fallback when there is none.
      description: raw.original_description ?? raw.name,
      counterparties: raw.counterparties,
    }),
    // With a category, the category decides. Without one, the bank's wording.
    transferHint: primary ? primary === "TRANSFER_IN" || primary === "TRANSFER_OUT" : /\btransfer\b/i.test(description),
    incomeHint: primary === "INCOME" && direction === "IN",
  };
}

// ── Building rows ───────────────────────────────────────────────────────────

const flowsOf = (t: BankTransaction) => ({
  inflowCents: t.direction === "IN" ? t.amountCents : 0,
  outflowCents: t.direction === "OUT" ? t.amountCents : 0,
});

/** The bank's line as a memo: the plan's "useful when a rule guessed wrong". */
const memoOf = (t: BankTransaction): string | null => (t.description ? t.description.slice(0, MEMO_MAX_LENGTH) : null);

/**
 * The stored date of a new row: the purchase's calendar day with the time of
 * day of the import — what the desktop's form does with "the selected date +
 * the current time" (transaction-form.ts → composeTransactionDateIso), so
 * rows imported later sort above earlier ones of the same day. The bank gives
 * no time of day.
 */
function dateFor(day: string, now: string): string {
  return `${day}T${now.slice(11)}`;
}

function newRow(t: BankTransaction, accountId: string, ctx: BankMatchContext, assigned: Pick<BankRowValues, "payeeId" | "categoryItemId" | "memo" | "needsReview">): BankRowValues {
  return {
    accountId,
    date: dateFor(t.day, ctx.now),
    payeeId: assigned.payeeId,
    categoryItemId: assigned.categoryItemId,
    memo: assigned.memo,
    ...flowsOf(t),
    isAdjustment: false,
    cleared: !t.pending, // a pending import is the one row with cleared = false
    bankTransactionId: t.id,
    bankDescription: t.description || null,
    // The specific name when the bank's line gave one ("Corner Market Fuel").
    bankMerchant: shownMerchantName(t.identity),
    importedAt: ctx.now,
    needsReview: assigned.needsReview,
  };
}

/** Stands in for a transaction of which only the id is known (a removal, an unreadable entry). */
function blankTransaction(id: string): BankTransaction {
  return {
    id,
    bankAccountId: "",
    pending: false,
    replacesId: null,
    direction: null,
    amountCents: 0,
    day: "",
    reportedDay: "",
    description: "",
    identity: null,
    transferHint: false,
    incomeHint: false,
  };
}

function decide(t: BankTransaction, step: BankStep, detail: string, extra: Partial<BankDecision> = {}): BankDecision {
  return {
    transactionId: t.id,
    step,
    detail,
    rowId: null,
    create: null,
    update: null,
    remove: false,
    other: null,
    ruleId: null,
    suggestion: null,
    amountChange: null,
    announce: "none",
    // The specific name, so the notification can tell the pumps from the shop.
    merchant: shownMerchantName(t.identity),
    direction: t.direction,
    amountCents: t.amountCents,
    pending: t.pending,
    looksLikeIncome: false,
    pointerUnknown: false,
    ...extra,
  };
}

// ── "Did the user touch this row?" ──────────────────────────────────────────

/**
 * True while an imported row still waits in the inbox exactly as the import
 * left it: nothing chosen, the memo still the bank's line. Such a row may be
 * given to a rule that exists NOW (learned since, or matching the posted
 * version's clearer name) — that is not "touching what the user set".
 */
function isWaitingUntouched(row: LedgerRow): boolean {
  return (
    row.importedAt != null &&
    row.needsReview === true &&
    !row.categoryItemId &&
    !row.payeeId &&
    memoIsBankLine(row)
  );
}

/**
 * True when an imported row holds nothing the user would lose if it were
 * deleted: it is as the import wrote it — still unassigned, or assigned
 * exactly as a rule assigns it (the rule keeps that knowledge). A row with a
 * hand-picked category ("just this once"), an edited memo or a hand-made
 * transfer is NOT untouched. Rows the user typed are never untouched.
 */
function isUntouchedImport(row: LedgerRow, rules: readonly BankRuleRow[]): boolean {
  if (row.importedAt == null) return false;
  const payeeId = row.payeeId ?? null;
  const categoryItemId = row.categoryItemId ?? null;
  const memoUntouched = memoIsBankLine(row);

  // Nothing chosen yet.
  if (!payeeId && !categoryItemId && memoUntouched) return true;

  // Exactly what a rule gives this merchant.
  const a = assignmentFor(rules, rowMerchantKey(row), rowDirection(row));
  if (a.outcome === "category") return memoUntouched && categoryItemId === a.categoryItemId && payeeId === a.payeeId;
  if (a.outcome === "income") return (row.memo ?? "").trim() === INCOME_MEMO && !categoryItemId && payeeId === a.payeeId;
  if (a.outcome === "ask" || a.outcome === "broken") return memoUntouched && !categoryItemId && payeeId === a.payeeId;

  // A row with a specific name ("Megamart Fuel") that the MERCHANT's "always
  // ask" rule sent to the inbox with its payee (step 6): still exactly as the
  // import wrote it. The row does not store the merchant's own key, so the
  // rule is recognised by its key opening the row's.
  const key = rowMerchantKey(row);
  const direction = rowDirection(row);
  if (key && direction && memoUntouched && !categoryItemId) {
    return rules.some((r) => r.kind === "ASK" && r.direction === direction && key.startsWith(r.merchantKey + " ") && (r.payeeId ?? null) === payeeId);
  }
  return false;
}

// ── Steps 2 and 3: a transaction the app already has ────────────────────────

/**
 * Bring a row the app already has in line with what the bank now says.
 * `posted` = step 3: the row is the PENDING version and takes the posted id.
 *
 * Changed: the amount, pending / posted, the bank's line (and the memo while
 * it is still that line), the merchant name — and, for a row that still
 * waits untouched in the inbox, the assignment a rule now gives it.
 * Never changed: a payee, category or memo the user set; the date of a
 * posted transaction (its record carries the posting day, the row the
 * purchase day); the date of a row the user typed.
 */
function refreshRow(t: BankTransaction, row: LedgerRow, ctx: BankMatchContext, posted: boolean): BankDecision {
  const patch: BankRowPatch = {};
  let amountChange: BankDecision["amountChange"] = null;

  if (posted) patch.bankTransactionId = t.id;

  // The amount follows the bank (a tip, a fuel hold settling). A $0 report
  // for a row that has an amount is left alone: nothing sensible to write.
  if (t.amountCents > 0) {
    const flows = flowsOf(t);
    if (row.inflowCents !== flows.inflowCents || row.outflowCents !== flows.outflowCents) {
      amountChange = { fromCents: signedCents(row), toCents: flows.inflowCents - flows.outflowCents };
      Object.assign(patch, flows);
    }
  }

  // Pending / posted. A missing `cleared` reads as cleared (AccountLedger's rule).
  if ((row.cleared !== false) !== !t.pending) patch.cleared = !t.pending;

  // The date moves only while the purchase is still pending AND the import
  // made the row: then the bank's day is the purchase day and nobody typed
  // another one. The time of day the row had is kept.
  if (!posted && t.pending && row.importedAt != null && dayOf(row.date) !== t.day) {
    const iso = typeof row.date === "string" ? row.date : row.date.toISOString();
    patch.date = `${t.day}T${iso.slice(11) || ctx.now.slice(11)}`;
  }

  // The bank's own line; the memo goes with it only while it IS that line.
  if (t.description && (row.bankDescription ?? null) !== t.description) {
    patch.bankDescription = t.description;
    if (row.importedAt != null && memoIsBankLine(row)) patch.memo = memoOf(t);
  }
  const shownName = shownMerchantName(t.identity);
  if (shownName && (row.bankMerchant ?? null) !== shownName) patch.bankMerchant = shownName;

  // A row still waiting, exactly as imported: a rule that exists now takes it.
  let ruleId: string | null = null;
  // (Not in suggest-only mode: there a rule only ever suggests.)
  if (isWaitingUntouched(row) && !ctx.suggestOnly) {
    // Its own key only (the specific one when the line gives one): a rule of
    // the merchant is never applied to a line that says more — see step 6.
    const key = ruleLookupKey(t.identity) ?? rowMerchantKey(row);
    const a = assignmentFor(ctx.rules, key, t.direction ?? rowDirection(row), { refunds: !t.identity?.personToPerson });
    if (a.outcome === "category" || a.outcome === "income") {
      patch.payeeId = a.payeeId;
      patch.categoryItemId = a.categoryItemId;
      if (a.outcome === "income") patch.memo = INCOME_MEMO;
      patch.needsReview = false;
      ruleId = a.rule?.id ?? null;
    }
  }

  const changed = Object.keys(patch).length > 0;
  return decide(t, posted ? "posted" : "known", posted ? (amountChange ? "amount-changed" : "same-amount") : changed ? "updated" : "unchanged", {
    rowId: row.id,
    update: changed ? patch : null,
    ruleId,
    amountChange,
    // Posting at the same amount is silent; a changed amount is worth a quiet
    // second notification (plan → "The notification").
    announce: amountChange ? "amount-changed" : "none",
  });
}

// ── Step 4: typed in by hand already ────────────────────────────────────────

/**
 * The row the user typed for this bank transaction, if any: same account,
 * same direction and amount, dated within TYPED_MATCH_DAYS, and NOT linked to
 * the bank. That last condition is the lesson of the spike: a row that
 * mirrors a bank transaction — every pending row does — is never paired by
 * amount, so yesterday's pending purchase of the same price is not used up by
 * today's. Balance adjustments are never a purchase.
 *
 * Of several candidates the one nearest in date wins, then the earlier one.
 * `planBankSync` marks a row as linked the moment it is used, so two
 * identical purchases on one day link one to one.
 */
function findTypedRow(t: BankTransaction, accountId: string, rows: readonly LedgerRow[]): LedgerRow | null {
  const flows = flowsOf(t);
  let best: { row: LedgerRow; distance: number } | null = null;
  for (const row of rows) {
    if (row.accountId !== accountId || row.bankTransactionId || row.isAdjustment) continue;
    if (row.inflowCents !== flows.inflowCents || row.outflowCents !== flows.outflowCents) continue;
    const distance = Math.abs(daysBetween(dayOf(row.date), t.day));
    if (distance > TYPED_MATCH_DAYS) continue;
    const better =
      !best ||
      distance < best.distance ||
      (distance === best.distance && (dayOf(row.date) < dayOf(best.row.date) || (dayOf(row.date) === dayOf(best.row.date) && row.id < best.row.id)));
    if (better) best = { row, distance };
  }
  return best?.row ?? null;
}

// ── Step 5: a transfer between two connected accounts ───────────────────────

/**
 * The other side of a transfer, already in the app: a bank-linked row in a
 * DIFFERENT connected account, the opposite direction, the same amount,
 * within TRANSFER_MATCH_DAYS — and still waiting unassigned in the inbox. A
 * row the user (or a rule) gave a Plan item is left as they decided, and a
 * row that already is half of a pair is taken.
 */
function findTransferPartner(t: BankTransaction, accountId: string, ctx: BankMatchContext): LedgerRow | null {
  const connected = new Set(ctx.accounts.filter((a) => a.bankAccountId).map((a) => a.id));
  const flows = flowsOf(t);
  let best: { row: LedgerRow; distance: number } | null = null;
  for (const row of ctx.transactions) {
    if (row.accountId === accountId || !connected.has(row.accountId)) continue;
    if (!row.bankTransactionId || row.isAdjustment || isTransferMemo(row.memo)) continue;
    if (row.needsReview !== true || row.categoryItemId) continue;
    // Opposite direction, same amount: this side's inflow is that side's outflow.
    if (row.inflowCents !== flows.outflowCents || row.outflowCents !== flows.inflowCents) continue;
    const distance = Math.abs(daysBetween(dayOf(row.date), t.day));
    if (distance > TRANSFER_MATCH_DAYS) continue;
    if (!best || distance < best.distance || (distance === best.distance && row.id < best.row.id)) best = { row, distance };
  }
  return best?.row ?? null;
}

/** The memo of one side of the app's transfer pair, exactly as AddTransactionModal writes it. */
function transferMemo(sideDirection: BankDirection, otherAccountName: string, userMemo?: string | null): string {
  const base = sideDirection === "OUT" ? `Transfer to ${otherAccountName}` : `Transfer from ${otherAccountName}`;
  return userMemo?.trim() ? `${base}: ${userMemo.trim()}` : base;
}

// ── One transaction ─────────────────────────────────────────────────────────

/**
 * Decide what to do with ONE reported transaction (the connector's "added" or
 * "modified" entry). Does not change `ctx`. For a whole answer use
 * `planBankSync`, which also keeps the order right and lets each decision
 * see the ones before it.
 */
export function matchBankTransaction(raw: ConnectorTransaction, ctx: BankMatchContext): BankDecision {
  const t = readConnectorTransaction(raw);
  // No id, no account, no readable amount or date: nothing can be built on it.
  if (!t) return decide(blankTransaction(String(raw?.transaction_id ?? "")), "ignored", "unreadable");

  // Which app account this bank account feeds. None = the user chose "don't
  // import" (or never mapped it): nothing of it is touched.
  const account = ctx.accounts.find((a) => a.bankAccountId === t.bankAccountId);
  if (!account) return decide(t, "ignored", "account-not-imported");

  // 2. A bank id the app already has.
  const known = ctx.transactions.find((r) => r.bankTransactionId === t.id);
  if (known) return refreshRow(t, known, ctx, false);

  // 3. The posted version of a pending transaction the app has — found by
  //    the connector's pointer and by nothing else.
  let pointerUnknown = false;
  if (t.replacesId) {
    const pendingRow = ctx.transactions.find((r) => r.bankTransactionId === t.replacesId);
    if (pendingRow) return refreshRow(t, pendingRow, ctx, true);
    // It names a pending transaction the app never had (pending before the
    // import began) or no longer has. It is NEW to the app — and from here on
    // it can only ever meet rows that have no bank id (step 4), so a row that
    // is still pending is never touched by it.
    pointerUnknown = true;
  }

  // From here on the transaction is new to the app.
  if (t.amountCents === 0 || !t.direction) return decide(t, "ignored", "zero-amount", { pointerUnknown });
  // History from before the day of connecting is not imported. A pending one
  // is always taken (it is "pending now"); a posted one goes by the day the
  // bank posted it.
  if (!t.pending && ctx.importFromDay && dayKey(t.reportedDay) < ctx.importFromDay) {
    return decide(t, "ignored", "before-import", { pointerUnknown });
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(ctx.now)) throw new Error("bank-matching: `now` must be an ISO date-time");

  // 4. Typed in by hand already: link it, add nothing, keep what was typed.
  const typed = findTypedRow(t, account.id, ctx.transactions);
  if (typed) {
    const update: BankRowPatch = { bankTransactionId: t.id, bankDescription: t.description || null };
    if (t.identity) update.bankMerchant = shownMerchantName(t.identity);
    if ((typed.cleared !== false) !== !t.pending) update.cleared = !t.pending;
    // A row the bank had dropped and now reports again (step 1 flagged it):
    // the flag goes, unless the row still has nothing assigned.
    const relinked = typed.importedAt != null;
    if (relinked && typed.needsReview === true) {
      const assigned = !!typed.categoryItemId || (typed.memo ?? "").trim() === INCOME_MEMO || isTransferMemo(typed.memo);
      if (assigned) update.needsReview = false;
    }
    return decide(t, "typed", relinked ? "relinked" : "linked", { rowId: typed.id, update, pointerUnknown });
  }

  // 5. A transfer between two connected accounts. The connector has to call
  //    this side a transfer; the other side has to be in the app, unassigned.
  if (t.transferHint) {
    const partner = findTransferPartner(t, account.id, ctx);
    if (partner) {
      const partnerName = ctx.accounts.find((a) => a.id === partner.accountId)?.name ?? "another account";
      const partnerDirection: BankDirection = t.direction === "OUT" ? "IN" : "OUT";
      // A memo the user wrote on the waiting row is kept behind the transfer
      // text, the way the desktop's own transfer form appends it.
      const userMemo = memoIsBankLine(partner) ? null : partner.memo;
      return decide(t, "transfer", "paired", {
        create: newRow(t, account.id, ctx, {
          payeeId: null,
          categoryItemId: null,
          memo: transferMemo(t.direction, partnerName),
          needsReview: false,
        }),
        other: {
          rowId: partner.id,
          update: { payeeId: null, categoryItemId: null, memo: transferMemo(partnerDirection, account.name, userMemo), needsReview: false },
        },
        pointerUnknown,
        // A move between the user's own accounts never asks for a Plan item.
        announce: "none",
        transfer: t.direction === "OUT" ? { from: account.name, to: partnerName } : { from: partnerName, to: account.name },
      });
    }
  }

  // 6. A rule, by merchant key AND direction. The key is the SPECIFIC one
  //    when the bank's line says more than the merchant's name ("corner
  //    market fuel"), else the merchant's ("corner market").
  const key = ruleLookupKey(t.identity);
  const generalKey = t.identity?.key ?? null;
  // Money from a PERSON is never a "refund" of what was sent to them.
  const refunds = { refunds: !t.identity?.personToPerson };
  let a = assignmentFor(ctx.rules, key, t.direction, refunds);
  const common = { pointerUnknown, announce: "new" as const };

  // The line says more than the merchant's name and has no rule of its own.
  // The merchant's rule is NOT applied silently — the pumps would land in the
  // envelope of the shop. What the merchant's rule says decides what happens:
  //   a Plan item / Income → the inbox, with that rule as the suggestion
  //                          ("Same as Corner Market?");
  //   "always ask"         → it asks, as that rule says (with its payee);
  //   its Plan item is gone → the inbox with its payee, as for the merchant.
  if (a.outcome === "none" && key && generalKey && key !== generalKey) {
    const general = assignmentFor(ctx.rules, generalKey, t.direction, refunds);
    if (general.outcome === "category" || general.outcome === "income") {
      return decide(t, "suggestion", "general-rule", {
        ...common,
        create: newRow(t, account.id, ctx, { payeeId: null, categoryItemId: null, memo: memoOf(t), needsReview: true }),
        // The same score the inbox computes from the stored row (closestBankRule).
        suggestion: { ruleId: general.rule!.id, merchantName: general.rule!.merchantName, score: merchantKeySimilarity(key, generalKey) },
      });
    }
    if (general.outcome === "ask" || general.outcome === "broken") a = general;
  }

  // Suggest-only: the rule is found and NOT applied. The row waits in the
  // inbox as imported (no payee, no Plan item, the bank's line as its memo)
  // and the inbox offers this very rule as one click.
  if (ctx.suggestOnly && (a.outcome === "category" || a.outcome === "income")) {
    return decide(t, "suggestion", "suggest-only", {
      ...common,
      create: newRow(t, account.id, ctx, { payeeId: null, categoryItemId: null, memo: memoOf(t), needsReview: true }),
      suggestion: { ruleId: a.rule!.id, merchantName: a.rule!.merchantName, score: 1 },
    });
  }

  switch (a.outcome) {
    case "category":
      return decide(t, "rule", a.refund ? "refund" : "category", {
        ...common,
        ruleId: a.rule!.id,
        create: newRow(t, account.id, ctx, { payeeId: a.payeeId, categoryItemId: a.categoryItemId, memo: memoOf(t), needsReview: false }),
      });
    case "income":
      return decide(t, "rule", "income", {
        ...common,
        ruleId: a.rule!.id,
        // No category and exactly this memo: what the Plan reads as a paycheck.
        create: newRow(t, account.id, ctx, { payeeId: a.payeeId, categoryItemId: null, memo: INCOME_MEMO, needsReview: false }),
      });
    case "ask":
      return decide(t, "rule", "ask", {
        ...common,
        ruleId: a.rule!.id,
        create: newRow(t, account.id, ctx, { payeeId: a.payeeId, categoryItemId: null, memo: memoOf(t), needsReview: true }),
      });
    case "broken":
      return decide(t, "inbox", "rule-without-item", {
        ...common,
        ruleId: a.rule!.id,
        create: newRow(t, account.id, ctx, { payeeId: a.payeeId, categoryItemId: null, memo: memoOf(t), needsReview: true }),
      });
  }

  // Not covered by a rule: the inbox, with nothing assigned.
  const inboxRow = newRow(t, account.id, ctx, { payeeId: null, categoryItemId: null, memo: memoOf(t), needsReview: true });

  // 7. Close to a rule, not equal: a suggestion for the inbox, never an
  //    assignment.
  const close = closestBankRule(ctx.rules, key, t.direction);
  if (close) {
    return decide(t, "suggestion", "close-name", {
      ...common,
      create: inboxRow,
      suggestion: { ruleId: close.rule.id, merchantName: close.rule.merchantName, score: close.score },
    });
  }

  // 8. Nothing.
  return decide(t, "inbox", key ? "no-rule" : "no-merchant", { ...common, create: inboxRow, looksLikeIncome: t.incomeHint });
}

// ── Step 1: a transaction the bank took away ────────────────────────────────

/**
 * Decide what to do with ONE entry of the connector's "removed" list.
 *
 *   unknown   the app has no row with that id. The normal case: the pending
 *             transaction posted, and its row already carries the posted id.
 *   deleted   the import made the row and the user never touched it.
 *   flagged   the import made the row and the user edited it: it stays, loses
 *             its bank id and goes to the inbox ("the bank dropped this").
 *             Without the id a later report of the same purchase can find it
 *             again through step 4, and what the user set survives.
 *   unlinked  the user TYPED the row: it stays exactly as typed, only the
 *             link (and the pending mark the link put on it) goes.
 */
export function matchRemovedTransaction(removed: ConnectorRemoved, ctx: BankMatchContext): BankDecision {
  const id = String(removed?.transaction_id ?? "");
  const blank = blankTransaction(id);
  const row = id ? ctx.transactions.find((r) => r.bankTransactionId === id) : undefined;
  if (!row) return decide(blank, "gone", "unknown");

  const facts = { rowId: row.id, merchant: row.bankMerchant ?? null, direction: rowDirection(row), amountCents: Math.abs(signedCents(row)), pending: row.cleared === false };
  if (row.importedAt == null) {
    return decide(blank, "gone", "unlinked", { ...facts, update: { bankTransactionId: null, cleared: true } });
  }
  if (isUntouchedImport(row, ctx.rules)) return decide(blank, "gone", "deleted", { ...facts, remove: true });
  return decide(blank, "gone", "flagged", { ...facts, update: { bankTransactionId: null, needsReview: true } });
}

// ── A whole answer ──────────────────────────────────────────────────────────

/** The connector's "what changed since the cursor" answer. */
export interface ConnectorChanges {
  added?: readonly ConnectorTransaction[] | null;
  modified?: readonly ConnectorTransaction[] | null;
  removed?: readonly ConnectorRemoved[] | null;
}

/**
 * Which rows of the ledger an answer needs, so the job never has to read the
 * whole table: every row with one of these bank ids, plus the rows of the
 * connected accounts dated inside the day range (the candidates of steps 4
 * and 5). `fromDay` / `toDay` are null for an answer with no transactions.
 */
export function rowsToLoadFor(changes: ConnectorChanges): { bankTransactionIds: string[]; fromDay: string | null; toDay: string | null } {
  const ids = new Set<string>();
  const days: string[] = [];
  for (const raw of [...(changes.added ?? []), ...(changes.modified ?? [])]) {
    const t = readConnectorTransaction(raw);
    if (!t) continue;
    ids.add(t.id);
    if (t.replacesId) ids.add(t.replacesId);
    days.push(t.day, t.reportedDay);
  }
  for (const r of changes.removed ?? []) if (r?.transaction_id) ids.add(String(r.transaction_id));
  if (days.length === 0) return { bankTransactionIds: Array.from(ids), fromDay: null, toDay: null };
  days.sort();
  const shift = (day: string, by: number) => {
    const [y, m, d] = day.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + by)).toISOString().slice(0, 10);
  };
  const reach = Math.max(TYPED_MATCH_DAYS, TRANSFER_MATCH_DAYS);
  return { bankTransactionIds: Array.from(ids), fromDay: shift(days[0], -reach), toDay: shift(days[days.length - 1], reach) };
}

/**
 * Work through one whole answer of the connector and return the decisions
 * and the writes that carry them out, as ONE batch.
 *
 * ORDER. Added first — the still-pending ones before the posted ones, so a
 * purchase that appears and posts within one answer keeps its purchase day —
 * then modified, and the removed ones LAST. The connector removes a pending
 * transaction in the same answer that adds its posted version; taking the
 * removal first would delete the row (and what the user set on it) a moment
 * before the posted version looks for it.
 *
 * EACH DECISION SEES THE ONES BEFORE IT: a typed row that was linked is not
 * offered to the next identical purchase, and the second side of a transfer
 * finds the first. A row created and changed within the answer comes out as
 * one create with the final values (a create cannot be referred to by id
 * inside its own batch: the data layer gives it its id).
 *
 * WRITES ARE ORDERED deletes, updates, creates, so a bank id freed by one
 * write is free before another needs it (the column is unique).
 */
export function planBankSync(changes: ConnectorChanges, ctx: BankMatchContext): BankSyncPlan {
  // A working copy of the rows that every decision is applied to.
  const rows: LedgerRow[] = ctx.transactions.map((r) => ({ ...r }));
  const working: BankMatchContext = { ...ctx, transactions: rows };
  const originals = new Map(ctx.transactions.map((r) => [r.id, r]));
  const patches = new Map<string, Record<string, unknown>>(); // existing row id → merged changes
  const deleted: string[] = [];
  const decisions: BankDecision[] = [];
  /** Index into `decisions` of the decision that created each draft row. */
  const createdBy = new Map<string, number>();

  const patchRow = (rowId: string, patch: BankRowPatch) => {
    const row = rows.find((r) => r.id === rowId);
    if (!row) return;
    Object.assign(row, patch);
    if (!isDraftRowId(rowId)) patches.set(rowId, { ...(patches.get(rowId) ?? {}), ...patch });
  };

  const apply = (d: BankDecision) => {
    const index = decisions.push(d) - 1;
    if (d.create) {
      const id = DRAFT_PREFIX + d.transactionId;
      rows.push({ id, ...d.create });
      createdBy.set(id, index);
    }
    if (d.rowId && d.update) patchRow(d.rowId, d.update);
    if (d.other) {
      patchRow(d.other.rowId, d.other.update);
      // The transfer's first side was created earlier in this answer, where
      // it looked like an inbox row: it is half of a pair now, and nobody is
      // asked for a Plan item.
      const first = createdBy.get(d.other.rowId);
      if (first !== undefined) decisions[first] = { ...decisions[first], step: "transfer", detail: "paired", announce: "none", suggestion: null, looksLikeIncome: false };
    }
    if (d.rowId && d.remove) {
      const at = rows.findIndex((r) => r.id === d.rowId);
      if (at >= 0) rows.splice(at, 1);
      if (isDraftRowId(d.rowId)) {
        // Appeared and was taken away within one answer: never written, never announced.
        const first = createdBy.get(d.rowId);
        if (first !== undefined) decisions[first] = { ...decisions[first], announce: "none" };
        createdBy.delete(d.rowId);
      } else {
        deleted.push(d.rowId);
        patches.delete(d.rowId);
      }
    }
  };

  const added = [...(changes.added ?? [])];
  // Pending before posted; otherwise the connector's own order (sort is stable).
  added.sort((x, y) => Number(y?.pending === true) - Number(x?.pending === true));
  for (const raw of added) apply(matchBankTransaction(raw, working));
  for (const raw of changes.modified ?? []) apply(matchBankTransaction(raw, working));
  for (const removed of changes.removed ?? []) apply(matchRemovedTransaction(removed, working));

  // The writes. An update carries only the columns that really differ from
  // the stored row (a mark set and taken back within one answer is nothing).
  const operations: BankOperation[] = [];
  for (const id of deleted) operations.push({ op: "delete", resource: "AccountTransaction", id });
  for (const [id, patch] of patches) {
    const original = originals.get(id) as unknown as Record<string, unknown> | undefined;
    const values: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(patch)) {
      const before = original?.[column];
      const same = column === "date" && before != null ? new Date(before as string | Date).getTime() === new Date(value as string).getTime() : (before ?? null) === (value ?? null);
      if (!same) values[column] = value;
    }
    if (Object.keys(values).length > 0) operations.push({ op: "update", resource: "AccountTransaction", id, values });
  }
  for (const row of rows) {
    if (!isDraftRowId(row.id)) continue;
    const { id: _draftId, ...values } = row;
    operations.push({ op: "create", resource: "AccountTransaction", values });
  }
  return { decisions, operations };
}
