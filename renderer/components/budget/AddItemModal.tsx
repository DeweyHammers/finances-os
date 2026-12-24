"use client";

/**
 * AddItemModal — create a new BudgetCategoryItem inside a group.
 *
 * Three source modes drive auto-assign behavior downstream:
 *   - CUSTOM: user names it manually; nothing auto-syncs.
 *   - BILL: bound to a Bill (sourceBillId). Amount/cycle live on the Bill,
 *     display name auto-syncs via resolveItemDisplay unless later overridden
 *     in EditItemModal.
 *   - PERSONAL_NAME: bound to all Personal rows sharing that name (a name
 *     can have multiple cycles). Chip preview shows per-cycle contributions.
 */

import { useState, useMemo, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogActions,
  Button,
  Tabs,
  Tab,
  Box,
  TextField,
  Autocomplete,
  CircularProgress,
  Chip,
  Typography,
} from "@mui/material";
import { useList, useCreate } from "@refinedev/core";
import { getCycleColor } from "../../lib/cycle-utils";
import { getOrdinal } from "../../lib/date-utils";
import { formatDollars } from "../../lib/cents";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_WIDTH, savingButtonSx } from "../shared/form-dialog";

interface AddItemModalProps {
  open: boolean;
  groupId: string | null;
  nextSortOrder: number;
  onClose: () => void;
}

type Mode = "BILL" | "PERSONAL_NAME" | "CUSTOM";

