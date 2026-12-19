"use client";

/**
 * BankInbox — the "Needs a category" block ABOVE an account's transaction
 * table (plans/bank-import.md → "The Bank page", last paragraph).
 *
 *   NEEDS A CATEGORY  2                    From your bank — assign once, …
 *   ──────────────────────────────────────────────────────────────────────
 *   Corner Market Fuel  BANK                $41.80
 *   Dec 15, 2026 · CORNER MARKET FUEL2409
 *                        [Same as Corner Market → Groceries]  [Assign]
 *   ──────────────────────────────────────────────────────────────────────
 *   Bright Pharmacy  BANK  PENDING          $12.49                [Assign]
 *
 * WHY A BLOCK AND NOT ROWS IN THE TABLE: the table is paged, searchable and
 * sortable, so rows pinned inside it would move or vanish with every sort and
 * search, and each needs room for its buttons. The block is there only while
 * something waits; with nothing waiting this component renders NOTHING (and
 * loads nothing — the lists below are read by the inner block only).
 *
 * WHAT A ROW OFFERS
 *   - "Assign" opens BankAssignDialog (Plan item, payee, the "From now on"
 *     switch);
 *   - a one-click answer when another name's rule is close — another spelling,
 *     or the merchant's rule for a line that says more ("Same as Corner Market
 *     → Groceries"): it assigns the row AND stores a rule under the row's own
 *     name, so it is asked once;
 *   - a row the bank DROPPED after the user had edited it has nothing to
 *     assign: "Delete" (the purchase did not happen) or "Keep".
 *
 * Every answer is ONE `POST /api/batch` planned by lib/bank-inbox.ts; this
 * file reads rows, draws, and sends the batch. A new payee (the Payee field
 * left empty) is added first, the way the phone's form adds one on save.
 */
import { useMemo, useState } from "react";
import { Box, Button, Paper, Typography } from "@mui/material";
import { useCreate, useInvalidate, useList } from "@refinedev/core";
import { ConfirmDeleteDialog } from "../shared/ConfirmDeleteDialog";
import { BankAssignDialog, type AssignDialogResult } from "./BankAssignDialog";
import { BankBadges } from "./BankBadges";
import { useCategoryPicker } from "./CategoryMenuItems";
import { applyBatch, type BatchOperation } from "../../lib/batch-api";
import { notifyLocalWrite } from "../../lib/use-connection-status";
import { formatMoney } from "../../lib/cents";
import { formatDate } from "../../lib/date-utils";
import { TOOLTIP_AMBER } from "../../lib/tooltip-styles";
import {
  defaultPayee,
  deleteDroppedOperations,
  describeInboxRow,
  inboxRows,
  keepDroppedOperations,
  planAcceptSuggestion,
  planAssign,
  type InboxEntry,
} from "../../lib/bank-inbox";
import type { BankRuleRow, LedgerRow } from "../../lib/bank-matching";

interface BankInboxProps {
  accountId: string;
  /** The account's transactions, as the ledger already loaded them. */
  transactions: readonly LedgerRow[];
  /** Says what happened ("From now on: Corner Market → Groceries") in the ledger's toast. */
  onToast: (message: string) => void;
}

// Shared with the page's own lists (CLAUDE.md → "Refine notifications").
const quietList = { pagination: { mode: "off" as const }, successNotification: false as const, errorNotification: false as const };

/** The amber of the app's "needs your attention" surfaces (the Plan's ⚠, the stale alert). */
const AMBER = TOOLTIP_AMBER;

/** The small buttons of a row: one line, never broken mid-phrase. */
const rowButtonSx = { fontWeight: 700, textTransform: "none", borderRadius: 1.5, whiteSpace: "nowrap", py: 0.4, minHeight: 0, fontSize: "0.8rem" } as const;

export const BankInbox = ({ accountId, transactions, onToast }: BankInboxProps) => {
  const waiting = useMemo(() => inboxRows(transactions, accountId), [transactions, accountId]);
  // Nothing waits: no block, and none of the block's lists are loaded.
  if (waiting.length === 0) return null;
  return <BankInboxBlock waiting={waiting} onToast={onToast} />;
};

