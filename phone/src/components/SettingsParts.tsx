/**
 * SettingsParts — the three small pieces every part of the phone's Settings
 * is drawn with: a section's title, the card that holds its rows (a hairline
 * between them), and a "label … value" row.
 */
import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";
import { HAIRLINE_BORDER, UI, overlineSx } from "../../../renderer/lib/ui";
import { phoneCardSx } from "../ui";

/** The small grey heading above a card. Sentence case, like every label in the app. */
export function SectionTitle({ children }: { children: ReactNode }) {
  return <Typography sx={{ ...overlineSx, px: 0.5, mb: 1 }}>{children}</Typography>;
}

export function Card({ children }: { children: ReactNode }) {
  return <Box sx={{ ...phoneCardSx, px: 2, "& > * + *": { borderTop: HAIRLINE_BORDER } }}>{children}</Box>;
}

/**
 * A "label … value" row. `stacked` is for a value that can be longer than the
 * row (the database's host name): the label goes above it and the value runs
 * left-aligned across the whole card. Beside its label such a value was
 * squeezed into the right half, right-aligned, and broke wherever it ran out
 * of room, in the middle of a word, which read as off-centre (user report,
 * Dec 23 2026).
 */
export function Fact({ label, value, valueColor, stacked }: { label: string; value: string; valueColor?: string; stacked?: boolean }) {
  if (stacked) {
    return (
      <Box sx={{ py: 1.5 }}>
        <Typography sx={{ color: UI.textSecondary, fontSize: "0.8125rem" }}>{label}</Typography>
        <Typography sx={{ fontSize: "0.9375rem", fontWeight: 500, mt: 0.25, overflowWrap: "anywhere", color: valueColor }}>{value}</Typography>
      </Box>
    );
  }
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, minHeight: 52, py: 1 }}>
      <Typography sx={{ color: UI.textSecondary, fontSize: "0.9375rem", whiteSpace: "nowrap" }}>{label}</Typography>
      <Typography sx={{ fontSize: "0.9375rem", fontWeight: 600, textAlign: "right", wordBreak: "break-word", color: valueColor }}>{value}</Typography>
    </Box>
  );
}