export const AddItemModal = ({
  open,
  groupId,
  nextSortOrder,
  onClose,
}: AddItemModalProps) => {
  const [mode, setMode] = useState<Mode>("CUSTOM");
  const [submitting, setSubmitting] = useState(false);
  const [selectedBillId, setSelectedBillId] = useState<string | null>(null);
  const [selectedPersonalName, setSelectedPersonalName] =
    useState<string | null>(null);
  const [customName, setCustomName] = useState("");

  const { query: billsQuery } = useList({
    resource: "Bill",
    pagination: { mode: "off" },
    sorters: [{ field: "name", order: "asc" }],
  });
  const { query: personalsQuery } = useList({
    resource: "Personal",
    pagination: { mode: "off" },
  });
  const { mutate: createItem } = useCreate();

  const bills = (billsQuery.data?.data as any[]) || [];
  const personals = (personalsQuery.data?.data as any[]) || [];

  // Personal rows can share names across cycles (e.g. "Groceries" WEEKLY +
  // "Groceries" BI_WEEKLY). We bind BudgetItems by name so a single item
  // aggregates every cycle contribution — dedupe to distinct names for the picker.
  const distinctPersonalNames = useMemo(() => {
    const seen = new Set<string>();
    personals.forEach((p) => seen.add(p.name));
    return Array.from(seen).sort();
  }, [personals]);

  const personalCyclesForName = useMemo(() => {
    if (!selectedPersonalName) return [];
    return personals
      .filter((p) => p.name === selectedPersonalName)
      .sort((a, b) => a.withdrawalCycle.localeCompare(b.withdrawalCycle));
  }, [personals, selectedPersonalName]);

  useEffect(() => {
    if (open) {
      setMode("CUSTOM");
      setSelectedBillId(null);
      setSelectedPersonalName(null);
      setCustomName("");
      setSubmitting(false);
    }
  }, [open]);

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const handleSubmit = () => {
    if (!groupId || submitting) return;
    setSubmitting(true);

    // Shape the create payload per mode. `sourceType` drives auto-assign logic
    // in BudgetPage.handleAutoAssign — CUSTOM behaves as repeatWeekly-flat,
    // BILL/PERSONAL_NAME resolve through the pay-period allocation utilities.
    const buildValues = () => {
      if (mode === "BILL") {
        const bill = bills.find((b) => b.id === selectedBillId);
        if (!bill) return null;
        return {
          groupId,
          sortOrder: nextSortOrder,
          name: `${bill.name} (${formatDollars(bill.amount)} - ${bill.dueDate}${getOrdinal(bill.dueDate)})`,
          sourceType: "BILL",
          sourceBillId: bill.id,
          sourcePersonalName: null,
          customAmountCents: null,
          customCycle: null,
        };
      }
      if (mode === "PERSONAL_NAME") {
        if (!selectedPersonalName) return null;
        return {
          groupId,
          sortOrder: nextSortOrder,
          name: selectedPersonalName,
          sourceType: "PERSONAL_NAME",
          sourceBillId: null,
          sourcePersonalName: selectedPersonalName,
          customAmountCents: null,
          customCycle: null,
        };
      }
      if (mode === "CUSTOM") {
        if (!customName.trim()) return null;
        return {
          groupId,
          sortOrder: nextSortOrder,
          name: customName.trim(),
          sourceType: "CUSTOM",
          sourceBillId: null,
          sourcePersonalName: null,
          customAmountCents: null,
          customCycle: null,
        };
      }
      return null;
    };

    const values = buildValues();
    if (!values) {
      setSubmitting(false);
      return;
    }

    createItem(
      {
        resource: "BudgetCategoryItem",
        values,
        successNotification: false,
      },
      {
        onSettled: () => {
          setSubmitting(false);
          onClose();
        },
      },
    );
  };

  const canSubmit = useMemo(() => {
    if (mode === "BILL") return !!selectedBillId;
    if (mode === "PERSONAL_NAME") return !!selectedPersonalName;
    if (mode === "CUSTOM") return !!customName.trim();
    return false;
  }, [mode, selectedBillId, selectedPersonalName, customName]);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }}
    >
      <DialogHeader onClose={handleClose}>New item</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        <Tabs
          value={mode}
          onChange={(_, v) => setMode(v as Mode)}
          sx={{ mb: 3, mt: -1 }}
        >
          <Tab value="CUSTOM" label="Custom" />
          <Tab value="BILL" label="From bills" />
          <Tab
            value="PERSONAL_NAME"
            label="From personal"
            sx={{ fontWeight: 600 }}
          />
        </Tabs>

        {mode === "BILL" && (
          <Autocomplete
            options={bills}
            getOptionLabel={(b) => `${b.name} (${formatDollars(b.amount)} - ${b.dueDate})`}
            value={bills.find((b) => b.id === selectedBillId) || null}
            onChange={(_, v) => setSelectedBillId(v?.id || null)}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Bill"
                slotProps={{
                  ...(params as any).slotProps,
                  inputLabel: { shrink: true },
                }}
              />
            )}
          />
        )}

        {mode === "PERSONAL_NAME" && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Autocomplete
              options={distinctPersonalNames}
              value={selectedPersonalName}
              onChange={(_, v) => setSelectedPersonalName(v)}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Personal expense"
                  slotProps={{
                    ...(params as any).slotProps,
                    inputLabel: { shrink: true },
                  }}
                />
              )}
            />
            {personalCyclesForName.length > 0 && (
              <Box>
                <Typography
                  variant="caption"
                  sx={{ color: "text.secondary", fontWeight: 600 }}
                >
                  Will fund this much per cycle:
                </Typography>
                <Box sx={{ display: "flex", gap: 1, mt: 1, flexWrap: "wrap" }}>
                  {personalCyclesForName.map((p) => {
                    const c = getCycleColor(p.withdrawalCycle);
                    return (
                      <Chip
                        key={p.id}
                        label={`${p.withdrawalCycle} ${formatDollars(p.amount)}`}
                        sx={{
                          bgcolor: `${c}20`,
                          color: c,
                          fontWeight: 700,
                          border: `1px solid ${c}40`,
                        }}
                      />
                    );
                  })}
                </Box>
              </Box>
            )}
          </Box>
        )}

        {mode === "CUSTOM" && (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <TextField
              label="Name"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              fullWidth
              variant="outlined"
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        <CancelButton onClick={handleClose} disabled={submitting} />
        <Button
          variant="contained"
          onClick={handleSubmit}
          disabled={!canSubmit || submitting}
          // Stays filled while it saves (a disabled button is grey).
          sx={submitting ? savingButtonSx : undefined}
        >
          Add item
          {submitting && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
