/**
 * group-row-order — the ordering rules for the rows directly under a Plan
 * group (pure functions, no React; used by BudgetTable's drag-and-drop).
 *
 * A group's top level is ONE list that mixes two kinds of rows: the items
 * that sit directly in the group and the group's subsections. Both kinds
 * share one `sortOrder` number space, so a subsection can sit between two
 * items. The table draws that list — and saves it — sorted by `sortOrder`,
 * NOT by the order of the `items` array.
 *
 * That is the trap this file exists for: moving an item inside `group.items`
 * without also rewriting `sortOrder` changes nothing on screen and nothing in
 * the database (Nov 2026 bug: items at a group's top level could not be
 * re-ordered, while items inside a subsection — which ARE ordered by their
 * array — could). Every helper here therefore returns a group whose
 * `sortOrder` values are renumbered 0..n-1 to match the new row order.
 */

import { arrayMove } from "@dnd-kit/sortable";

/** The two fields ordering needs — true of items and subsections alike. */
interface OrderedRow {
  id: string;
  sortOrder: number;
}

/** The part of a Plan group these helpers read and rewrite. */
interface GroupRows<I extends OrderedRow, S extends OrderedRow> {
  items: I[];
  subsections: S[];
}

export type GroupRow =
  | { kind: "item"; id: string; sortOrder: number }
  | { kind: "subsection"; id: string; sortOrder: number };

/**
 * Interleave direct items and subsections into a single ordered row list.
 * Ties break with items first — matches how the popover destination list
 * orders things too.
 */
export const unifiedGroupRows = <I extends OrderedRow, S extends OrderedRow>(
  g: GroupRows<I, S>,
): GroupRow[] => {
  const rows: GroupRow[] = [
    ...g.items.map(
      (it): GroupRow => ({ kind: "item", id: it.id, sortOrder: it.sortOrder }),
    ),
    ...g.subsections.map(
      (s): GroupRow => ({
        kind: "subsection",
        id: s.id,
        sortOrder: s.sortOrder,
      }),
    ),
  ];
  return rows.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.kind === "item" ? -1 : 1;
  });
};

/**
 * Rebuild a group so its rows follow `ordered`: every item and subsection
 * gets `sortOrder` = its index in that list (both kinds renumbered together,
 * since they share the number space), and the two arrays follow the same
 * order. Rows in `ordered` that the group does not have are ignored.
 */
export const applyGroupRowOrder = <
  I extends OrderedRow,
  S extends OrderedRow,
  G extends GroupRows<I, S>,
>(
  g: G,
  ordered: GroupRow[],
): G => {
  const itemsById = new Map(g.items.map((it) => [it.id, it]));
  const subsById = new Map(g.subsections.map((s) => [s.id, s]));
  const items: I[] = [];
  const subsections: S[] = [];
  ordered.forEach((r, idx) => {
    if (r.kind === "item") {
      const it = itemsById.get(r.id);
      if (it) items.push({ ...it, sortOrder: idx });
    } else {
      const s = subsById.get(r.id);
      if (s) subsections.push({ ...s, sortOrder: idx });
    }
  });
  return { ...g, items, subsections };
};

/**
 * Move the row `activeId` to where the row `overId` is — what a drop inside
 * one group does, for a direct item and for a subsection alike. Returns the
 * SAME group object when there is nothing to move (unknown id, or dropped on
 * itself), so callers can tell "no change" by identity.
 */
export const moveGroupRow = <
  I extends OrderedRow,
  S extends OrderedRow,
  G extends GroupRows<I, S>,
>(
  g: G,
  activeId: string,
  overId: string,
): G => {
  const rows = unifiedGroupRows(g);
  const oldIdx = rows.findIndex((r) => r.id === activeId);
  const newIdx = rows.findIndex((r) => r.id === overId);
  if (oldIdx < 0 || newIdx < 0 || oldIdx === newIdx) return g;
  return applyGroupRowOrder<I, S, G>(g, arrayMove(rows, oldIdx, newIdx));
};

/**
 * Put an item that comes from somewhere else (a subsection, another group)
 * into the group's top level: in front of the row `beforeId`, or at the end
 * when that row is not given / not found. The item's old `sortOrder` belongs
 * to the list it came from, so it is replaced like everyone else's.
 */
export const insertGroupItem = <
  I extends OrderedRow,
  S extends OrderedRow,
  G extends GroupRows<I, S>,
>(
  g: G,
  item: I,
  beforeId?: string,
): G => {
  const rows = unifiedGroupRows(g);
  const beforeIdx = beforeId ? rows.findIndex((r) => r.id === beforeId) : -1;
  const insertAt = beforeIdx >= 0 ? beforeIdx : rows.length;
  rows.splice(insertAt, 0, {
    kind: "item",
    id: item.id,
    sortOrder: item.sortOrder,
  });
  return applyGroupRowOrder<I, S, G>(
    { ...g, items: [...g.items, item] },
    rows,
  );
};
