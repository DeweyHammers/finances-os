"use client";

/**
 * ReadyToAssignPill — top-center pill on the Plan page showing zero-based-budget status.
 *
 * Three visual states, driven purely by the `cents` sign:
 *   - to-assign (positive, green): unassigned inflows remain; user should assign.
 *   - balanced (zero, neutral): every dollar has a job — YNAB nirvana.
 *   - over-assigned (negative, red): assigned more than exists; must reduce somewhere.
 * The Assign button opens AssignMoneyPopover anchored to the pill itself.
 */

import { useRef } from "react";
import { Box, Button, Typography } from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ArrowDropDownIcon from "@mui/icons-material/ArrowDropDown";
import { formatMoney } from "../../lib/cents";
import { describeReadyToAssign } from "../../lib/plan-model";
import { UI } from "../../lib/ui";

interface ReadyToAssignPillProps {
  cents: number;
  onAssignClick?: (anchor: HTMLElement) => void;
}

export const ReadyToAssignPill = ({
  cents,
  onAssignClick,
}: ReadyToAssignPillProps) => {
  const pillRef = useRef<HTMLDivElement>(null);
  // Which of the three states, and its words: shared with the phone app.
  const { state, label } = describeReadyToAssign(cents);
  // One tint per state: mint while there is money to hand out, quiet grey
  // when every dollar has a job, rose when more was assigned than there is.
  const tones = {
    balanced: { bg: UI.surface, border: UI.hairline, label: UI.textSecondary, amount: UI.text },
    "to-assign": { bg: UI.accentGround, border: UI.accentBorder, label: UI.accentTextSoft, amount: UI.accent },
    "over-assigned": { bg: UI.negativeSoft, border: UI.negativeBorder, label: UI.negativeTextSoft, amount: UI.negative },
  } as const;
  const c = tones[state];

  return (
    // A slim bar across the page (it was a tall centred pill): the label and
    // the amount on the left, the Assign button at the right end. The popover
    // that Assign opens is anchored to the whole bar.
    <Box
      ref={pillRef}
      sx={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 1.5,
        minHeight: 60,
        pl: 2.5,
        pr: 1.25,
        py: 1.25,
        bgcolor: c.bg,
        border: `1px solid ${c.border}`,
        borderRadius: UI.radius.surface,
      }}
    >
      <Box sx={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 1.5 }}>
        <Typography component="span" sx={{ color: c.label }}>
          {label}
        </Typography>
        <Typography
          component="span"
          sx={{ fontWeight: 700, color: c.amount, fontSize: "1.375rem", letterSpacing: "-0.01em", fontVariantNumeric: "tabular-nums" }}
        >
          {formatMoney(cents)}
        </Typography>
      </Box>
      {state === "balanced" ? (
        <CheckCircleIcon sx={{ color: UI.textMuted, fontSize: 24, mr: 1 }} />
      ) : (
        <Button
          variant="contained"
          // Rose when too much is assigned: the button then
          // takes money back out of envelopes.
          color={state === "over-assigned" ? "error" : "primary"}
          onClick={() => {
            if (pillRef.current) onAssignClick?.(pillRef.current);
          }}
          endIcon={<ArrowDropDownIcon />}
        >
          Assign
        </Button>
      )}
    </Box>
  );
};
