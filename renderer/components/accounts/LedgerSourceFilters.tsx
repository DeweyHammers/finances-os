"use client";

/**
 * LedgerSourceFilters — the quick filters beside the ledger's search field:
 *
 *   ALL 31 · BANK 12 · PENDING 3 · NOT FROM BANK 19
 *
 * One click narrows the table by where a row came from; one is always chosen
 * (single select), and clicking the chosen one again goes back to All. The
 * number on a chip is how many rows it would show.
 *
 * The chips are the badges' bigger siblings on purpose: "Bank" is the BANK
 * badge's indigo and "Pending" the PENDING badge's amber (BankBadges.tsx), so
 * a chip reads as "the rows with that mark". All and Not from bank are neutral.
 *
 * Which rows a chip shows, the counts, and whether the chips are drawn at all
 * (only for an account the bank has something to do with) are decided by
 * lib/bank-inbox.ts → matchesSourceFilter / sourceFilterCounts /
 * showsSourceFilters; this file only draws and reports the click. The ledger
 * (AccountLedger.tsx) owns the chosen filter.
 */
import { Box, ButtonBase, Tooltip } from "@mui/material";
import { LEDGER_SOURCE_FILTERS, type LedgerSourceFilter } from "../../lib/bank-inbox";
import { tooltipStyleProps, TooltipBody, TOOLTIP_AMBER } from "../../lib/tooltip-styles";
import { BANK_COLOR, BANK_TEXT_COLOR } from "./BankBadges";

/** The neutral slate of the two chips that are not a badge. */
const NEUTRAL_COLOR = "#94a3b8";
const NEUTRAL_TEXT_COLOR = "#e2e8f0";

/** Each chip's colours (border / tint, and its letters) and the sentence its tooltip says. */
const CHIPS: Record<LedgerSourceFilter, { color: string; text: string; hint: string }> = {
  all: { color: NEUTRAL_COLOR, text: NEUTRAL_TEXT_COLOR, hint: "Every transaction in this account." },
  bank: { color: BANK_COLOR, text: BANK_TEXT_COLOR, hint: "Imported from your bank, or typed in by you and matched to a bank transaction." },
  pending: { color: TOOLTIP_AMBER, text: TOOLTIP_AMBER, hint: "Your bank has not posted these yet. The amounts can still change." },
  manual: { color: NEUTRAL_COLOR, text: NEUTRAL_TEXT_COLOR, hint: "Typed in by hand and never matched to a bank transaction." },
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
    sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.75, minWidth: 0 }}
  >
    {LEDGER_SOURCE_FILTERS.map(({ id, label }) => {
      const selected = id === value;
      const { color, text, hint } = CHIPS[id];
      return (
        <Tooltip key={id} {...tooltipStyleProps(color)} placement="top" arrow enterDelay={500} title={<TooltipBody>{hint}</TooltipBody>}>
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
              height: 28,
              px: 1.1,
              borderRadius: "7px",
              // The badge's recipe (a thin border and a faint tint of one
              // colour): filled while chosen, an outline in its own colour
              // while not — so Bank and Pending read as their badges either way.
              border: `1px solid ${color}${selected ? "a6" : "40"}`,
              bgcolor: selected ? `${color}33` : "transparent",
              color: selected ? text : `${text}b3`,
              fontSize: "0.68rem",
              fontWeight: 800,
              letterSpacing: "0.6px",
              lineHeight: 1,
              textTransform: "uppercase",
              whiteSpace: "nowrap",
              transition: "background-color 120ms, border-color 120ms, color 120ms",
              "&:hover": { bgcolor: selected ? `${color}42` : `${color}17`, color: text },
              "&.Mui-focusVisible": { outline: `2px solid ${color}`, outlineOffset: 1 },
            }}
          >
            {label}
            <Box component="span" sx={{ fontVariantNumeric: "tabular-nums", opacity: 0.75 }}>
              {counts[id]}
            </Box>
          </ButtonBase>
        </Tooltip>
      );
    })}
  </Box>
);
