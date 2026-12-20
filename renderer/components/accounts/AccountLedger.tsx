"use client";

/**
 * AccountLedger — full transaction ledger for a single Account.
 *
 * Rendered by the /Accounts page for whichever account is currently selected.
 * Shows a summary header (cleared / uncleared / working balance) plus a
 * searchable, paginated DataGrid of every AccountTransaction on this account.
 * Row-level edit and delete open the Edit/Add transaction modals or the shared
 * ConfirmDeleteDialog.
 *
 * THE BANK IMPORT (Dec 2026, plans/bank-import.md) adds five things here, all
 * of which show nothing for an account no bank feeds:
 *   - the inbox: a "Needs a category" block above the table while imported
 *     transactions wait (BankInbox.tsx) — a block, not rows in the table,
 *     because the table is paged, searchable and sortable;
 *   - the BANK / PENDING badges beside a row's name (BankBadges.tsx);
 *   - "Use this from now on?" after the edit form changed the Plan item of a
 *     row that came from the bank (BankRuleQuestion.tsx);
 *   - one toast for what the inbox and that question learned;
 *   - the quick filters beside the search field — All · Bank · Pending · Not
 *     from bank (LedgerSourceFilters.tsx). They narrow the TABLE only: the
 *     inbox block and the header's balances always read every row.
 */

import { useMemo, useState } from "react";
import {
  Box,
  Typography,
  Paper,
  CircularProgress,
  Button,
  IconButton,
  TextField,
  InputAdornment,
  Snackbar,
  Fade,
} from "@mui/material";
import { ConfirmDeleteDialog } from "../shared/ConfirmDeleteDialog";
import { DataGrid, GridColDef } from "@mui/x-data-grid";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/Delete";
import AddIcon from "@mui/icons-material/Add";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import { useOne, useList, useDelete } from "@refinedev/core";
import { computeAccountBalance } from "../../lib/budget-utils";
import { formatMoney } from "../../lib/cents";
import { formatDate } from "../../lib/date-utils";
import { AddTransactionModal } from "./AddTransactionModal";
import { EditTransactionModal } from "./EditTransactionModal";
import { BankInbox } from "./BankInbox";
import { BankBalanceNote } from "./BankBalanceNote";
import { BankBadges } from "./BankBadges";
import { BankRuleQuestion } from "./BankRuleQuestion";
import { LedgerSourceFilters } from "./LedgerSourceFilters";
import {
  isWaitingRow,
  matchesSourceFilter,
  showsSourceFilters,
  sourceFilterCounts,
  waitingLabel,
  type EditedValues,
  type LedgerSourceFilter,
} from "../../lib/bank-inbox";
import { rowMerchantKey, type LedgerRow } from "../../lib/bank-matching";

interface AccountLedgerProps {
  accountId: string;
}

