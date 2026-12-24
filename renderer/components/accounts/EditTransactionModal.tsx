"use client";

/**
 * EditTransactionModal — edit an existing AccountTransaction.
 *
 * Fetches the transaction by id, converts it via valuesToState into the shared
 * TransactionFormState, and writes back via useUpdate on save.
 *
 * TRANSFERS (lib/transfers.ts). Giving an ordinary row "Transfer to Savings"
 * writes BOTH halves in one batch: this row becomes one half, the other
 * account gets the other. Editing a row that already IS half of a transfer
 * still changes only that half, so the picker offers it no other account.
 *
 * A ROW FROM THE BANK (Dec 2026, the bank import) is edited in this same form,
 * with three differences, all decided by lib/bank-inbox.ts:
 *   - only what was changed in the form is written, so a posting that arrives
 *     while it is open keeps its amount and state, and a row that waited in
 *     the inbox leaves it once it was given a Plan item (`bankEditPatch`);
 *   - its amount is the bank's, so picking a category never empties it
 *     (`bankRow` on TransactionFormFields);
 *   - after the save the ledger is told what the row was and what was saved
 *     (`onSaved`), so it can ask "Use this from now on?" when the Plan item of
 *     a rule-assigned row was changed.
 * For a typed row nothing differs from before.
 */

import { useState, useEffect } from "react";
import {
  Alert,
  Dialog,
  DialogContent,
  DialogActions,
  Button,
  Box,
  CircularProgress,
} from "@mui/material";
import { useInvalidate, useOne, useUpdate, useList } from "@refinedev/core";
import {
  TransactionFormFields,
  TransactionFormState,
  emptyTransactionState,
  stateToValues,
  valuesToState,
} from "./TransactionFormFields";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_WIDTH, savingButtonSx } from "../shared/form-dialog";
import { applyBatch } from "../../lib/batch-api";
import { bankEditPatch, rowBadges } from "../../lib/bank-inbox";
import type { LedgerRow } from "../../lib/bank-matching";
import { convertToTransferOperations, transferSide } from "../../lib/transfers";
import { notifyLocalWrite } from "../../lib/use-connection-status";

interface EditTransactionModalProps {
  open: boolean;
  transactionId: string | null;
  accountId: string;
  onClose: () => void;
  /**
   * Called after a successful save, before the modal closes, with the row as
   * it was when the form opened and the form's values. The ledger
   * uses it for the bank import's "Use this from now on?" question.
   */
  onSaved?: (before: LedgerRow, values: Record<string, unknown>) => void;
}

export const EditTransactionModal = ({
  open,
  transactionId,
  accountId,
  onClose,
  onSaved,
}: EditTransactionModalProps) => {
  const [state, setState] = useState<TransactionFormState>(
    emptyTransactionState(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [creatingPayee, setCreatingPayee] = useState(false);
  /** Why the last try was not saved. The dialog closes only on a save that worked. */
  const [error, setError] = useState<string | null>(null);
  const { mutate: updateTxn } = useUpdate();
  const invalidate = useInvalidate();

  const { query } = useOne({
    resource: "AccountTransaction",
    id: transactionId || "",
    queryOptions: { enabled: !!transactionId && open },
  });

  const { query: accountsQuery } = useList({
    resource: "Account",
    pagination: { mode: "off" },
  });

  // Every row of every account: only to find the other half of a new transfer
  // that the bank already reported (the form below loads the same list).
  const { query: transactionsQuery } = useList({
    resource: "AccountTransaction",
    pagination: { mode: "off" },
  });

  useEffect(() => {
    if (open) setError(null);
  }, [open, transactionId]);

  // Rehydrate form state whenever the fetched transaction changes.
  // Passing the accounts list lets valuesToState recognize transfer legs by
  // matching the memo suffix against known account names.
  useEffect(() => {
    const data = query.data?.data;
    const accounts = (accountsQuery.data?.data ?? []) as { id: string; name: string }[];
    if (data && open) setState(valuesToState(data, accounts));
  }, [query.data?.data, accountsQuery.data?.data, open]);

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  // The row as it was fetched. For a row that came from the bank the save is
  // adjusted and the ledger is told afterwards (see the file comment); for a
  // typed row `fromBank` is false and everything is as it always was.
  const before = (query.data?.data ?? null) as LedgerRow | null;
  const fromBank = !!before && rowBadges(before).bank;

  /** The row already is one half of a transfer. */
  const isTransferLeg = !!before && transferSide(before) !== null;

  /** An ordinary row was given "Transfer to …": write both halves, all or nothing. */
  const saveAsTransfer = async (row: LedgerRow, otherAccountId: string) => {
    const accounts = (accountsQuery.data?.data ?? []) as { id: string; name: string }[];
    const otherAccount = accounts.find((a) => a.id === otherAccountId);
    const thisAccount = accounts.find((a) => a.id === accountId);
    const formValues = stateToValues(state, accountId);
    // The form empties Inflow when a transfer is picked, except on a deposit
    // from the bank: its amount is the bank's, and it is the "from" half.
    const side = formValues.outflowCents > 0 ? "out" : "in";
    const cents = side === "out" ? formValues.outflowCents : formValues.inflowCents;
    if (!otherAccount || !thisAccount) return setError("That account is not there any more. Pick another one.");
    if (!(cents > 0)) return setError("Enter the amount to move.");
    setSubmitting(true);
    try {
      await applyBatch(
        convertToTransferOperations({
          row,
          side,
          cents,
          dateIso: formValues.date,
          memo: state.memo,
          thisAccount,
          otherAccount,
          transactions: (transactionsQuery.data?.data ?? []) as unknown as LedgerRow[],
        }),
      );
    } catch (e) {
      setSubmitting(false);
      return setError(`Not saved. ${(e as Error)?.message || "Try again."}`);
    }
    // The batch bypasses Refine: tell the sync line and reload the lists.
    notifyLocalWrite();
    void invalidate({ resource: "AccountTransaction", invalidates: ["list", "many", "detail"] });
    setSubmitting(false);
    onClose();
  };

  const handleSubmit = () => {
    if (!transactionId || submitting) return;
    setError(null);
    if (before && !isTransferLeg && state.transferAccountId) {
      void saveAsTransfer(before, state.transferAccountId);
      return;
    }
    setSubmitting(true);
    const formValues = stateToValues(state, accountId);
    const values = before && fromBank ? bankEditPatch(before, stateToValues(valuesToState(before), accountId), formValues) : formValues;
    updateTxn(
      {
        resource: "AccountTransaction",
        id: transactionId,
        values,
        successNotification: false,
      },
      {
        onSuccess: () => {
          if (before) onSaved?.(before, formValues);
          setSubmitting(false);
          onClose();
        },
        onError: (e) => {
          setSubmitting(false);
          setError(`Not saved. ${e?.message || "Try again."}`);
        },
      },
    );
  };

  if (!transactionId) return null;

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }}
    >
      <DialogHeader onClose={handleClose}>Edit transaction</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        {query.isLoading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          <Box sx={{ pt: 0.5 }}>
            <TransactionFormFields
              accountId={accountId}
              state={state}
              onChange={setState}
              onCreatingChange={setCreatingPayee}
              bankRow={fromBank}
              transferLeg={isTransferLeg}
            />
            {error && (
              <Alert severity="error" sx={{ mt: 2 }}>
                {error}
              </Alert>
            )}
          </Box>
        )}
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
          Save transaction
          {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
