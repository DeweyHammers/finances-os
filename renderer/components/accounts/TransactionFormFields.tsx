"use client";

/**
 * TransactionFormFields — shared form body for Add/Edit Transaction modals.
 *
 * Handles date, payee (via PayeeAutocomplete), category-or-transfer picker,
 * memo, and inflow/outflow amount. Also exports the state shape + helpers used
 * by both modals to convert between TransactionFormState ↔ Prisma AccountTransaction
 * values. Category dropdown mirrors the Plan-page hierarchy (groups → subsections
 * → items) and shows the "available" cents on the right so users can spot
 * empty categories without leaving the modal.
 */

import { useMemo, type Dispatch, type SetStateAction } from "react";
import {
  TextField,
  Grid,
  MenuItem,
  ListSubheader,
  Box,
  Typography,
} from "@mui/material";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import { useList } from "@refinedev/core";
import { PayeeAutocomplete } from "../payees/PayeeAutocomplete";
import { resolveItemDisplay } from "../../lib/budget-display";
import {
  computeAvailableByItemId,
  groupCategoryItems,
  type CategoryPickerSection,
} from "../../lib/category-picker";
import { TRANSFER_PREFIX, type TransactionFormState } from "../../lib/transaction-form";
import { categoryMenuItems } from "./CategoryMenuItems";

// The form's state shape and its conversions to / from a transaction row are
// pure and live in lib/transaction-form.ts (the phone app writes rows through
// the same functions). Re-exported so every existing import keeps working.
export {
  TRANSFER_PREFIX,
  composeTransactionDateIso,
  emptyTransactionState,
  stateToValues,
  valuesToState,
} from "../../lib/transaction-form";
export type { TransactionFormState } from "../../lib/transaction-form";

interface TransactionFormFieldsProps {
  accountId: string;
  state: TransactionFormState;
  // Same signature as the `setState` returned by useState, so the parent modal
  // can pass its setter straight through. Must accept a FUNCTIONAL updater —
  // see `set` below for why a plain "next state" callback is not enough.
  onChange: Dispatch<SetStateAction<TransactionFormState>>;
  onCreatingChange?: (creating: boolean) => void;
  /**
   * The row being edited mirrors a BANK transaction (Dec 2026, the bank
   * import): its amount and its direction are the bank's. The form was written
   * for typed rows, where picking a category means "money out" and therefore
   * empties the Inflow field — on a refund the import put into an envelope
   * (money IN with a Plan item) that would save the row with no amount at all.
   * With this set, picking a category never touches the amount, and the amount
   * field shown is the one that holds it. Leave it out for a typed row:
   * nothing changes there.
   */
  bankRow?: boolean;
}

