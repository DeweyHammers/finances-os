/**
 * theme.ts — the phone's theme: the desktop's theme object
 * (renderer/app/theme.ts — one palette for both apps, "Graphite and mint")
 * with the few things a phone needs differently laid over it.
 *
 * 1. A dialog's three parts. The desktop gives every dialog a title band and
 *    a button band with room for a form between them (CLAUDE.md → "Dialog
 *    header / footer bands"). Every dialog on the phone is a short message
 *    with one or two buttons, on a screen a third as wide: with the desktop's
 *    paddings the two bands were each taller than the sentence between them
 *    (user report, Dec 23 2026 — "too much padding around the title and the
 *    Ok button"). The bands and their colours stay; only the room inside them
 *    is cut down.
 *
 * 2. Touch sizes (the graphite redesign, Dec 23 2026). The desktop's controls
 *    are sized for a pointer: 40px buttons, 48px fields with 14px text. Under
 *    a thumb a button is at least 44px, and a field is 56px high with 16px
 *    text and 12px corners (the mock-up's form), its label notched into the
 *    edge as on the desktop.
 *
 * The `"&&"` rules are there for the same reason as on the desktop: they have
 * to win over the desktop theme's own `"&&"` paddings, which this object is
 * merged onto.
 */
import { createTheme } from "@mui/material";
import { theme as desktopTheme } from "../../renderer/app/theme";
import { UI } from "../../renderer/lib/ui";

export const theme = createTheme(desktopTheme, {
  components: {
    MuiButton: {
      styleOverrides: {
        // 44px is the smallest comfortable touch target.
        root: { minHeight: 44 },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { borderRadius: UI.radius.card, fontSize: "1rem" },
        // 23px of text + 2 × 16.5px = 56px. (The small size keeps the desktop's padding.)
        input: { paddingTop: 16.5, paddingBottom: 16.5 },
      },
    },
    MuiInputLabel: {
      styleOverrides: {
        // The resting label is the field's own text size; shrunk into the notch it is 12px.
        root: { fontSize: "1rem" },
        // 56px fields: the resting label sits on the field's middle line.
        outlined: { "&:not(.MuiInputLabel-shrink):not(.MuiInputLabel-sizeSmall)": { transform: "translate(14px, 16px) scale(1)" } },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        // A choice in a select's list (the form's Account): a thumb high.
        root: { minHeight: 48, fontSize: "0.9375rem" },
      },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: {
          fontSize: "1.05rem",
          lineHeight: 1.35,
          "&&": { padding: "12px 20px 11px" },
        },
      },
    },
    MuiDialogContent: {
      styleOverrides: {
        root: {
          "&&": { padding: "16px 20px 18px" },
        },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: {
          // The buttons keep their 44px touch height; the band adds little around them.
          "&&": { padding: "6px 12px" },
        },
      },
    },
  },
});
