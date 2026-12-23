/**
 * theme.ts — the phone's theme: the desktop's theme object
 * (renderer/app/theme.ts — one palette for both apps) with the few things a
 * phone needs differently laid over it.
 *
 * So far that is one thing: a dialog's three parts. The desktop gives every
 * dialog a title band and a button band with room for a form between them
 * (CLAUDE.md → "Dialog header / footer bands"). Every dialog on the phone is
 * a short message with one or two buttons, on a screen a third as wide: with
 * the desktop's paddings the two bands were each taller than the sentence
 * between them (user report, Dec 23 2026 — "too much padding around the title
 * and the Ok button"). The bands and their colours stay; only the room inside
 * them is cut down.
 *
 * The `"&&"` rules are there for the same reason as on the desktop: they have
 * to win over the desktop theme's own `"&&"` paddings, which this object is
 * merged onto.
 */
import { createTheme } from "@mui/material";
import { theme as desktopTheme } from "../../renderer/app/theme";

export const theme = createTheme(desktopTheme, {
  components: {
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