export const TransactionFormFields = ({
  accountId,
  state,
  onChange,
  onCreatingChange,
  bankRow = false,
}: TransactionFormFieldsProps) => {
  // Merge a patch into the LATEST state via a functional updater, never into
  // the `state` prop captured by this render. PayeeAutocomplete emits its
  // onChange(payeeId) asynchronously (from the createPayee success callback),
  // so when the user types a new payee, tabs on and keeps typing into Memo or
  // Inflow before the POST returns, that late `set({ payeeId })` must not
  // write back a snapshot from before the memo was typed. Spreading the stale
  // `state` here did exactly that and silently wiped the memo (Oct 2026).
  const set = (patch: Partial<TransactionFormState>) =>
    onChange((prev) => ({ ...prev, ...patch }));

  const { query: groupsQuery } = useList({
    resource: "BudgetCategoryGroup",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: itemsQuery } = useList({
    resource: "BudgetCategoryItem",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: subsectionsQuery } = useList({
    resource: "BudgetCategorySubsection",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: accountsQuery } = useList({
    resource: "Account",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: monthsQuery } = useList({
    resource: "BudgetMonth",
    pagination: { mode: "off" },
  });
  const { query: txnsQuery } = useList({
    resource: "AccountTransaction",
    pagination: { mode: "off" },
  });
  const { query: billsQuery } = useList({
    resource: "Bill",
    pagination: { mode: "off" },
  });
  const { query: personalsQuery } = useList({
    resource: "Personal",
    pagination: { mode: "off" },
  });

  const groups = (groupsQuery.data?.data as any[]) || [];
  const items = (itemsQuery.data?.data as any[]) || [];
  const subsections = (subsectionsQuery.data?.data as any[]) || [];
  const accounts = (accountsQuery.data?.data as any[]) || [];
  const allMonths = (monthsQuery.data?.data as any[]) || [];
  const allTxns = (txnsQuery.data?.data as any[]) || [];
  const bills = (billsQuery.data?.data as any[]) || [];
  const personals = (personalsQuery.data?.data as any[]) || [];
  const otherAccounts = accounts.filter(
    (a) => a.id !== accountId && !a.closed,
  );

  // Per-category "available" as of the current month, and the Plan's items
  // in the Plan's order — both computed by lib/category-picker.ts, shared
  // with the phone app's category screen.
  const availableByItemId = useMemo(
    () => computeAvailableByItemId(items, allMonths, allTxns),
    [items, allMonths, allTxns],
  );
  const grouped: CategoryPickerSection[] = useMemo(
    () => groupCategoryItems(groups, items, subsections),
    [groups, items, subsections],
  );

  const resolveItemLabel = (it: any): string =>
    resolveItemDisplay(
      {
        name: it.name,
        sourceType: it.sourceType,
        sourceBillId: it.sourceBillId,
        sourcePersonalName: it.sourcePersonalName,
        customCycle: it.customCycle,
      },
      bills,
      personals,
    ).displayName;

  const selectedValue = state.transferAccountId
    ? `${TRANSFER_PREFIX}${state.transferAccountId}`
    : state.categoryItemId || "";

  // Single onChange handles all three category-picker outcomes:
  //  - "" → Ready to Assign (inflow allowed)
  //  - "__transfer:<id>" → transfer (force outflow)
  //  - "<itemId>" → normal category (force outflow)
  const handleCategoryChange = (raw: string) => {
    if (raw === "") {
      set({ categoryItemId: null, transferAccountId: null });
      return;
    }
    if (raw.startsWith(TRANSFER_PREFIX)) {
      const targetId = raw.slice(TRANSFER_PREFIX.length);
      // Transfers are inherently outflows on this account; clear inflow.
      set({
        categoryItemId: null,
        transferAccountId: targetId,
        inflow: "",
      });
      return;
    }
    // Regular category selected — outflow only; clear inflow. Not for a row
    // from the bank: its amount is the bank's, whichever way it went (see the
    // `bankRow` prop).
    set(
      bankRow
        ? { categoryItemId: raw, transferAccountId: null }
        : { categoryItemId: raw, transferAccountId: null, inflow: "" },
    );
  };

  // Only "Ready to Assign / Uncategorized" allows an inflow amount — every
  // other choice implies outflow. This drives which amount field renders below.
  // A row from the bank shows the field that HOLDS its amount instead: a
  // purchase still waiting for a category is an outflow without one, and a
  // refund is an inflow with one — neither may show up as an empty field.
  const isInflowMode = bankRow
    ? state.outflow === ""
    : !state.categoryItemId && !state.transferAccountId;

  return (
    <Grid container spacing={2}>
      <Grid size={{ xs: 12, sm: 6 }}>
        <TextField
          value={state.date.slice(0, 10)}
          onChange={(e) => set({ date: e.target.value })}
          label="Date"
          type="date"
          fullWidth
          variant="outlined"
          slotProps={{ inputLabel: { shrink: true } }}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <PayeeAutocomplete
          value={state.payeeId}
          onChange={(payeeId) => set({ payeeId })}
          onCreatingChange={onCreatingChange}
          size="medium"
        />
      </Grid>
      <Grid size={{ xs: 12 }}>
        <TextField
          value={selectedValue}
          onChange={(e) => handleCategoryChange(e.target.value)}
          select
          label="Category"
          fullWidth
          variant="outlined"
          slotProps={{
            inputLabel: { shrink: true },
            select: {
              displayEmpty: true,
              renderValue: (v) => {
                const val = v as string;
                if (!val)
                  return (
                    <Box
                      component="span"
                      sx={{
                        fontStyle: "italic",
                        color: "#fbbf24",
                        fontWeight: 600,
                      }}
                    >
                      Ready to Assign / Uncategorized
                    </Box>
                  );
                if (val.startsWith(TRANSFER_PREFIX)) {
                  const targetId = val.slice(TRANSFER_PREFIX.length);
                  const a = accounts.find((x) => x.id === targetId);
                  return a ? `Transfer to ${a.name}` : "";
                }
                const item = items.find((x) => x.id === val);
                return item ? resolveItemLabel(item) : "";
              },
              MenuProps: {
                slotProps: {
                  paper: {
                    sx: {
                      maxHeight: 420,
                      mt: 0.5,
                      bgcolor: "#1e293b",
                      backgroundImage: "none",
                      border: "1px solid rgba(255,255,255,0.08)",
                      borderRadius: 2,
                      "& .MuiList-root": { py: 0 },
                    },
                  },
                },
              },
            },
          }}
          helperText={
            state.transferAccountId
              ? "Money moved to another account."
              : state.categoryItemId
              ? "Outflow against this budget category."
              : "Leave blank for an inflow that funds Ready-to-Assign."
          }
        >
          <MenuItem
            value=""
            sx={{
              py: 1,
              px: 2,
              "&:hover": { bgcolor: "rgba(251, 191, 36, 0.08)" },
            }}
          >
            <Typography
              sx={{
                fontStyle: "italic",
                color: "#fbbf24",
                fontWeight: 700,
                fontSize: "0.9rem",
              }}
            >
              Ready to Assign / Uncategorized
            </Typography>
          </MenuItem>
          {otherAccounts.length > 0 && (
            <ListSubheader
              sx={{
                bgcolor: "#1e293b",
                top: 0,
                zIndex: 2,
                color: "rgba(255,255,255,0.45)",
                fontWeight: 700,
                fontSize: "0.75rem",
                letterSpacing: 0.5,
                textTransform: "uppercase",
                lineHeight: 1.5,
                pt: 1.25,
                pb: 0.25,
                px: 2,
              }}
            >
              Transfers
            </ListSubheader>
          )}
          {otherAccounts.map((a) => (
            <MenuItem
              key={a.id}
              value={`${TRANSFER_PREFIX}${a.id}`}
              sx={{
                py: 0.85,
                px: 2,
                "&:hover": { bgcolor: "rgba(129, 140, 248, 0.08)" },
              }}
            >
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  width: "100%",
                }}
              >
                <SwapHorizIcon
                  sx={{ fontSize: 16, color: "rgba(255,255,255,0.5)" }}
                />
                <Typography
                  sx={{ color: "white", fontWeight: 500, fontSize: "0.9rem" }}
                >
                  Transfer to {a.name}
                </Typography>
              </Box>
            </MenuItem>
          ))}
          {/* The Plan's items, grouped as on the Plan page, each with its
              Available money. Shared with the bank inbox's Assign dialog
              (CategoryMenuItems.tsx). */}
          {categoryMenuItems({ grouped, availableByItemId, resolveItemLabel })}
        </TextField>
      </Grid>
      <Grid size={{ xs: 12 }}>
        <TextField
          value={state.memo}
          onChange={(e) => set({ memo: e.target.value })}
          label="Memo"
          fullWidth
          variant="outlined"
          slotProps={{ inputLabel: { shrink: true } }}
        />
      </Grid>
      {isInflowMode ? (
        <Grid size={{ xs: 12 }}>
          <TextField
            value={state.inflow}
            onChange={(e) =>
              set({ inflow: e.target.value, outflow: "" })
            }
            label="Inflow"
            type="number"
            fullWidth
            variant="outlined"
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal" } }}
          />
        </Grid>
      ) : (
        <Grid size={{ xs: 12 }}>
          <TextField
            value={state.outflow}
            onChange={(e) =>
              set({ outflow: e.target.value, inflow: "" })
            }
            label="Outflow"
            type="number"
            fullWidth
            variant="outlined"
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal" } }}
          />
        </Grid>
      )}
    </Grid>
  );
};
