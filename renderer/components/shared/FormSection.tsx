"use client";

/**
 * FormSection — one inset card that groups a part of a form: its heading and
 * a line of explanation at the top, the controls under them, and optionally a
 * strip at the bottom (a sentence that spells out what the choice means, with
 * a button at its right end when the section saves by itself).
 *
 * It started as the "Temporary amount" section of the Bill edit dialog (Nov
 * 25 2026). There the heading, the small print, the fields and the Add button
 * were loose pieces between the bill's own fields, which read as cramped and
 * unrelated; put into one card they read as one thing. The Income and
 * Personal forms had the same loose "heading + caption + controls" groups, so
 * the card moved here and they all use it — never hand-roll the border /
 * background of a form group again.
 *
 * The look (graphite redesign, Dec 23 2026): the inset ground of lib/ui.ts
 * (`insetSx`: a shade under the dialog's surface, a hairline, 12px corners),
 * a 14px / 600 heading with a 13px grey description, 14px / 16px of padding.
 * Headings are SENTENCE CASE: write them that way ("Pay schedule"). They were
 * small caps until the redesign, and a caller that still passes an all-caps
 * string is shown in sentence case anyway (`sentenceCase` below), so no card
 * can shout.
 *
 * Presentation only: no state, no form logic. `FieldLabel` is the small label
 * above a control INSIDE a card (a control that has no floating label of its
 * own: a toggle group, a stepper).
 */

import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { HAIRLINE_BORDER, UI, insetSx } from "../../lib/ui";

/**
 * "PAY SCHEDULE" → "Pay schedule". Only a string with no lower-case letter in
 * it is touched (a heading written the old way); anything already in mixed
 * case, and anything that is not a string, is returned as it is. Done here in
 * code and not with CSS: there is no `text-transform` for sentence case.
 */
export const sentenceCase = (text: ReactNode): ReactNode => {
  if (typeof text !== "string") return text;
  if (text.length < 2 || /[a-z]/.test(text) || !/[A-Z]/.test(text)) return text;
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
};

/** The small label above a control that has no label of its own. */
export const FieldLabel = ({ children }: { children: ReactNode }) => (
  <Typography
    component="span"
    sx={{
      display: "block",
      mb: 0.75,
      fontSize: "0.75rem",
      fontWeight: 500,
      lineHeight: 1.4,
      color: UI.textSecondary,
    }}
  >
    {sentenceCase(children)}
  </Typography>
);

interface FormSectionProps {
  /** The heading, in sentence case ("Pay schedule"). Leave out for a card that needs none. */
  title?: ReactNode;
  /** One or two lines under the heading: what the section is for. */
  description?: ReactNode;
  /** A single control at the right of the heading, centred on it: the switch
   * of a card that is nothing but one on / off choice ("Primary income"). */
  action?: ReactNode;
  /** The controls. */
  children?: ReactNode;
  /** The strip at the bottom of the card (already laid out by the caller). */
  footer?: ReactNode;
  /** Extra styles for the body (the box around `children`). */
  bodySx?: SxProps<Theme>;
}

export const FormSection = ({ title, description, action, children, footer, bodySx }: FormSectionProps) => {
  const hasHeader = title != null || description != null;
  // With nothing under it, the heading is the whole card: close it off below too.
  const headerOnly = children == null;
  return (
    <Box sx={{ ...insetSx, overflow: "hidden" }}>
      {hasHeader && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 2, px: 2, pt: 1.75, pb: headerOnly ? 1.75 : 0 }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {title != null && (
              <Typography sx={{ display: "block", fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.45, color: UI.text }}>
                {sentenceCase(title)}
              </Typography>
            )}
            {description != null && (
              <Typography
                sx={{ display: "block", mt: title != null ? 0.25 : 0, fontSize: "0.8125rem", lineHeight: 1.45, color: UI.textSecondary }}
              >
                {description}
              </Typography>
            )}
          </Box>
          {action != null && <Box sx={{ flexShrink: 0 }}>{action}</Box>}
        </Box>
      )}
      {children != null && (
        <Box sx={[{ px: 2, pt: hasHeader ? 1.5 : 1.75, pb: 1.75 }, ...(Array.isArray(bodySx) ? bodySx : [bodySx])]}>
          {children}
        </Box>
      )}
      {footer != null && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 2,
            px: 2,
            py: 1.5,
            // The strip is part of the card: the same ground, set off by one hairline.
            borderTop: HAIRLINE_BORDER,
          }}
        >
          {footer}
        </Box>
      )}
    </Box>
  );
};

/** The sentence in a section's strip (grows; the button beside it does not). */
export const FormSectionNote = ({ children }: { children: ReactNode }) => (
  <Typography sx={{ flex: "1 1 220px", minWidth: 0, fontSize: "0.8125rem", color: UI.textSecondary, lineHeight: 1.45 }}>
    {children}
  </Typography>
);
