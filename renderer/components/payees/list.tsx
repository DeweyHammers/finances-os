"use client";

/**
 * PayeesList — the table of Payee records (the /Payees page).
 *
 * Payees back the transaction PayeeAutocomplete lookup. This is intentionally
 * minimal — payees are just names; there's no amount, schedule, or metadata.
 * Sorted alphabetically by name. The count stands beside the title.
 */

import { useMemo } from "react";
import { GridColDef } from "@mui/x-data-grid";
import { Typography } from "@mui/material";
import { useList } from "@refinedev/core";
import { ResourceList, listNameSx } from "../shared/ResourceList";
import StorefrontOutlinedIcon from "@mui/icons-material/StorefrontOutlined";
import { PayeeCreate } from "./create";
import { PayeeEdit } from "./edit";
import { UI } from "../../lib/ui";

export const PayeesList = () => {
  // Every payee, for the count beside the title (the grid's own rows are
  // what the search left). The transaction forms read the same list.
  const { query: payeesQuery } = useList({
    resource: "Payee",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  const count = payeesQuery.data?.data?.length ?? 0;

  const columns = useMemo<GridColDef[]>(
    () => [
      {
        field: "name",
        headerName: "Name",
        flex: 1,
        minWidth: 250,
        renderCell: (params) => <Typography sx={listNameSx}>{params.value}</Typography>,
      },
    ],
    [],
  );

  return (
    <ResourceList
      resource="Payee"
      title="Payees"
      note={count > 0 ? `· ${count}` : undefined}
      columns={columns}
      createModal={PayeeCreate}
      editModal={PayeeEdit}
      emptyState={{
        icon: <StorefrontOutlinedIcon />,
        // Payees are neither a bill nor personal: the neutral "from elsewhere" blue.
        accent: UI.info,
        title: "No payees yet",
        description: "Payees are the people and businesses you pay (or who pay you). They are created automatically as you record transactions, and consistent names keep your Statistics tidy.",
      }}
      initialSorters={[{ field: "name", order: "asc" }]}
    />
  );
};
