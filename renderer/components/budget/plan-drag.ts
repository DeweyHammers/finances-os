/**
 * plan-drag — where a dragged Plan row comes from and where it is dropped
 * (pure functions, no React; used by BudgetTable's drag-and-drop).
 *
 * Moved out of BudgetTable.tsx unchanged (Dec 2026) so the rules can be
 * tested, plus ONE new drop target: a group's HEADER row.
 *
 * Why the header is a target: an item is moved to a group's top level by
 * dropping it on a row that is already there. A group whose only row is a
 * subsection has no such row, so its items could never be pulled back out —
 * the nearest target was a neighbouring group, and the subsection could never
 * be emptied and deleted (user report, Dec 6 2026). The header stands for
 * "the top of this group": an item dropped on it becomes the first row at the
 * group's top level, whether it comes from a subsection or from another
 * group.
 *
 * The header takes ONLY those items (`groupHeaderAcceptsDrag`). For a row
 * that already sits at the group's top level — a direct item, a subsection —
 * the header is switched off and the drag works as it always did: dnd-kit
 * draws a dragged row at the cursor only while it is over a row of its own
 * list, so a header that also claimed those drags made the row jump back to
 * where it started whenever the cursor reached it.
 *
 * That choice is made ONCE, from where the item was when the drag STARTED,
 * and holds until the drop. The item is moved into the group while it still
 * hovers (see BudgetTable's onDragOver); a header that switched itself off at
 * that moment left the nearest target to chance, and the row could bounce
 * straight back into the subsection it had just left (seen while testing).
 *
 * The ordering itself (sortOrder renumbering at a group's top level) stays in
 * group-row-order.ts.
 */

import type { BudgetGroup, BudgetItem } from "../../lib/plan-model";
import { insertGroupItem, unifiedGroupRows } from "./group-row-order";

// ── Drag-and-drop ids ──
// dnd-kit uses opaque string ids on droppable/sortable nodes. Rows use their
// database id; the three container-level droppables carry a prefix so
// `resolveOver` can tell "a group's header" from "a group's direct-items
// zone" from "a subsection's item list".
const GROUP_HEADER_PREFIX = "gh:";
const GROUP_CONTAINER_PREFIX = "gc:";
const SUBSECTION_CONTAINER_PREFIX = "sc:";

export const groupHeaderId = (groupId: string) =>
  `${GROUP_HEADER_PREFIX}${groupId}`;
export const groupContainerId = (groupId: string) =>
  `${GROUP_CONTAINER_PREFIX}${groupId}`;
export const subsectionContainerId = (subsectionId: string) =>
  `${SUBSECTION_CONTAINER_PREFIX}${subsectionId}`;

// Locate an item's container: either directly under a group or inside one of
// its subsections. Used constantly by drag handlers to know where an item is
// coming from before deciding how to move it.
export type ItemLoc =
  | { kind: "direct"; groupId: string }
  | { kind: "sub"; groupId: string; subsectionId: string };

export const findItemLoc = (
  groups: BudgetGroup[],
  itemId: string,
): ItemLoc | null => {
  for (const g of groups) {
    if (g.items.some((it) => it.id === itemId))
      return { kind: "direct", groupId: g.id };
    for (const s of g.subsections) {
      if (s.items.some((it) => it.id === itemId))
        return { kind: "sub", groupId: g.id, subsectionId: s.id };
    }
  }
  return null;
};

export const findSubsectionGroupId = (
  groups: BudgetGroup[],
  subsectionId: string,
): string | null => {
  for (const g of groups) {
    if (g.subsections.some((s) => s.id === subsectionId)) return g.id;
  }
  return null;
};

/**
 * The id of the first row at a group's top level (an item OR a subsection),
 * or undefined for an empty / unknown group. This is what a drop on the
 * group's header is aimed at: "in front of the first row".
 */
export const firstGroupRowId = (
  groups: BudgetGroup[],
  groupId: string,
): string | undefined => {
  const g = groups.find((x) => x.id === groupId);
  return g ? unifiedGroupRows(g)[0]?.id : undefined;
};

