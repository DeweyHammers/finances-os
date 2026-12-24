/**
 * transfers — a transfer between two of the user's accounts is TWO
 * AccountTransaction rows: money out of one ("Transfer to Savings") and money
 * into the other ("Transfer from Checking"). Neither has a payee or a Plan
 * item. Nothing in the database links the two, so everything that writes or
 * removes a transfer goes through here and handles the PAIR: a single half
 * makes the total of all accounts wrong. Pure: no React, no fetch.
 *
 * Used by the Add and Edit Transaction dialogs (write both rows in ONE
 * `POST /api/batch`, all or nothing) and by the ledger's Delete.
 */
import type { BatchOperation } from "./batch-api";
import { formatMoney } from "./cents";
import { memoIsBankLine, TRANSFER_MATCH_DAYS, type LedgerRow } from "./bank-matching";

const TO = "Transfer to ";
const FROM = "Transfer from ";

interface NamedAccount {
  id: string;
  name: string;
}

// ── Writing a pair ──────────────────────────────────────────────────────────

/** The memo of one half. `note` is the user's own memo, kept behind the transfer text. */
export function transferMemo(side: "out" | "in", otherAccountName: string, note?: string | null): string {
  const base = `${side === "out" ? TO : FROM}${otherAccountName}`;
  return note?.trim() ? `${base}: ${note.trim()}` : base;
}

/** One half's values; the bank import's columns are left out (nothing here came from a bank). */
export function transferLegValues(input: { side: "out" | "in"; accountId: string; otherAccountName: string; cents: number; dateIso: string; note?: string | null }) {
  const { side, accountId, otherAccountName, cents, dateIso, note } = input;
  return {
    accountId,
    date: dateIso,
    payeeId: null,
    categoryItemId: null,
    memo: transferMemo(side, otherAccountName, note),
    inflowCents: side === "in" ? cents : 0,
    outflowCents: side === "out" ? cents : 0,
    isAdjustment: false,
    cleared: true,
  };
}

/**
 * Both halves of a new transfer, as one batch. They share one timestamp: the
 * ledgers sort them alike, and it is how the pair is recognised again later.
 */
export function transferPairOperations(input: { from: NamedAccount; to: NamedAccount; cents: number; dateIso: string; note?: string | null }): BatchOperation[] {
  const { from, to, cents, dateIso, note } = input;
  return [
    { op: "create", resource: "AccountTransaction", values: transferLegValues({ side: "out", accountId: from.id, otherAccountName: to.name, cents, dateIso, note }) },
    { op: "create", resource: "AccountTransaction", values: transferLegValues({ side: "in", accountId: to.id, otherAccountName: from.name, cents, dateIso, note }) },
  ];
}

// ── Recognising a pair ──────────────────────────────────────────────────────

/** Which half of a transfer a row is, or null for any other row (the ledger's own rule for "Transfer"). */
export function transferSide(row: Pick<LedgerRow, "isAdjustment" | "categoryItemId" | "memo">): "out" | "in" | null {
  if (row.isAdjustment || row.categoryItemId) return null;
  if (row.memo?.startsWith(TO)) return "out";
  if (row.memo?.startsWith(FROM)) return "in";
  return null;
}

/**
 * The accounts a half's memo can mean. Usually one; two when an account's own
 * name holds a colon ("Savings: Travel" is an account, or "Savings" with the
 * note "Travel"); none when the account was renamed or deleted since.
 */
function namedAccounts(memo: string, accounts: readonly NamedAccount[]): Set<string> {
  const rest = memo.slice(memo.startsWith(TO) ? TO.length : FROM.length);
  return new Set(accounts.filter((a) => rest === a.name || rest.startsWith(`${a.name}: `)).map((a) => a.id));
}

const timeOf = (row: Pick<LedgerRow, "date">): number => new Date(row.date).getTime();

/** Could these two rows be the two halves of one transfer, going by everything but the date? */
function fits(a: LedgerRow, b: LedgerRow, accounts: readonly NamedAccount[]): boolean {
  if (a.id === b.id || a.accountId === b.accountId) return false;
  const sideA = transferSide(a);
  const sideB = transferSide(b);
  if (!sideA || !sideB || sideA === sideB) return false;
  if (a.outflowCents !== b.inflowCents || a.inflowCents !== b.outflowCents) return false;
  // Each memo has to name the other row's account — unless it names none that
  // exists (renamed since), in which case it says nothing either way.
  const aNames = namedAccounts(a.memo!, accounts);
  const bNames = namedAccounts(b.memo!, accounts);
  return (aNames.size === 0 || aNames.has(b.accountId)) && (bNames.size === 0 || bNames.has(a.accountId));
}

export type TransferPartner<T> =
  /** The row is no transfer. */
  | { kind: "none" }
  /** Its other half, without doubt. */
  | { kind: "partner"; row: T }
  /** A transfer whose other half is gone, or could be more than one row. */
  | { kind: "unclear" };

/**
 * The other half of a transfer. `transactions` is EVERY row of every account.
 *
 *   1. the one fitting row with the same timestamp — how the app writes a pair;
 *   2. else the one fitting row within a few days (a pair from the bank, or a
 *      half whose date was edited) that does not itself belong to another row
 *      by rule 1.
 *
 * Anything else is "unclear": the caller says so instead of guessing, because
 * the answer is used to DELETE a row.
 */
