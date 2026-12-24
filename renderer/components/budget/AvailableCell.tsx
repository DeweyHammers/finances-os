"use client";

/**
 * AvailableCell — pill button showing a category's Available cents.
 *
 * Color-coded green/red/neutral based on sign (positive/negative/zero).
 * Click surfaces MoveMoneyPopover anchored to the pill — this is the main
 * entry point for moving funds between categories or back to Ready to Assign.
 */

import { Box, Typography } from "@mui/material";
import { formatMoney } from "../../lib/cents";
import { UI } from "../../lib/ui";

interface AvailableCellProps {
  cents: number;
  onClick?: (anchor: HTMLElement) => void;
}

export const AvailableCell = ({ cents, onClick }: AvailableCellProps) => {
  const state =
    cents < 0 ? "negative" : cents === 0 ? "zero" : "positive";
  // Mint pill = money in the envelope, rose pill = overspent, and a plain
  // grey "$0.00" for an empty one: a column of grey pills around zeros was
  // noise (user feedback on the design, Dec 2026).
  const colors = {
    negative: { bg: UI.negativeSoft, hover: "#3a1c24", text: UI.negative },
    zero: { bg: "transparent", hover: UI.neutral, text: UI.textMuted },
    positive: { bg: UI.accentSoft, hover: "#173d28", text: UI.accent },
  } as const;
  const c = colors[state];

  return (
    <Box
      role="button"
      aria-label={`Available ${formatMoney(cents)} — move money`}
      tabIndex={0}
      onClick={(e) => onClick?.(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onClick?.(e.currentTarget as HTMLElement);
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        height: 26,
        bgcolor: c.bg,
        color: c.text,
        borderRadius: "999px",
        px: 1.25,
        // The pill's text lines up with the group's total above it.
        mr: -1.25,
        cursor: "pointer",
        fontVariantNumeric: "tabular-nums",
        transition: "background 120ms",
        "&:hover": { bgcolor: c.hover },
        "&:focus-visible": { outline: `2px solid ${UI.textMuted}`, outlineOffset: 1 },
      }}
    >
      <Typography sx={{ fontWeight: 600, color: c.text, fontSize: "0.875rem" }}>
        {formatMoney(cents)}
      </Typography>
    </Box>
  );
};
