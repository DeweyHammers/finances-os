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
 * ledger filters make. The colours are the shared ones too (lib/constants.ts).
 *
 * No tooltip, unlike the desktop: there is no hover on a phone, and the marks
 * sit inside rows that are themselves buttons.
 */
import { Box } from "@mui/material";
import { rowBadges } from "../../../renderer/lib/bank-inbox";
import type { LedgerRow } from "../../../renderer/lib/bank-matching";
import { BANK_COLOR, BANK_TEXT_COLOR, WARNING_AMBER } from "../../../renderer/lib/constants";

const markSx = (color: string, text: string) =>
  ({
    display: "inline-block",
    px: 0.6,
    py: "1px",
    borderRadius: "5px",
    border: `1px solid ${color}59`, // 35% of the colour
    bgcolor: `${color}1f`, // 12%
    color: text,
    fontSize: "0.6rem",
    fontWeight: 800,
    letterSpacing: "0.6px",
    lineHeight: 1.5,
    textTransform: "uppercase",
    whiteSpace: "nowrap",
  }) as const;

export function BankMarks({ row }: { row: LedgerRow }) {
  const { bank, pending } = rowBadges(row);
  if (!bank && !pending) return null;
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, flexShrink: 0 }}>
      {bank && (
        <Box component="span" data-testid="mark-bank" sx={markSx(BANK_COLOR, BANK_TEXT_COLOR)}>
          Bank
        </Box>
      )}
      {pending && (
        <Box component="span" data-testid="mark-pending" sx={markSx(WARNING_AMBER, WARNING_AMBER)}>
          Pending
        </Box>
      )}
    </Box>
  );
}
