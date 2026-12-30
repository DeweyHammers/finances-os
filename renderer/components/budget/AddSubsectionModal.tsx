"use client";

/**
 * AddSubsectionModal — dialog for creating a BudgetCategorySubsection under a group.
 *
 * Subsections are a single level of nesting inside a group (Group → Subsection → Item).
 * Items can live either directly under a group OR inside one of its subsections.
 * Triggered from the group header's "Subsection" button in BudgetTable.
 */

import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  CircularProgress,
  Typography,
} from "@mui/material";
import { useCreate } from "@refinedev/core";
import { useLastShown } from "../../lib/use-last-shown";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_WIDTH, savingButtonSx } from "../shared/form-dialog";

interface AddSubsectionModalProps {
  open: boolean;
  groupId: string | null;
  groupName?: string;
  nextSortOrder: number;
  onClose: () => void;
}

export const AddSubsectionModal = ({
  open,
  groupId,
  groupName,
  nextSortOrder,
  onClose,
}: AddSubsectionModalProps) => {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { mutate: createSubsection } = useCreate();
  // The Plan page forgets the group the moment this closes. The line that
  // names it has to stay until the dialog has faded out: without it the dialog
  // got shorter while it was still on screen (user report, Dec 29 2026).
  const shownGroupName = useLastShown(groupName);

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
    if (!name.trim() || !groupId || submitting) return;
    setSubmitting(true);
    createSubsection(
      {
        resource: "BudgetCategorySubsection",
        values: { name: name.trim(), groupId, sortOrder: nextSortOrder },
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
      <DialogHeader onClose={handleClose}>New subsection</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        <TextField
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          label="Subsection name"
          fullWidth
          variant="outlined"
          slotProps={{ inputLabel: { shrink: true } }}
        />
        {shownGroupName && (
          <Typography sx={{ mt: 2, fontSize: "0.8125rem", color: "text.secondary" }}>
            In the group {shownGroupName}. Drag items into it once it is there.
          </Typography>
        )}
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
          Add subsection
          {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
