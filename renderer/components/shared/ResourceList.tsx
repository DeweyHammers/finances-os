"use client";

/**
 * ResourceList — generic CRUD list page (DataGrid + create/edit modals + delete confirm).
 *
 * The workhorse behind every resource route (/Bill, /Personal, /Payees,
 * /YearlyCosts). Wires everything to Refine.dev (useDataGrid, useModalForm,
 * useDelete). Kept resource-agnostic — callers pass in `resource`, `columns`,
 * and the modal components.
 *
 * The page (graphite redesign, Dec 23 2026 — the "Bills" mock-up is the
 * pattern for all four): drawn in `<Page fill>`, so the title row stands on
 * the window's ground — the title with a grey note beside it (a count, a
 * total), and at its right end the search field and the "Add …" button —
 * and under it ONE card that fills the rest of the window. The card holds the
 * table: a head row on the inset ground, rows of 64px with a hairline between
 * them, right-aligned amounts, two quiet icon buttons at the end of a row.
 * The list scrolls inside the card; the page itself stays put.
 *
 * The table is still the MUI X DataGrid (sorting by a click on a head cell,
 * the callers' columns and cell renderers): only its look is set here, through
 * its own CSS variables and classes (`gridSx`).
 */

import { useState, useMemo, FC, ChangeEvent, ReactNode } from "react";
import { useDataGrid } from "@refinedev/mui";
import { DataGrid, GridColDef, GridSortModel } from "@mui/x-data-grid";
import {
  useModalForm,
  UseModalFormReturnType,
} from "@refinedev/react-hook-form";
import { BaseRecord, HttpError, useDelete, CrudFilters } from "@refinedev/core";
import {
  Box,
  Button,
  Typography,
  IconButton,
  InputAdornment,
  TextField,
} from "@mui/material";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";
import { EmptyState, EmptyStateProps } from "./EmptyState";
import { Page } from "./Page";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlineOutlined";
import AddIcon from "@mui/icons-material/Add";
import SearchOutlinedIcon from "@mui/icons-material/SearchOutlined";
import { FieldValues } from "react-hook-form";
import { SIDER_BREAKPOINT } from "../../lib/constants";
import { UI, cardSx, moneySx } from "../../lib/ui";

