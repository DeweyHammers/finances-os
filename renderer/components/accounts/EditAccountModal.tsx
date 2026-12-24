"use client";

/**
 * EditAccountModal — edit an existing Account, close it, or delete it.
 *
 * Name/notes updates are straightforward. Working-balance changes trigger a
 * "Manual Balance Adjustment" AccountTransaction (built via buildBalanceAdjustment)
 * so the running balance matches the new target without touching historical
 * transactions.
 *
 * CLOSE AND DELETE are two things (user decision, Dec 2026):
 *   - Close sets `Account.closed`. The account leaves the sider's list, the
 *     Cash total and the pickers, and keeps every transaction, so no number of
 *     the Plan or the Statistics moves. "Closed accounts" in the sider opens
 *     it again, and this dialog then offers Reopen.
 *   - Delete removes the account AND its transactions (the database cascades),
 *     which changes past months. It asks first and says how many go.
 * Until then the button named "Close account" was the delete.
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
  Typography,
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
import { ConfirmDeleteDialog } from "../shared/ConfirmDeleteDialog";
import { FormSection } from "../shared/FormSection";
import { formatMoney } from "../../lib/cents";
import { UI, ghostButtonSx } from "../../lib/ui";

const noteSx = { fontSize: "0.8125rem", color: UI.warning, lineHeight: 1.5 } as const;

/** What a delete takes with it, in a sentence. */
const deleteSentence = (transactions: number, closed: boolean): string =>
  transactions === 0
    ? "It has no transactions. This cannot be undone."
    : `Its ${transactions === 1 ? "one transaction is" : `${transactions} transactions are`} deleted with it, and past months of the plan and the statistics change. This cannot be undone.${closed ? "" : " To keep the history, close the account instead."}`;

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
  const closed = account?.closed === true;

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

  /** Hide the account, or bring it back. Only the flag changes; nothing else in the form is saved. */
  const setClosed = (closed: boolean) => {
    if (!accountId || submitting) return;
    setSubmitting(true);
    updateAccount(
      { resource: "Account", id: accountId, values: { closed }, successNotification: false },
      {
        onSuccess: () => onClose(),
        onSettled: () => setSubmitting(false),
      },
    );
  };

  const handleDelete = () => {
    if (!accountId || submitting) return;
    setConfirmDelete(false);
    setSubmitting(true);
    deleteAccount(
      { resource: "Account", id: accountId, successNotification: false },
      {
        onSettled: () => {
          setSubmitting(false);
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
            <FormSection
              title={closed ? "This account is closed" : "Close or delete"}
              description={
                closed
                  ? "It is out of the accounts list and the pickers. Its transactions still count in the plan."
                  : "Closing hides the account and keeps its transactions. You can reopen it. Deleting removes its transactions too."
              }
            >
              {/* What closing does not settle: the money in it, and a bank that keeps feeding it. */}
              {!closed && currentBalanceCents !== 0 && (
                <Typography sx={noteSx}>
                  It still holds {formatMoney(currentBalanceCents)}. That stays in the plan&apos;s numbers after closing.
                </Typography>
              )}
              {!closed && account?.bankAccountId && (
                <Typography sx={noteSx}>Your bank feeds this account and keeps doing so after closing. Stop that on the Bank page first.</Typography>
              )}
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1.5, alignItems: "center" }}>
                <Button onClick={() => setClosed(!closed)} disabled={submitting} sx={ghostButtonSx}>
                  {closed ? "Reopen account" : "Close account"}
                </Button>
                <Button onClick={() => setConfirmDelete(true)} disabled={submitting} color="error">
                  Delete account
                </Button>
              </Box>
            </FormSection>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        <CancelButton onClick={handleClose} disabled={submitting} />
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={!name.trim() || submitting}
          sx={submitting ? savingButtonSx : undefined}
        >
          Save
          {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
      <ConfirmDeleteDialog
        open={confirmDelete}
        title={`Delete ${account?.name ?? "this account"}?`}
        description={deleteSentence(transactions.length, closed)}
        confirmLabel="Delete account"
        onConfirm={handleDelete}
        onClose={() => setConfirmDelete(false)}
      />
    </Dialog>
  );
};
