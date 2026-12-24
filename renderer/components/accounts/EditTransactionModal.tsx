"use client";

/**
 * EditTransactionModal — edit an existing AccountTransaction.
 *
 * Fetches the transaction by id, converts it via valuesToState into the shared
 * TransactionFormState, and writes back via useUpdate on save. Unlike Add,
 * this modal does NOT re-derive transfers into paired writes — editing a
 * transfer leg only mutates that one leg.
 *
 * A ROW FROM THE BANK (Dec 2026, the bank import) is edited in this same form,
 * with three differences, all decided by lib/bank-inbox.ts:
 *   - a row the bank has not posted yet stays pending (the form itself always
 *     saves `cleared: true`), and a row that waited in the inbox leaves it
 *     once it was given a Plan item here (`bankEditOverrides`);
 *   - its amount is the bank's, so picking a category never empties it
 *     (`bankRow` on TransactionFormFields);
 *   - after the save the ledger is told what the row was and what was saved
 *     (`onSaved`), so it can ask "Use this from now on?" when the Plan item of
 *     a rule-assigned row was changed.
 * For a typed row nothing differs from before.
 */

import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogActions,
  Button,
  Box,
  CircularProgress,
} from "@mui/material";
import { useOne, useUpdate, useList } from "@refinedev/core";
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
import { bankEditOverrides, rowBadges } from "../../lib/bank-inbox";
import type { LedgerRow } from "../../lib/bank-matching";

interface EditTransactionModalProps {
  open: boolean;
  transactionId: string | null;
  accountId: string;
  onClose: () => void;
  /**
   * Called after a successful save, before the modal closes, with the row as
   * it was when the form opened and the values that were written. The ledger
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
  const { mutate: updateTxn } = useUpdate();

  const { query } = useOne({
    resource: "AccountTransaction",
    id: transactionId || "",
    queryOptions: { enabled: !!transactionId && open },
  });

  const { query: accountsQuery } = useList({
    resource: "Account",
    pagination: { mode: "off" },
  });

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

  const handleSubmit = () => {
    if (!transactionId || submitting) return;
    setSubmitting(true);
    const formValues = stateToValues(state, accountId);
    const values = before ? { ...formValues, ...bankEditOverrides(before, formValues) } : formValues;
    updateTxn(
      {
        resource: "AccountTransaction",
        id: transactionId,
        values,
        successNotification: false,
      },
      {
        onSuccess: () => {
          if (before) onSaved?.(before, values);
        },
        onSettled: () => {
          setSubmitting(false);
          onClose();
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
            />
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
