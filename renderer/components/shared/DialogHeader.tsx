"use client";

/**
 * DialogHeader — a dialog's title band with the close button at its right end
 * (graphite redesign, Dec 23 2026: every form dialog of the mock-up has one).
 *
 * It IS a MUI `DialogTitle`, so the theme draws the band (ground, hairline,
 * type) and MUI still names the dialog after it (`aria-labelledby`). The
 * button is 32px with a negative margin above and below, so the band is as
 * high with it as a plain title is without.
 */

import type { ReactNode } from "react";
import { DialogTitle, IconButton } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";

interface DialogHeaderProps {
  children: ReactNode;
  /** Closes the dialog. Leave out for a dialog that must be answered. */
  onClose?: () => void;
}

export const DialogHeader = ({ children, onClose }: DialogHeaderProps) => (
  <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, pl: 3, pr: 1.5 }}>
    {/* A long title ellipsizes instead of pushing the button out of the band. */}
    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{children}</span>
    {onClose && (
      <IconButton aria-label="Close" onClick={onClose} sx={{ width: 32, height: 32, my: -0.5, flexShrink: 0 }}>
        <CloseIcon sx={{ fontSize: 18 }} />
      </IconButton>
    )}
  </DialogTitle>
);
