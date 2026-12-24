"use client";

/**
 * BillList — the table of recurring Bills (the /Bill page).
 *
 * Delegates chrome (title row, search, edit/create modals, delete confirm) to
 * ResourceList. Columns: Name / Due / Amount, with the due day as an ordinal
 * ("5th", "1st"). Sorted by dueDate asc.
 *
 * A bill with a TEMPORARY amount this month or later (set in its edit dialog)
 * shows it in amber under the regular amount — "$50.00 · Dec 2026 – Feb 2027"
 * — so the list says at a glance which bills are not at their usual cost.
 *
 * Beside the title stand the count and what the bills cost THIS month
 * ("8 · $2,104.00 a month"): the Overview's Bills tile for the current month
 * (lib/overview-model.ts → billsMonthlyTotal), so a temporary amount counts
 * and the two pages never show two different totals.
 */

import { useMemo } from "react";
import { GridColDef } from "@mui/x-data-grid";
import { Box, Typography } from "@mui/material";
import { useList } from "@refinedev/core";
import { BillCreate } from "./create";
import { BillEdit } from "./edit";
import { ResourceList, listAmountSx, listFactSx, listNameSx } from "../shared/ResourceList";
import ReceiptLongOutlinedIcon from "@mui/icons-material/ReceiptLongOutlined";
import { billMonthKey } from "../../lib/pay-period-utils";
import { formatDollars } from "../../lib/cents";
import { COSTS_EMPTY_WORDS, billTemporaryAmountLine, dayWithOrdinal } from "../../lib/costs-model";
import { billsMonthlyTotal } from "../../lib/overview-model";
import { UI, subLineSx } from "../../lib/ui";

export const BillList = () => {
  // Temporary amounts for every bill (a handful of rows); the same cached
  // list the edit dialog, the Overview and the Plan read.
  const { query: overridesQuery } = useList({
    resource: "BillOverride",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  const overrides = overridesQuery.data?.data as any[] | undefined;

  // Every bill, for the count and the total beside the title. Its own read
  // (the grid's rows are what the search left); the Overview and the Plan ask
  // the same question, so it is usually answered from the cache.
  const { query: billsQuery } = useList({
    resource: "Bill",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  const bills = billsQuery.data?.data as any[] | undefined;
  const note = useMemo(() => {
    if (!bills || bills.length === 0) return undefined;
    const now = new Date();
    const total = billsMonthlyTotal(bills, overrides ?? [], now.getFullYear(), now.getMonth());
    return `· ${bills.length} · ${formatDollars(total)} a month`;
  }, [bills, overrides]);

  const columns = useMemo<GridColDef[]>(
    () => {
      const now = new Date();
      const thisMonth = billMonthKey(now.getFullYear(), now.getMonth());
      return [
        {
          field: "name",
          headerName: "Name",
          flex: 2,
          minWidth: 180,
          renderCell: (params) => <Typography sx={listNameSx}>{params.value}</Typography>,
        },
        {
          field: "dueDate",
          headerName: "Due",
          // Still a number (it sorts as one), but it reads as a word ("18th"):
          // left-aligned under its heading, like the mock-up's.
          type: "number",
          align: "left",
          headerAlign: "left",
          flex: 1,
          minWidth: 90,
          renderCell: (params) => <Typography sx={listFactSx}>{dayWithOrdinal(params.value)}</Typography>,
        },
        {
          field: "amount",
          headerName: "Amount",
          type: "number",
          flex: 1.4,
          // Wide enough for the temporary-amount line under the amount.
          minWidth: 220,
          renderCell: (params) => {
            // This month's and later temporary amount, as one readable line
            // (lib/costs-model.ts — the phone's Costs tab shows the same one).
            const temporary = billTemporaryAmountLine(overrides, String(params.row.id), thisMonth);
            const regular = <Typography sx={listAmountSx}>{formatDollars(params.value)}</Typography>;
            if (temporary === null) return regular;
            return (
              <Box sx={{ display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "flex-end", minWidth: 0 }}>
                {regular}
                <Typography sx={{ ...subLineSx, color: UI.warning, whiteSpace: "nowrap" }}>{temporary}</Typography>
              </Box>
            );
          },
        },
      ];
    },
    [overrides],
  );

  return (
    <ResourceList
      resource="Bill"
      title="Bills"
      note={note}
      columns={columns}
      createModal={BillCreate}
      editModal={BillEdit}
      emptyState={{
        icon: <ReceiptLongOutlinedIcon />,
        accent: UI.bills,
        // The words live in lib/costs-model.ts: the phone's Costs tab says the same.
        ...COSTS_EMPTY_WORDS.bills,
      }}
      initialSorters={[{ field: "dueDate", order: "asc" }]}
    />
  );
};
