"use client";

/**
 * AccountLedger — full transaction ledger for a single Account.
 *
 * Rendered by the /Cash page for whichever account is currently selected.
 * Shows the account's three balances (working / cleared / uncleared) plus a
 * searchable, paginated DataGrid of every AccountTransaction on this account.
 * Row-level edit and delete open the Edit/Add transaction modals or the shared
 * ConfirmDeleteDialog.
 *
 * THE LAYOUT (graphite redesign, Dec 23 2026) is the shared page frame
 * (shared/Page.tsx) with, top to bottom: the account's name and the filled
 * "Add transaction" button; three balance tiles; the amber notices when there
 * are any (the balance check, the bank inbox); a toolbar with the quick
 * filters and the search; and ONE card that holds the table. The search and
 * the filters used to sit inside the table's card, which made a card with a
 * second header of its own.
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

import { useMemo, useRef, useState } from "react";
import {
  Box,
  Typography,
  CircularProgress,
  Button,
  IconButton,
  TextField,
  InputAdornment,
  Snackbar,
  Fade,
} from "@mui/material";
import { ConfirmDeleteDialog } from "../shared/ConfirmDeleteDialog";
import { Page } from "../shared/Page";
import { DataGrid, GridColDef } from "@mui/x-data-grid";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import AddIcon from "@mui/icons-material/Add";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import { useOne, useList, useDelete, useInvalidate } from "@refinedev/core";
import { applyBatch } from "../../lib/batch-api";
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
import { describeTransactionDelete, findTransferPartner } from "../../lib/transfers";
import { UI, cardSx, moneySx, subLineSx } from "../../lib/ui";
import { notifyLocalWrite } from "../../lib/use-connection-status";

/** One line that ends in "…" instead of wrapping (a long payee, category or memo). */
const oneLineSx = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

/**
 * One of the three balances above the table: a small grey label over a big
 * figure, each on its own card. In a phone-width window the three stack, and
 * a tile then lies down (label left, figure right) so three of them do not
 * take half the screen.
 */
const BalanceTile = ({ label, value }: { label: string; value: string }) => (
  <Box
    sx={{
      ...cardSx,
      px: 2.5,
      py: 2,
      minWidth: 0,
      display: "flex",
      flexDirection: { xs: "row", sm: "column" },
      alignItems: { xs: "center", sm: "flex-start" },
      justifyContent: { xs: "space-between", sm: "flex-start" },
      gap: { xs: 2, sm: 0 },
    }}
  >
    <Typography component="span" sx={{ ...subLineSx, mt: 0, whiteSpace: "nowrap" }}>
      {label}
    </Typography>
    <Typography component="span" sx={{ ...moneySx, letterSpacing: "-0.02em", fontSize: { xs: "1.25rem", sm: "1.625rem" }, lineHeight: 1.3, color: UI.text, whiteSpace: "nowrap" }}>
      {value}
    </Typography>
  </Box>
);

/**
 * The table's look. MUI X draws a DataGrid as its own bordered, rounded box
 * with bold headers; here it is the inside of a card, so the frame is the
 * card's and the grid only keeps hairlines between its rows. Colours go in
 * through the grid's own theme variables where it has them, so the pinned
 * header, the footer and the hover all follow.
 */