/**
 * Does the header of group `groupId` take the row being dragged? Only an
 * ITEM that did not START the drag at that group's top level: one that was
 * inside a subsection (of any group) or directly in another group.
 *
 * `origin` is where the dragged item was when the drag started
 * (`findItemLoc` at that moment) — null for a dragged subsection and while
 * no drag is going on. The table switches the header's drop target off
 * whenever this is false.
 */
export const groupHeaderAcceptsDrag = (
  origin: ItemLoc | null,
  groupId: string,
): boolean =>
  origin !== null && !(origin.kind === "direct" && origin.groupId === groupId);

// Interpret dnd-kit's "over" target — could be a container droppable, a
// group header, an item id, or (special case) a subsection header id at the
// group level. `overItemId` becomes the insert-before anchor for
// within-container drops. For kind "direct" it may also be a SUBSECTION's id:
// a drop on the group header is aimed at the group's first row, whichever
// kind that is.
export type OverContainer =
  | { kind: "direct"; groupId: string; overItemId?: string }
  | { kind: "sub"; groupId: string; subsectionId: string; overItemId?: string };

export const resolveOver = (
  groups: BudgetGroup[],
  overId: string,
): OverContainer | null => {
  if (overId.startsWith(GROUP_HEADER_PREFIX)) {
    // The group's header = the top of its top level. An empty group has no
    // first row, so the item is simply appended.
    const groupId = overId.slice(GROUP_HEADER_PREFIX.length);
    if (!groups.some((g) => g.id === groupId)) return null;
    return {
      kind: "direct",
      groupId,
      overItemId: firstGroupRowId(groups, groupId),
    };
  }
  if (overId.startsWith(GROUP_CONTAINER_PREFIX)) {
    return {
      kind: "direct",
      groupId: overId.slice(GROUP_CONTAINER_PREFIX.length),
    };
  }
  if (overId.startsWith(SUBSECTION_CONTAINER_PREFIX)) {
    const subsectionId = overId.slice(SUBSECTION_CONTAINER_PREFIX.length);
    const gid = findSubsectionGroupId(groups, subsectionId);
    if (!gid) return null;
    return { kind: "sub", groupId: gid, subsectionId };
  }
  const itemLoc = findItemLoc(groups, overId);
  if (itemLoc) {
    if (itemLoc.kind === "direct")
      return { kind: "direct", groupId: itemLoc.groupId, overItemId: overId };
    return {
      kind: "sub",
      groupId: itemLoc.groupId,
      subsectionId: itemLoc.subsectionId,
      overItemId: overId,
    };
  }
  // Hovering over a subsection header at the group level — drop into that subsection
  const subGroupId = findSubsectionGroupId(groups, overId);
  if (subGroupId)
    return { kind: "sub", groupId: subGroupId, subsectionId: overId };
  return null;
};

/**
 * True when the dragged item already sits in the container the drop is aimed
 * at (the same group's top level, or the same subsection) — the drop is then
 * a re-order, finished in onDragEnd, not a move between containers.
 */
export const isSameContainer = (from: ItemLoc, target: OverContainer) =>
  (from.kind === "direct" &&
    target.kind === "direct" &&
    from.groupId === target.groupId) ||
  (from.kind === "sub" &&
    target.kind === "sub" &&
    from.subsectionId === target.subsectionId);

