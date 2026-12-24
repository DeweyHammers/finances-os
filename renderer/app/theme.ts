/**
 * theme.ts — the MUI theme shared by the desktop renderer and the phone app.
 *
 * Moved out of providers.tsx unchanged (Dec 2026) so that phone/src can import
 * the same object: one palette, one set of fonts and component overrides for
 * both apps. A change here changes both. No "use client" and no Next or
 * Refine import — the phone is a plain Vite page.
 */
import { createTheme } from "@mui/material";
import { DIALOG_BAND_BG, DIALOG_BAND_BORDER } from "../lib/constants";
import { UI } from "../lib/ui";

// ── MUI theme ──
// Built from the design tokens in lib/ui.ts (read its header for the look,
// "Graphite and mint": a neutral graphite ground, light buttons, mint for money, flat cards
// with hairline edges, real sizes). Everything a component gets WITHOUT
// writing a style of its own is decided here, so a new screen looks like the
// rest of the app by default.
//
// The font is Inter, bundled with the app (@fontsource-variable/inter,
// imported by app/layout.tsx and phone/src/main.tsx). Until Dec 23 2026 the
// family named "Inter" but no file was ever loaded, so Windows drew every
// label in Segoe UI and every 900-weight heading in Segoe UI Black.
const FONT_FAMILY = '"Inter Variable", "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';

/** The soft shadow of a thing that floats over the page (a menu, a dialog). */
const FLOAT_SHADOW = "0 18px 48px rgba(0, 0, 0, 0.5)";