const ledgerGridSx = {
  border: "none",
  borderRadius: 0,
  color: UI.text,
  fontSize: "0.875rem",
  // "&&": the grid sets these variables on its own root with a class of the
  // same weight, and its values (the theme's paper, lightened) would win.
  "&&": {
    "--DataGrid-t-color-background-base": UI.surface,
    "--DataGrid-t-header-background-base": UI.raised,
    "--DataGrid-t-color-border-base": UI.hairline,
    "--DataGrid-rowBorderColor": UI.hairline,
    "--DataGrid-t-color-interactive-hover": UI.text,
    "--DataGrid-t-color-interactive-hover-opacity": 0.03,
  },
  "& .MuiDataGrid-columnSeparator": { display: "none" },
  // The head row: small grey labels on the inset ground, in sentence case.
  // Between two columns there are 20px (10 on each side of the line between
  // them); the first and the last column keep the card's 20px to its edge,
  // like every list row of the app.
  "& .MuiDataGrid-columnHeader": { px: 1.25 },
  // (Class AND field, so these win over the general cell padding below.)
  '& .MuiDataGrid-columnHeader[data-field="date"], & .MuiDataGrid-cell[data-field="date"]': { pl: 2.5 },
  '& .MuiDataGrid-columnHeader[data-field="actions"], & .MuiDataGrid-cell[data-field="actions"]': { pr: 2.5 },
  "& .MuiDataGrid-columnHeaderTitle": { fontSize: "0.8125rem", fontWeight: 500, color: UI.textSecondary },
  "& .MuiDataGrid-columnHeader:focus, & .MuiDataGrid-columnHeader:focus-within": { outline: "none" },
  "& .MuiDataGrid-sortIcon": { color: UI.textMuted, fontSize: 16 },
  // Rows: a hairline between them, everything centred on the row's height.
  "& .MuiDataGrid-cell": { px: 1.25, display: "flex", alignItems: "center" },
  "& .MuiDataGrid-cell:focus, & .MuiDataGrid-cell:focus-within": { outline: "none" },
  // The row's two buttons are quiet until the row is under the pointer (they
  // stay visible where there is no pointer to hover with).
  "& .ledger-row-actions": { opacity: 0.55, transition: "opacity 120ms" },
  "& .MuiDataGrid-row:hover .ledger-row-actions, & .MuiDataGrid-row:focus-within .ledger-row-actions": { opacity: 1 },
  "@media (hover: none)": { "& .ledger-row-actions": { opacity: 1 } },
  // The footer: the page count in the small grey of a card's foot.
  "& .MuiDataGrid-footerContainer": { borderColor: UI.hairline, minHeight: 52 },
  "& .MuiTablePagination-root": { color: UI.textSecondary, fontSize: "0.8125rem" },
  "& .MuiTablePagination-selectLabel, & .MuiTablePagination-displayedRows": { fontSize: "0.8125rem", color: UI.textSecondary },
  "& .MuiTablePagination-select": { fontSize: "0.8125rem" },
  "& .MuiDataGrid-overlay": { color: UI.textSecondary, bgcolor: "transparent" },
} as const;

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
  // Every account's rows: only for deleting a transfer, whose other half is in
  // another account (the sider loads the same two lists, so this costs nothing).
  const { query: allTxnsQuery } = useList({
    resource: "AccountTransaction",
    pagination: { mode: "off" },
  });
  const { query: accountsQuery } = useList({
    resource: "Account",
    pagination: { mode: "off" },
  });
  const { mutate: deleteMutate } = useDelete();
  const invalidate = useInvalidate();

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

  // ── Deleting ──
  // A transfer is two rows; deleting one half alone would leave the total of
  // all accounts wrong. So the other half is looked up and goes with it, or
  // the question says that it could not be found. The question's words outlive
  // `deleteId`, which is null while the dialog still fades out.
  const lastDeleteId = useRef<string | null>(null);
  if (deleteId) lastDeleteId.current = deleteId;
  const rowToDelete = transactions.find((t) => t.id === lastDeleteId.current) as LedgerRow | undefined;
  const otherHalf = useMemo(
    () => (rowToDelete ? findTransferPartner(rowToDelete, ((allTxnsQuery.data?.data as any[]) || []) as LedgerRow[], ((accountsQuery.data?.data as any[]) || [])) : ({ kind: "none" } as const)),
    [rowToDelete, allTxnsQuery.data?.data, accountsQuery.data?.data],
  );
  const accountName = (id: string) => ((accountsQuery.data?.data as any[]) || []).find((a) => a.id === id)?.name as string | undefined;
  const question = describeTransactionDelete(rowToDelete, otherHalf, accountName);

  const confirmDelete = async () => {
    const id = deleteId;
    setDeleteId(null);
    if (!id) return;
    if (otherHalf.kind !== "partner") {
      deleteMutate({
        resource: "AccountTransaction",
        id,
        successNotification: false,
      });
      return;
    }
    try {
      await applyBatch([id, otherHalf.row.id].map((rowId) => ({ op: "delete" as const, resource: "AccountTransaction", id: rowId })));
      // The batch bypasses Refine: tell the sync line and reload the lists.
      notifyLocalWrite();
      toast("Transfer deleted from both accounts");
    } catch (e) {
      toast(`Not deleted. ${(e as Error)?.message || "Try again."}`);
    }
    void invalidate({ resource: "AccountTransaction", invalidates: ["list", "many", "detail"] });
  };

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
        width: 118,
        renderCell: (p) => <Typography sx={{ color: UI.textSecondary, whiteSpace: "nowrap" }}>{formatDate(p.value)}</Typography>,
      },
      {
        field: "payeeId",
        headerName: "Payee",
        flex: 2,
        minWidth: 170,
        // Payee cell has three special-case renderings:
        //  1. Balance adjustments (isAdjustment=true) show a fixed label.
        //  2. Transfers (no category + memo starts with Transfer to/from) show "Transfer".
        //  3. Normal transactions display the resolved payee name.
        // A row from the bank also carries its Bank / Pending marks here, and
        // one that has no payee yet (it waits in the inbox) shows the bank's
        // name for the other party, dimmed, instead of an empty cell.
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
            // The marks stand BESIDE the name while the column has room for
            // both, and drop UNDER it when it has not (a wrapping row: the
            // name keeps the column's whole width then and ends in "…" only
            // when it is too long by itself). The row is tall enough for both.
            <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 1, rowGap: 0.25, minWidth: 0, width: "100%" }}>
              <Typography sx={{ fontWeight: 500, color: bankName ? UI.textSecondary : UI.text, lineHeight: 1.3, ...oneLineSx }}>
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
        flex: 1.4,
        minWidth: 140,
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
          // A real category is plain text; what stands in for one is grey
          // ("Ready to Assign"), amber (it waits for you) or dimmed (deleted).
          const color = waits ? UI.warning : isDeleted ? "text.disabled" : liveName ? UI.text : UI.textSecondary;
          return (
            <Typography sx={{ color, fontStyle: isDeleted ? "italic" : "normal", ...oneLineSx }} title={isDeleted ? "Category item was deleted" : undefined}>
              {label}
              {isDeleted ? " (deleted)" : ""}
            </Typography>
          );
        },
      },
      {
        field: "memo",
        headerName: "Memo",
        flex: 1.4,
        minWidth: 120,
        renderCell: (p) => <Typography sx={{ color: UI.textSecondary, ...oneLineSx }}>{p.value || ""}</Typography>,
      },
      {
        field: "outflowCents",
        // "Out" / "In": the columns are narrow and the amounts say the rest.
        headerName: "Out",
        width: 104,
        align: "right",
        headerAlign: "right",
        // Money out is plain text; only money coming in is mint.
        renderCell: (p) => <Typography sx={{ ...moneySx, color: UI.text, whiteSpace: "nowrap" }}>{p.value > 0 ? formatMoney(p.value) : ""}</Typography>,
      },
      {
        field: "inflowCents",
        headerName: "In",
        width: 104,
        align: "right",
        headerAlign: "right",
        renderCell: (p) => <Typography sx={{ ...moneySx, color: UI.positive, whiteSpace: "nowrap" }}>{p.value > 0 ? formatMoney(p.value) : ""}</Typography>,
      },
      {
        field: "actions",
        headerName: "",
        sortable: false,
        width: 96,
        align: "right",
        headerAlign: "right",
        renderCell: (params) => (
          <Box className="ledger-row-actions" sx={{ display: "flex", gap: 0.25 }}>
            <IconButton size="small" aria-label="Edit transaction" onClick={() => setEditTxnId(params.row.id)}>
              <EditOutlinedIcon sx={{ fontSize: 18 }} />
            </IconButton>
            <IconButton
              size="small"
              aria-label="Delete transaction"
              onClick={() => setDeleteId(params.row.id)}
              sx={{ "&:hover": { color: UI.negative, bgcolor: UI.negativeSoft } }}
            >
              <DeleteOutlinedIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Box>
        ),
      },
    ],
    [payees, items],
  );

  if (accountQuery.isLoading) {
    return (
      // The name is what is being loaded: a blank title keeps its line.
      <Page title={"\u00a0"} fill>
        <Box sx={{ display: "flex", justifyContent: "center", p: 8 }}>
          <CircularProgress />
        </Box>
      </Page>
    );
  }

  if (!account) {
    return (
      <Page title="Account">
        <Typography sx={{ color: UI.textSecondary }}>Account not found.</Typography>
      </Page>
    );
  }

  return (
    <Page
      title={account.name}
      // As tall as the window, so the table scrolls inside its card and the
      // balances and the toolbar stay put (a window too short for that lets
      // the page scroll: the table's card keeps a least height, see below).
      fill
      actions={
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAddOpen(true)}>
          Add transaction
        </Button>
      }
    >
      {/* The three balances. The working balance is the account's balance and
          comes first; cleared and uncleared are its two parts. */}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(3, minmax(0, 1fr))" }, gap: 1.5, flexShrink: 0 }}>
        <BalanceTile label="Working balance" value={formatMoney(balance)} />
        <BalanceTile label="Cleared" value={formatMoney(cleared)} />
        <BalanceTile label="Uncleared" value={formatMoney(uncleared)} />
      </Box>

      {/* The balance check: there only while this account's balance is not the
          one its bank reported with the last import (BankBalanceNote). */}
      <BankBalanceNote account={account} transactions={transactions} />

      {/* The bank inbox: there only while imported transactions wait. */}
      <BankInbox accountId={accountId} transactions={transactions} onToast={toast} />

      {/* The toolbar: the quick filters at the left (when this account has
          any), the search at the right. It wraps: in a narrow window the
          search drops under the chips instead of squeezing them. Without
          chips the search simply starts the row. */}
      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1.5, flexShrink: 0 }}>
        {sourceFiltersShown && (
          <LedgerSourceFilters
            value={sourceFilter}
            counts={sourceCounts}
            onChange={(filter) => setSourceFilterState({ accountId, filter })}
          />
        )}
        <TextField
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search payee, category, memo, or amount"
          size="small"
          variant="outlined"
          slotProps={{
            htmlInput: { "aria-label": "Search transactions" },
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon sx={{ color: UI.textMuted, fontSize: 18 }} />
                </InputAdornment>
              ),
              endAdornment: search ? (
                <InputAdornment position="end">
                  <IconButton size="small" edge="end" onClick={() => setSearch("")} aria-label="Clear search">
                    <CloseIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </InputAdornment>
              ) : null,
            },
          }}
          sx={{
            // Wide enough for its hint, never wider; beside the chips it is
            // pushed to the row's right end and gives way down to 200px
            // before it wraps under them.
            flex: "1 1 200px",
            maxWidth: { xs: "none", sm: 360 },
            minWidth: 0,
            ...(sourceFiltersShown ? { ml: "auto" } : {}),
            // The field lies on the page's canvas: the card ground makes it a
            // control like the buttons beside it.
            "& .MuiOutlinedInput-root": { bgcolor: UI.surface },
          }}
        />
        {/* "3 of 17" beside a search — only without the chips: with them the
            numbers on the chips already say how many rows the search left
            (All) and how many each filter shows. */}
        {search.trim() && !sourceFiltersShown && (
          <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary, fontWeight: 500, whiteSpace: "nowrap" }}>
            {visibleTransactions.length} of {transactions.length}
          </Typography>
        )}
      </Box>

      {/* The table's card. It takes the height the page has left and its rows
          scroll inside it; it never gets shorter than a header and a few
          rows — in a short window (or a phone, where the page is not held to
          the window's height) the page scrolls instead. */}
      <Box
        sx={{
          ...cardSx,
          flex: "1 1 0",
          minHeight: 320,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <DataGrid
          rows={visibleTransactions}
          columns={columns}
          disableRowSelectionOnClick
          disableColumnMenu
          rowHeight={56}
          columnHeaderHeight={48}
          initialState={{
            sorting: { sortModel: [{ field: "date", sort: "desc" }] },
          }}
          sx={ledgerGridSx}
        />
      </Box>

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
        title={question.title}
        description={question.description}
        onConfirm={() => void confirmDelete()}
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
    </Page>
  );
};
