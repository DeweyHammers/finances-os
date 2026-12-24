"use client";

/**
 * CategoryMenuItems — the Plan's items as the rows of a Category <select>:
 * a header per group, a smaller header per subsection, and one row per item
 * with its Available money at the right end (a mint pill = has money, rose =
 * overspent, plain grey = exactly zero; `AvailableAmount`, which the two
 * forms also show inside the closed field beside the picked item).
 *
 * Moved here unchanged from the body of TransactionFormFields.tsx (Dec 2026)
 * when the bank inbox's Assign dialog needed the very same picker — the user
 * should see one list, with the same numbers, wherever a transaction gets a
 * Plan item. Both forms call `categoryMenuItems`.
 *
 * It is a FUNCTION that returns an array of elements, not a component: MUI's
 * Select only accepts MenuItem / ListSubheader as its direct children, and a
 * wrapper component in between would break the selection. Call it inside the
 * <TextField select>: `{categoryMenuItems({ … })}`.
 *
 * `useCategoryPicker` loads what the rows need (the Plan's hierarchy, every
 * month's assignments and every transaction for the Available numbers). The
 * transaction form has its own older copies of those queries; the hook is for
 * new callers.
 */
import { useCallback, useMemo, type ReactNode } from "react";
import { Box, ListSubheader, MenuItem, Typography } from "@mui/material";
import { useList } from "@refinedev/core";
import { formatMoney } from "../../lib/cents";
import { resolveItemDisplay } from "../../lib/budget-display";
import { computeAvailableByItemId, groupCategoryItems, type CategoryPickerSection } from "../../lib/category-picker";
import { UI, pillSx } from "../../lib/ui";

// Color-code the "available" amount shown next to each category in the picker.
// Rose = overspent, mint = has funds, grey = exactly zero.
export const availableColor = (cents: number): string => {
  if (cents < 0) return UI.negative;
  if (cents > 0) return UI.accentText;
  return UI.textMuted;
};

/**
 * An item's Available money as the picker shows it: a mint pill while there
 * is money in the envelope, plain rose text when it is overspent, and plain
 * grey text for exactly nothing (the app's rule: an amount of nothing is
 * never a pill). `suffix` adds a word after the figure ("$159.40 available"),
 * for the closed field, where the number stands without a column to explain it.
 */
export const AvailableAmount = ({ cents, suffix }: { cents: number; suffix?: string }) => (
  <Box
    component="span"
    sx={
      cents > 0
        ? { ...pillSx("accent"), flexShrink: 0 }
        : { color: availableColor(cents), fontWeight: 600, fontSize: "0.8125rem", whiteSpace: "nowrap", flexShrink: 0 }
    }
  >
    {formatMoney(cents)}
    {suffix ? ` ${suffix}` : ""}
  </Box>
);

/**
 * The paper of the picker's dropdown. The menu's ground, edge and corners are
 * the theme's; this only caps its height and drops the list's own padding, so
 * a group's header can stick flush to the top while its items scroll under it.
 */
export const categoryMenuPaperSx = {
  maxHeight: 420,
  mt: 0.5,
  // No padding at the top: a sticky header must sit flush, or rows show through above it.
  "& .MuiList-root": { pt: 0, pb: 0.75 },
} as const;

/** The header of a group ("Everyday") inside the dropdown: a small grey label. */
export const categoryGroupHeaderSx = {
  // Sticky over the rows that scroll under it, so it needs the menu's own ground.
  bgcolor: UI.overlay,
  top: 0,
  zIndex: 2,
  color: UI.textMuted,
  fontWeight: 500,
  fontSize: "0.75rem",
  lineHeight: 1.5,
  pt: 1.25,
  pb: 0.5,
  px: 2,
} as const;

interface CategoryMenuItemsInput {
  /** The Plan's items in the Plan's order (lib/category-picker.ts → groupCategoryItems). */
  grouped: readonly CategoryPickerSection[];
  /** Each item's Available as of this month (lib/category-picker.ts → computeAvailableByItemId). */
  availableByItemId: Map<string, number>;
  /** An item's label as the Plan shows it ("Car loan ($180.00 - 1st)"). */
  resolveItemLabel: (item: any) => string;
}

