"use client";

/**
 * AssignMoneyPopover — anchored popover from the "Assign" button on the RTA pill.
 *
 * Two tabs:
 *   1. Manually — pick a single category + amount, add that to its assignedCents.
 *   2. Auto — pick a *pay week* (period). Parent's handleAutoAssign then
 *      walks every budget item and applies the correct auto-assign mode per
 *      source type. Only the CURRENT pay week(s) are shown here (filtered by
 *      BudgetPage before passing `periods` in) — historical/future weeks
 *      auto-assign would be nonsensical from the Plan page's monthly view.
 *
 * The three auto-assign modes (see BudgetPage.handleAutoAssign for logic):
 *   - FLAT (repeatWeekly Personal, custom-no-cycle): add a fixed per-period
 *     slice every click; never diff against existing available. Weekly
 *     allowances need fresh money each pay period regardless of prior state.
 *   - CUMULATIVE (splitAcrossWeeks personals, bills w/ BillSplit rows): target =
 *     sum of per-week slices through the clicked week; top up available so
 *     already-funded prior weeks don't double-count.
 *   - NATURAL-PERIOD (single-week bills): full bill amount, but only in the
 *     pay week whose payday naturally covers the bill's due date.
 */

import { useState, useEffect, useRef } from "react";
import {
  Popover,
  Box,
  TextField,
  Autocomplete,
  Button,
  Typography,
  ListSubheader,
} from "@mui/material";
import BoltIcon from "@mui/icons-material/Bolt";
import { toCents, formatMoney } from "../../lib/cents";
import { CancelButton } from "../shared/CancelButton";
import { HAIRLINE_BORDER, UI } from "../../lib/ui";
import { PayPeriod } from "../../lib/pay-period-utils";

export interface AssignTargetOption {
  itemId: string;
  itemName: string;
  availableCents: number;
  groupId: string;
  groupName: string;
}

interface AssignMoneyPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  options: AssignTargetOption[];
  periods: PayPeriod[];
  onClose: () => void;
  onManualAssign: (params: { itemId: string; amountCents: number }) => void;
  onAutoAssign: (period: PayPeriod) => void;
}

const availableColor = (cents: number): string => {
  if (cents < 0) return UI.negative;
  if (cents > 0) return UI.accent;
  return UI.textMuted;
};

