"use client";

/**
 * PersonalList — the table of Personal expenses (the /Personal page).
 *
 * Personal items model non-bill recurring spending (Gas, Spending, etc.). Each row
 * lands in one of four cadences, shown in the Schedule column (the pay-week
 * cadences as a pill, a plain day of the month as grey text):
 *   - Split monthly  (splitAcrossWeeks): monthly total spread across pay weeks
 *   - Every week     (repeatWeekly):     flat per-pay-week amount
 *   - Week N         (weekOfMonth):      one-shot in the Nth pay week
 *   - Due <day>      (dueDate):          one-shot on a specific day-of-month
 *
 * Beside the title stand the count and what they come to THIS month — the
 * Overview's Personal tile (lib/overview-model.ts → personalMonthlyTotal): an
 * "Every week" amount counts once per pay week the month has, which is why
 * the page reads the incomes (the primary one's payday decides that number).
 */

import { useMemo } from "react";
import { GridColDef } from "@mui/x-data-grid";
import { Box, Typography } from "@mui/material";
import { useList } from "@refinedev/core";
import { PersonalCreate } from "./create";
import { PersonalEdit } from "./edit";
import { ResourceList, listAmountSx, listFactSx, listNameSx } from "../shared/ResourceList";
import PersonOutlineIcon from "@mui/icons-material/PersonOutlineOutlined";
import { COSTS_EMPTY_WORDS, personalSchedule } from "../../lib/costs-model";
import { personalMonthlyTotal, viewPayWeekCount } from "../../lib/overview-model";
import { formatDollars } from "../../lib/cents";
import { UI, pillSx } from "../../lib/ui";

const quietList = { pagination: { mode: "off" as const }, successNotification: false as const, errorNotification: false as const };

export const PersonalList = () => {
  // Every personal expense and the incomes, for the count and the total
  // beside the title (the grid's own rows are what the search left).
  const { query: personalsQuery } = useList({ resource: "Personal", ...quietList });
  const { query: incomesQuery } = useList({ resource: "Income", ...quietList });
  const personals = personalsQuery.data?.data as any[] | undefined;
  const incomes = incomesQuery.data?.data as any[] | undefined;
  const note = useMemo(() => {
    if (!personals || personals.length === 0 || !incomes) return undefined;
    const now = new Date();
    const primary = incomes.find((i) => i.isPrimary) ?? null;
    const payWeeks = viewPayWeekCount(primary, now.getFullYear(), now.getMonth(), now);
    return `· ${personals.length} · ${formatDollars(personalMonthlyTotal(personals, payWeeks))} a month`;
  }, [personals, incomes]);

  const columns = useMemo<GridColDef[]>(
    () => [
      {
        field: "name",
        // "Name", not "Bill Name": these are not bills (the header was copied
        // from the Bills list).
        headerName: "Name",
        flex: 2,
        minWidth: 180,
        renderCell: (params) => <Typography sx={listNameSx}>{params.value}</Typography>,
      },
      {
        // Column is bound to `repeatWeekly` but the renderer inspects three fields to
        // decide which chip to draw. Precedence: split > weekly > weekOfMonth > dueDate.
        field: "repeatWeekly",
        headerName: "Schedule",
        flex: 1.2,
        minWidth: 130,
        renderCell: (params) => {
          // Which words, and whether they are a chip: lib/costs-model.ts (the
          // phone's Costs tab shows the same cadence).
          const schedule = personalSchedule(params.row);
          // A pill, like every other chip in the app (lib/ui.ts → pillSx).
          if (schedule.chip) return <Box sx={pillSx("neutral")}>{schedule.text}</Box>;
          return <Typography sx={listFactSx}>{schedule.text}</Typography>;
        },
      },
      {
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
      resource="Personal"
      title="Personal"
      itemName="personal expense"
      note={note}
      columns={columns}
      createModal={PersonalCreate}
      editModal={PersonalEdit}
      emptyState={{
        icon: <PersonOutlineIcon />,
        accent: UI.personal,
        ...COSTS_EMPTY_WORDS.personal,
      }}
    />
  );
};
