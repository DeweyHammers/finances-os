/**
 * form-dialog — the few measures every form dialog of the list pages and the
 * Income page shares (graphite redesign, Dec 23 2026), so "Edit bill", "Add
 * income" and a paycheck's dialog are one family: the same width, the same
 * 24px at the sides, the same 16px between two fields.
 *
 * The dialog's surface, its title and button bands, its fields and buttons are
 * the theme's (app/theme.ts); these are only what a dialog decides itself.
 */
import type { SxProps, Theme } from "@mui/material";
import { UI } from "../../lib/ui";

/** A form dialog is 480px wide (the mock-up's), not MUI's 600px "sm". */
export const FORM_DIALOG_WIDTH = 480;

/**
 * The column of fields inside the dialog's body. `pt`: the first field's label
 * is notched into its top edge and needs a little air under the title band.
 */
export const FORM_DIALOG_BODY_SX: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  pt: 0.5,
};

/** The button band: 24px at the sides, like the body; 10px between two buttons. */
export const FORM_DIALOG_ACTIONS_SX: SxProps<Theme> = {
  px: 3,
  gap: 0.25,
  // On a phone a third button ("Use regular amount") drops to a row of its own.
  flexWrap: "wrap",
  rowGap: 1,
};

/**
 * The name of a thing as it stands in the middle of a label: "Bill" → "bill",
 * "Yearly Cost" → "yearly cost" ("Edit bill", "Save yearly cost").
 */
export const formNoun = (title: string): string => title.toLowerCase();

/**
 * A toggle group that fills its row with equal segments ("Weekly | Bi-Weekly",
 * the seven weekdays). The look of a segment — edge, grey words, the picked
 * one on the neutral ground in the text colour — is the theme's MuiToggleButton; this
 * only lays them out: 40px high like a button, and free to shrink so seven
 * of them fit a phone-width dialog.
 */
export const FORM_TOGGLE_GROUP_SX: SxProps<Theme> = {
  display: "flex",
  width: "100%",
  "& .MuiToggleButton-root": { flex: 1, minWidth: 0, height: 40, px: 0.5, whiteSpace: "nowrap" },
};

/**
 * The filled button while its dialog saves: disabled, but still filled (a
 * disabled button is grey, which read as "nothing to save"). It then shows a
 * small spinner after its label.
 */
export const savingButtonSx = { "&.Mui-disabled": { bgcolor: UI.action, color: UI.onAction } } as const;
