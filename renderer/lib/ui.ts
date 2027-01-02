/**
 * ui.ts — the design tokens of the app: its grounds, lines, text colours,
 * money colours and corner radii.
 *
 * The look is "Graphite and mint" (agreed with the user on a design page,
 * Dec 23 2026, after he asked for "a modern financial app with dark colours
 * and really clean UI styles"):
 *
 *   - A GRAPHITE ground. On the desktop there are five steps: the DESK (the
 *     sidebar and the frame around a page), the page's own PANEL on it (the
 *     canvas colour, behind the title and everything under it; user request,
 *     Dec 29 2026), a lighter CARD for anything that groups content, a darker
 *     INSET for a block that lies inside a card (a form section, a dialog's
 *     title and button bands, a table's head), and a lighter BAND for the head
 *     of a card whose rows follow right under it (a Plan group).
 *     The steps are wide on purpose, and cards and lines lean a little blue
 *     (Jan 2 2027, user report: "a lot of the colors run into each other"): on
 *     the first build a card, an inset and a hovered row were three to five
 *     shades apart and read as one. Keep at least that distance.
 *   - Mint means MONEY THAT IS THERE and nothing else: an envelope with money
 *     in it, what a pay week leaves over, "in step" with the bank. What you
 *     can CLICK or have PICKED is the ice-blue `action` colour: the main button,
 *     a switch that is on, the chosen chip, a focused field. (On the first
 *     build mint did both jobs, and a Plan page had so much of it that
 *     nothing stood out; the user had it split the same day.) Everything else
 *     is grey until it means something: rose for bills / money out / delete,
 *     violet for personal items and Plan subsections, amber for "needs you",
 *     blue for what came from the bank. The logo keeps its mint.
 *   - Cards are FLAT: one hairline border, no shadow, no gradient, no glow,
 *     and never a card inside a card of the same ground.
 *   - Real sizes, nothing squeezed: 14px text, 40px buttons, rows with 14px
 *     above and below, 14px corners on a card and 10px on a control.
 *   - Type is Inter in three weights: 500 for reading, 600 for names and
 *     labels, 700 for headings and money. Numbers are tabular, so columns of
 *     amounts line up.
 *
 * Shared by the desktop renderer and the phone app (phone/src imports from
 * renderer/lib). Use these instead of writing a colour into a component; the
 * theme (app/theme.ts) is built from them too.
 */

export const UI = {
  // ── Grounds ──
  /** A page's panel (pagePanelSx) and the phone's whole ground. Also the phone's splash and icon background: phone/assets/README.md. */
  canvas: "#15161a",
  /**
   * The desktop's desk: the sidebar and the frame around a page's panel, one
   * dark ground without a line between them. Dark enough for the panel on it
   * to be SEEN as one (with the tab bar's shade it was not).
   */
  desk: "#0c0d0f",
  /** The phone's tab bar: a shade under the canvas. */
  sider: "#111215",
  /** A card: a page's panel, a section, a list, a bank's card. */
  surface: "#20232c",
  /** A block INSIDE a card: a form section, a tile, a table's head, a dialog's bands. */
  raised: "#181a21",
  /** The head of a card whose rows follow right under it: a Plan group. Lighter than the card. */
  band: "#2d3342",
  /** A row or a card under the pointer; the sidebar's current page. */
  hover: "#292d38",
  /** Dialogs, menus and popovers (the theme's `background.paper`). */
  overlay: "#232731",
  /** A neutral pill or chip; the track of a meter. */
  neutral: "#303644",
  /** The dimmed page behind a dialog. */
  scrim: "rgba(8, 9, 11, 0.72)",

  // ── Lines ──
  /** The edge of a card and the line between two rows. */
  hairline: "#353b4a",
  /** The edge of a control: a button, a field, a menu. */
  hairlineStrong: "#485066",

  // ── Text ──
  // A soft silver-blue, not white: plain white on graphite looked "a little
  // plain and basic" (user feedback, Jan 2 2027). The two greys lean the same way.
  text: "#dbe2f0",
  textSecondary: "#a6afc2",
  /** Icons at rest, a $0.00, a placeholder. */
  textMuted: "#8b94a8",

  // ── What you can click or have picked: ice blue (near-white until Jan 2 2027) ──
  /** The main button's ground; the chosen chip, a switch that is on, a focus ring. */
  action: "#b5cdf5",
  actionHover: "#cfe0fb",
  /** Text and icons ON the action colour. */
  onAction: "#131a28",
  /** The ground of a picked card or column, and its edge. */
  pickedGround: "#2e3445",
  pickedBorder: "#6a7897",

  // ── The accent: mint, money that is there ──
  accent: "#3ddc97",
  /** Mint as text on a dark ground. */
  accentText: "#3ddc97",
  /** Text and icons ON a mint ground. */
  onAccent: "#06281a",
  /** The ground of a mint pill ("$159.40", "Synced"). */
  accentSoft: "#143d2a",
  /** A whole card in mint: Ready to assign while there is money to hand out. */
  accentGround: "#11301f",
  accentBorder: "#25704e",
  /** Secondary text on a mint ground. */
  accentTextSoft: "#8fd9b6",

  // ── Meaning ──
  /** Money coming in, a surplus, "in step". The accent itself. */
  positive: "#3ddc97",
  /** Money going out, a shortfall, Delete. Also the colour of BILLS. */
  negative: "#f0768b",
  negativeSoft: "#41202a",
  negativeBorder: "#7a3243",
  negativeTextSoft: "#f7b0bc",
  /** Text on a rose button. */
  onNegative: "#2b0a11",
  /** Needs your attention. */
  warning: "#f5c451",
  /** The ground of an amber pill. */
  warningSoft: "#453713",
  /** A whole card in amber: the bank inbox, a temporary amount. */
  warningGround: "#241f10",
  warningBorder: "#5a4718",
  /** What came from the bank; an informing notice. */
  info: "#7fb0ff",
  infoSoft: "#1b2f52",
  infoBorder: "#34558c",

  // ── What a thing is ──
  bills: "#f0768b",
  personal: "#8b8bf5",
  /** The ground of a violet pill ("Subsection · 3 items"). */
  personalSoft: "#37376a",
  personalTextSoft: "#b4b4ff",
  yearly: "#5fd0d8",
  /** A chart series that is not the point (the other weeks, "everything else"). */
  seriesMuted: "#667089",

  // ── Corners (strings, so `sx` takes them as they are and not × the theme's unit) ──
  radius: {
    surface: "14px",
    card: "12px",
    control: "10px",
    chip: "8px",
    pill: "999px",
  },
} as const;

