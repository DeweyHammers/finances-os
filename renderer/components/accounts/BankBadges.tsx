"use client";

/**
 * BankBadges — the two small marks on a transaction that came from the bank
 * (plans/bank-import.md → "How an imported row is marked"):
 *
 *   BANK     the bank import created the row, or recognised a row the user had
 *            typed as the same purchase and linked it
 *   PENDING  the bank has not posted it yet: the amount can still change (a
 *            tip, a fuel hold), and the purchase can still be taken back
 *
 * Shown beside the name in the ledger's table and in the inbox above it, so
 * a row reads the same in both places. Which badge a row gets is decided by
 * lib/bank-inbox.ts → rowBadges; this file only draws them.
 */
import { Box, Tooltip } from "@mui/material";
import { rowBadges } from "../../lib/bank-inbox";
import { isImportedRow, type LedgerRow } from "../../lib/bank-matching";
import { tooltipStyleProps, TooltipBody, TOOLTIP_AMBER } from "../../lib/tooltip-styles";

/**
 * The indigo the app uses for its own accents (the sider's active row, the
 * Plan's rails). Exported with the badge's text colour for the ledger's filter
 * chips (LedgerSourceFilters.tsx), so "Bank" there is the badge's "Bank".
 */
export const BANK_COLOR = "#818cf8";
/** The lighter indigo of the BANK badge's letters. */
export const BANK_TEXT_COLOR = "#a5b4fc";

const badgeSx = (color: string, text: string) =>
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
    // The badge is information, not a control: no pointer, no selection.
    cursor: "default",
    userSelect: "none",
  }) as const;

export const BankBadges = ({ row }: { row: LedgerRow }) => {
  const { bank, pending } = rowBadges(row);
  if (!bank && !pending) return null;
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, flexShrink: 0 }}>
      {bank && (
        <Tooltip
          {...tooltipStyleProps(BANK_COLOR)}
          placement="top"
          arrow
          title={<TooltipBody>{isImportedRow(row) ? "Imported from your bank." : "You typed this one in; the import found the same purchase at your bank and linked the two."}</TooltipBody>}
        >
          <Box component="span" data-testid="badge-bank" sx={badgeSx(BANK_COLOR, BANK_TEXT_COLOR)}>
            Bank
          </Box>
        </Tooltip>
      )}
      {pending && (
        <Tooltip
          {...tooltipStyleProps(TOOLTIP_AMBER)}
          placement="top"
          arrow
          title={<TooltipBody>Your bank has not posted this yet. The amount can still change, and it counts under Uncleared until it posts.</TooltipBody>}
        >
          <Box component="span" data-testid="badge-pending" sx={badgeSx(TOOLTIP_AMBER, TOOLTIP_AMBER)}>
            Pending
          </Box>
        </Tooltip>
      )}
    </Box>
  );
};