export const theme = createTheme({
  palette: {
    mode: "dark",
    // What you click: near-white, with dark text on it. NOT mint, which is
    // kept for money that is there (lib/ui.ts → header); `success` is that one.
    primary: { main: UI.action, light: UI.actionHover, dark: "#c9cad0", contrastText: UI.onAction },
    secondary: { main: UI.personal, contrastText: "#11112b" },
    success: { main: UI.positive, contrastText: UI.onAccent },
    error: { main: UI.negative, contrastText: UI.onNegative },
    warning: { main: UI.warning, contrastText: "#2b2106" },
    info: { main: UI.info, contrastText: "#0b1830" },
    background: {
      default: UI.canvas, // the window
      paper: UI.overlay, // dialogs, menus, popovers
    },
    text: {
      primary: UI.text,
      secondary: UI.textSecondary,
      disabled: "#6b6c75",
    },
    divider: UI.hairline,
    action: {
      hover: "rgba(255, 255, 255, 0.04)",
      selected: "rgba(255, 255, 255, 0.07)",
      disabledBackground: UI.neutral,
      disabled: "#6b6c75",
    },
  },
  typography: {
    fontFamily: FONT_FAMILY,
    // 14px is the app's reading size (MUI's default body1 is 16px, which made
    // every table and form look a size too big next to its labels).
    body1: { fontSize: "0.875rem", lineHeight: 1.5 },
    body2: { fontSize: "0.8125rem", lineHeight: 1.5 },
    caption: { fontSize: "0.75rem", lineHeight: 1.45 },
    h4: { fontWeight: 700, letterSpacing: "-0.02em", fontSize: "1.75rem" },
    h5: { fontWeight: 600, letterSpacing: "-0.015em", fontSize: "1.375rem" },
    h6: { fontWeight: 600, letterSpacing: "-0.01em", fontSize: "1.125rem" },
    subtitle1: { fontWeight: 600, fontSize: "1rem" },
    subtitle2: { fontWeight: 600, fontSize: "0.875rem" },
    button: { fontWeight: 600, fontSize: "0.875rem" },
  },
  shape: {
    borderRadius: 8,
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        // The browser's own calendar button in a date field: light, not black
        // on the dark ground.
        "input[type=date]": { colorScheme: "dark" },
        body: {
          // Tabular digits everywhere: amounts in a column line up, and a
          // number that changes does not make its neighbours jump.
          fontVariantNumeric: "tabular-nums",
          // Inter's cleaner forms: the open 4/6/9 and the single-storey "a"
          // are left alone; only the slashed zero is avoided.
          fontFeatureSettings: '"calt", "cv05"',
          fontSize: "0.875rem",
        },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          // Kill MUI's default ALL-CAPS button labels — every button in this
          // app uses sentence case.
          textTransform: "none",
          fontWeight: 600,
          fontSize: "0.875rem",
          lineHeight: 1.2,
          borderRadius: UI.radius.control,
          // A button is 40px high and never squeezes its label (user feedback
          // on the first mock-up: "it looks smashed in the texts like the buttons").
          minHeight: 40,
          paddingLeft: 16,
          paddingRight: 16,
          whiteSpace: "nowrap",
          boxShadow: "none",
          "&:hover": { boxShadow: "none" },
          // MUI 9 dropped the combined classes ("containedPrimary"), so the
          // per-variant looks are `variants` on the root.
          variants: [
            { props: { size: "small" }, style: { minHeight: 32, paddingLeft: 12, paddingRight: 12, fontSize: "0.8125rem", borderRadius: UI.radius.chip } },
            { props: { size: "large" }, style: { minHeight: 46, fontSize: "0.9375rem" } },
            // The filled button: the one light thing on a dark page.
            {
              props: { variant: "contained", color: "primary" },
              style: {
                backgroundColor: UI.action,
                color: UI.onAction,
                "&:hover": { backgroundColor: UI.actionHover },
                "&.Mui-disabled": { backgroundColor: UI.neutral, color: "#6b6c75" },
              },
            },
            // An outlined button is the quiet second choice: neutral, not mint
            // (Cancel, Month, a toolbar's buttons).
            {
              props: { variant: "outlined", color: "primary" },
              style: {
                color: UI.text,
                borderColor: UI.hairlineStrong,
                "&:hover": { borderColor: UI.textMuted, backgroundColor: UI.hover },
              },
            },
            {
              props: { variant: "text", color: "primary" },
              style: { color: UI.textSecondary, "&:hover": { color: UI.text, backgroundColor: UI.hover } },
            },
          ],
        },
      },
    },
    MuiIconButton: {
      styleOverrides: {
        root: { color: UI.textMuted, borderRadius: UI.radius.chip, "&:hover": { color: UI.text, backgroundColor: UI.hover } },
      },
    },
    MuiPaper: {
      styleOverrides: {
        // MUI lays a white gradient over an elevated dark Paper, which gave
        // every dialog and menu its own slightly different grey.
        root: { backgroundImage: "none" },
      },
    },
    // Menus, selects' lists and popovers: the card ground with a control's edge.
    MuiPopover: {
      styleOverrides: {
        paper: { border: `1px solid ${UI.hairlineStrong}`, borderRadius: UI.radius.card, boxShadow: FLOAT_SHADOW },
      },
    },
    MuiMenu: {
      styleOverrides: {
        paper: { border: `1px solid ${UI.hairlineStrong}`, borderRadius: UI.radius.card, boxShadow: FLOAT_SHADOW },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          fontSize: "0.875rem",
          minHeight: 36,
          borderRadius: 8,
          margin: "0 6px",
          paddingLeft: 10,
          paddingRight: 10,
          "&:hover": { backgroundColor: UI.hover },
          "&.Mui-selected": { backgroundColor: UI.neutral },
          "&.Mui-selected:hover": { backgroundColor: UI.neutral },
        },
      },
    },
    MuiAutocomplete: {
      styleOverrides: {
        paper: { border: `1px solid ${UI.hairlineStrong}`, borderRadius: UI.radius.card, boxShadow: FLOAT_SHADOW },
        option: { fontSize: "0.875rem", minHeight: 36 },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          backgroundColor: UI.overlay,
          border: `1px solid ${UI.hairlineStrong}`,
          borderRadius: "16px",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.55)",
        },
      },
    },
    // The dimmed page behind a dialog or a drawer. Popovers and menus pass
    // `invisible`, which MUI renders with no ground at all.
    MuiBackdrop: {
      styleOverrides: {
        root: { "&:not(.MuiBackdrop-invisible)": { backgroundColor: UI.scrim } },
      },
    },
    // A field: 10px corners, a control's edge, the label notched into it; the
    // edge turns light when it has the focus.
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: UI.radius.control,
          fontSize: "0.875rem",
          "& .MuiOutlinedInput-notchedOutline": { borderColor: UI.hairlineStrong },
          "&:hover:not(.Mui-focused):not(.Mui-disabled):not(.Mui-error) .MuiOutlinedInput-notchedOutline": {
            borderColor: UI.textMuted,
          },
          "&.Mui-focused .MuiOutlinedInput-notchedOutline": { borderColor: UI.action, borderWidth: 1 },
        },
        input: {
          paddingTop: 13.5,
          paddingBottom: 13.5,
          variants: [{ props: { size: "small" }, style: { paddingTop: 9.5, paddingBottom: 9.5 } }],
        },
      },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: { fontSize: "0.875rem", color: UI.textSecondary, "&.Mui-focused": { color: UI.action } },
        // 48px fields: the resting label sits on the field's middle line.
        outlined: { "&:not(.MuiInputLabel-shrink):not(.MuiInputLabel-sizeSmall)": { transform: "translate(14px, 14px) scale(1)" } },
      },
    },
    MuiFormHelperText: {
      styleOverrides: { root: { fontSize: "0.75rem", marginLeft: 2 } },
    },
    MuiSwitch: {
      // One switch in both apps: a 42x24 pill with an 18px knob inside it.
      // MUI's own is a thin bar with a knob wider than the bar.
      defaultProps: { disableRipple: true },
      styleOverrides: {
        root: { width: 42, height: 24, padding: 0, flexShrink: 0 },
        switchBase: {
          padding: 3,
          color: "#b9bac2",
          "&.Mui-checked": { color: UI.onAction, transform: "translateX(18px)" },
          "&.Mui-checked + .MuiSwitch-track": { backgroundColor: UI.action, opacity: 1 },
          "&.Mui-disabled": { color: UI.textMuted },
          "&.Mui-disabled + .MuiSwitch-track": { opacity: 0.45 },
          // The ripple is off, so a switch reached with the keyboard needs a ring.
          "&.Mui-focusVisible + .MuiSwitch-track": { outline: `2px solid ${UI.textMuted}`, outlineOffset: 2 },
        },
        thumb: { width: 18, height: 18, boxShadow: "none" },
        track: { borderRadius: 12, backgroundColor: UI.hairlineStrong, opacity: 1 },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          textTransform: "none",
          fontWeight: 500,
          fontSize: "0.875rem",
          color: UI.textSecondary,
          borderColor: UI.hairlineStrong,
          "&.Mui-selected": { backgroundColor: UI.neutral, color: UI.text },
          "&.Mui-selected:hover": { backgroundColor: UI.neutral },
        },
      },
    },
    MuiTab: {
      styleOverrides: { root: { textTransform: "none", fontWeight: 600, fontSize: "0.875rem", minHeight: 44 } },
    },
    MuiChip: {
      styleOverrides: {
        root: { fontWeight: 600, fontSize: "0.75rem", borderRadius: UI.radius.pill, height: 24 },
        filled: { backgroundColor: UI.neutral, color: UI.textSecondary },
      },
    },
    MuiTableCell: {
      styleOverrides: { root: { borderColor: UI.hairline, fontSize: "0.875rem" } },
    },
    MuiDivider: {
      styleOverrides: { root: { borderColor: UI.hairline } },
    },
    MuiAlert: {
      styleOverrides: {
        // Notices are flat tinted cards with a hairline of their own colour.
        root: {
          borderRadius: UI.radius.card,
          fontSize: "0.875rem",
          alignItems: "center",
          variants: [
            { props: { variant: "standard", severity: "warning" }, style: { backgroundColor: UI.warningGround, color: UI.text, border: `1px solid ${UI.warningBorder}`, "& .MuiAlert-icon": { color: UI.warning } } },
            { props: { variant: "standard", severity: "info" }, style: { backgroundColor: UI.infoSoft, color: UI.text, border: `1px solid ${UI.infoBorder}`, "& .MuiAlert-icon": { color: UI.info } } },
            { props: { variant: "standard", severity: "success" }, style: { backgroundColor: UI.accentGround, color: UI.text, border: `1px solid ${UI.accentBorder}`, "& .MuiAlert-icon": { color: UI.accent } } },
            { props: { variant: "standard", severity: "error" }, style: { backgroundColor: UI.negativeSoft, color: UI.text, border: `1px solid ${UI.negativeBorder}`, "& .MuiAlert-icon": { color: UI.negative } } },
          ],
        },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          backgroundColor: UI.neutral,
          color: UI.text,
          border: `1px solid ${UI.hairlineStrong}`,
          fontSize: "0.75rem",
          fontWeight: 500,
          borderRadius: 8,
          padding: "6px 10px",
        },
        arrow: { color: UI.neutral, "&::before": { border: `1px solid ${UI.hairlineStrong}` } },
      },
    },
    MuiLinearProgress: {
      styleOverrides: { root: { backgroundColor: UI.neutral, borderRadius: 999 }, bar: { borderRadius: 999 } },
    },
    // ── Dialogs: the title and the buttons sit on their own bands ──
    // (user request, Nov 25 2026). Every dialog in the app — the edit / create
    // forms and the small confirm boxes alike — is built from DialogTitle +
    // DialogContent + DialogActions, so styling those three HERE gives all of
    // them the same look: a slightly darker header and footer with a hairline
    // toward the body (DIALOG_BAND_* in lib/constants — the Settings popup's tab
    // column uses the same pair), and the form itself on the dialog's own surface. In a
    // tall form the fields now scroll between two fixed bands instead of
    // running into the title and the buttons.
    //
    // The "&&" rules double the class on purpose: each dialog sets its own
    // paddings through `sx` (`pt: 3`, `p: 4, pt: 1`, …) from the time the three
    // parts flowed into each other, and `sx` beats a plain theme override. Only
    // the VERTICAL paddings are forced; the side paddings stay each dialog's.
    MuiDialogTitle: {
      styleOverrides: {
        root: {
          backgroundColor: DIALOG_BAND_BG,
          borderBottom: `1px solid ${DIALOG_BAND_BORDER}`,
          fontSize: "1.0625rem",
          fontWeight: 600,
          lineHeight: 1.4,
          "&&": { paddingTop: 18, paddingBottom: 16 },
        },
      },
    },
    MuiDialogContent: {
      styleOverrides: {
        root: {
          // MUI removes the top padding of a body that follows a title
          // (they used to share one surface); the band needs air below it.
          "&&": { paddingTop: 20, paddingBottom: 24 },
        },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: {
          backgroundColor: DIALOG_BAND_BG,
          borderTop: `1px solid ${DIALOG_BAND_BORDER}`,
          // The default for dialogs that set no padding of their own.
          padding: "14px 24px",
          "&&": { paddingTop: 14, paddingBottom: 14 },
        },
      },
    },
  },
});
