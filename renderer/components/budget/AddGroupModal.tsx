"use client";

/**
 * AddGroupModal — dialog for creating a top-level BudgetCategoryGroup.
 *
 * Top-level groups sit above items and subsections on the Plan page. Opened
 * from the "Add Group" button in BudgetPage's toolbar or the empty-state CTA.
 * `nextSortOrder` is passed in so the new group appends to the bottom of
 * the current ordering (Refine sorts groups by sortOrder ascending).
 */

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  CircularProgress,
} from "@mui/material";
import { useCreate } from "@refinedev/core";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_WIDTH, savingButtonSx } from "../shared/form-dialog";

interface AddGroupModalProps {
  open: boolean;
  onClose: () => void;
  nextSortOrder?: number;
}

export const AddGroupModal = ({
  open,
  onClose,
  nextSortOrder = 0,
}: AddGroupModalProps) => {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { mutate: createGroup } = useCreate();

  // Reset on open only — never on close — so the typed name doesn't flash
  // back to empty during the close animation.
  useEffect(() => {
    if (open) {
      setName("");
      setSubmitting(false);
    }
  }, [open]);

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const handleSubmit = () => {
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    createGroup(
      {
        resource: "BudgetCategoryGroup",
        values: { name: name.trim(), sortOrder: nextSortOrder },
        successNotification: false,
      },
      {
        onSettled: () => {
          setSubmitting(false);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }}
    >
      <DialogHeader onClose={handleClose}>New group</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        <TextField
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          label="Group name"
          fullWidth
          variant="outlined"
          slotProps={{ inputLabel: { shrink: true } }}
        />
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        <CancelButton onClick={handleClose} disabled={submitting} />
        <Button
          variant="contained"
          onClick={handleSubmit}
          disabled={!name.trim() || submitting}
          // Stays filled while it saves (a disabled button is grey).
          sx={submitting ? savingButtonSx : undefined}
        >
          Add group
          {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
