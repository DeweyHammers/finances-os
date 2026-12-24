"use client";

/**
 * SandboxButton — the "Try a sandbox" entry point, in Settings → Data (it
 * sat in the Overview toolbar until Oct 27 2026, when the user moved the
 * rarely-used controls out of that toolbar). Entering copies the database and
 * reloads (see SandboxContext). While a sandbox is active it renders nothing:
 * the amber banner above every page already says so and owns Discard / Keep.
 */

import { Button } from "@mui/material";
import ScienceIcon from "@mui/icons-material/ScienceOutlined";
import { UI } from "../../lib/ui";
import { useSandbox } from "./SandboxContext";

export const SandboxButton = () => {
  const { status, busy, run } = useSandbox();

  // No status yet (API still starting) or already in a sandbox → nothing.
  if (!status || status.active) return null;

  return (
    <Button
      variant="outlined"
      // A quiet row button like its neighbours in Settings → Data; only the
      // flask is amber, the colour of the strip that entering puts above
      // every page.
      startIcon={<ScienceIcon sx={{ fontSize: "18px !important", color: UI.warning }} />}
      disabled={busy}
      onClick={() => run("enter")}
      sx={{ minHeight: 36 }}
    >
      Try a sandbox
    </Button>
  );
};
