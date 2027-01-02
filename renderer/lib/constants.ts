/**
 * constants — App-wide color palette and month-name lookups.
 *
 * Colors are hex tokens shared by chart primitives (Statistics, CashFlow
 * bars, income breakdown pies) so a single tweak propagates everywhere.
 * The paired `cycle-utils.CYCLE_COLORS` map derives Q1..Q4 shades from these
 * base tokens. Month arrays are indexed 0..11 to line up directly with
 * `Date.getMonth()` — never re-order them.
 */
export const COLORS = {
  gross: "#8b8bf5", // Violet — gross income / Q1 accent (personal items' colour)
  net: "#5fd0d8", // Teal — net income / Q3 accent
  tax: "#f5c451", // Amber — tax portion / Q2 accent
  hand: "#3ddc97", // Mint — take-home / positive hand-cash indicator (the app's accent)
};

// ── Dialog surfaces (Nov 25 2026) ──
// Every dialog has two grounds: the form on the dialog's own surface (the
// theme's `background.paper`), and a slightly darker BAND for what frames it —
// the title and button rows of the form dialogs (theme override in
// app/providers.tsx) and the tab column of the Settings popup
// (components/settings). One pair of values so they can never drift apart:
// the app canvas colour laid half-transparent over the surface, so it reads as
// "a bit darker than the form" on any paper colour, and its hairline.
// Since the graphite redesign (Dec 23 2026) they are the design tokens' inset
// ground and hairline, written out here because lib/ui.ts is not imported by
// this file (it would be a cycle for nobody, but constants stay dependency-free).
export const DIALOG_BAND_BG = "#181a21";
export const DIALOG_BAND_BORDER = "#353b4a";

// A Plan subsection's look — what ties its heading and its items together and
// sets them apart from the rows of the group around it (Dec 2026): one thin
// indigo rail down the left of both, a light tint behind the heading and a
// fainter one behind the items. Shared by the desktop's Plan table
// (components/budget/BudgetTable.tsx) and the phone's Plan tab
// (phone/src/screens/plan/PlanScreen.tsx), so the two cannot drift apart.
// Graphite redesign: the rail is the violet of personal items at full
// strength (3px wide where it is drawn).
// Jan 2 2027: both tints are VIOLET grounds now, the heading's the stronger
// one. They were one grey a shade off the card's, and the block ran into the
// rows around it (user report on the Plan's colours).
export const SUBSECTION_RAIL = "#8b8bf5";
export const SUBSECTION_HEADER_TINT = "#2c2c50";
export const SUBSECTION_ITEMS_TINT = "#222338";

// "Needs your attention" (Dec 2026): the PENDING badge, the bank inbox, a waiting
// row, the warning tooltips — on the desktop and the phone. (The BANK badge
// beside it is the blue pill, `pillSx("info")` in lib/ui.ts.)
export const WARNING_AMBER = "#f5c451";

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * MUI breakpoint key below which the sider becomes a drawer, the top bar
 * shows the hamburger and Settings is a page instead of a popup. `md` =
 * 900px. Lives here (not in CustomSider) so components that CustomSider
 * itself imports can read it without an import cycle.
 */
export const SIDER_BREAKPOINT = "md" as const;