export const AssignMoneyPopover = ({
  open,
  anchorEl,
  options,
  periods,
  onClose,
  onManualAssign,
  onAutoAssign,
}: AssignMoneyPopoverProps) => {
  const [tab, setTab] = useState<"manually" | "auto">("manually");
  const [destOption, setDestOption] = useState<AssignTargetOption | null>(null);
  const [amount, setAmount] = useState<string>("");
  // One assignment per opening. The popover fades out for a moment after its
  // button was pressed, and the button still takes clicks until it is gone:
  // the second click of a double click added the money a second time. A ref,
  // not state: the second click can arrive before the next render.
  const spent = useRef(false);

  useEffect(() => {
    // Reset local state on open so a re-open never surfaces a stale selection
    // (e.g., user cancelled last time on the Auto tab; next open starts fresh).
    if (open) {
      spent.current = false;
      setTab("manually");
      setAmount("");
      setDestOption(null);
    }
  }, [open]);

  const handleManualAssign = () => {
    if (!destOption) return;
    const cents = toCents(amount);
    if (!Number.isFinite(cents) || cents <= 0) return;
    if (spent.current) return;
    spent.current = true;
    onManualAssign({ itemId: destOption.itemId, amountCents: cents });
  };

  const handleAutoAssign = (period: PayPeriod) => {
    if (spent.current) return;
    spent.current = true;
    onAutoAssign(period);
    onClose();
  };

  return (
    <Popover
      open={open}
      anchorEl={anchorEl}
      onClose={onClose}
      // Under the right end of the Ready-to-assign bar, where its Assign
      // button is (the bar spans the page since the Dec 2026 redesign; a
      // popover centred under it opened far from the button).
      anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      transformOrigin={{ vertical: "top", horizontal: "right" }}
      slotProps={{
        paper: {
          sx: {
            // 360px unless the viewport is narrower than that plus a 16px
            // gutter each side (phones) — then shrink to fit.
            width: "min(360px, calc(100vw - 32px))",
            bgcolor: "background.paper",
            backgroundImage: "none",
            borderRadius: UI.radius.surface,
            border: `1px solid ${UI.hairlineStrong}`,
            mt: 1,
          },
        },
      }}
    >
      <Box sx={{ display: "flex", borderBottom: HAIRLINE_BORDER }}>
        {([
          { value: "auto" as const, label: "Auto", icon: <BoltIcon sx={{ fontSize: 18 }} /> },
          { value: "manually" as const, label: "Manually", icon: null },
        ] as const).map((t) => (
          <Box
            key={t.value}
            onClick={() => setTab(t.value)}
            sx={{
              flex: 1,
              py: 1.5,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 0.75,
              cursor: "pointer",
              fontWeight: 600,
              fontSize: "0.95rem",
              color: tab === t.value ? UI.text : UI.textSecondary,
              borderBottom: "2px solid",
              borderColor: tab === t.value ? UI.action : "transparent",
              userSelect: "none",
            }}
          >
            {t.icon}
            {t.label}
          </Box>
        ))}
      </Box>

      {tab === "manually" ? (
        <Box sx={{ p: 2.5, display: "flex", flexDirection: "column", gap: 2 }}>
          <TextField
            label="Amount"
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            fullWidth
            variant="outlined"
            size="small"
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal" } }}
          />
          <Autocomplete
            options={options}
            value={destOption}
            onChange={(_, v) => setDestOption(v)}
            getOptionLabel={(o) => o.itemName}
            isOptionEqualToValue={(a, b) => a.itemId === b.itemId}
            groupBy={(o) => o.groupName}
            openOnFocus
            slotProps={{
              popper: {
                modifiers: [
                  {
                    name: "flip",
                    enabled: true,
                    options: { fallbackPlacements: ["top"] },
                  },
                ],
              },
              paper: {
                sx: {
                  bgcolor: UI.overlay,
                  backgroundImage: "none",
                  border: `1px solid ${UI.hairlineStrong}`,
                  borderRadius: UI.radius.surface,
                },
              },
              listbox: { sx: { maxHeight: 320, py: 0 } },
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="To"
                placeholder="Select category"
                variant="outlined"
                size="small"
                slotProps={{
                  ...(params as any).slotProps,
                  inputLabel: { shrink: true },
                }}
              />
            )}
            renderGroup={(params) => (
              <li key={params.key}>
                <ListSubheader
                  component="div"
                  sx={{
                    bgcolor: UI.overlay,
                    color: UI.textMuted,
                    fontWeight: 600,
                    fontSize: "0.75rem",
                    lineHeight: 1.5,
                    pt: 1.25,
                    pb: 0.25,
                    px: 2,
                  }}
                >
                  {params.group}
                </ListSubheader>
                <Box component="ul" sx={{ p: 0, m: 0 }}>
                  {params.children}
                </Box>
              </li>
            )}
            renderOption={(props, option) => {
              const { key, ...rest } = props as any;
              return (
                <Box
                  component="li"
                  key={key}
                  {...rest}
                  sx={{
                    py: 0.85,
                    px: 2,
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 2,
                    alignItems: "center",
                    "&:hover": { bgcolor: UI.hover },
                  }}
                >
                  <Typography
                    sx={{
                      color: UI.text,
                      fontWeight: 500,
                      fontSize: "0.9rem",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {option.itemName}
                  </Typography>
                  <Typography
                    sx={{
                      color: availableColor(option.availableCents),
                      fontWeight: 600,
                      fontSize: "0.85rem",
                      fontVariantNumeric: "tabular-nums",
                      flexShrink: 0,
                    }}
                  >
                    {formatMoney(option.availableCents)}
                  </Typography>
                </Box>
              );
            }}
          />
          <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end" }}>
            <CancelButton onClick={onClose} />
            <Button
              variant="contained"
              disableElevation
              onClick={handleManualAssign}
              disabled={!destOption || !amount || toCents(amount) <= 0}
             
            >
              Assign
            </Button>
          </Box>
        </Box>
      ) : (
        // ── Auto-assign tab ──
        // `periods` is already pre-filtered by BudgetPage to only current pay
        // weeks. Each button dispatches to onAutoAssign(period) which runs
        // the flat/cumulative/natural-period logic per item.
        <Box sx={{ p: 2.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
          <Typography
            variant="caption"
            sx={{
              fontWeight: 700,
              color: "text.secondary",
            }}
          >
            Auto-assign for pay week
          </Typography>
          {periods.length === 0 ? (
            <Typography sx={{ color: "text.secondary", fontSize: "0.85rem" }}>
              No pay periods found.
            </Typography>
          ) : (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {periods.map((p) => (
                <Button
                  key={p.key}
                  // The popover's one action, so it is the filled button. (It wore
                  // the pay week's own colour, and week 5's amber read as a warning.)
                  variant="contained"
                  onClick={() => handleAutoAssign(p)}
                  sx={{
                    py: 1.25,
                    display: "flex",
                    flexDirection: "column",
                    gap: 0.25,
                    lineHeight: 1.3,
                  }}
                >
                  {p.label}
                  <Typography
                    component="span"
                    sx={{
                      fontSize: "0.75rem",
                      fontWeight: 500,
                      opacity: 0.75,
                    }}
                  >
                    {p.dateRange}
                  </Typography>
                </Button>
              ))}
            </Box>
          )}
        </Box>
      )}
    </Popover>
  );
};
