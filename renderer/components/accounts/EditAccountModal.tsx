"use client";

/**
 * EditAccountModal — edit an existing Account or close it entirely.
 *
 * Name/notes updates are straightforward. Working-balance changes trigger a
 * "Manual Balance Adjustment" AccountTransaction (built via buildBalanceAdjustment)
 * so the running balance matches the new target without touching historical
 * transactions. Delete is a two-click confirm to avoid accidental account removal.
 */

import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Box,
  CircularProgress,
} from "@mui/material";
import {
  useOne,
  useList,
  useUpdate,
  useCreate,
  useDelete,
} from "@refinedev/core";
import { toCents, fromCents } from "../../lib/cents";
import {
  computeAccountBalance,
  buildBalanceAdjustment,
} from "../../lib/budget-utils";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_BODY_SX, FORM_DIALOG_WIDTH, savingButtonSx } from "../shared/form-dialog";
import { UI } from "../../lib/ui";

const deletingButtonSx = { "&.Mui-disabled": { bgcolor: UI.negative, color: UI.onNegative } } as const;

interface EditAccountModalProps {
  open: boolean;
  accountId: string | null;
  onClose: () => void;
}

export const EditAccountModal = ({
  open,
  accountId,
  onClose,
}: EditAccountModalProps) => {
  const { query: accountQuery } = useOne({
    resource: "Account",
    id: accountId || "",
    queryOptions: { enabled: !!accountId && open },
  });
  const { query: txnsQuery } = useList({
    resource: "AccountTransaction",
    filters: [{ field: "accountId", operator: "eq", value: accountId }],
    pagination: { mode: "off" },
    queryOptions: { enabled: !!accountId && open },
  });
  const { mutate: updateAccount } = useUpdate();
  const { mutate: createTxn } = useCreate();
  const { mutate: deleteAccount } = useDelete();

  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [workingBalance, setWorkingBalance] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const account = accountQuery.data?.data as any;
  const transactions = (txnsQuery.data?.data as any[]) || [];
  const currentBalanceCents = computeAccountBalance(transactions);

  // Populate local state from the fetched account. Also re-runs when
  // currentBalanceCents changes (e.g., a background txn write) so the working
  // balance field mirrors the true balance until the user edits it.
  useEffect(() => {
    if (account && open) {
      setName(account.name || "");
      setNotes(account.notes || "");
      setWorkingBalance(String(fromCents(currentBalanceCents)));
    }
  }, [account, open, currentBalanceCents]);

  const handleClose = () => {
    if (submitting) return;
    setConfirmDelete(false);
    onClose();
  };

  const handleSubmit = () => {
    if (!accountId || !name.trim() || submitting) return;
    setSubmitting(true);

    updateAccount(
      {
        resource: "Account",
        id: accountId,
        values: { name: name.trim(), notes: notes.trim() || null },
        successNotification: false,
      },
      {
        onSuccess: () => {
          // Only write an adjustment if the balance actually changed.
          // buildBalanceAdjustment returns null when current == new, so we
          // skip the txn write and just close.
          const newCents = toCents(workingBalance);
          const adjustment = buildBalanceAdjustment({
            accountId,
            currentBalanceCents,
            newBalanceCents: newCents,
          });
          if (!adjustment) {
            setSubmitting(false);
            onClose();
            return;
          }
          createTxn(
            {
              resource: "AccountTransaction",
              values: {
                ...adjustment,
                date: new Date().toISOString(),
                memo: "Manual Balance Adjustment",
              },
              successNotification: false,
            },
            {
              onSettled: () => {
                setSubmitting(false);
                onClose();
              },
            },
          );
        },
        onError: () => setSubmitting(false),
      },
    );
  };

  const handleDelete = () => {
    if (!accountId || submitting) return;
    setSubmitting(true);
    deleteAccount(
      { resource: "Account", id: accountId, successNotification: false },
      {
        onSettled: () => {
          setSubmitting(false);
          setConfirmDelete(false);
          onClose();
        },
      },
    );
  };

  if (!accountId) return null;

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }}
    >
      <DialogHeader onClose={handleClose}>Edit account</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        {accountQuery.isLoading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
            <CircularProgress />
          </Box>
        ) : (
          // Three plain fields, one under the other, like the New account
          // form (the "Account Information" overline and the divider that
          // split them into two groups are gone: three fields need no groups).
          <Box sx={FORM_DIALOG_BODY_SX}>
            <TextField
              value={name}
              onChange={(e) => setName(e.target.value)}
              label="Account nickname"
              fullWidth
              variant="outlined"
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              label="Account notes"
              fullWidth
              multiline
              minRows={2}
              variant="outlined"
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              value={workingBalance}
              onChange={(e) => setWorkingBalance(e.target.value)}
              label="Working balance"
              type="number"
              fullWidth
              variant="outlined"
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal" } }}
              helperText="An adjustment transaction will be created automatically if you change this amount."
            />
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        {/* Two-click delete confirmation: first click flips the button label
            and reveals a rose Delete button on the right side. Prevents a stray
            click from wiping the account. `mr: auto` keeps this button at the
            band's left end, away from Cancel and Save. */}
        <Button onClick={() => setConfirmDelete(true)} color="error" variant="outlined" disabled={submitting} sx={{ mr: "auto" }}>
          {confirmDelete ? "Click again to confirm delete" : "Close account"}
        </Button>
        <CancelButton onClick={handleClose} disabled={submitting} />
        {confirmDelete ? (
          <Button
            onClick={handleDelete}
            variant="contained"
            color="error"
            disabled={submitting}
            // While it works the button keeps its colour and shows a small spinner after its label.
            sx={submitting ? deletingButtonSx : undefined}
          >
            Delete
            {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
          </Button>
        ) : (
          <Button
            onClick={handleSubmit}
            variant="contained"
            disabled={!name.trim() || submitting}
            sx={submitting ? savingButtonSx : undefined}
          >
            Save
            {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
};
