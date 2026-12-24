/**
 * ConfirmDeleteDialog — reusable "are you sure?" confirmation modal.
 *
 * Small controlled Dialog with a title, description, Cancel + destructive
 * confirm button. Used by ResourceList for row deletions and anywhere else the
 * app needs a light-weight confirmation before an irreversible action. Caller
 * owns open state and both handlers.
 *
 * The look (graphite redesign, Dec 23 2026): the question and its sentence
 * stand together on the dialog's own surface, and only the buttons have a
 * band — a title band over a single sentence made a three-storey box of a
 * two-line question. So the title here undoes the theme's band (no ground, no
 * hairline, its own paddings; "&&&" because the theme forces the band's
 * vertical paddings with "&&"). The confirm button is the theme's rose
 * (`color="error"`): rose is delete.
 *
 * The dialog's outer box has NO padding of its own (it had `p: 1` until Nov 25
 * 2026): a padded box left a frame of the form colour around the button band.
 */

import { FC, ReactNode } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from "@mui/material";
import { CancelButton } from "./CancelButton";
import { UI } from "../../lib/ui";

interface ConfirmDeleteDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
}

export const ConfirmDeleteDialog: FC<ConfirmDeleteDialogProps> = ({
  open,
  title,
  description,
  confirmLabel = "Delete",
  onConfirm,
  onClose,
}) => (
  <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
    <DialogTitle
      sx={{
        bgcolor: "transparent",
        borderBottom: "none",
        fontSize: "1rem",
        fontWeight: 600,
        px: 3,
        "&&&": { pt: 3, pb: 0 },
      }}
    >
      {title}
    </DialogTitle>
    <DialogContent sx={{ px: 3, "&&&": { pt: 1, pb: 3 } }}>
      <DialogContentText sx={{ color: UI.textSecondary, fontSize: "0.875rem", lineHeight: 1.5 }}>
        {description}
      </DialogContentText>
    </DialogContent>
    {/* px 3: the buttons end where the title and the text start (24px). */}
    <DialogActions sx={{ px: 3, gap: 0.25 }}>
      <CancelButton onClick={onClose} />
      <Button onClick={onConfirm} variant="contained" color="error">
        {confirmLabel}
      </Button>
    </DialogActions>
  </Dialog>
);