export const AccountLedger = ({ accountId }: AccountLedgerProps) => {
  const { query: accountQuery } = useOne({
    resource: "Account",
    id: accountId,
  });
  const { query: txnsQuery } = useList({
    resource: "AccountTransaction",
    filters: [{ field: "accountId", operator: "eq", value: accountId }],
    pagination: { mode: "off" },
    sorters: [{ field: "date", order: "desc" }],
  });
  const { query: payeesQuery } = useList({
    resource: "Payee",
    pagination: { mode: "off" },
  });
  const { query: itemsQuery } = useList({
    resource: "BudgetCategoryItem",
    pagination: { mode: "off" },
  });
  const { mutate: deleteMutate } = useDelete();

  const [addOpen, setAddOpen] = useState(false);
  const [editTxnId, setEditTxnId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // ── Quick filter (All · Bank · Pending · Not from bank) ──
  // Remembered together with the account it was chosen for: this component
  // stays mounted when the user clicks another account in the sider (only the
  // `accountId` prop changes), and a filter picked for one account must not
  // follow them into the next — nor wait for them when they come back. So the
  // choice is dropped during the render that sees another account (React's
  // "adjust state when a prop changes"; an effect would draw the next account
  // filtered for one frame first), and read through the account id so even
  // that render already shows All.
  const [sourceFilterState, setSourceFilterState] = useState<{ accountId: string; filter: LedgerSourceFilter }>({ accountId, filter: "all" });
  if (sourceFilterState.accountId !== accountId) setSourceFilterState({ accountId, filter: "all" });
  const chosenSourceFilter: LedgerSourceFilter = sourceFilterState.accountId === accountId ? sourceFilterState.filter : "all";

  // ── Toast (CLAUDE.md → "Toast pattern": the text outlives the open flag) ──
  // Says what the bank inbox or the rule question just did ("From now on:
  // Corner Market → Groceries").
  const [toastOpen, setToastOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const toast = (message: string) => {
    setToastMsg(message);
    setToastOpen(true);
  };

  // A row from the bank whose Plan item the edit form just changed: the row as
  // it was, and what was saved. BankRuleQuestion decides whether to ask "Use
  // this from now on?" and clears this when it is done.
  const [editedBankRow, setEditedBankRow] = useState<{ before: LedgerRow; saved: EditedValues } | null>(null);

  const account = accountQuery.data?.data as any;
  const transactions = (txnsQuery.data?.data as any[]) || [];
  const payees = (payeesQuery.data?.data as any[]) || [];
  const items = (itemsQuery.data?.data as any[]) || [];

  // ── Header balances ──
  // Working balance = every transaction on this account (running total).
  // Cleared = the subset the user has marked reconciled (cleared !== false —
  // treats a missing `cleared` field as cleared for backward compat).
  // Uncleared is the delta (never re-computed separately to avoid drift).
  const balance = useMemo(
    () => computeAccountBalance(transactions),
    [transactions],
  );
  const cleared = useMemo(
    () =>
      computeAccountBalance(transactions.filter((t) => t.cleared !== false)),
    [transactions],
  );
  const uncleared = balance - cleared;

  // Is the bank inbox showing above the table? (Imported rows of this account
  // that still wait — see BankInbox.) Only used for the table's height below.
  const inboxShowing = useMemo(() => transactions.some((t) => isWaitingRow(t)), [transactions]);

  const payeeName = (id: string | null) =>
    payees.find((p) => p.id === id)?.name || "";
  const itemName = (id: string | null) =>
    items.find((i) => i.id === id)?.name || "";

  // Client-side search across every displayed field (payee, category, memo,
  // and amount in BOTH formatted and raw-number form — so "$1,234.56" and
  // "1234.56" both match). This mirrors what the DataGrid actually renders so
  // the user sees consistent results.
  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return transactions;
    return transactions.filter((t) => {
      const isTransfer =
        !t.categoryItemId &&
        (t.memo?.startsWith("Transfer to ") || t.memo?.startsWith("Transfer from "));
      const payee = t.isAdjustment
        ? "Manual Balance Adjustment"
        : isTransfer
          ? "Transfer"
          : payeeName(t.payeeId);
      // A row from the bank is also found by the bank's name for the other
      // party and by the bank's own line (a row still waiting has no payee).
      const bankText = `${t.bankMerchant || ""} ${t.bankDescription || ""}`;
      const liveCat = t.categoryItemId ? itemName(t.categoryItemId) : "";
      const category =
        liveCat || (t.categoryName as string) || "Ready to Assign";
      // Include the formatted string AND a stripped variant so users can search
      // either with or without $ and commas.
      const outflowStr =
        t.outflowCents > 0
          ? `${formatMoney(t.outflowCents)} ${formatMoney(t.outflowCents).replace(/[$,]/g, "")}`
          : "";
      const inflowStr =
        t.inflowCents > 0
          ? `${formatMoney(t.inflowCents)} ${formatMoney(t.inflowCents).replace(/[$,]/g, "")}`
          : "";
      return [payee, bankText, category, t.memo || "", outflowStr, inflowStr]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [search, transactions, payees, items]);

  // ── The quick filter, laid over the search ──
  // The chips are there only for an account the bank has something to do with
  // (it feeds the account, or a row of it carries the BANK badge); for any
  // other account the filter is "all" whatever was clicked before, so such an
  // account's table is exactly what it was before the chips existed.
  const sourceFiltersShown = useMemo(() => showsSourceFilters(account, transactions), [account, transactions]);
  const sourceFilter: LedgerSourceFilter = sourceFiltersShown ? chosenSourceFilter : "all";
  // The number on each chip counts the rows the SEARCH left, so it is always
  // what a click on that chip will show.
  const sourceCounts = useMemo(() => sourceFilterCounts(filteredTransactions), [filteredTransactions]);
  const visibleTransactions = useMemo(
    () => (sourceFilter === "all" ? filteredTransactions : filteredTransactions.filter((t) => matchesSourceFilter(t, sourceFilter))),
    [filteredTransactions, sourceFilter],
  );

  const columns = useMemo<GridColDef[]>(
    () => [
      {
        field: "date",
        headerName: "Date",
        width: 130,
        renderCell: (p) => (
          <Typography sx={{ fontSize: "0.95rem", color: "text.secondary" }}>
            {formatDate(p.value)}
          </Typography>
        ),
      },
      {
        field: "payeeId",
        headerName: "Payee",
        flex: 1,
        minWidth: 180,
        // Payee cell has three special-case renderings:
        //  1. Balance adjustments (isAdjustment=true) show a fixed label.
        //  2. Transfers (no category + memo starts with Transfer to/from) show "Transfer".
        //  3. Normal transactions display the resolved payee name.
        // A row from the bank also carries its BANK / PENDING badges here —
        // on a second line under the name, so the name keeps the column's
        // whole width — and one that has no payee yet (it waits in the inbox)
        // shows the bank's name for the other party, dimmed, instead of an
        // empty cell.
        renderCell: (p) => {
          const label = p.row.isAdjustment
            ? "Manual Balance Adjustment"
            : !p.row.categoryItemId &&
                (p.row.memo?.startsWith("Transfer to ") ||
                  p.row.memo?.startsWith("Transfer from "))
              ? "Transfer"
              : payeeName(p.value);
          const bankName = !label ? (p.row.bankMerchant as string | null) || "" : "";
          return (
            <Box sx={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 0.25, minWidth: 0, width: "100%" }}>
              <Typography
                sx={{
                  fontWeight: 600,
                  color: bankName ? "text.secondary" : "white",
                  fontSize: "0.95rem",
                  lineHeight: 1.25,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {label || bankName}
              </Typography>
              <BankBadges row={p.row} />
            </Box>
          );
        },
      },
      {
        field: "categoryItemId",
        headerName: "Category",
        flex: 1,
        minWidth: 160,
        // Category resolution order:
        //  1. Live category → resolved name.
        //  2. No live but snapshot present → historical label + "(deleted)"
        //     styled in muted italic so users can see it was removed.
        //  3. Neither → "Ready to Assign" placeholder.
        renderCell: (p) => {
          const liveName = p.value ? itemName(p.value) : "";
          const snapshot = (p.row.categoryName as string | undefined) || "";
          const isDeleted = !p.value && !!snapshot;
          //  4. An imported row that still waits in the inbox above the table
          //     says so, in the inbox's amber, instead of "Ready to Assign" —
          //     and one the bank dropped says that (it waits for a decision,
          //     not for a category).
          const waits = !liveName && !snapshot && isWaitingRow(p.row);
          const label = liveName || snapshot || (waits ? waitingLabel(p.row) : "Ready to Assign");
          return (
            <Typography
              sx={{
                color: waits ? "#fbbf24" : isDeleted ? "text.disabled" : "text.secondary",
                fontSize: "0.95rem",
                fontStyle: isDeleted ? "italic" : "normal",
              }}
              title={isDeleted ? "Category item was deleted" : undefined}
            >
              {label}
              {isDeleted ? " (deleted)" : ""}
            </Typography>
          );
        },
      },
      {
        field: "memo",
        headerName: "Memo",
        flex: 1,
        minWidth: 140,
        renderCell: (p) => (
          <Typography sx={{ color: "text.secondary", fontSize: "0.9rem" }}>
            {p.value || ""}
          </Typography>
        ),
      },
      {
        field: "outflowCents",
        headerName: "Outflow",
        width: 120,
        align: "right",
        headerAlign: "right",
        renderCell: (p) => (
          <Typography
            sx={{
              fontWeight: 700,
              color: p.value > 0 ? "#f43f5e" : "text.disabled",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {p.value > 0 ? formatMoney(p.value) : ""}
          </Typography>
        ),
      },
      {
        field: "inflowCents",
        headerName: "Inflow",
        width: 120,
        align: "right",
        headerAlign: "right",
        renderCell: (p) => (
          <Typography
            sx={{
              fontWeight: 700,
              color: p.value > 0 ? "#3DBC83" : "text.disabled",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {p.value > 0 ? formatMoney(p.value) : ""}
          </Typography>
        ),
      },
      {
        field: "actions",
        headerName: "",
        sortable: false,
        width: 100,
        align: "right",
        headerAlign: "right",
        renderCell: (params) => (
          <Box sx={{ display: "flex", gap: 0.5 }}>
            <IconButton
              size="small"
              onClick={() => setEditTxnId(params.row.id)}
              sx={{ color: "primary.light" }}
            >
              <EditIcon sx={{ fontSize: 16 }} />
            </IconButton>
            <IconButton
              size="small"
              onClick={() => setDeleteId(params.row.id)}
              sx={{ color: "error.light" }}
            >
              <DeleteIcon sx={{ fontSize: 16 }} />
            </IconButton>
          </Box>
        ),
      },
    ],
    [payees, items],
  );

  if (accountQuery.isLoading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", p: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!account) {
    return (
      <Box sx={{ p: 4 }}>
        <Typography>Account not found.</Typography>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        p: { xs: 2, sm: 3 },
        height: "100%",
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          // Phone width: the Add Transaction button drops under the balances
          // as a whole instead of hanging off the right edge of the screen.
          flexWrap: "wrap",
          mb: 3,
          gap: 2,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography
            variant="h4"
            sx={{
              fontWeight: 900,
              color: "white",
              fontSize: { xs: "1.75rem", sm: "2.125rem" },
              overflowWrap: "anywhere",
            }}
          >
            {account.name}
          </Typography>
          {/* The three balances wrap onto a second row when they don't fit;
              each label stays on one line. */}
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              columnGap: { xs: 3, sm: 4 },
              rowGap: 1,
              mt: 1,
            }}
          >
            <Box>
              <Typography
                variant="caption"
                sx={{ color: "text.secondary", fontWeight: 700 }}
              >
                CLEARED
              </Typography>
              <Typography
                sx={{ fontWeight: 800, color: "white", fontSize: "1.1rem" }}
              >
                {formatMoney(cleared)}
              </Typography>
            </Box>
            <Box>
              <Typography
                variant="caption"
                sx={{ color: "text.secondary", fontWeight: 700 }}
              >
                UNCLEARED
              </Typography>
              <Typography
                sx={{ fontWeight: 800, color: "white", fontSize: "1.1rem" }}
              >
                {formatMoney(uncleared)}
              </Typography>
            </Box>
            <Box>
              <Typography
                variant="caption"
                sx={{ color: "primary.light", fontWeight: 700, whiteSpace: "nowrap" }}
              >
                WORKING BALANCE
              </Typography>
              <Typography
                sx={{
                  fontWeight: 900,
                  color: "primary.light",
                  fontSize: "1.1rem",
                }}
              >
                {formatMoney(balance)}
              </Typography>
            </Box>
          </Box>
        </Box>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => setAddOpen(true)}
          sx={{ fontWeight: 800, borderRadius: 2, px: 3, whiteSpace: "nowrap", flexShrink: 0 }}
        >
          Add Transaction
        </Button>
      </Box>

      {/* The balance check: there only while this account's balance is not the
          one its bank reported with the last import (BankBalanceNote). */}
      <BankBalanceNote account={account} transactions={transactions} />

      {/* The bank inbox: there only while imported transactions wait. */}
      <BankInbox accountId={accountId} transactions={transactions} onToast={toast} />

      <Paper
        sx={{
          flex: 1,
          bgcolor: "rgba(15, 23, 42, 0.5)",
          border: "1px solid rgba(255,255,255,0.05)",
          borderRadius: 2,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          // The table normally takes whatever height is left and shrinks with
          // the window. While the inbox is showing above it, a short window
          // (a phone, a small desktop window) would leave it a header and no
          // rows — so it keeps room for a few and the page scrolls instead.
          minHeight: inboxShowing ? 300 : 0,
          flexShrink: inboxShowing ? 0 : 1,
        }}
      >
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 2,
            px: 2,
            py: 1.25,
            borderBottom: "1px solid rgba(255,255,255,0.04)",
            bgcolor: "rgba(255,255,255,0.015)",
            flexShrink: 0,
            // With the filter chips in the row it wraps: in a narrow window
            // (a phone) the chips drop under the search field instead of
            // squeezing it. Without chips the row is as it always was.
            ...(sourceFiltersShown ? { flexWrap: "wrap", rowGap: 1 } : {}),
          }}
        >
          <TextField
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search payee, category, memo, or amount"
            size="small"
            variant="outlined"
            fullWidth
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon
                      sx={{ color: "text.secondary", fontSize: 18 }}
                    />
                  </InputAdornment>
                ),
                endAdornment: search ? (
                  <InputAdornment position="end">
                    <IconButton
                      size="small"
                      onClick={() => setSearch("")}
                      aria-label="Clear search"
                      sx={{ color: "text.secondary" }}
                    >
                      <CloseIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </InputAdornment>
                ) : null,
              },
            }}
            sx={{
              maxWidth: 460,
              // Beside the chips the field gives way down to 180px before the
              // chips wrap under it — low enough that a 1000px-wide window
              // (sider open) still keeps both on one line. Alone it is simply
              // as wide as it can be, as before.
              ...(sourceFiltersShown ? { flex: "1 1 180px", width: "auto", minWidth: 0 } : {}),
              "& .MuiOutlinedInput-root": {
                bgcolor: "rgba(15, 23, 42, 0.6)",
                borderRadius: 1.5,
                fontSize: "0.9rem",
                "& fieldset": { border: "none" },
                "&:hover fieldset": { border: "none" },
                "&.Mui-focused fieldset": { border: "none" },
              },
              "& .MuiOutlinedInput-input": { px: 0.5 },
            }}
          />
          {sourceFiltersShown && (
            <LedgerSourceFilters
              value={sourceFilter}
              counts={sourceCounts}
              onChange={(filter) => setSourceFilterState({ accountId, filter })}
            />
          )}
          {/* "3 of 17" beside a search — only without the chips: with them the
              numbers on the chips already say how many rows the search left
              (All) and how many each filter shows, and one more label would
              push the row onto a second line. */}
          {search.trim() && !sourceFiltersShown && (
            <Typography
              sx={{
                fontSize: "0.8rem",
                color: "text.secondary",
                fontWeight: 600,
                whiteSpace: "nowrap",
              }}
            >
              {visibleTransactions.length} of {transactions.length}
            </Typography>
          )}
        </Box>
        <DataGrid
          rows={visibleTransactions}
          columns={columns}
          disableRowSelectionOnClick
          disableColumnMenu
          rowHeight={56}
          initialState={{
            sorting: { sortModel: [{ field: "date", sort: "desc" }] },
          }}
          sx={{
            border: "none",
            "& .MuiDataGrid-columnSeparator": { display: "none" },
            "& .MuiDataGrid-columnHeaders": {
              bgcolor: "rgba(255,255,255,0.02)",
              fontSize: "0.8rem",
              fontWeight: 800,
              textTransform: "uppercase",
            },
            "& .MuiDataGrid-cell": {
              borderBottom: "1px solid rgba(255,255,255,0.02)",
              display: "flex",
              alignItems: "center",
            },
          }}
        />
      </Paper>

      <AddTransactionModal
        open={addOpen}
        accountId={accountId}
        onClose={() => setAddOpen(false)}
      />
      <EditTransactionModal
        open={!!editTxnId}
        transactionId={editTxnId}
        accountId={accountId}
        onClose={() => setEditTxnId(null)}
        onSaved={(before, values) => {
          // Only a row the bank named, whose Plan item was changed to another
          // one, can lead to "Use this from now on?" — everything else is an
          // ordinary edit and mounts nothing.
          const saved = values as EditedValues;
          if (rowMerchantKey(before) && saved.categoryItemId && saved.categoryItemId !== (before.categoryItemId ?? null)) {
            setEditedBankRow({ before, saved });
          }
        }}
      />
      {editedBankRow && (
        <BankRuleQuestion
          before={editedBankRow.before}
          saved={editedBankRow.saved}
          onToast={toast}
          onDone={() => setEditedBankRow(null)}
        />
      )}
      <ConfirmDeleteDialog
        open={!!deleteId}
        title="Delete transaction?"
        description="Are you sure? This cannot be undone."
        onConfirm={() => {
          if (deleteId) {
            deleteMutate({
              resource: "AccountTransaction",
              id: deleteId,
              successNotification: false,
            });
          }
          setDeleteId(null);
        }}
        onClose={() => setDeleteId(null)}
      />
      <Snackbar
        open={toastOpen}
        autoHideDuration={5000}
        onClose={() => setToastOpen(false)}
        message={toastMsg}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        slots={{ transition: Fade }}
        slotProps={{ transition: { onExited: () => setToastMsg("") } as any }}
      />
    </Box>
  );
};
