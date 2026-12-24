"use client";

/**
 * SurplusTargetPill — READ-ONLY display of the weekly surplus target in the
 * Overview toolbar ($X /wk), between the month picker and Optimize.
 *
 * The pay-week cards are judged against this number, so it stays in view
 * here, but it is edited in ONE place only: Settings → Budget (user decision,
 * Oct 27 2026 — until then the pill opened an inline editor). Clicking the
 * pill opens the Settings popup on that tab. Value comes from
 * `AppSettings.wifeWeeklyTargetCents`
 * (DB column name kept for backward compat), default $300.
 */

import { Box, Button, Tooltip } from "@mui/material";
import TrackChangesIcon from "@mui/icons-material/TrackChanges";
import { useOne } from "@refinedev/core";
import { fromCents } from "../../lib/cents";
import { tooltipStyleProps, TooltipBody, TooltipTitle } from "../../lib/tooltip-styles";
import { UI } from "../../lib/ui";
import { useSettingsDialog } from "../settings/SettingsDialogContext";

export const SurplusTargetPill = () => {
  const { openSettings } = useSettingsDialog();
  const { query } = useOne({
    resource: "AppSettings",
    id: "global",
    // Rendered inside OverviewPage, which reads the same AppSettings record —
    // see CLAUDE.md → "Refine notifications".
    successNotification: false,
    errorNotification: false,
  });

  const settings = query.data?.data as any;
  const remoteCents: number = Number(settings?.wifeWeeklyTargetCents ?? 30000);

  return (
    <Tooltip
      {...tooltipStyleProps(UI.textMuted)}
      title={
        <>
          <TooltipTitle color={UI.text}>Surplus target</TooltipTitle>
          <TooltipBody>
            The minimum each pay week must clear after bills and personal spending. Change it in Settings → Budget.
          </TooltipBody>
        </>
      }
    >
      {/* A toolbar button like the month picker beside it: neutral, 40px,
          the target icon in grey. Read-only: it opens Settings → Budget,
          the only place the target is changed. */}
      <Button
        variant="outlined"
        aria-label="Surplus target — change it in Settings"
        onClick={() => openSettings("budget")}
        startIcon={<TrackChangesIcon sx={{ color: UI.textSecondary }} />}
        sx={{ fontVariantNumeric: "tabular-nums" }}
      >
        Surplus target ${fromCents(remoteCents).toLocaleString()}
        <Box component="span" sx={{ color: "text.secondary", fontWeight: 500, ml: 0.5 }}>
          /wk
        </Box>
      </Button>
    </Tooltip>
  );
};
