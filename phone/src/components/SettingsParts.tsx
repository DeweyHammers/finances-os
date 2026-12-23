/**
 * SettingsParts — the three small pieces every part of the phone's Settings
 * is drawn with: a section's caps title, the rounded card that holds its
 * rows (a hairline between them), and a "label … value" row.
 */
import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", color: "text.secondary", mb: 0.75 }}>
      {children}
    </Typography>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ bgcolor: "background.paper", borderRadius: 2, px: 2, "& > * + *": { borderTop: "1px solid rgba(148, 163, 184, 0.14)" } }}>
      {children}
    </Box>
  );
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
      <Box sx={{ py: 1.25 }}>
        <Typography sx={{ color: "text.secondary", fontSize: "0.9rem" }}>{label}</Typography>
        <Typography sx={{ fontSize: "0.9rem", fontWeight: 600, mt: 0.25, overflowWrap: "anywhere", color: valueColor }}>{value}</Typography>
      </Box>
    );
  }
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, minHeight: 48, py: 0.75 }}>
      <Typography sx={{ color: "text.secondary", fontSize: "0.9rem", whiteSpace: "nowrap" }}>
        {label}
      </Typography>
      <Typography sx={{ fontSize: "0.9rem", fontWeight: 600, textAlign: "right", wordBreak: "break-word", color: valueColor }}>
        {value}
      </Typography>
    </Box>
  );
}
