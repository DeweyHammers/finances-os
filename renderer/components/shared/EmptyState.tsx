"use client";

/**
 * EmptyState — the "nothing here yet" block shown on a fresh install.
 *
 * An icon tile (the page's own sidebar icon, in the section's colour), a
 * title, one or two sentences on WHY this page matters, and a single
 * call-to-action. Used by the list pages (via ResourceList's `emptyState`),
 * the Plan, the Income page, the Bank page and the Overview's Yearly costs
 * section, so a first-time user always knows what a page is for and what to
 * do next.
 *
 * The look (graphite redesign, Dec 23 2026): flat. The tile is a neutral
 * square with the icon in the section's colour (it was a tinted tile with a
 * glow), the title is a card heading (16px / 600) and the outline of a framed
 * one is a dashed hairline with NO ground of its own, so it sits equally well
 * on the window and inside a card (a filled box inside a card would be a card
 * in a card).
 */

import { ReactNode } from "react";
import { Box, Button, Typography } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { UI } from "../../lib/ui";

export interface EmptyStateProps {
  /** The page's icon (match the sidebar entry), rendered inside the tile. */
  icon: ReactNode;
  /** The section's colour (a `UI.*` token) — the icon is drawn in it. */
  accent: string;
  title: string;
  /** Why the user should fill this in — what it unlocks elsewhere. */
  description: ReactNode;
  /** Optional call-to-action button. */
  actionLabel?: string;
  onAction?: () => void;
  /** Smaller paddings/icon for use inside a section or table. */
  compact?: boolean;
  /** Draw the dashed outline box (off when a parent already frames it). */
  framed?: boolean;
}

export const EmptyState = ({
  icon,
  accent,
  title,
  description,
  actionLabel,
  onAction,
  compact = false,
  framed = true,
}: EmptyStateProps) => (
  <Box
    sx={{
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: 2,
      py: compact ? 5 : 8,
      px: 3,
      // Unframed = inside a DataGrid overlay → fill it so the block centers.
      // Framed ones size to their content (a full-page stretch looks empty).
      height: framed ? "auto" : "100%",
      textAlign: "center",
      ...(framed && {
        border: `1px dashed ${UI.hairlineStrong}`,
        borderRadius: UI.radius.surface,
      }),
    }}
  >
    {/* The icon tile: the one spot of colour, so the empty page has a focal point. */}
    <Box
      sx={{
        width: compact ? 48 : 56,
        height: compact ? 48 : 56,
        borderRadius: UI.radius.card,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color: accent,
        bgcolor: UI.neutral,
        "& svg": { fontSize: compact ? "1.5rem" : "1.75rem" },
      }}
    >
      {icon}
    </Box>
    <Box>
      <Typography sx={{ fontWeight: 600, fontSize: compact ? "1rem" : "1.125rem", mb: 0.75, color: UI.text }}>
        {title}
      </Typography>
      <Typography sx={{ color: UI.textSecondary, fontSize: "0.875rem", maxWidth: 460, mx: "auto", lineHeight: 1.55 }}>
        {description}
      </Typography>
    </Box>
    {actionLabel && onAction && (
      <Button variant="contained" startIcon={<AddIcon />} onClick={onAction}>
        {actionLabel}
      </Button>
    )}
  </Box>
);
