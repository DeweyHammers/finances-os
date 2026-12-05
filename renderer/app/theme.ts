/**
 * theme.ts — the MUI theme shared by the desktop renderer and the phone app.
 *
 * Moved out of providers.tsx unchanged (Dec 2026) so that phone/src can import
 * the same object: one palette, one set of fonts and component overrides for
 * both apps. A change here changes both. No "use client" and no Next or
 * Refine import — the phone is a plain Vite page.
 */
import { createTheme } from "@mui/material";
import { COLORS, DIALOG_BAND_BG, DIALOG_BAND_BORDER } from "../lib/constants";

// ── MUI theme ──
// Dark palette matched to the Tailwind slate-900/slate-800 tokens used
// elsewhere in the app (via COLORS constants). Kept small and intentional —
// most component-level polish lives in the GlobalStyles block below.
export const theme = createTheme({
  palette: {
    mode: "dark",
    primary: {
      // Bound to COLORS.gross so the "income green" accent stays consistent
      // between charts, sider highlights, and primary buttons.
      main: COLORS.gross,
    },
    background: {
      default: "#0f172a", // slate-900 — app canvas
      paper: "#1e293b",   // slate-800 — cards / dialogs
    },
    text: {
      primary: "#f8fafc",
      secondary: "#94a3b8",
    },
  },
  typography: {
    fontFamily: '"Inter", "Segoe UI", sans-serif',
    h4: { fontWeight: 800 },
    h5: { fontWeight: 700 },
    h6: { fontWeight: 700 },
    subtitle1: { fontWeight: 600 },
  },
  shape: {
    borderRadius: 8,
  },
  components: {
    MuiButton: {
      styleOverrides: {
        root: {
          // Kill MUI's default ALL-CAPS button labels — every button in this
          // app uses sentence case.
          textTransform: "none",
          fontWeight: 600,
        },
      },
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
