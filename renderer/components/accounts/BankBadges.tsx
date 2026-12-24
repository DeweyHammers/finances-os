"use client";

/**
 * BankBadges — the two small marks on a transaction that came from the bank
 * (plans/bank-import.md → "How an imported row is marked"):
 *
 *   Bank     the bank import created the row, or recognised a row the user had
 *            typed as the same purchase and linked it
 *   Pending  the bank has not posted it yet: the amount can still change (a
 *            tip, a fuel hold), and the purchase can still be taken back
 *
 * Shown beside the name in the ledger's table and in the inbox above it, so
 * a row reads the same in both places. Which badge a row gets is decided by
 * lib/bank-inbox.ts → rowBadges; this file only draws them — as two of the
 * app's pills (graphite redesign, Dec 23 2026): a blue "Bank" and an amber
 * "Pending". They were tiny outlined caps before.
 */
import { Box, Tooltip } from "@mui/material";
import { rowBadges } from "../../lib/bank-inbox";
import { isImportedRow, type LedgerRow } from "../../lib/bank-matching";
import { tooltipStyleProps, TooltipBody } from "../../lib/tooltip-styles";
import { UI, pillSx } from "../../lib/ui";

// A mark is one of the app's pills (lib/ui.ts → pillSx): blue for "from the
// bank", amber for "not posted yet". Sentence case, like every label.
const badgeSx = (tone: "info" | "warning") =>
  ({
    ...pillSx(tone),
    // The mark is information, not a control: no pointer, no selection.
    cursor: "default",
    userSelect: "none",
  }) as const;

export const BankBadges = ({ row }: { row: LedgerRow }) => {
  const { bank, pending } = rowBadges(row);
  if (!bank && !pending) return null;
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.75, flexShrink: 0 }}>
      {bank && (
        <Tooltip
          {...tooltipStyleProps(UI.info)}
          placement="top"
          arrow
          title={<TooltipBody>{isImportedRow(row) ? "Imported from your bank." : "You typed this one in; the import found the same purchase at your bank and linked the two."}</TooltipBody>}
        >
          <Box component="span" data-testid="badge-bank" sx={badgeSx("info")}>
            Bank
          </Box>
        </Tooltip>
      )}
      {pending && (
        <Tooltip
          {...tooltipStyleProps(UI.warning)}
          placement="top"
          arrow
          title={<TooltipBody>Your bank has not posted this yet. The amount can still change, and it counts under Uncleared until it posts.</TooltipBody>}
        >
          <Box component="span" data-testid="badge-pending" sx={badgeSx("warning")}>
            Pending
          </Box>
        </Tooltip>
      )}
    </Box>
  );
};
