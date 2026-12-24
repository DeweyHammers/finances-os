"use client";

/**
 * AddTransactionModal — create a new AccountTransaction on the given account.
 *
 * Two modes based on the category picker:
 *  - Normal transaction: write ONE AccountTransaction with the user's inputs.
 *  - Transfer to another account: write TWO paired AccountTransactions (outflow
 *    on this account, inflow on the target) whose memos are prefixed
 *    "Transfer to <name>" / "Transfer from <name>" so AccountLedger can
 *    identify them as transfers instead of regular txns (lib/transfers.ts).
 *
 * A save that fails, or a transfer without an amount, keeps the dialog open
 * and says why; it closes only when everything was written.
 */

import { useEffect, useState } from "react";
import {
  Alert,
  Dialog,
  DialogContent,
  DialogActions,
  Button,
  Box,
  CircularProgress,
} from "@mui/material";
import { useCreate, useInvalidate, useList } from "@refinedev/core";
import { applyBatch } from "../../lib/batch-api";
import { toCents } from "../../lib/cents";
import { transferPairOperations } from "../../lib/transfers";
import { notifyLocalWrite } from "../../lib/use-connection-status";
import {
  TransactionFormFields,
  TransactionFormState,
  emptyTransactionState,
  stateToValues,
  composeTransactionDateIso,
} from "./TransactionFormFields";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_WIDTH, savingButtonSx } from "../shared/form-dialog";

interface AddTransactionModalProps {
  open: boolean;
  accountId: string;
  onClose: () => void;
}

export const AddTransactionModal = ({
  open,
  accountId,
  onClose,
}: AddTransactionModalProps) => {
  const [state, setState] = useState<TransactionFormState>(
    emptyTransactionState(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [creatingPayee, setCreatingPayee] = useState(false);
  /** Why the last try was not saved. The dialog closes only on a save that worked. */
  const [error, setError] = useState<string | null>(null);
  const { mutateAsync: createTxn } = useCreate();
  const invalidate = useInvalidate();
  const { query: accountsQuery } = useList({
    resource: "Account",
    pagination: { mode: "off" },
  });
  const accounts = (accountsQuery.data?.data as any[]) || [];

  // Reset form when the modal opens so the previous-session values don't
  // pre-fill the next entry. Importantly, don't reset on close — that would
  // make the category/payee/amount visibly flip back to defaults during the
  // close animation.
  useEffect(() => {
    if (open) {
      setState(emptyTransactionState());
      setSubmitting(false);
      setCreatingPayee(false);
      setError(null);
    }
  }, [open]);

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setError(null);

    // ── What a transfer needs, checked before anything is sent ──
    const targetAccount = state.transferAccountId ? accounts.find((a) => a.id === state.transferAccountId) : null;
    const cents = toCents(state.outflow);
    if (state.transferAccountId) {
      if (!targetAccount) return setError("That account is not there any more. Pick another one.");
      if (!(cents > 0)) return setError("Enter the amount to move.");
    }

    setSubmitting(true);
    try {
      if (targetAccount) {
        // ── Transfer branch: both halves in ONE transaction ──
        // All or nothing: one half alone would make the total of all accounts
        // wrong (until Dec 2026 they were two requests and a half could stay).
        const sourceAccount = accounts.find((a) => a.id === accountId);
        await applyBatch(
          transferPairOperations({
            from: { id: accountId, name: sourceAccount?.name ?? "another account" },
            to: targetAccount,
            cents,
            // One composed ISO for both, so the ledgers sort them as a pair.
            dateIso: composeTransactionDateIso(state.date),
            note: state.memo,
          }),
        );
        // The batch bypasses Refine: tell the sync line and reload the lists.
        notifyLocalWrite();
        void invalidate({ resource: "AccountTransaction", invalidates: ["list", "many", "detail"] });
      } else {
        await createTxn({
          resource: "AccountTransaction",
          values: stateToValues(state, accountId),
          successNotification: false,
        });
      }
    } catch (e) {
      // Not saved: the dialog stays open with everything that was typed.
      setSubmitting(false);
      setError(`Not saved. ${(e as Error)?.message || "Try again."}`);
      return;
    }
    setSubmitting(false);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }}
    >
      <DialogHeader onClose={handleClose}>Add transaction</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        {/* A little air under the title band: the first fields' labels are notched into their top edge. */}
        <Box sx={{ pt: 0.5 }}>
          <TransactionFormFields
            accountId={accountId}
            state={state}
            onChange={setState}
            onCreatingChange={setCreatingPayee}
          />
          {error && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {error}
            </Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        <CancelButton onClick={handleClose} disabled={submitting} />
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={creatingPayee || submitting}
          // While it saves the button stays filled (a disabled button is grey)
          // and shows a small spinner after its label.
          sx={submitting ? savingButtonSx : undefined}
        >
          Add transaction
          {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
