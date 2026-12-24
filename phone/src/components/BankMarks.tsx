/**
 * BankMarks — the two small marks on a transaction that has to do with the
 * bank, drawn like the desktop's badges (renderer/components/accounts/
 * BankBadges.tsx) so a row reads the same on both devices:
 *
 *   BANK     the bank import made the row, or recognised a row the user typed
 *            as the same purchase and linked the two
 *   PENDING  the bank has not posted it yet: the amount can still change
 *
 * Which mark a row gets is the shared rule, `rowBadges` in
 * renderer/lib/bank-inbox.ts — the same call the desktop's badges and its
 * ledger filters make. Both are pills in the app's two "from outside"
 * colours: blue for what came from the bank, amber for what can still change.
 *
 * No tooltip, unlike the desktop: there is no hover on a phone, and the marks
 * sit inside rows that are themselves buttons.
 */
import { Box } from "@mui/material";
import { rowBadges } from "../../../renderer/lib/bank-inbox";
import type { LedgerRow } from "../../../renderer/lib/bank-matching";
import { pillSx } from "../../../renderer/lib/ui";

/** A little lower than a count pill: the mark sits beside a name, on its line. */
const markSx = (tone: "info" | "warning") => ({ ...pillSx(tone), height: 20, px: 1, fontSize: "0.6875rem" }) as const;

export function BankMarks({ row }: { row: LedgerRow }) {
  const { bank, pending } = rowBadges(row);
  if (!bank && !pending) return null;
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.75, flexShrink: 0 }}>
      {bank && (
        <Box component="span" data-testid="mark-bank" sx={markSx("info")}>
          Bank
        </Box>
      )}
      {pending && (
        <Box component="span" data-testid="mark-pending" sx={markSx("warning")}>
          Pending
        </Box>
      )}
    </Box>
  );
}