// Immutably relocate an item between containers, preserving all other data.
// Two-pass: (1) strip the item from its source container, capturing it into
// `movingItem`; (2) re-insert into the target container at `overItemId`'s
// index (or append if none). subsectionId is nulled/set to match the target.
export const moveItemBetweenContainers = (
  groups: BudgetGroup[],
  itemId: string,
  target: OverContainer,
): BudgetGroup[] => {
  const fromLoc = findItemLoc(groups, itemId);
  if (!fromLoc) return groups;

  let movingItem: BudgetItem | null = null;
  const stripped = groups.map((g) => {
    if (g.id !== fromLoc.groupId) return g;
    if (fromLoc.kind === "direct") {
      const next: BudgetItem[] = [];
      g.items.forEach((it) => {
        if (it.id === itemId) movingItem = it;
        else next.push(it);
      });
      return { ...g, items: next };
    }
    return {
      ...g,
      subsections: g.subsections.map((s) => {
        if (s.id !== fromLoc.subsectionId) return s;
        const next: BudgetItem[] = [];
        s.items.forEach((it) => {
          if (it.id === itemId) movingItem = it;
          else next.push(it);
        });
        return { ...s, items: next };
      }),
    };
  });
  if (!movingItem) return groups;

  const placed: BudgetItem = {
    ...(movingItem as BudgetItem),
    groupId: target.groupId,
    subsectionId: target.kind === "sub" ? target.subsectionId : null,
  };

  return stripped.map((g) => {
    if (g.id !== target.groupId) return g;
    if (target.kind === "direct") {
      // Top level of a group: the position is the item's sortOrder among the
      // group's rows (items AND subsections), so insert it there and renumber
      // — keeping the sortOrder it had in its old container would show it at
      // an unrelated spot.
      return insertGroupItem(g, placed, target.overItemId);
    }
    return {
      ...g,
      subsections: g.subsections.map((s) => {
        if (s.id !== target.subsectionId) return s;
        const overIdx = target.overItemId
          ? s.items.findIndex((it) => it.id === target.overItemId)
          : -1;
        const insertAt = overIdx >= 0 ? overIdx : s.items.length;
        const next = [...s.items];
        next.splice(insertAt, 0, placed);
        return { ...s, items: next };
      }),
    };
  });
};

// ── Moving an item while it is still being held ──
// BudgetTable moves a dragged item into the container it hovers over at once
// (onDragOver), so the user sees where it will land. Two situations must NOT
// do that — both found after "the app crashed while I moved items between a
// subsection and the group without dropping them" (user report, Dec 6 2026):
//
//  1. The target is a COLLAPSED subsection. Its items are not drawn, so the
//     row being dragged would disappear from the page in the middle of the
//     drag. dnd-kit then measures a row that no longer exists, picks its next
//     target from that, and the item jumps to an unrelated place and back
//     (seen in the demo app: the row vanished and came back on every pass).
//     Such an item is moved into the subsection when it is DROPPED instead.
//
//  2. The pointer has not moved since the last such move. A move changes the
//     layout, a changed layout can change which target is nearest, and if
//     that sends the item straight back the two moves feed each other with no
//     one touching the mouse — React gives up on a loop like that ("Maximum
//     update depth exceeded") and the whole page goes blank. One move per
//     pointer position ends it, whatever the geometry.

/** How far the pointer has travelled since the drag began (dnd-kit's `delta`). */
export interface DragPosition {
  x: number;
  y: number;
}

/** True when the pointer is where it was (within a pixel) at `a`. */
export const isSameDragPosition = (
  a: DragPosition | null,
  b: DragPosition,
): boolean =>
  a !== null && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1;

/**
 * Is a subsection drawn open? `stored` is the user's own choice (undefined =
 * never touched = open). A subsection WITHOUT items is always drawn open: it
 * has nothing to hide, and its empty drop zone has to stay where it is —
 * collapsing it used to remove that space and shift the rows below.
 */
export const isSubsectionShownOpen = (
  itemCount: number,
  stored: boolean | undefined,
): boolean => itemCount === 0 || stored !== false;

/**
 * May the item be moved into `target` right now, while it is still held?
 * No when it is already there, when the target is a collapsed subsection
 * (rule 1 above) and when the pointer has not moved since the last such move
 * (rule 2). `isCollapsed` answers for the user's stored choice, so a
 * subsection the item would be hidden in after arriving counts as collapsed
 * even while it is empty.
 */
export const shouldMoveWhileHovering = (
  from: ItemLoc,
  target: OverContainer,
  state: {
    isCollapsed: (subsectionId: string) => boolean;
    lastMoveAt: DragPosition | null;
    at: DragPosition;
  },
): boolean => {
  if (isSameContainer(from, target)) return false;
  if (target.kind === "sub" && state.isCollapsed(target.subsectionId))
    return false;
  if (isSameDragPosition(state.lastMoveAt, state.at)) return false;
  return true;
};

/**
 * At the DROP: is the item still outside a collapsed subsection it was
 * dropped on? (The hover did not move it there — rule 1 — so the drop does.)
 */
export const isDropIntoCollapsedSubsection = (
  from: ItemLoc,
  target: OverContainer,
  isCollapsed: (subsectionId: string) => boolean,
): boolean =>
  target.kind === "sub" &&
  !isSameContainer(from, target) &&
  isCollapsed(target.subsectionId);