// ── What a cell of these tables looks like (the callers' renderers use them,
//    so the four pages cannot drift apart) ──
/** A row's name: the first column. A long one ellipsizes, it never wraps. */
export const listNameSx = {
  fontSize: "0.875rem",
  fontWeight: 500,
  color: UI.text,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;
/** A grey fact about the row: a due day, a date. */
export const listFactSx = { fontSize: "0.875rem", color: UI.textSecondary, whiteSpace: "nowrap" } as const;
/** The row's amount, right-aligned by its column. */
export const listAmountSx = { ...moneySx, fontSize: "0.9375rem", color: UI.text, whiteSpace: "nowrap" } as const;

/** Height of a row: 14px above and below a 36px icon button. */
const ROW_HEIGHT = 64;
/** Height of the head row: 14px above and below one 13px line. */
const HEAD_HEIGHT = 47;

// The DataGrid in the card's look. Its own variables first (they reach every
// part, the filler beside a short head row included), then the classes.
const gridLookSx = {
  border: "none",
  borderRadius: 0,
  color: UI.text,
  fontSize: "0.875rem",
  // "&&": the grid writes its variables in a <style> tag of its own, with one
  // class and after ours, so a plain rule here loses to it.
  "&&": {
    "--DataGrid-t-color-background-base": UI.surface,
    "--DataGrid-t-header-background-base": UI.raised,
    "--DataGrid-t-color-border-base": UI.hairline,
    "--DataGrid-rowBorderColor": UI.hairline,
  },
  "& .MuiDataGrid-columnSeparator": { display: "none" },
  "& .MuiDataGrid-menuIcon": { display: "none" },
  "& .MuiDataGrid-filterIcon": { display: "none" },
  // The grid scrolls in its own scroller and draws its own bars (in the app's
  // thin look, app/providers.tsx). Forcing `overflow: auto` on it drew the
  // browser's bars too: two side by side, and one across the bottom for nothing.
  // The head row: grey 13px words on the inset ground, never caps.
  "& .MuiDataGrid-columnHeader": { px: 1.25, "&:focus, &:focus-within": { outline: "none" } },
  "& .MuiDataGrid-columnHeaderTitle": { fontSize: "0.8125rem", fontWeight: 500, color: UI.textSecondary },
  "& .MuiDataGrid-sortIcon": { fontSize: 16, color: UI.textMuted },
  "& .MuiDataGrid-cell": {
    px: 1.25,
    display: "flex",
    alignItems: "center",
    // A click on a cell selects nothing here; the ring it left read as a
    // selected cell. A cell reached with the keyboard keeps its ring.
    "&:focus, &:focus-within": { outline: "none" },
    "&:focus-visible": { outline: `1px solid ${UI.hairlineStrong}`, outlineOffset: -1 },
  },
  // 20px from the card's edge to the first and from the last column (10px of
  // it is the cell's own padding).
  // (By column number: a row's first child is the grid's own offset box.)
  "& .MuiDataGrid-columnHeader[aria-colindex='1'], & .MuiDataGrid-cell[aria-colindex='1']": { pl: 2.5 },
  "& .MuiDataGrid-columnHeader--last, & .MuiDataGrid-cell[data-field='actions']": { pr: 1.5 },
  "& .MuiDataGrid-row:hover": { bgcolor: UI.hover },
  // The last row keeps its hairline: the list ends with a line, like the mock-up's.
} as const;

// Props shape for the generic list. `createModal` / `editModal` receive the
// Refine useModalForm return-value so callers can wire their own field JSX.
// `renderExtraFilters` lets a caller add resource-specific filter controls
// (e.g. a category dropdown on /Bill) beside the built-in search box.
interface ResourceListProps {
  resource: string;
  title: string;
  columns: GridColDef[];
  createModal: FC<{
    modalProps: UseModalFormReturnType<BaseRecord, HttpError, FieldValues>;
  }>;
  editModal: FC<{
    modalProps: UseModalFormReturnType<BaseRecord, HttpError, FieldValues>;
  }>;
  initialFilters?: CrudFilters;
  initialSorters?: { field: string; order: "asc" | "desc" }[];
  renderExtraFilters?: (
    setFilters: (filters: CrudFilters, behavior?: "merge" | "replace") => void,
    currentFilters: CrudFilters,
  ) => React.ReactNode;
  searchField?: string;
  gridSx?: object;
  /**
   * What ONE row is called, in lower case: "bill", "personal expense". Used
   * for the add button ("Add bill"), the search field ("Search bills") and the
   * delete question when a row has no name. Default: the title, singular.
   */
  itemName?: string;
  /** Grey words beside the page title: a count, a total ("8 · $2,104.00 a month"). */
  note?: ReactNode;
  /**
   * First-run card shown inside the grid when the resource has NO rows at
   * all (icon, title, why-it-matters text). Its button opens the create
   * modal. A search/filter that matches nothing still shows plain "No
   * matches" text instead, so the card never claims a populated list is empty.
   */
  emptyState?: Pick<EmptyStateProps, "icon" | "accent" | "title" | "description">;
}

export const ResourceList: FC<ResourceListProps> = ({
  resource,
  title,
  columns: userColumns,
  createModal: CreateModal,
  editModal: EditModal,
  initialFilters,
  initialSorters: userInitialSorters,
  renderExtraFilters,
  searchField = "name",
  gridSx = {},
  itemName: itemNameProp,
  note,
  emptyState,
}) => {
  // "Bills" → "bill". replace(/s$/) is a naive singularizer that works for our
  // titles; a page whose title is not its rows' name passes `itemName`.
  const itemName = itemNameProp ?? title.replace(/s$/, "").toLowerCase();
  const addLabel = `Add ${itemName}`;
  const searchLabel = `Search ${itemName}s`;

  // ── Delete flow state ──
  // deleteId non-null = ConfirmDeleteDialog is open for that row.
  const [deleteId, setDeleteId] = useState<string | null>(null);
  // The name in the question ("Delete Streaming?"). Kept apart from deleteId
  // so the words stay as they are while the dialog fades out.
  const [deleteName, setDeleteName] = useState("");
  const { mutate: deleteMutate } = useDelete();

  // ── Default sorters ──
  // If the caller didn't supply sorters, auto-sort by `date` (preferred) or
  // `dueDate` descending so newest records surface first — matches the
  // convention across every list page.
  const initialSorters = useMemo(() => {
    if (userInitialSorters) return userInitialSorters;

    const hasDateField = userColumns.some(
      (col) => col.field === "date" || col.field === "dueDate",
    );
    if (hasDateField) {
      return [
        {
          field: userColumns.some((c) => c.field === "date")
            ? "date"
            : "dueDate",
          order: "desc" as const,
        },
      ];
    }
    return [];
  }, [userColumns, userInitialSorters]);
  // Memoize the caller-supplied filters so useDataGrid doesn't reset on every
  // parent render (its "initial" arg is captured by reference).
  const memoizedInitialFilters = useMemo(
    () => initialFilters,
    [initialFilters],
  );

  // Local sort model — we use client-side sorting (see sortingMode="client"
  // below) so this state is the source of truth for the DataGrid header UI.
  const [sortModel, setSortModel] = useState<GridSortModel>(() =>
    initialSorters.map((s) => ({ field: s.field, sort: s.order })),
  );

  // ── Refine DataGrid binding ──
  // sorters.mode="off" disables Refine's server-side sort orchestration
  // because we sort client-side. syncWithLocation persists filter/pagination
  // state in the URL so back-nav restores the list view.
  const {
    dataGridProps,
    setFilters,
    filters: currentFilters,
  } = useDataGrid({
    resource: resource,
    syncWithLocation: true,
    sorters: {
      mode: "off",
      initial: initialSorters,
    },
    filters: {
      initial: memoizedInitialFilters,
    },
  });

  // ── Modal form bindings ──
  // Two independent useModalForm instances (create + edit). syncWithLocation
  // pushes ?modal=create|edit&id=... to the URL so browser back closes the
  // modal instead of leaving the app.
  const createModalProps = useModalForm<BaseRecord, HttpError, FieldValues>({
    refineCoreProps: {
      resource: resource,
      action: "create",
    },
    syncWithLocation: true,
  });

  const editModalProps = useModalForm<BaseRecord, HttpError, FieldValues>({
    refineCoreProps: {
      resource: resource,
      action: "edit",
    },
    syncWithLocation: true,
  });

  const {
    modal: { show: showCreate },
  } = createModalProps;
  const {
    modal: { show: showEdit },
  } = editModalProps;

  const handleDelete = () => {
    if (deleteId) {
      deleteMutate({
        resource: resource,
        id: deleteId,
      });
      setDeleteId(null);
    }
  };

  // ── Column set ──
  // Caller-supplied columns + a right-aligned Actions column with per-row
  // edit and delete IconButtons. Actions column is not sortable.
  const columns = useMemo<GridColDef[]>(
    () => [
      ...userColumns,
      {
        field: "actions",
        // No word over the two buttons (they say what they do); the name is
        // still there for a screen reader.
        headerName: "Actions",
        renderHeader: () => null,
        sortable: false,
        headerAlign: "right",
        align: "right",
        width: 100,
        renderCell: (params) => {
          const name = String(params.row?.name ?? "").trim() || itemName;
          // 36px buttons, grey at rest (the theme's IconButton); the bin
          // turns rose under the pointer. The `data-testid`s are the filled
          // icons' names on purpose: scripts/demo finds a row's pencil by it.
          const buttonSx = { width: 36, height: 36, color: UI.textSecondary };
          return (
            <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", height: "100%" }}>
              <IconButton aria-label={`Edit ${name}`} onClick={() => showEdit(params.row.id)} sx={buttonSx}>
                <EditOutlinedIcon data-testid="EditIcon" sx={{ fontSize: 18 }} />
              </IconButton>
              <IconButton
                aria-label={`Delete ${name}`}
                onClick={() => {
                  setDeleteName(name);
                  setDeleteId(params.row.id);
                }}
                sx={{ ...buttonSx, "&:hover": { color: UI.negative, bgcolor: UI.negativeSoft } }}
              >
                <DeleteOutlineIcon data-testid="DeleteIcon" sx={{ fontSize: 18 }} />
              </IconButton>
            </Box>
          );
        },
      },
    ],
    [userColumns, showEdit, itemName],
  );

  // Search box handler — merges into current filters so extra filters (from
  // renderExtraFilters) survive. Passing `undefined` for empty input clears
  // the search filter cleanly instead of filtering on empty string.
  const handleSearch = (e: ChangeEvent<HTMLInputElement>) => {
    setFilters(
      [
        {
          field: searchField,
          operator: "contains",
          value: e.target.value || undefined,
        },
      ],
      "merge",
    );
  };

  // Any active search/filter value means "no matches", not "nothing yet".
  const isFiltering = (currentFilters ?? []).some(
    (f: any) => f.value !== undefined && f.value !== "" && f.value !== null,
  );
  const NoRowsOverlay = () =>
    emptyState && !isFiltering ? (
      <EmptyState
        {...emptyState}
        compact
        framed={false}
        actionLabel={addLabel}
        onAction={() => showCreate()}
      />
    ) : (
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%" }}>
        <Typography sx={{ color: UI.textSecondary, fontSize: "0.875rem" }}>
          {isFiltering ? "No matches" : "No rows"}
        </Typography>
      </Box>
    );

  return (
    <Page
      title={title}
      note={note}
      fill
      maxWidth={1280}
      actions={
        <>
          {/* 260px, or the whole row on a phone where the title row has wrapped. */}
          <TextField
            size="small"
            placeholder={searchLabel}
            onChange={handleSearch}
            sx={{ width: 260, maxWidth: "100%" }}
            slotProps={{
              htmlInput: { "aria-label": searchLabel },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchOutlinedIcon sx={{ fontSize: 18, color: UI.textMuted }} />
                  </InputAdornment>
                ),
              },
            }}
          />
          {renderExtraFilters && renderExtraFilters(setFilters, currentFilters)}
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => showCreate()}>
            {addLabel}
          </Button>
        </>
      }
    >
      {/* The one card. At the sidebar's breakpoint and wider the page is as
          tall as the window and the card takes what the title row leaves
          (flex 1, minHeight 0), so the list scrolls inside it. Below it a
          page never fills (shared/Page), so the card gets a height of its
          own there: most of the screen, and never so low that the empty
          state is cut off. dvh, not vh: a phone browser's collapsing address
          bar is part of 100vh. */}
      <Box
        sx={(theme) => ({
          ...cardSx,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          flex: "1 1 auto",
          height: "calc(100dvh - 220px)",
          minHeight: 380,
          [theme.breakpoints.up(SIDER_BREAKPOINT)]: { height: "auto", minHeight: 0 },
        })}
      >
        {/* DataGrid: client-side sorting because our datasets are small and
            server-side sort adds latency + complexity. Row selection is off
            (each row's actions column carries the interactions we care
            about); column menu/filter icons are hidden because we surface
            those controls in the title row above.

            No footer: the API returns every row whatever page is asked for
            and the grid (in Refine's server-pagination mode) shows all it is
            given, so the pager under the list only ever counted rows that
            were already on screen. The count stands beside the page title. */}
        <DataGrid
          {...(dataGridProps as any)}
          columns={columns}
          rowHeight={ROW_HEIGHT}
          columnHeaderHeight={HEAD_HEIGHT}
          disableRowSelectionOnClick
          disableColumnMenu
          disableColumnFilter
          hideFooter
          autoHeight={false}
          sortingMode="client"
          sortModel={sortModel}
          onSortModelChange={(model) => setSortModel(model)}
          slots={{ noRowsOverlay: NoRowsOverlay, noResultsOverlay: NoRowsOverlay }}
          sx={{ ...gridLookSx, ...gridSx }}
        />
      </Box>

      {/* Caller-supplied modals — we own the useModalForm state, they own the
          field JSX. Delete uses our shared ConfirmDeleteDialog. */}
      <CreateModal modalProps={createModalProps} />
      <EditModal modalProps={editModalProps} />

      <ConfirmDeleteDialog
        open={!!deleteId}
        title={`Delete ${deleteName}?`}
        description="Are you sure? This cannot be undone."
        onConfirm={handleDelete}
        onClose={() => setDeleteId(null)}
      />
    </Page>
  );
};