const BankInboxBlock = ({ waiting, onToast }: { waiting: readonly LedgerRow[]; onToast: (message: string) => void }) => {
  const invalidate = useInvalidate();
  const { mutateAsync: createPayee } = useCreate();
  const { query: rulesQuery } = useList({ resource: "BankRule", ...quietList });
  const { query: payeesQuery } = useList({ resource: "Payee", ...quietList });
  // The Plan's items with their Available numbers, and EVERY transaction: a
  // rule belongs to the app, so the other waiting rows of a merchant are
  // looked for in all accounts (lib/bank-inbox.ts → planAssign).
  const picker = useCategoryPicker();

  const rules = (rulesQuery.data?.data as BankRuleRow[] | undefined) ?? [];
  const payees = (payeesQuery.data?.data as { id: string; name: string }[] | undefined) ?? [];
  const entries = useMemo(() => waiting.map((row) => describeInboxRow(row, rules, picker.itemName)), [waiting, rules, picker.itemName]);

  const [assigning, setAssigning] = useState<InboxEntry | null>(null);
  const [deleting, setDeleting] = useState<InboxEntry | null>(null);
  /** The row whose answer is being saved (its buttons are off meanwhile). */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  /**
   * Send one batch and bring the page up to date. A batch goes around
   * Refine's data provider, so this does what a mutation hook would have:
   * the sync indicator, and the lists the batch touched.
   */
  const send = async (operations: readonly BatchOperation[]) => {
    await applyBatch(operations);
    notifyLocalWrite();
    await Promise.all(["AccountTransaction", "BankRule"].map((resource) => invalidate({ resource, invalidates: ["list", "many", "detail"] })));
  };

  /** The one-click answer beside Assign. */
  const acceptSuggestion = async (entry: InboxEntry) => {
    if (!entry.suggestion || busyId) return;
    setBusyId(entry.row.id);
    try {
      const plan = planAcceptSuggestion({ row: entry.row, suggestion: entry.suggestion, rules, transactions: picker.allTransactions, itemName: picker.itemName });
      await send(plan.operations);
      onToast(plan.message);
    } catch (e: any) {
      onToast(`Could not assign ${entry.name}: ${e?.message || e}`);
    } finally {
      setBusyId(null);
    }
  };

  /** "Assign" in the dialog. */
  const saveAssign = async ({ choice, newPayeeName }: AssignDialogResult) => {
    const entry = assigning;
    if (!entry || busyId) return;
    setBusyId(entry.row.id);
    setDialogError(null);
    try {
      let payeeId = choice.payeeId;
      // The Payee field was left empty: the merchant becomes a payee. It is
      // added first (a create cannot be referred to inside its own batch);
      // if the batch then fails, an unused payee is all that is left behind.
      if (!payeeId && newPayeeName) {
        const created = await createPayee({ resource: "Payee", values: { name: newPayeeName }, successNotification: false, errorNotification: false });
        payeeId = ((created as any)?.data?.id as string | undefined) ?? null;
      }
      const plan = planAssign({ row: entry.row, choice: { ...choice, payeeId }, rules, transactions: picker.allTransactions, itemName: picker.itemName });
      await send(plan.operations);
      setAssigning(null);
      onToast(plan.message);
    } catch (e: any) {
      // The dialog stays open with the reason: nothing was half-saved (the batch is all or nothing).
      setDialogError(e?.message || String(e));
    } finally {
      setBusyId(null);
    }
  };

  /** A row the bank dropped: keep it as it is, or delete it. */
  const settleDropped = async (entry: InboxEntry, keep: boolean) => {
    if (busyId) return;
    setBusyId(entry.row.id);
    try {
      await send(keep ? keepDroppedOperations(entry.row) : deleteDroppedOperations(entry.row));
      onToast(keep ? `${entry.name} was kept.` : `${entry.name} was deleted.`);
    } catch (e: any) {
      onToast(`Could not ${keep ? "keep" : "delete"} ${entry.name}: ${e?.message || e}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Paper
      data-testid="bank-inbox"
      sx={{
        mb: 2,
        flexShrink: 0,
        bgcolor: "rgba(251, 191, 36, 0.035)",
        backgroundImage: "none",
        border: `1px solid ${AMBER}47`, // 28% of the amber
        borderRadius: 2,
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Header: what this is, and how many. */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          columnGap: 1.5,
          rowGap: 0.25,
          px: 2,
          py: 1,
          borderBottom: `1px solid ${AMBER}29`,
          bgcolor: "rgba(251, 191, 36, 0.05)",
        }}
      >
        <Typography sx={{ fontSize: "0.72rem", fontWeight: 900, letterSpacing: 1, color: AMBER, whiteSpace: "nowrap" }}>NEEDS A CATEGORY</Typography>
        <Box
          component="span"
          data-testid="bank-inbox-count"
          sx={{ px: 0.9, borderRadius: 999, bgcolor: `${AMBER}2e`, color: AMBER, fontSize: "0.72rem", fontWeight: 900, lineHeight: 1.6, fontVariantNumeric: "tabular-nums" }}
        >
          {entries.length}
        </Box>
        <Typography variant="caption" sx={{ color: "text.disabled", ml: { sm: "auto" } }}>
          From your bank. Assign one and the app does it by itself from then on.
        </Typography>
      </Box>

      {/* The rows. Capped and scrolling, so a long list never pushes the table off the page. */}
      <Box sx={{ maxHeight: "min(32vh, 280px)", overflowY: "auto" }}>
        {entries.map((entry, index) => {
          const busy = busyId === entry.row.id;
          const dropped = entry.kind === "dropped";
          return (
            <Box
              key={entry.row.id}
              data-testid="bank-inbox-row"
              sx={{
                display: "flex",
                alignItems: "center",
                // Narrow windows: the amount and the buttons drop under the name as a whole.
                flexWrap: "wrap",
                columnGap: 2,
                rowGap: 0.75,
                px: 2,
                py: 1,
                borderTop: index === 0 ? "none" : "1px solid rgba(255,255,255,0.05)",
                opacity: busy ? 0.6 : 1,
              }}
            >
              {/* Who, when, and the bank's own line. */}
              <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, color: "white", fontSize: "0.95rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {entry.name}
                  </Typography>
                  <BankBadges row={entry.row} />
                </Box>
                <Typography variant="caption" sx={{ display: "block", color: "text.disabled", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {formatDate(entry.row.date)}
                  {entry.bankLine ? ` · ${entry.bankLine}` : ""}
                </Typography>
                {dropped && (
                  <Typography variant="caption" sx={{ display: "block", color: AMBER, lineHeight: 1.4 }}>
                    Your bank dropped this purchase (a cancelled order or a released hold). You had edited it, so it was
                    kept for you to decide.
                  </Typography>
                )}
                {!dropped && entry.ruleState === "ask" && (
                  <Typography variant="caption" sx={{ display: "block", color: "text.secondary", lineHeight: 1.4 }}>
                    {entry.rule?.merchantName ?? entry.name} always asks.
                  </Typography>
                )}
              </Box>

              {/* The right side, in a fixed order so the amounts and the main
                  buttons of all rows line up in two columns: the second answer
                  when there is one (the suggestion, or Delete), the amount,
                  then the main button (Assign, or Keep). */}
              <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1, ml: "auto", justifyContent: "flex-end" }}>
                {dropped ? (
                  <Button size="small" color="error" disabled={!!busyId} onClick={() => setDeleting(entry)} sx={rowButtonSx}>
                    Delete
                  </Button>
                ) : (
                  entry.suggestion && (
                    <Button size="small" variant="outlined" disabled={!!busyId} onClick={() => acceptSuggestion(entry)} sx={{ ...rowButtonSx, maxWidth: "100%" }}>
                      {entry.suggestion.label}
                    </Button>
                  )
                )}
                {/* The amount, coloured like the table's Outflow / Inflow columns. */}
                <Typography
                  sx={{ minWidth: 84, textAlign: "right", fontWeight: 700, color: entry.direction === "IN" ? "#3DBC83" : "#f43f5e", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}
                >
                  {entry.direction === "IN" ? "+" : ""}
                  {formatMoney(entry.amountCents)}
                </Typography>
                {dropped ? (
                  <Button size="small" variant="outlined" disabled={!!busyId} onClick={() => settleDropped(entry, true)} sx={{ ...rowButtonSx, minWidth: 76 }}>
                    Keep
                  </Button>
                ) : (
                  <Button
                    size="small"
                    variant="contained"
                    disableElevation
                    disabled={!!busyId}
                    onClick={() => {
                      setDialogError(null);
                      setAssigning(entry);
                    }}
                    // The amount is part of the name: two purchases at one shop are two buttons.
                    aria-label={`Assign ${entry.name} ${formatMoney(entry.amountCents)}`}
                    sx={{ ...rowButtonSx, minWidth: 76 }}
                  >
                    Assign
                  </Button>
                )}
              </Box>
            </Box>
          );
        })}
      </Box>

      <BankAssignDialog
        entry={assigning}
        payeeDefault={assigning ? defaultPayee(assigning.row, payees) : { payeeId: null, newName: null }}
        grouped={picker.grouped}
        availableByItemId={picker.availableByItemId}
        resolveItemLabel={picker.resolveItemLabel}
        itemName={picker.itemName}
        saving={!!assigning && busyId === assigning.row.id}
        error={dialogError}
        onSave={saveAssign}
        onClose={() => setAssigning(null)}
      />

      <ConfirmDeleteDialog
        open={!!deleting}
        title={`Delete ${deleting?.name ?? "this transaction"}?`}
        description="Your bank dropped this purchase, so it most likely did not happen. Deleting it cannot be undone."
        onConfirm={() => {
          const entry = deleting;
          setDeleting(null);
          if (entry) void settleDropped(entry, false);
        }}
        onClose={() => setDeleting(null)}
      />
    </Paper>
  );
};