export function findTransferPartner<T extends LedgerRow>(row: T, transactions: readonly T[], accounts: readonly NamedAccount[]): TransferPartner<T> {
  if (!transferSide(row)) return { kind: "none" };
  const candidates = transactions.filter((other) => fits(row, other, accounts));
  const sameMoment = candidates.filter((other) => timeOf(other) === timeOf(row));
  if (sameMoment.length === 1) return { kind: "partner", row: sameMoment[0] };
  if (sameMoment.length > 1) return { kind: "unclear" };

  const maxGap = TRANSFER_MATCH_DAYS * 86_400_000;
  const near = candidates.filter(
    (other) =>
      Math.abs(timeOf(other) - timeOf(row)) <= maxGap &&
      // Not a row that has its own other half elsewhere.
      !transactions.some((third) => third.id !== row.id && timeOf(third) === timeOf(other) && fits(other, third, accounts)),
  );
  return near.length === 1 ? { kind: "partner", row: near[0] } : { kind: "unclear" };
}

/** What the ledger asks before it deletes a row: a transfer names both accounts, or says its other half was not found. */
export function describeTransactionDelete(row: LedgerRow | undefined, other: TransferPartner<LedgerRow>, accountName: (id: string) => string | undefined): { title: string; description: string } {
  if (!row || other.kind === "none") return { title: "Delete transaction?", description: "Are you sure? This cannot be undone." };
  if (other.kind === "unclear") {
    return {
      title: "Delete one half of a transfer?",
      description: "The app cannot tell which transaction in the other account is its other half, so only this one is deleted. Check the other account afterwards. This cannot be undone.",
    };
  }
  const [out, into] = transferSide(row) === "out" ? [row, other.row] : [other.row, row];
  const name = (r: LedgerRow) => accountName(r.accountId) ?? "another account";
  return {
    title: "Delete this transfer?",
    description: `${formatMoney(out.outflowCents)} from ${name(out)} to ${name(into)}. Both halves are deleted, one in each account. This cannot be undone.`,
  };
}

// ── Turning an existing transaction into a transfer ─────────────────────────

/** The user's own memo on a row: nothing when it is only the bank's line, copied there by the import. */
const ownNote = (memo: string | null | undefined, bankDescription: string | null | undefined): string | null =>
  memo && !memoIsBankLine({ memo, bankDescription }) ? memo : null;

/**
 * The Edit dialog's "Transfer to Savings" on an ordinary row: this row becomes
 * one half and the other half is written with it, in ONE batch. `side` is the
 * way the money went on THIS row (a deposit from the bank can only be the
 * "from" half).
 *
 * When the other account is fed by a bank, the other half may already be
 * there, waiting in its inbox as an unexplained row: then THAT row becomes the
 * other half, or the money would be counted twice. (Not reported yet: the
 * half created here is found by the import later, like any row typed by hand.)
 */
export function convertToTransferOperations(input: {
  row: LedgerRow;
  side: "out" | "in";
  cents: number;
  dateIso: string;
  memo: string;
  thisAccount: NamedAccount;
  otherAccount: NamedAccount;
  transactions: readonly LedgerRow[];
}): BatchOperation[] {
  const { row, side, cents, dateIso, thisAccount, otherAccount, transactions } = input;
  const note = ownNote(input.memo.trim(), row.bankDescription);
  const otherSide = side === "out" ? "in" : "out";
  const settled = row.needsReview === true ? { needsReview: false } : {};

  const at = new Date(dateIso).getTime();
  const waiting = transactions.filter(
    (other) =>
      other.accountId === otherAccount.id &&
      other.needsReview === true &&
      !!other.bankTransactionId &&
      !other.isAdjustment &&
      !other.categoryItemId &&
      !transferSide(other) &&
      other.inflowCents === (otherSide === "in" ? cents : 0) &&
      other.outflowCents === (otherSide === "out" ? cents : 0) &&
      Math.abs(timeOf(other) - at) <= TRANSFER_MATCH_DAYS * 86_400_000,
  );
  const half = waiting.length === 1 ? waiting[0] : null;

  return [
    {
      op: "update",
      resource: "AccountTransaction",
      id: row.id,
      values: {
        date: dateIso,
        payeeId: null,
        categoryItemId: null,
        memo: transferMemo(side, otherAccount.name, note),
        inflowCents: side === "in" ? cents : 0,
        outflowCents: side === "out" ? cents : 0,
        ...settled,
      },
    },
    half
      ? {
          op: "update",
          resource: "AccountTransaction",
          id: half.id,
          values: { payeeId: null, categoryItemId: null, memo: transferMemo(otherSide, thisAccount.name, ownNote(half.memo, half.bankDescription) ?? note), needsReview: false },
        }
      : {
          op: "create",
          resource: "AccountTransaction",
          values: transferLegValues({ side: otherSide, accountId: otherAccount.id, otherAccountName: thisAccount.name, cents, dateIso, note }),
        },
  ];
}
