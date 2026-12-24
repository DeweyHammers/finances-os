"use client";

/**
 * The building blocks of a Settings tab (SettingsPage.tsx, SyncSection.tsx,
 * BankSection.tsx), in the graphite look (Dec 23 2026):
 *
 *   Section   one tab's content: its heading, one grey sentence, and its
 *             groups and notices 20px apart.
 *   RowGroup  a card of rows on the darker inset ground, a hairline between
 *             two rows. Rows that belong together share one group ("Export",
 *             "Import", "Forget this device").
 *   Row       a label with a grey description on the left and its control or
 *             value on the right; the control wraps under the text when the
 *             window is narrow (and always, for a row marked `stacked`: one
 *             whose control is a form).
 *   RowNote   a notice that belongs to the row above it (a refused key, a
 *             failed connect): inside the group, under that row, so it cannot
 *             be read as belonging to the next one.
 *
 * Restyle a row HERE and every tab follows.
 */
import { Box, Typography } from "@mui/material";
import { UI, insetSx, rowSx, subLineSx } from "../../lib/ui";

interface SectionProps {
  title: string;
  blurb: string;
  /** Stands at the right end of the heading (the popup's close button). */
  aside?: React.ReactNode;
  children: React.ReactNode;
}

/** One tab: heading, blurb, then its groups and notices. */
export const Section = ({ title, blurb, aside, children }: SectionProps) => (
  <Box sx={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2.5 }}>
    <Box sx={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 2 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography component="h2" sx={{ m: 0, fontWeight: 600, color: UI.text, fontSize: "1.25rem", lineHeight: 1.3 }}>
          {title}
        </Typography>
        <Typography sx={{ color: UI.textSecondary, mt: 0.5 }}>{blurb}</Typography>
      </Box>
      {aside && <Box sx={{ flexShrink: 0 }}>{aside}</Box>}
    </Box>
    {children}
  </Box>
);

/**
 * A card of rows. The first thing in it has no line above it; every `Row`
 * after that draws its own hairline (`rowSx`).
 */
export const RowGroup = ({ children }: { children: React.ReactNode }) => (
  <Box sx={{ ...insetSx, overflow: "hidden", minWidth: 0, "& > :first-child": { borderTop: 0 } }}>{children}</Box>
);

export interface RowProps {
  label: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  /**
   * The control always goes UNDER the text, at any width. For a row whose
   * control is a small form (two fields and a button): beside it the
   * description was squeezed into a tall, narrow column.
   */
  stacked?: boolean;
}

/** One settings row: text on the left, control(s) on the right; wraps on phones. */
export const Row = ({ label, description, children, stacked }: RowProps) => (
  <Box sx={{ ...rowSx, flexWrap: "wrap" }}>
    {/* 220px: the least room the words keep before the control goes under
        them. Small enough that a pill still stands beside its row in the
        page form at a 1000px window (a 360px row), where 260 put one pill
        under its text and its neighbour's beside it. */}
    <Box sx={{ flex: stacked ? "1 1 100%" : "1 1 220px", minWidth: 0 }}>
      <Typography sx={{ fontWeight: 500, color: UI.text }}>{label}</Typography>
      {description && (
        // `anywhere`: a database path or an address has no spaces to break at.
        <Typography sx={{ ...subLineSx, lineHeight: 1.5, overflowWrap: "anywhere" }}>{description}</Typography>
      )}
    </Box>
    {children && (
      // maxWidth: a row's form (two fields and a button) wraps inside the card
      // on a phone instead of pushing the card wider.
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, flexShrink: 0, flexWrap: "wrap", maxWidth: "100%" }}>
        {children}
      </Box>
    )}
  </Box>
);

/** A notice under the row it is about, inside the row's group (no line above it). */
export const RowNote = ({ children }: { children: React.ReactNode }) => <Box sx={{ px: 2.5, pb: 1.75 }}>{children}</Box>;

/** A button at the right end of a row: a little lower than a form's button (36px), as in the design. */
export const rowButtonSx = { minHeight: 36 } as const;

/** A row's button that takes something away ("Forget this device"): quiet, with rose words. */
export const rowDangerButtonSx = {
  ...rowButtonSx,
  color: UI.negative,
  "&:hover": { borderColor: UI.negativeBorder, bgcolor: UI.negativeSoft },
} as const;

/** A path or an address inside a description. */
export const rowCodeStyle = { fontSize: "0.78rem", color: UI.text } as const;

/** A link inside a description ("Step-by-step guide"). */
export const rowLinkStyle = { color: UI.text, fontWeight: 600 } as const;
