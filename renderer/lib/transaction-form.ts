/**
 * transaction-form — the pure half of the Add / Edit Transaction forms: the
 * form's state shape and the two conversions between that state and an
 * AccountTransaction row.
 *
 * Moved here unchanged from components/accounts/TransactionFormFields.tsx
 * (Dec 2026), which still re-exports everything, so the desktop's imports did
 * not move. The reason is the phone app (phone/src): it has its own
 * full-screen form but must write EXACTLY the row the desktop writes — same
 * keys, same cents, same date encoding — so it calls `stateToValues` /
 * `valuesToState` from here instead of copying them. This file imports no
 * React and no Refine, which the phone's bundle does not carry.
 */
import { toCents, fromCents } from "./cents";

// Sentinel prefix used inside the single Category <TextField select> to
// distinguish transfer picks ("__transfer:<accountId>") from real category
// item picks (raw item id). Kept as a constant so any consumer that needs to
// parse a picked value doesn't have to hardcode the string.
export const TRANSFER_PREFIX = "__transfer:";

export interface TransactionFormState {
  date: string;
  payeeId: string | null;
  categoryItemId: string | null;
  // When set, indicates a transfer to another account; uses TRANSFER_PREFIX + accountId.
  transferAccountId: string | null;
  memo: string;
  inflow: string;
  outflow: string;
  // Original full ISO when editing, so we can preserve the existing time-of-day
  // when the user didn't change the date. Undefined for new transactions.
  originalDateIso?: string;
}

// Picks the timestamp to persist:
//  - editing + unchanged date  → keep original ISO (preserves time of entry)
//  - otherwise (new, or date changed) → use the selected date + current time-of-day,
//    so newly-added rows sort to the top of same-day rows.
export const composeTransactionDateIso = (
  dateInput: string,
  originalIso?: string,
): string => {
  if (dateInput.length > 10) return dateInput;
  if (originalIso && originalIso.slice(0, 10) === dateInput.slice(0, 10)) {
    return originalIso;
  }
  const nowTime = new Date().toISOString().slice(11);
  return `${dateInput}T${nowTime}`;
};

// Today's date in LOCAL YYYY-MM-DD (not UTC).
// Using new Date().toISOString().slice(0,10) would show yesterday's date for
// users east of UTC late at night — this keeps the date field aligned with
// the user's clock.
export const todayLocalIsoDate = (): string => {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

// Initial state used when opening the Add modal (or resetting the Edit modal
// before data arrives). Everything blank + today's date.
export const emptyTransactionState = (): TransactionFormState => ({
  date: todayLocalIsoDate(),
  payeeId: null,
  categoryItemId: null,
  transferAccountId: null,
  memo: "",
  inflow: "",
  outflow: "",
  originalDateIso: undefined,
});

// Serialize form state to the Prisma AccountTransaction shape.
// Always sets isAdjustment=false + cleared=true because the modal only
// produces user-entered rows (adjustments are created programmatically by
// Add/Edit Account flows, not here).
export const stateToValues = (
  state: TransactionFormState,
  accountId: string,
) => ({
  accountId,
  date: composeTransactionDateIso(state.date, state.originalDateIso),
  payeeId: state.payeeId,
  categoryItemId: state.categoryItemId,
  memo: state.memo.trim() || null,
  inflowCents: toCents(state.inflow),
  outflowCents: toCents(state.outflow),
  isAdjustment: false,
  cleared: true,
});

// Inverse of stateToValues — used by EditTransactionModal to hydrate form
// state from an existing row. Extra work: when a row looks like a transfer
// (no category + memo prefixed "Transfer to "), parse the target account name
// out of the memo and match it to a real account so the picker shows the
// transfer option instead of "Ready to Assign".
export const valuesToState = (
  txn: any,
  accounts?: { id: string; name: string }[],
): TransactionFormState => {
  const originalDateIso =
    typeof txn.date === "string"
      ? txn.date
      : new Date(txn.date).toISOString();
  const memo = txn.memo || "";
  let transferAccountId: string | null = null;
  if (!txn.categoryItemId && accounts?.length && memo.startsWith("Transfer to ")) {
    // Memo shape: "Transfer to <accountName>" or "Transfer to <accountName>: <userMemo>"
    // Slice off the "Transfer to " prefix, then split on ": " to isolate the name.
    const rest = memo.slice("Transfer to ".length);
    const accountName = rest.includes(": ") ? rest.slice(0, rest.indexOf(": ")) : rest;
    const match = accounts.find((a) => a.name === accountName);
    if (match) transferAccountId = match.id;
  }
  return {
    date: originalDateIso.slice(0, 10),
    payeeId: txn.payeeId || null,
    categoryItemId: txn.categoryItemId || null,
    transferAccountId,
    memo,
    inflow: txn.inflowCents ? String(fromCents(txn.inflowCents)) : "",
    outflow: txn.outflowCents ? String(fromCents(txn.outflowCents)) : "",
    originalDateIso,
  };
};
