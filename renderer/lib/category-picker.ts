/**
 * category-picker — the data behind the Category picker of the transaction
 * forms: the Plan's items in the Plan's order (groups → direct items and
 * subsections → items), and each item's "available" money as of this month.
 *
 * Moved here unchanged from the two `useMemo` bodies of
 * components/accounts/TransactionFormFields.tsx (Dec 2026) so the phone app's
 * category screen (phone/src) lists the same items, in the same order, with
 * the same numbers as the desktop's dropdown. Pure: no React, no Refine.
 */
import { computeActivity, computeAvailable, monthStart } from "./budget-utils";

export type CategoryPickerRow =
  | { kind: "item"; item: any }
  | { kind: "subsection"; subsection: any; items: any[] };

export interface CategoryPickerSection {
  groupId: string;
  groupName: string;
  rows: CategoryPickerRow[];
}

/**
 * Per-category "available" cumulative balance as of the current month.
 * Replicates the YNAB "available" calculation used on the Plan page so the
 * picker's right-side number matches what the user sees there. For each
 * item, walks month-by-month from the earliest assigned month up to today,
 * rolling forward: available = prior + assigned - activity.
 *
 * `now` is a parameter only so tests can pin the month; callers pass nothing.
 */
export const computeAvailableByItemId = (
  items: any[],
  allMonths: any[],
  allTxns: any[],
  now: Date = new Date(),
): Map<string, number> => {
  // Target = first day of current month (UTC, aligned to how BudgetMonth stores dates).
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const map = new Map<string, number>();
  items.forEach((i) => {
    // Determine the earliest month to start summing from. If no BudgetMonth
    // rows exist for this item, start at target so we skip the loop entirely.
    const dates = allMonths
      .filter((m) => m.categoryItemId === i.id)
      .map((m) => new Date(m.month));
    const earliest =
      dates.length === 0
        ? target
        : (() => {
            const min = dates.reduce((a, b) => (a < b ? a : b));
            return min < target ? min : target;
          })();
    let cumulative = 0;
    let cursor = monthStart(earliest);
    // Roll forward month-by-month accumulating the running available balance.
    while (cursor.getTime() <= target.getTime()) {
      const a =
        allMonths.find(
          (m) =>
            m.categoryItemId === i.id &&
            new Date(m.month).getTime() === cursor.getTime(),
        )?.assignedCents || 0;
      const act = computeActivity(allTxns, i.id, cursor);
      cumulative = computeAvailable({
        priorAvailable: cumulative,
        assignedCents: a,
        activityCents: act,
      });
      cursor = new Date(
        Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1),
      );
    }
    map.set(i.id, cumulative);
  });
  return map;
};

/**
 * Build a nested group → rows structure that interleaves direct items and
 * subsections by sortOrder, so the picker matches the Plan order
 * (Bills → Personal → Extra Costs etc.) instead of the global-sortOrder
 * scramble. Groups with nothing to pick are left out.
 */
export const groupCategoryItems = (
  groups: any[],
  items: any[],
  subsections: any[],
): CategoryPickerSection[] => {
  const itemsByGroup = new Map<string, any[]>();
  const itemsBySub = new Map<string, any[]>();
  items.forEach((it) => {
    if (it.subsectionId) {
      const arr = itemsBySub.get(it.subsectionId) ?? [];
      arr.push(it);
      itemsBySub.set(it.subsectionId, arr);
    } else {
      const arr = itemsByGroup.get(it.groupId) ?? [];
      arr.push(it);
      itemsByGroup.set(it.groupId, arr);
    }
  });
  // Each list is already sorted by sortOrder (asc) because the source query
  // sorts by sortOrder — but sortOrder is scoped to its container, so we
  // must re-sort within each container.
  itemsByGroup.forEach((arr) =>
    arr.sort((a, b) => a.sortOrder - b.sortOrder),
  );
  itemsBySub.forEach((arr) =>
    arr.sort((a, b) => a.sortOrder - b.sortOrder),
  );

  const subsByGroup = new Map<string, any[]>();
  subsections.forEach((s) => {
    const arr = subsByGroup.get(s.groupId) ?? [];
    arr.push(s);
    subsByGroup.set(s.groupId, arr);
  });

  return groups
    .map((g) => {
      const directItems = itemsByGroup.get(g.id) ?? [];
      const groupSubs = subsByGroup.get(g.id) ?? [];
      const rows: (CategoryPickerRow & { sortOrder: number })[] = [
        ...directItems.map((item) => ({
          kind: "item" as const,
          item,
          sortOrder: item.sortOrder,
        })),
        ...groupSubs.map((sub) => ({
          kind: "subsection" as const,
          subsection: sub,
          items: itemsBySub.get(sub.id) ?? [],
          sortOrder: sub.sortOrder,
        })),
      ];
      rows.sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.kind === "item" ? -1 : 1;
      });
      return {
        groupId: g.id,
        groupName: g.name,
        rows: rows.map(({ sortOrder, ...row }) => {
          void sortOrder;
          return row as CategoryPickerRow;
        }),
      };
    })
    .filter(
      (g) =>
        g.rows.length > 0 &&
        g.rows.some(
          (r) =>
            r.kind === "item" ||
            (r.kind === "subsection" && r.items.length > 0),
        ),
    );
};