/** The edge of every surface and of everything on one. */
export const HAIRLINE_BORDER = `1px solid ${UI.hairline}`;

/**
 * A surface: the ground of a page's panel, an Overview section, a bank's card.
 * Spread it into `sx`.
 */
export const cardSx = {
  bgcolor: UI.surface,
  border: HAIRLINE_BORDER,
  borderRadius: UI.radius.surface,
  backgroundImage: "none",
  boxShadow: "none",
} as const;

/** A thing that lies on a surface: a tile, a card, an inset block. */
export const insetSx = {
  bgcolor: UI.raised,
  border: HAIRLINE_BORDER,
  borderRadius: UI.radius.card,
  backgroundImage: "none",
  boxShadow: "none",
} as const;

/**
 * The small grey label above a value or a group ("Paycheck", "Left over in
 * week 5"): one size and one weight in the whole app. It was small CAPS with
 * wide tracking until the graphite redesign; labels are sentence case now, so
 * write the text itself that way ("Pay week 1", not "PAY WEEK 1").
 */
export const overlineSx = {
  fontSize: "0.8125rem",
  fontWeight: 500,
  letterSpacing: 0,
  textTransform: "none",
  lineHeight: 1.4,
  color: UI.textSecondary,
} as const;

/**
 * The colours of a chart's series, in the order they are handed out, greys
 * last. No mint: a slice of spending is not money that is there. A chart with
 * more series than colours starts again from the top.
 */
export const SERIES_COLORS = [
  UI.personal,
  "#5fd0d8",
  UI.negative,
  UI.warning,
  UI.info,
  "#c98bf5",
  "#f59a6b",
  "#e59ad0",
  UI.seriesMuted,
  UI.textMuted,
] as const;

/** A money figure: tabular digits, tight tracking. Set the size where it is used. */
export const moneySx = {
  fontVariantNumeric: "tabular-nums",
  fontWeight: 700,
  letterSpacing: "-0.01em",
} as const;

// ── Ready-made pieces (Dec 23 2026, the graphite redesign) ──

/** The heading row of a card: its name on the left, its total on the right. */
export const cardHeadSx = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 1.5,
  px: 2.5,
  py: 2,
  fontWeight: 600,
  fontSize: "1rem",
} as const;

/** A row of a list inside a card: a hairline above it, room to breathe. */
export const rowSx = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: 2,
  px: 2.5,
  py: 1.75,
  borderTop: HAIRLINE_BORDER,
} as const;

/** The small second line under a name ("Due Oct 5", "Every week"). */
export const subLineSx = {
  display: "block",
  fontSize: "0.8125rem",
  color: UI.textSecondary,
  mt: 0.25,
} as const;

