/**
 * AddFab — the round "+" in the bottom-right corner of every tab and of
 * an account's ledger (plans/phone-app.md → "Decisions": one Add button
 * everywhere). It opens the Add Transaction form.
 *
 * It floats over the scrolling screen, just above the status line; the screen
 * under it keeps extra room at its end (App.tsx) so the last row can always
 * be scrolled clear of it. Flat like everything else: its colour, not a
 * shadow, is what lifts it off the cards.
 */
import { Fab } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";

export function AddFab({ onClick }: { onClick: () => void }) {
  return (
    <Fab
      color="primary"
      aria-label="Add transaction"
      data-testid="add-fab"
      onClick={onClick}
      sx={{ position: "absolute", right: 16, bottom: 12, width: 56, height: 56, boxShadow: "none", "&:active": { boxShadow: "none" } }}
    >
      <AddIcon sx={{ fontSize: 26 }} />
    </Fab>
  );
}
