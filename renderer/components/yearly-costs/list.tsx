"use client";

/**
 * YearlyCostList — the table of once-per-year costs (the /YearlyCosts page).
 *
 * Yearly costs model annual expenses (license renewals, property tax) with month
 * (1-12) + day (1-31) columns. The Date column formats the pair as "Mar 15" via
 * SHORT_MONTHS and provides a custom sort comparator so month-then-day ordering
 * works despite the column being backed by only the `month` field.
 *
 * Beside the title stand the count and their sum per YEAR — the Overview's
 * Yearly costs tile (lib/overview-model.ts → yearlyCostsTotal).
 */

import { useMemo } from "react";
import { GridColDef } from "@mui/x-data-grid";
import { Typography } from "@mui/material";
import { useList } from "@refinedev/core";
import { YearlyCostCreate } from "./create";
import { YearlyCostEdit } from "./edit";
import { ResourceList, listAmountSx, listFactSx, listNameSx } from "../shared/ResourceList";
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import { COSTS_EMPTY_WORDS, compareYearlyCosts, yearlyCostDate } from "../../lib/costs-model";
import { yearlyCostsTotal } from "../../lib/overview-model";
import { formatDollars } from "../../lib/cents";
import { UI } from "../../lib/ui";

export const YearlyCostList = () => {
  // Every yearly cost, for the count and the total beside the title (the
  // grid's own rows are what the search left).
  const { query: costsQuery } = useList({
    resource: "YearlyCost",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  const costs = costsQuery.data?.data as any[] | undefined;
  const note = useMemo(
    () => (costs && costs.length > 0 ? `· ${costs.length} · ${formatDollars(yearlyCostsTotal(costs))} a year` : undefined),
    [costs],
  );

  const columns = useMemo<GridColDef[]>(
    () => [
      {
        field: "name",
        headerName: "Name",
        flex: 2,
        minWidth: 180,
        renderCell: (params) => <Typography sx={listNameSx}>{params.value?.toString().trim()}</Typography>,
      },
      {
        // Column is bound to `month` but rendered as "Mmm DD" using month+day.
        // Custom sortComparator is required because comparing the pre-formatted
        // string ("Feb 10" vs "Jan 5") would sort alphabetically, not chronologically.
        field: "month",
        headerName: "Date",
        flex: 1,
        minWidth: 100,
        // Both rules live in lib/costs-model.ts (the phone's Costs tab uses them too).
        valueGetter: (_value, row) => yearlyCostDate(row),
        sortComparator: (_v1, _v2, param1, param2) =>
          compareYearlyCosts(param1.api.getRow(param1.id), param2.api.getRow(param2.id)),
        renderCell: (params) => <Typography sx={listFactSx}>{params.value}</Typography>,
      },
      {
        // Last, at the right edge, like every list's amount. (The date used to
        // follow it, right-aligned so the two did not read as one run of
        // text; with the date in its own left-aligned column before the
        // amount that cannot happen.)
        field: "amount",
        headerName: "Amount",
        type: "number",
        flex: 1.4,
        minWidth: 130,
        renderCell: (params) => <Typography sx={listAmountSx}>{formatDollars(params.value)}</Typography>,
      },
    ],
    [],
  );

  return (
    <ResourceList
      resource="YearlyCost"
      title="Yearly costs"
      note={note}
      columns={columns}
      createModal={YearlyCostCreate}
      editModal={YearlyCostEdit}
      emptyState={{
        icon: <CalendarMonthOutlinedIcon />,
        accent: UI.yearly,
        ...COSTS_EMPTY_WORDS.yearly,
      }}
      initialSorters={[{ field: "month", order: "asc" }]}
    />
  );
};
