"use client";

/**
 * LedgerSourceFilters — the quick filters above the ledger's table:
 *
 *   All 31 · Bank 12 · Pending 3 · Not from bank 19
 *
 * One click narrows the table by where a row came from; one is always chosen
 * (single select), and clicking the chosen one again goes back to All. The
 * number on a chip is how many rows it would show.
 *
 * THE LOOK (graphite redesign, Dec 23 2026): four pills in a row. The chosen
 * one is filled with the light action colour; the
 * others are neutral grey. Before, Bank and Pending wore their marks' blue
 * and amber even when not chosen, which put three colours into one toolbar;
 * the marks in the rows (BankBadges.tsx) still say which is which, and each
 * chip's tooltip keeps its mark's colour as its edge.
 *
 * Which rows a chip shows, the counts, and whether the chips are drawn at all
 * (only for an account the bank has something to do with) are decided by
 * lib/bank-inbox.ts → matchesSourceFilter / sourceFilterCounts /
 * showsSourceFilters; this file only draws and reports the click. The ledger
 * (AccountLedger.tsx) owns the chosen filter.
 */
import { Box, ButtonBase, Tooltip } from "@mui/material";
import { LEDGER_SOURCE_FILTERS, type LedgerSourceFilter } from "../../lib/bank-inbox";
import { tooltipStyleProps, TooltipBody } from "../../lib/tooltip-styles";
import { UI } from "../../lib/ui";

/** Each chip's tooltip: the colour of its edge and the sentence it says. */
const CHIPS: Record<LedgerSourceFilter, { edge: string; hint: string }> = {
  all: { edge: UI.textSecondary, hint: "Every transaction in this account." },
  bank: { edge: UI.info, hint: "Imported from your bank, or typed in by you and matched to a bank transaction." },
  pending: { edge: UI.warning, hint: "Your bank has not posted these yet. The amounts can still change." },
  manual: { edge: UI.textSecondary, hint: "Typed in by hand and never matched to a bank transaction." },
};

interface LedgerSourceFiltersProps {
  /** The chosen chip. */
  value: LedgerSourceFilter;
  /** The number on each chip. */
  counts: Record<LedgerSourceFilter, number>;
  onChange: (next: LedgerSourceFilter) => void;
}

export const LedgerSourceFilters = ({ value, counts, onChange }: LedgerSourceFiltersProps) => (
  <Box
    role="group"
    aria-label="Filter transactions"
    // The chips wrap among themselves too: at phone width the four do not fit
    // on one line beside each other with their counts.
    sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, minWidth: 0 }}
  >
    {LEDGER_SOURCE_FILTERS.map(({ id, label }) => {
      const selected = id === value;
      const { edge, hint } = CHIPS[id];
      return (
        <Tooltip key={id} {...tooltipStyleProps(edge)} placement="top" arrow enterDelay={500} title={<TooltipBody>{hint}</TooltipBody>}>
          <ButtonBase
            data-testid={`ledger-filter-${id}`}
            aria-pressed={selected}
            aria-label={`${label} (${counts[id]})`}
            // Clicking the chosen chip again takes the filter off (All stays All).
            onClick={() => onChange(selected ? "all" : id)}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: 0.75,
              height: 32,
              px: 1.75,
              borderRadius: UI.radius.pill,
              bgcolor: selected ? UI.action : UI.neutral,
              color: selected ? UI.onAction : UI.textSecondary,
              fontSize: "0.8125rem",
              fontWeight: 600,
              lineHeight: 1,
              whiteSpace: "nowrap",
              transition: "background-color 120ms, color 120ms",
              "&:hover": selected ? { bgcolor: UI.actionHover } : { bgcolor: UI.hairlineStrong, color: UI.text },
              "&.Mui-focusVisible": { outline: `2px solid ${UI.action}`, outlineOffset: 2 },
            }}
          >
            {label}
            {/* The count is the quieter half of the chip. */}
            <Box component="span" sx={{ opacity: 0.7 }}>
              {counts[id]}
            </Box>
          </ButtonBase>
        </Tooltip>
      );
    })}
  </Box>
);
