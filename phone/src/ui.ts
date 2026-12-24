/**
 * ui.ts — the phone's sizes, laid over the shared design tokens
 * (renderer/lib/ui.ts, "Graphite and mint").
 *
 * The colours, the card and the pill are the desktop's own. What differs on a
 * phone is room: a card's rows have 16px at the sides instead of 20, a name is
 * 15px (a thumb's reading distance) and a row is at least a touch target high.
 * Every screen takes those from here, so the four tabs, the ledger and the
 * forms read as one app.
 */
import type { Theme } from "@mui/material";
import { UI, cardHeadSx, cardSx, moneySx, pillSx, subLineSx, type PillTone } from "../../renderer/lib/ui";

// ── The scrolling area's padding (App.tsx → <main>) ──
// A sticky bar stops at its scroller's PADDING edge, not at its border, so a
// bar pinned to the top or the bottom has to undo exactly this much (the
// Plan's Ready to Assign bar, the forms' Save bar). They read it from here so
// the two can never disagree with the frame.
/** Left and right, in theme units (16px). */
export const MAIN_PAD_X = 2;
/** Above the first block (4px: the title bar brings its own room). */
export const MAIN_PAD_TOP = 0.5;
/** Under the last block (16px) while no "+" floats over the screen. */
export const MAIN_PAD_BOTTOM = 2;

/** The gap between a screen's blocks (12px). */
export const SCREEN_GAP = 1.5;

/** A card: the shared one, clipped so a row's ground never pokes out of the corners. */
export const phoneCardSx = { ...cardSx, overflow: "hidden" } as const;

/** A card's heading row: its name left, its total right. */
export const phoneHeadSx = { ...cardHeadSx, px: 2, py: 1.75, minHeight: 52 } as const;

/** A row's name. */
export const nameSx = { fontSize: "0.9375rem", fontWeight: 500, lineHeight: 1.4 } as const;

/** A name that must stay on one line. */
export const oneLineSx = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

/** The grey second line under a name. */
export const subSx = { ...subLineSx, lineHeight: 1.4 } as const;

/** An amount at the right end of a row. */
export const amountSx = { ...moneySx, fontSize: "0.9375rem", whiteSpace: "nowrap", flexShrink: 0 } as const;

/** The small grey sentence under a screen's last card ("… in the desktop app."). */
export const footNoteSx = { fontSize: "0.8125rem", color: UI.textMuted, textAlign: "center", px: 2, py: 0.5 } as const;

/** A count in a pill beside a name ("3" waiting, "2" out of sync). */
export const countPillSx = (tone: PillTone) => ({ ...pillSx(tone), flexShrink: 0 }) as const;

/**
 * An amount as a pill at the right end of a Plan row: a little taller than a
 * count, with the row's own text size.
 */
export const moneyPillSx = (tone: PillTone) => ({ ...pillSx(tone), height: 28, fontSize: "0.875rem", flexShrink: 0 }) as const;

/** The arrow of a card's head (down = open) or of a row that leads somewhere (right). */
export const chevronSx = { fontSize: 20, color: UI.textMuted, flexShrink: 0 } as const;

/**
 * A full-width button at the bottom of a form (Save, Assign) or a screen's
 * one big action: 52px, so it is the easiest thing on the screen to hit.
 */
export const bigButtonSx = { minHeight: 52, borderRadius: UI.radius.card, fontSize: "1rem", fontWeight: 600 } as const;

/**
 * The bar a form's button is pinned in, at the bottom edge of the scrolling
 * area (above the keyboard when it is open). The negative margins undo the
 * area's own padding so the bar runs edge to edge; `bottom` is MINUS that
 * padding because a sticky element stops at the padding, not at the edge —
 * `bottom: 0` left a 16px strip under the bar where the form showed through
 * (seen on the phone as a gap between Save and the keyboard, 0.12.0).
 */
export const pinnedBarSx = {
  position: "sticky",
  bottom: (theme: Theme) => `calc(-1 * ${theme.spacing(MAIN_PAD_BOTTOM)})`,
  mt: "auto",
  mx: -MAIN_PAD_X,
  mb: -MAIN_PAD_BOTTOM,
  px: MAIN_PAD_X,
  pt: 1.5,
  pb: "calc(16px + env(safe-area-inset-bottom))",
  bgcolor: UI.sider,
  borderTop: `1px solid ${UI.hairline}`,
  zIndex: 1,
} as const;