/** The dropdown's rows for the Plan's items. See the file comment for why this is a function. */
export function categoryMenuItems({ grouped, availableByItemId, resolveItemLabel }: CategoryMenuItemsInput): ReactNode[] {
  return grouped.flatMap((g) => {
    const renderItemMenu = (it: any, indent: boolean) => {
      const avail = availableByItemId.get(it.id) ?? 0;
      return (
        <MenuItem
          key={it.id}
          value={it.id}
          sx={{
            py: 0.75,
            // An item of a subsection stands a step in from its group's items.
            pl: indent ? 3 : 1.25,
            display: "flex",
            justifyContent: "space-between",
            gap: 2,
            alignItems: "center",
          }}
        >
          <Typography
            sx={{
              color: UI.text,
              fontWeight: 500,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {resolveItemLabel(it)}
          </Typography>
          <AvailableAmount cents={avail} />
        </MenuItem>
      );
    };
    return [
      <ListSubheader key={`h-${g.groupId}`} sx={categoryGroupHeaderSx}>
        {g.groupName}
      </ListSubheader>,
      ...g.rows.flatMap((row) => {
        if (row.kind === "item") {
          return [renderItemMenu(row.item, false)];
        }
        if (row.items.length === 0) return [];
        return [
          <ListSubheader
            key={`sh-${row.subsection.id}`}
            sx={{
              ...categoryGroupHeaderSx,
              zIndex: 1,
              // Violet is the Plan's colour for a subsection.
              color: UI.personalTextSoft,
              pt: 0.75,
              pb: 0.25,
              // In line with its items (their 24px + the menu rows' own 6px margin).
              pl: 3.75,
            }}
          >
            {row.subsection.name}
          </ListSubheader>,
          ...row.items.map((it: any) => renderItemMenu(it, true)),
        ];
      }),
    ];
  });
}

// These lists are shared with whatever page is open (the ledger, the sider),
// so the hook's queries stay quiet (CLAUDE.md → "Refine notifications").
const quietList = { pagination: { mode: "off" as const }, successNotification: false as const, errorNotification: false as const };
const bySortOrder = { sorters: [{ field: "sortOrder", order: "asc" as const }] };

/**
 * Everything a Category picker needs, loaded once: the rows for
 * `categoryMenuItems`, plus the two name lookups a caller wants beside it.
 *
 *   itemLabel  the label in the dropdown ("Car loan ($180.00 - 1st)")
 *   itemName   the plain name for a sentence ("Car loan"); null when the item
 *              does not exist (it was deleted)
 */
export function useCategoryPicker() {
  const { query: groupsQuery } = useList({ resource: "BudgetCategoryGroup", ...bySortOrder, ...quietList });
  const { query: itemsQuery } = useList({ resource: "BudgetCategoryItem", ...bySortOrder, ...quietList });
  const { query: subsectionsQuery } = useList({ resource: "BudgetCategorySubsection", ...bySortOrder, ...quietList });
  const { query: monthsQuery } = useList({ resource: "BudgetMonth", ...quietList });
  const { query: txnsQuery } = useList({ resource: "AccountTransaction", ...quietList });
  const { query: billsQuery } = useList({ resource: "Bill", ...quietList });
  const { query: personalsQuery } = useList({ resource: "Personal", ...quietList });

  const groups = (groupsQuery.data?.data as any[] | undefined) ?? [];
  const items = (itemsQuery.data?.data as any[] | undefined) ?? [];
  const subsections = (subsectionsQuery.data?.data as any[] | undefined) ?? [];
  const allMonths = (monthsQuery.data?.data as any[] | undefined) ?? [];
  const allTxns = (txnsQuery.data?.data as any[] | undefined) ?? [];
  const bills = (billsQuery.data?.data as any[] | undefined) ?? [];
  const personals = (personalsQuery.data?.data as any[] | undefined) ?? [];

  const availableByItemId = useMemo(() => computeAvailableByItemId(items, allMonths, allTxns), [items, allMonths, allTxns]);
  const grouped = useMemo(() => groupCategoryItems(groups, items, subsections), [groups, items, subsections]);

  const resolveItemLabel = useCallback((item: any): string => resolveItemDisplay(item, bills, personals).displayName, [bills, personals]);
  const itemName = useCallback(
    (id: string): string | null => {
      const item = items.find((i) => i.id === id);
      return item ? resolveItemDisplay(item, bills, personals).liveName : null;
    },
    [items, bills, personals],
  );

  return { grouped, availableByItemId, resolveItemLabel, itemName, items, allTransactions: allTxns };
}
