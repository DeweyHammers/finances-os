"use client";

/**
 * EditSubsectionModal — rename an existing BudgetCategorySubsection.
 *
 * Triggered from the pencil (edit) icon on the subsection header row in
 * BudgetTable. Only the name field is editable — the group parent and
 * sort order are managed via drag-and-drop on the Plan page.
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
import { useUpdate } from "@refinedev/core";
import type { BudgetSubsection } from "./BudgetTable";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_WIDTH, savingButtonSx } from "../shared/form-dialog";

interface EditSubsectionModalProps {
  open: boolean;
  subsection: BudgetSubsection | null;
  onClose: () => void;
}

export const EditSubsectionModal = ({
  open,
  subsection,
  onClose,
}: EditSubsectionModalProps) => {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { mutate: update } = useUpdate();

  useEffect(() => {
    if (open && subsection) {
      setName(subsection.name);
      setSubmitting(false);
    }
  }, [open, subsection]);

  if (!subsection) return null;

  const handleSave = () => {
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    update(
      {
        resource: "BudgetCategorySubsection",
        id: subsection.id,
        values: { name: name.trim() },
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
      onClose={submitting ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }}
    >
      <DialogHeader onClose={submitting ? undefined : onClose}>Edit subsection</DialogHeader>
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
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        <CancelButton onClick={onClose} disabled={submitting} />
        <Button
          variant="contained"
          onClick={handleSave}
          disabled={!name.trim() || submitting}
          // Stays filled while it saves (a disabled button is grey).
          sx={submitting ? savingButtonSx : undefined}
        >
          Save
          {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