export type PillTone = "neutral" | "accent" | "warning" | "info" | "personal" | "negative" | "solid";

const PILL_TONES: Record<PillTone, { bg: string; fg: string }> = {
  neutral: { bg: UI.neutral, fg: UI.textSecondary },
  accent: { bg: UI.accentSoft, fg: UI.accentText },
  warning: { bg: UI.warningSoft, fg: UI.warning },
  info: { bg: UI.infoSoft, fg: UI.info },
  personal: { bg: UI.personalSoft, fg: UI.personalTextSoft },
  negative: { bg: UI.negativeSoft, fg: UI.negativeTextSoft },
  solid: { bg: UI.action, fg: UI.onAction },
};

/**
 * A pill: a count, a state, an amount that is there ("3", "Synced", "$159.40").
 * It hugs its text. An amount of nothing is NOT a pill: draw it as plain
 * `UI.textMuted` text (user feedback on the design: a grey pill behind every
 * $0.00 looked out of place).
 */
export const pillSx = (tone: PillTone = "neutral") =>
  ({
    display: "inline-flex",
    alignItems: "center",
    height: 24,
    px: 1.25,
    borderRadius: UI.radius.pill,
    fontSize: "0.75rem",
    fontWeight: 600,
    lineHeight: 1,
    whiteSpace: "nowrap",
    bgcolor: PILL_TONES[tone].bg,
    color: PILL_TONES[tone].fg,
  }) as const;

/** The page's own title ("Overview", "Bills"): one size on every page. */
export const pageTitleTextSx = {
  m: 0,
  fontSize: "1.75rem",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  lineHeight: 1.2,
  color: UI.text,
} as const;

/** What stands beside a page title in grey ("· 8 · $2,104.00 a month"). */
export const pageTitleNoteSx = {
  fontSize: "1rem",
  fontWeight: 400,
  letterSpacing: 0,
  color: UI.textSecondary,
} as const;

/** The frame of the desk that stays visible around a page's panel. */
export const pageSx = {
  display: "flex",
  flexDirection: "column",
  p: { xs: 1, sm: 1.5, md: 2 },
  minWidth: 0,
} as const;

/**
 * The panel every page of the desktop app lies on: one large ground behind the
 * title and everything under it (user request, Dec 29 2026: "a larger
 * background around the Title and Table … for all pages"). Its colour is the
 * canvas, a step under the cards, so the cards on it look as they always did;
 * what makes it a panel is the darker desk around it.
 */
export const pagePanelSx = {
  display: "flex",
  flexDirection: "column",
  px: { xs: 1.5, sm: 2.5, md: 3.5 },
  // No bottom padding here: <Page> ends its content with that space instead,
  // or a page that is taller than the panel would scroll to a flush end.
  pt: { xs: 2, md: 3.5 },
  bgcolor: UI.canvas,
  border: HAIRLINE_BORDER,
  borderRadius: "16px",
  minWidth: 0,
} as const;

/**
 * A quiet button that sits ON a card or a row ("+ Item", "+ Subsection"):
 * 32px high, a hairline edge, grey until hovered.
 */
export const ghostButtonSx = {
  height: 32,
  // The theme's buttons are 40px at the least; this one is deliberately smaller.
  minHeight: 32,
  minWidth: 0,
  "& .MuiButton-startIcon": { mr: 0.25, ml: -0.25 },
  px: 1.25,
  gap: 0.5,
  borderRadius: UI.radius.chip,
  border: `1px solid ${UI.hairlineStrong}`,
  color: UI.textSecondary,
  fontWeight: 500,
  fontSize: "0.8125rem",
  whiteSpace: "nowrap",
  "&:hover": { color: UI.text, borderColor: UI.textMuted, bgcolor: UI.hover },
} as const;

/**
 * The edit and delete buttons at the RIGHT END of a row, after its amount: the
 * four lists and the Plan. 36px, outlined icons (18px), always there and grey
 * at rest; the bin turns rose under the pointer. One look and one place on
 * every page (user request, Dec 29 2026: the Plan had them left of the amounts).
 */
export const rowActionSx = { width: 36, height: 36, color: UI.textSecondary } as const;
export const rowDeleteSx = { ...rowActionSx, "&:hover": { color: UI.negative, bgcolor: UI.negativeSoft } } as const;

/**
 * A scrolling list inside a card. Its thin, dark bar is the app's own (the
 * ::-webkit-scrollbar rules of app/providers.tsx); `scrollbar-width` or
 * `scrollbar-color` here would switch those off and bring back a bar with arrows.
 */
export const thinScrollSx = { overflowY: "auto" } as const;
