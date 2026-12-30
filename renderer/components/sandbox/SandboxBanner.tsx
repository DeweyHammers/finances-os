"use client";

/**
 * SandboxBanner — the amber strip across the top of every page while a
 * sandbox is active. Rendered by the layout (app/providers.tsx) just above
 * the routed page, sticky so it never scrolls out of view: the whole point is
 * that you can't forget you're on a copy.
 *
 *   Discard → back to the real data, the copy is deleted. Confirmed first,
 *             and the dialog says how many transactions were recorded in the
 *             sandbox, since those are the edits most likely to be real.
 *   Keep    → the copy REPLACES the real data (a timestamped .bak of the real
 *             file is written first, see main/sandbox.ts). Confirmed first.
 *
 * Both reload the window on success (see SandboxContext).
 *
 * The look (graphite redesign, Dec 23 2026): a flat amber notice bar — the
 * amber ground with a hairline of its own colour under it, no glow and no
 * blur — and two ordinary buttons: Discard quiet, Keep filled in amber (the
 * strip's own colour, so a page's light primary button stays the
 * page's).
 */

import { useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Typography,
} from "@mui/material";
import ScienceIcon from "@mui/icons-material/ScienceOutlined";
import { UI } from "../../lib/ui";
import { CancelButton } from "../shared/CancelButton";
import { useSandbox } from "./SandboxContext";

/** The amber of everything that needs the user (the design's one warning colour). */
export const SANDBOX_AMBER = UI.warning;

type Pending = "discard" | "keep" | null;

export const SandboxBanner = () => {
  const { status, busy, error, run } = useSandbox();
  const [pending, setPending] = useState<Pending>(null);

  if (!status?.active) return null;

  const added = status.transactionsAdded;
  const addedText =
    added === 0
      ? "No transactions were recorded in the sandbox."
      : `${added} transaction${added === 1 ? " was" : "s were"} recorded in the sandbox and will be lost.`;

  const confirm = async () => {
    const action = pending;
    setPending(null);
    if (action) await run(action);
  };

  return (
    <>
      <Box
        role="status"
        data-testid="sandbox-banner"
        sx={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 1.5,
          // The desk's frame + the panel's edge and padding (lib/ui.ts →
          // pageSx, pagePanelSx), so the words start where the page's title does.
          px: { xs: "21px", sm: "33px", md: "45px" },
          py: 1.25,
          bgcolor: UI.warningGround,
          borderBottom: `1px solid ${UI.warningBorder}`,
        }}
      >
        <ScienceIcon sx={{ color: UI.warning, fontSize: 20, flexShrink: 0 }} />
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography sx={{ fontWeight: 600, color: UI.warning, lineHeight: 1.3 }}>Sandbox</Typography>
          <Typography sx={{ color: UI.text, fontSize: "0.8125rem" }}>
            {error
              ? `Sandbox action failed: ${error}`
              : "You're working on a copy. Nothing here touches your real data until you choose Keep."}
          </Typography>
        </Box>
        {/* Grouped so a narrow window wraps both buttons together under the
            text instead of stranding Keep on its own line. */}
        <Box sx={{ display: "flex", gap: 1.25, ml: "auto" }}>
          <Button variant="outlined" disabled={busy} onClick={() => setPending("discard")} sx={{ minHeight: 36 }}>
            Discard
          </Button>
          <Button variant="contained" color="warning" disabled={busy} onClick={() => setPending("keep")} sx={{ minHeight: 36 }}>
            Keep
          </Button>
        </Box>
      </Box>

      <Dialog open={pending !== null} onClose={() => setPending(null)} fullWidth maxWidth="xs">
        <DialogTitle>{pending === "keep" ? "Keep the sandbox?" : "Discard the sandbox?"}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {pending === "keep"
              ? "Your real data will be replaced with everything you did in the sandbox. A backup of the current real data is saved first."
              : `Everything you did in the sandbox will be thrown away and the app will go back to your real data. ${addedText}`}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <CancelButton onClick={() => setPending(null)} />
          <Button variant="contained" onClick={confirm} color={pending === "keep" ? "primary" : "error"}>
            {pending === "keep" ? "Keep changes" : "Discard changes"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
