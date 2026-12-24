"use client";

/**
 * MoveMoneyPopover — anchored popover for reallocating funds out of a category.
 *
 * Opens from an AvailableCell click. Destination can be either another
 * category (grouped by group name) OR a synthetic "Ready to Assign" option
 * (kind="ready") which sends the money back to the top-level pool by
 * simply decrementing the source's assignedCents. Prefills the amount with
 * the source's full available balance when positive.
 */

import { useState, useEffect, useMemo, useRef } from "react";
import {
  Popover,
  Box,
  TextField,
  Autocomplete,
  Button,
  Typography,
  ListSubheader,
} from "@mui/material";
import { fromCents, toCents, formatMoney } from "../../lib/cents";
import { CancelButton } from "../shared/CancelButton";
import { UI } from "../../lib/ui";

export interface MoveMoneyOption {
  itemId: string;
  itemName: string;
  availableCents: number;
  groupId: string;
  groupName: string;
}

interface DestOption {
  kind: "ready" | "category";
  value: string;
  label: string;
  availableCents: number;
  groupKey: string;
}

// Sentinel value distinguishes the "Ready to Assign" destination from real
// category IDs. handleMove translates it to `destItemId: null` before firing
// onMove — the parent (BudgetPage) treats null as "just decrement the source".
const READY_TO_ASSIGN_VALUE = "__ready__";

const READY_OPTION: DestOption = {
  kind: "ready",
  value: READY_TO_ASSIGN_VALUE,
  label: "Ready to Assign",
  availableCents: 0,
  groupKey: "Inflow",
};

interface MoveMoneyPopoverProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  sourceItemId: string;
  sourceName: string;
  sourceAvailableCents: number;
  options: MoveMoneyOption[];
  onClose: () => void;
  /**
   * destItemId is null when moving back to Ready to Assign.
   */
  onMove: (params: {
    sourceItemId: string;
    destItemId: string | null;
    amountCents: number;
  }) => void;
}

const availableColor = (cents: number): string => {
  if (cents < 0) return UI.negative;
  if (cents > 0) return UI.accent;
  return UI.textMuted;
};

export const MoveMoneyPopover = ({
  open,
  anchorEl,
  sourceItemId,
  sourceAvailableCents,
  options,
  onClose,
  onMove,
}: MoveMoneyPopoverProps) => {
  // Filter self out — moving a category to itself would be a no-op double-write.
  const destinations = useMemo(
    () => options.filter((o) => o.itemId !== sourceItemId),
    [options, sourceItemId],
  );
  const [destOption, setDestOption] = useState<DestOption | null>(null);
  const [amount, setAmount] = useState<string>("");
  // One move per opening: a double click must not move the money twice while
  // the popover fades out (the same rule as AssignMoneyPopover's).
  const spent = useRef(false);
  useEffect(() => {
    if (open) spent.current = false;
  }, [open]);

  const autocompleteOptions = useMemo<DestOption[]>(() => {
    const out: DestOption[] = [READY_OPTION];
    destinations.forEach((d) => {
      out.push({
        kind: "category",
        value: d.itemId,
        label: d.itemName,
        availableCents: d.availableCents,
        groupKey: d.groupName,
      });
    });
    return out;
  }, [destinations]);

  useEffect(() => {
    // Prefill the input with the source's full available balance — the most
    // common intent is "sweep the leftover out of this category".
    if (open) {
      const defaultAmount =
        sourceAvailableCents > 0 ? fromCents(sourceAvailableCents) : 0;
      setAmount(defaultAmount > 0 ? defaultAmount.toFixed(2) : "");
      setDestOption(null);
    }
  }, [open, sourceAvailableCents]);

  const handleMove = () => {
    if (!destOption) return;
    const cents = toCents(amount);
    if (!Number.isFinite(cents) || cents <= 0) return;
    const destItemId =
      destOption.value === READY_TO_ASSIGN_VALUE ? null : destOption.value;
    if (destItemId === sourceItemId) return;
    if (spent.current) return;
    spent.current = true;
    onMove({ sourceItemId, destItemId, amountCents: cents });
  };

  return (
    <Popover
      open={open}
      anchorEl={anchorEl}
      onClose={onClose}
      anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      transformOrigin={{ vertical: "top", horizontal: "right" }}
      slotProps={{
        paper: {
          sx: {
            p: 2.5,
            // 340px unless the viewport is narrower than that plus a 16px
            // gutter each side (phones) — then shrink to fit.
            width: "min(340px, calc(100vw - 32px))",
            bgcolor: "background.paper",
            backgroundImage: "none",
            borderRadius: UI.radius.surface,
            border: `1px solid ${UI.hairlineStrong}`,
          },
        },
      }}
    >
      <Typography
        variant="subtitle2"
        sx={{
          fontWeight: 700,
          mb: 2,
          color: UI.text,
          fontSize: "1rem",
        }}
      >
        Move money
      </Typography>
      <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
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
          options={autocompleteOptions}
          value={destOption}
          onChange={(_, v) => setDestOption(v)}
          getOptionLabel={(o) => o.label}
          isOptionEqualToValue={(a, b) => a.value === b.value}
          groupBy={(o) => o.groupKey}
          disableClearable={false}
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
              placeholder="Select destination"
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
            if (option.kind === "ready") {
              return (
                <Box
                  component="li"
                  key={key}
                  {...rest}
                  sx={{
                    py: 1,
                    px: 2,
                    "&:hover": { bgcolor: UI.warningGround },
                  }}
                >
                  <Typography
                    sx={{
                      fontStyle: "italic",
                      color: UI.warning,
                      fontWeight: 600,
                    }}
                  >
                    {option.label}
                  </Typography>
                </Box>
              );
            }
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
                  {option.label}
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
            onClick={handleMove}
            disabled={!destOption || !amount || toCents(amount) <= 0}
           
          >
            Move
          </Button>
        </Box>
      </Box>
    </Popover>
  );
};
