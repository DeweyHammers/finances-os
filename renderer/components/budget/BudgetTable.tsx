"use client";

/**
 * BudgetTable — renders the collapsible group → (subsection?) → item hierarchy on the Plan page.
 *
 * Owns:
 *   - Drag-and-drop reordering via @dnd-kit (items across groups/subsections,
 *     and subsections within a group). A group's header is a drop target for
 *     an item coming from a subsection or another group: it lands first in
 *     that group (rules in plan-drag.ts).
 *   - Group/subsection expand/collapse state (persisted only in-memory).
 *   - Row action affordances (edit/delete at the right end) and confirm-delete dialogs.
 *
 * Data flows in via `propGroups` from BudgetPage; user gestures fire mutations
 * through Refine's useUpdate/useDelete, and the parent's data queries drive
 * the next render. Local `groups` mirrors props so drags render immediately
 * without waiting for a round-trip.
 */

import { useState, useEffect, useRef } from "react";
import {
  Box,
  Typography,
  IconButton,
  Button,
  Collapse,
  Tooltip,
  Menu,
  MenuItem,
} from "@mui/material";
import { ConfirmDeleteDialog } from "../shared/ConfirmDeleteDialog";
import { EditSubsectionModal } from "./EditSubsectionModal";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import { UI, cardSx, ghostButtonSx, pillSx, rowActionSx, rowDeleteSx, thinScrollSx } from "../../lib/ui";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlineOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import MoneyOffIcon from "@mui/icons-material/MoneyOff";
import CheckBoxIcon from "@mui/icons-material/CheckBox";
import CheckBoxOutlineBlankIcon from "@mui/icons-material/CheckBoxOutlineBlank";
import {
  DndContext,
  closestCorners,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { unifiedGroupRows, moveGroupRow } from "./group-row-order";
import {
  groupHeaderId,
  groupContainerId,
  subsectionContainerId,
  findItemLoc,
  findSubsectionGroupId,
  groupHeaderAcceptsDrag,
  resolveOver,
  isSameContainer,
  moveItemBetweenContainers,
  isSubsectionShownOpen,
  shouldMoveWhileHovering,
  isDropIntoCollapsedSubsection,
} from "./plan-drag";
import type { DragPosition, ItemLoc } from "./plan-drag";
import { useUpdate, useDelete } from "@refinedev/core";
import { AvailableCell } from "./AvailableCell";
import { formatMoney } from "../../lib/cents";
import {
  SUBSECTION_RAIL,
  SUBSECTION_HEADER_TINT,
  SUBSECTION_ITEMS_TINT,
} from "../../lib/constants";
import { resolveItemDisplay } from "../../lib/budget-display";
import { PayPeriod } from "../../lib/pay-period-utils";
// The Plan's row types and the ⚠ badge's rule live in lib/plan-model.ts,
// shared with the phone app's Plan screen.
import {
  describePlanSync,
  groupAvailableCents,
  subsectionAvailableCents,
  notChargedNote,
  NOT_CHARGED_EXPLANATION,
} from "../../lib/plan-model";
import type {
  BillPaymentRef,
  BudgetItem,
  BudgetSubsection,
  BudgetGroup,
} from "../../lib/plan-model";
import {
  TOOLTIP_AMBER,
  TooltipBody,
  TooltipTitle,
  tooltipStyleProps,
} from "../../lib/tooltip-styles";

// Re-exported so the files that import these from here keep working.
export type { BillPaymentRef, BudgetItem, BudgetSubsection, BudgetGroup };

/**
 * The three columns every line of the Plan shares (group header, subsection
 * header, envelope): the name, the amount, and the line's edit and delete
 * buttons at the right end, as in the Bills and Personal lists. The last two
 * have fixed widths, also where a line has no button, so the amounts stand in
 * one column down the page and the pencils and bins in two of their own.
 * (Until Dec 29 2026 the buttons stood between the name and the amount, which
 * left them floating in the middle of the row; user report.)
 */
const PLAN_COLUMNS = { xs: "minmax(0, 1fr) 88px 72px", sm: "minmax(0, 1fr) 112px 72px" };
// A group's header has its Item / Subsection buttons between the name and the
// total; on a phone-wide window they get a line of their own under them.
const PLAN_HEADER_COLUMNS = { xs: PLAN_COLUMNS.xs, sm: "minmax(0, 1fr) auto 112px 72px" };
/** A line's right padding: a little less than its left, because the buttons bring their own. */
const PLAN_PADDING_RIGHT = { xs: 1, sm: 1.5 };
/** The box of a line's buttons: the pencil first, so a line without a bin keeps its pencil in the column. */
const planActionsSx = { display: "flex", justifyContent: "flex-start", alignItems: "center" } as const;

export interface BillRef {
  id: string;
  name: string;
  amount: number;
  dueDate: number;
  withdrawalCycle: string;
}

export interface PersonalRef {
  name: string;
  amount?: number;
  withdrawalCycle: string;
}

interface BudgetTableProps {
  groups: BudgetGroup[];
  bills?: BillRef[];
  personals?: PersonalRef[];
  periods?: PayPeriod[];
  onAvailableClick: (item: BudgetItem, anchor: HTMLElement) => void;
  onAddItem: (groupId: string) => void;
  onAddSubsection?: (group: { id: string; name: string }) => void;
  onEditItem?: (item: BudgetItem) => void;
  /** Mark / un-mark one payment of a bill as "not charged" (a free month). */
  onToggleNotCharged?: (item: BudgetItem, payment: BillPaymentRef) => void;
}

// ── Drag-and-drop rules ──
// Which container a dragged item comes from, what a drop target stands for
// (a group's header, its direct-items zone, a subsection, a single row) and
// the move between containers are pure functions in plan-drag.ts.
//
// The rows directly under a group (its direct items + its subsections, one
// shared sortOrder space) are ordered by group-row-order.ts. They are drawn
// and saved by sortOrder, never by the order of `group.items` — so every
// top-level move goes through those helpers, which renumber sortOrder.

export const BudgetTable = ({
  groups: propGroups,
  bills = [],
  personals = [],
  periods = [],
  onAvailableClick,
  onAddItem,
  onAddSubsection,
  onEditItem,
  onToggleNotCharged,
}: BudgetTableProps) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const { mutate: updateItem } = useUpdate();
  const { mutate: updateSubsection } = useUpdate();
  const { mutate: deleteItem } = useDelete();
  const { mutate: deleteGroup } = useDelete();
  const { mutate: deleteSubsection } = useDelete();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [openSubsections, setOpenSubsections] = useState<
    Record<string, boolean>
  >({});
  const [pendingDeleteItem, setPendingDeleteItem] = useState<BudgetItem | null>(
    null,
  );
  const [pendingDeleteGroup, setPendingDeleteGroup] =
    useState<BudgetGroup | null>(null);
  const [pendingDeleteSubsection, setPendingDeleteSubsection] =
    useState<BudgetSubsection | null>(null);
  const [editSubsection, setEditSubsection] =
    useState<BudgetSubsection | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);
  // Where the dragged ITEM was when the drag started (null for a subsection
  // and while nothing is dragged). It decides, for the whole drag, which
  // group headers are drop targets — see groupHeaderAcceptsDrag.
  const [dragOrigin, setDragOrigin] = useState<ItemLoc | null>(null);
  // Local mirror of props so drags render optimistically. We only re-sync from
  // props when NOT mid-drag; otherwise Refine's cache invalidation could snap
  // rows back to their pre-drag positions mid-gesture and confuse the user.
  const [groups, setGroups] = useState<BudgetGroup[]>(propGroups);
  const propsRef = useRef(propGroups);

  useEffect(() => {
    if (propsRef.current !== propGroups) {
      propsRef.current = propGroups;
      if (activeId === null) {
        setGroups(propGroups);
      }
    }
  }, [propGroups, activeId]);

  // Default-open: unset entries render as expanded — user must explicitly
  // collapse to hide. Simplifies onboarding (nothing hidden by default) at
  // the cost of losing collapse state across renders/nav.
  const isOpen = (id: string) =>
    openGroups[id] === undefined ? true : openGroups[id];
  // A subsection without items is always drawn open (nothing to hide, and its
  // empty drop zone must not come and go) — see isSubsectionShownOpen.
  const isOpenSub = (sub: BudgetSubsection) =>
    isSubsectionShownOpen(sub.items.length, openSubsections[sub.id]);
  // The user's own choice, whatever the subsection holds right now: an item
  // that arrived in a subsection collapsed this way would not be drawn.
  const isSubCollapsed = (subsectionId: string) =>
    openSubsections[subsectionId] === false;

  // A subsection that has been EMPTIED while it was collapsed (its items went
  // away with their bill, say) forgets that it was collapsed. It is drawn open
  // anyway while empty; without this the next item dropped on its "Drag one
  // here" area would land inside a collapsed subsection and vanish from view.
  useEffect(() => {
    const stale = groups
      .flatMap((g) => g.subsections)
      .filter((s) => s.items.length === 0 && openSubsections[s.id] === false)
      .map((s) => s.id);
    if (stale.length === 0) return;
    setOpenSubsections((prev) => {
      const next = { ...prev };
      stale.forEach((id) => delete next[id]);
      return next;
    });
  }, [groups, openSubsections]);

  // Where the pointer was at the last move-while-hovering of this drag (see
  // shouldMoveWhileHovering, rule 2). A ref: it must not cause a render.
  const lastHoverMoveRef = useRef<DragPosition | null>(null);

  const handleDragStart = (e: DragStartEvent) => {
    const id = e.active.id as string;
    setActiveId(id);
    setDragOrigin(findItemLoc(groups, id));
    lastHoverMoveRef.current = null;
  };

  // Cross-container item moves happen live during onDragOver so the user
  // sees the item enter the target container as they hover. Within-container
  // sort ordering and subsection reordering are finalized in onDragEnd —
  // reordering mid-hover would fight dnd-kit's own transforms.
  //
  // Whether to move at all is decided HERE, before the state update, by
  // shouldMoveWhileHovering: never into a collapsed subsection (the dragged
  // row would stop being drawn) and never twice at one pointer position (two
  // moves that undo each other would otherwise loop until React gives up and
  // the page goes blank). The updater below stays pure — React may run an
  // updater more than once, so nothing in it may remember anything.
  const handleDragOver = (e: DragOverEvent) => {
    const { active, over, delta } = e;
    if (!over) return;
    const activeIdStr = active.id as string;
    const overIdStr = over.id as string;
    if (activeIdStr === overIdStr) return;

    const fromNow = findItemLoc(groups, activeIdStr);
    const targetNow = fromNow ? resolveOver(groups, overIdStr) : null;
    if (!fromNow || !targetNow) return;
    const at: DragPosition = { x: delta.x, y: delta.y };
    if (
      !shouldMoveWhileHovering(fromNow, targetNow, {
        isCollapsed: isSubCollapsed,
        lastMoveAt: lastHoverMoveRef.current,
        at,
      })
    )
      return;
    lastHoverMoveRef.current = at;

    setGroups((prev) => {
      // Only handle item drags in onDragOver (subsection drags handled in onDragEnd).
      const fromLoc = findItemLoc(prev, activeIdStr);
      if (!fromLoc) return prev;

      const target = resolveOver(prev, overIdStr);
      if (!target) return prev;

      if (isSameContainer(fromLoc, target)) return prev;

      return moveItemBetweenContainers(prev, activeIdStr, target);
    });
  };

  // Diff the final drag layout against the original props snapshot and fire
  // targeted useUpdate calls for anything that moved container or shifted
  // index. Diffing avoids N writes on every drop when only one row changed.
  const persistChanges = (
    original: BudgetGroup[],
    final: BudgetGroup[],
  ) => {
    const origItems = new Map<string, BudgetItem>();
    const origSubs = new Map<string, BudgetSubsection>();
    original.forEach((g) => {
      g.items.forEach((it) => origItems.set(it.id, it));
      g.subsections.forEach((s) => {
        origSubs.set(s.id, s);
        s.items.forEach((it) => origItems.set(it.id, it));
      });
    });

    final.forEach((g) => {
      const rows = unifiedGroupRows(g);
      rows.forEach((row, rowIdx) => {
        if (row.kind === "item") {
          const orig = origItems.get(row.id);
          if (!orig) return;
          const changedGroup = orig.groupId !== g.id;
          const changedSub = (orig.subsectionId ?? null) !== null;
          const changedSort = orig.sortOrder !== rowIdx;
          if (changedGroup || changedSub || changedSort) {
            updateItem({
              resource: "BudgetCategoryItem",
              id: row.id,
              values: {
                groupId: g.id,
                subsectionId: null,
                sortOrder: rowIdx,
              },
              successNotification: false,
            });
          }
        } else {
          const sub = g.subsections.find((s) => s.id === row.id);
          if (!sub) return;
          const origSub = origSubs.get(row.id);
          if (origSub && origSub.sortOrder !== rowIdx) {
            updateSubsection({
              resource: "BudgetCategorySubsection",
              id: row.id,
              values: { sortOrder: rowIdx },
              successNotification: false,
            });
          }
          sub.items.forEach((it, subIdx) => {
            const orig = origItems.get(it.id);
            if (!orig) return;
            const changedGroup = orig.groupId !== g.id;
            const changedSub = (orig.subsectionId ?? null) !== sub.id;
            const changedSort = orig.sortOrder !== subIdx;
            if (changedGroup || changedSub || changedSort) {
              updateItem({
                resource: "BudgetCategoryItem",
                id: it.id,
                values: {
                  groupId: g.id,
                  subsectionId: sub.id,
                  sortOrder: subIdx,
                },
                successNotification: false,
              });
            }
          });
        }
      });
    });
  };

  // Final commit for both item and subsection drags. Restores props on
  // "dropped outside a valid target" (over === null) so the optimistic
  // in-progress state doesn't stick around after an abandoned drag.
  const handleDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    setDragOrigin(null);
    const { active, over } = e;
    if (!over) {
      setGroups(propsRef.current);
      return;
    }
    const activeIdStr = active.id as string;
    const overIdStr = over.id as string;

    setGroups((prev) => {
      let next = prev;

      // Subsection drag: reorder rows at group level.
      // Subsections and direct items share sortOrder space, so a subsection
      // moving up "past" a direct item must renumber both to stay consistent.
      const subGroupId = findSubsectionGroupId(prev, activeIdStr);
      if (subGroupId) {
        next = prev.map((g) =>
          g.id === subGroupId ? moveGroupRow(g, activeIdStr, overIdStr) : g,
        );
        persistChanges(propsRef.current, next);
        return next;
      }

      // Item drag: cross-container moves were applied in onDragOver.
      // Here, finalize within-container ordering if dropping on another item.
      const fromLoc = findItemLoc(prev, activeIdStr);
      if (!fromLoc) return prev;
      const target = resolveOver(prev, overIdStr);
      if (!target) {
        persistChanges(propsRef.current, prev);
        return prev;
      }

      // Dropped on a collapsed subsection: the hover left the item where it
      // was (it would not have been drawn in there), so the move happens now.
      if (isDropIntoCollapsedSubsection(fromLoc, target, isSubCollapsed)) {
        next = moveItemBetweenContainers(prev, activeIdStr, target);
        persistChanges(propsRef.current, next);
        return next;
      }

      // Still over the group's header at the drop: resolveOver aims that at
      // the group's first row, so the item ends up (or stays) on top.
      if (isSameContainer(fromLoc, target) && target.overItemId) {
        next = prev.map((g) => {
          if (g.id !== target.groupId) return g;
          if (target.kind === "direct") {
            // Top-level items are drawn and saved by sortOrder (shared with
            // the group's subsections), so the move has to renumber it.
            // Re-ordering only the `items` array here changed nothing: the
            // row snapped back and no write was sent (fixed in 0.8.2).
            return moveGroupRow(g, activeIdStr, target.overItemId as string);
          }
          return {
            ...g,
            subsections: g.subsections.map((s) => {
              if (s.id !== target.subsectionId) return s;
              const oldIdx = s.items.findIndex((i) => i.id === activeIdStr);
              const newIdx = s.items.findIndex(
                (i) => i.id === target.overItemId,
              );
              if (oldIdx < 0 || newIdx < 0 || oldIdx === newIdx) return s;
              return { ...s, items: arrayMove(s.items, oldIdx, newIdx) };
            }),
          };
        });
      }

      persistChanges(propsRef.current, next);
      return next;
    });
  };

  const handleDragCancel = () => {
    setActiveId(null);
    setDragOrigin(null);
    setGroups(propsRef.current);
  };

  const confirmDeleteItem = () => {
    if (!pendingDeleteItem) return;
    deleteItem({
      resource: "BudgetCategoryItem",
      id: pendingDeleteItem.id,
      successNotification: false,
    });
    setPendingDeleteItem(null);
  };

  const confirmDeleteGroup = () => {
    if (!pendingDeleteGroup) return;
    deleteGroup({
      resource: "BudgetCategoryGroup",
      id: pendingDeleteGroup.id,
      successNotification: false,
    });
    setPendingDeleteGroup(null);
  };

  const confirmDeleteSubsection = () => {
    if (!pendingDeleteSubsection) return;
    deleteSubsection({
      resource: "BudgetCategorySubsection",
      id: pendingDeleteSubsection.id,
      successNotification: false,
    });
    setPendingDeleteSubsection(null);
  };

  return (
    // Each group is a card of its own; this column of cards is what scrolls
    // (the page's title row and the Ready-to-assign bar stay put above it).
    // Phone widths (xs): a row needs ~440px to stay readable, so the cards
    // scroll sideways there together.
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        overflowX: { xs: "auto", sm: "visible" },
      }}
    >
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          ...thinScrollSx,
          overflowX: "hidden",
          display: "flex",
          flexDirection: "column",
          gap: 2,
          // The scroll bar (8px, app/providers.tsx) stands in the page's gutter,
          // 6px beside the cards, so the cards are exactly as wide as the
          // Ready-to-assign bar above them: 14px out, 8px bar + 6px air back in.
          // The room is kept when nothing scrolls, so opening a group never
          // moves the amounts sideways.
          mr: { sm: "-14px" },
          pr: { xs: 0, sm: "6px" },
          scrollbarGutter: { sm: "stable" },
          // For the last card's edge at the bottom.
          pb: 0.5,
        }}
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCorners}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          {groups.map((group) => {
            const allGroupItems = [
              ...group.items,
              ...group.subsections.flatMap((s) => s.items),
            ];
            const totals = { available: groupAvailableCents(group) };
            const open = isOpen(group.id);
            const groupHasContent =
              allGroupItems.length > 0 || group.subsections.length > 0;

            const rows = unifiedGroupRows(group);
            const rowIds = rows.map((r) => r.id);
            // The same check each row's ⚠ makes (describePlanSync).
            const now = new Date();
            const outOfSyncCount = allGroupItems.filter((it) => describePlanSync(it, periods, now).showOutOfSync).length;

            return (
              // No `overflow: hidden` on the card: a row that is dragged out
              // of its group is drawn outside the card for a moment and must
              // not be cut off at its edge.
              <Box key={group.id} sx={{ ...cardSx, flexShrink: 0 }} data-testid="plan-group">
                <GroupHeaderRow
                  groupId={group.id}
                  open={open}
                  // A drop target only for an item that did not start the
                  // drag at this group's top level.
                  acceptsDrag={groupHeaderAcceptsDrag(dragOrigin, group.id)}
                  onClick={() =>
                    setOpenGroups((s) => ({ ...s, [group.id]: !open }))
                  }
                >
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, minWidth: 0 }}>
                    {open ? (
                      <KeyboardArrowDownIcon sx={{ color: UI.textMuted, fontSize: 20, flexShrink: 0 }} />
                    ) : (
                      <KeyboardArrowRightIcon sx={{ color: UI.textMuted, fontSize: 20, flexShrink: 0 }} />
                    )}
                    <Typography
                      sx={{ fontWeight: 600, fontSize: "1rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                    >
                      {group.name}
                    </Typography>
                    {/* How many of the group's envelopes carry the ⚠: seen
                        on the header, so a closed group cannot hide one. */}
                    {outOfSyncCount > 0 && (
                      <Box component="span" sx={{ ...pillSx("warning"), flexShrink: 0 }}>
                        {outOfSyncCount} out of sync
                      </Box>
                    )}
                  </Box>
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: { xs: "flex-start", sm: "flex-end" },
                      gap: 1,
                      // Narrow window: the buttons take the second line.
                      gridColumn: { xs: "1 / -1", sm: "auto" },
                      gridRow: { xs: 2, sm: "auto" },
                    }}
                  >
                    <Button
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddItem(group.id);
                      }}
                      startIcon={<AddIcon sx={{ fontSize: 14 }} />}
                      aria-label="Add item"
                      sx={ghostButtonSx}
                    >
                      Item
                    </Button>
                    {onAddSubsection && (
                      <Button
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddSubsection({
                            id: group.id,
                            name: group.name,
                          });
                        }}
                        startIcon={<AddIcon sx={{ fontSize: 14 }} />}
                        aria-label="Add subsection"
                        sx={ghostButtonSx}
                      >
                        Subsection
                      </Button>
                    )}
                  </Box>
                  <Typography
                    sx={{
                      fontWeight: 600,
                      fontSize: "1rem",
                      textAlign: "right",
                      fontVariantNumeric: "tabular-nums",
                      gridColumn: { xs: 2, sm: "auto" },
                      gridRow: { xs: 1, sm: "auto" },
                    }}
                  >
                    {formatMoney(totals.available)}
                  </Typography>
                  {/* A group can be deleted only once it is empty. Its bin
                      stands under the other lines' bins, hence flex-end. */}
                  <Box sx={{ ...planActionsSx, justifyContent: "flex-end", gridColumn: { xs: 3, sm: "auto" }, gridRow: { xs: 1, sm: "auto" } }}>
                    {!groupHasContent && (
                      <IconButton
                        aria-label={`Delete group ${group.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingDeleteGroup(group);
                        }}
                        sx={rowDeleteSx}
                      >
                        <DeleteOutlineIcon data-testid="DeleteIcon" sx={{ fontSize: 18 }} />
                      </IconButton>
                    )}
                  </Box>
                </GroupHeaderRow>

                <Collapse in={open}>
                  <SortableContext
                    items={rowIds}
                    strategy={verticalListSortingStrategy}
                  >
                    <GroupDroppable groupId={group.id}>
                      {rows.map((row) => {
                        if (row.kind === "item") {
                          const item = group.items.find(
                            (it) => it.id === row.id,
                          );
                          if (!item) return null;
                          return (
                            <BudgetItemRow
                              key={item.id}
                              item={item}
                              bills={bills}
                              personals={personals}
                              periods={periods}
                              onAvailableClick={onAvailableClick}
                              onDelete={() => setPendingDeleteItem(item)}
                              onEdit={onEditItem}
                              onToggleNotCharged={onToggleNotCharged}
                            />
                          );
                        }
                        const sub = group.subsections.find(
                          (s) => s.id === row.id,
                        );
                        if (!sub) return null;
                        return (
                          <SubsectionBlock
                            key={sub.id}
                            subsection={sub}
                            bills={bills}
                            personals={personals}
                            periods={periods}
                            open={isOpenSub(sub)}
                            // An item is being dragged: a collapsed
                            // subsection lights up as a place to drop it.
                            itemDragActive={dragOrigin !== null}
                            onToggle={() =>
                              setOpenSubsections((s) => ({
                                ...s,
                                [sub.id]: !isOpenSub(sub),
                              }))
                            }
                            onAvailableClick={onAvailableClick}
                            onDeleteItem={(item) =>
                              setPendingDeleteItem(item)
                            }
                            onDeleteSubsection={() =>
                              setPendingDeleteSubsection(sub)
                            }
                            onEditSubsection={() => setEditSubsection(sub)}
                            onEditItem={onEditItem}
                            onToggleNotCharged={onToggleNotCharged}
                          />
                        );
                      })}
                    </GroupDroppable>
                  </SortableContext>
                </Collapse>
              </Box>
            );
          })}
        </DndContext>
      </Box>

      <ConfirmDeleteDialog
        open={!!pendingDeleteItem}
        title="Remove item?"
        description={`Remove "${pendingDeleteItem?.name}" from the budget? This cannot be undone.`}
        onConfirm={confirmDeleteItem}
        onClose={() => setPendingDeleteItem(null)}
      />

      <ConfirmDeleteDialog
        open={!!pendingDeleteGroup}
        title="Delete group?"
        description={`Delete group "${pendingDeleteGroup?.name}"? This cannot be undone.`}
        onConfirm={confirmDeleteGroup}
        onClose={() => setPendingDeleteGroup(null)}
      />

      <ConfirmDeleteDialog
        open={!!pendingDeleteSubsection}
        title="Delete subsection?"
        description={`Delete subsection "${pendingDeleteSubsection?.name}"? This cannot be undone.`}
        onConfirm={confirmDeleteSubsection}
        onClose={() => setPendingDeleteSubsection(null)}
      />

      <EditSubsectionModal
        open={!!editSubsection}
        subsection={editSubsection}
        onClose={() => setEditSubsection(null)}
      />
    </Box>
  );
};

interface GroupHeaderRowProps {
  groupId: string;
  /** True while an item this header can take is being dragged. */
  acceptsDrag: boolean;
  /** The group's rows are shown: the header then has only its top corners round. */
  open: boolean;
  onClick: () => void;
  children: React.ReactNode;
}

// ── GroupHeaderRow ──
// A group's header (name, add buttons, total) — and a drop target that
// stands for "the top of this group": an item dropped on it becomes the first
// row at the group's top level. It is the ONLY way to pull an item out of a
// subsection when the group has no direct items to drop it on (a group whose
// only row is a subsection), which is what made such a subsection impossible
// to empty and delete. The rule itself is in plan-drag.ts (resolveOver).
//
// The target is switched OFF (`disabled`, so dnd-kit's collision detection
// does not see it) unless the dragged row is an item that started the drag
// somewhere else: a row that was already at this group's top level must keep
// seeing the group's rows as its nearest targets, or it stops following the
// cursor at the header. Once on, it stays on until the drop — the item is
// moved into the group while it hovers, and the header has to remain the
// target underneath it.
const GroupHeaderRow = ({
  groupId,
  acceptsDrag,
  open,
  onClick,
  children,
}: GroupHeaderRowProps) => {
  const { setNodeRef, isOver } = useDroppable({
    id: groupHeaderId(groupId),
    disabled: !acceptsDrag,
  });
  const highlighted = isOver && acceptsDrag;
  return (
    <Box
      ref={setNodeRef}
      onClick={onClick}
      sx={{
        display: "grid",
        gridTemplateColumns: PLAN_HEADER_COLUMNS,
        alignItems: "center",
        columnGap: { xs: 1, sm: 2 },
        rowGap: 1,
        pl: { xs: 1.5, sm: 2.5 },
        pr: PLAN_PADDING_RIGHT,
        py: 1.5,
        minHeight: 60,
        // A lighter band, so where one group ends and the next begins is seen at
        // a glance (user report, Jan 2 2027: the Plan's colours ran together).
        bgcolor: highlighted ? UI.pickedGround : UI.band,
        // An inset ring instead of a border, so the row does not change size.
        boxShadow: highlighted ? `inset 0 0 0 1px ${UI.pickedBorder}` : "none",
        // Follows the card's corners (the card itself does not clip).
        borderRadius: open ? "13px 13px 0 0" : "13px",
        cursor: "pointer",
        transition: "background-color 120ms, box-shadow 120ms",
      }}
    >
      {children}
    </Box>
  );
};

interface GroupDroppableProps {
  groupId: string;
  children: React.ReactNode;
}

// Empty-container droppable so dragging into a group with no items still
// hits a valid target. Highlights subtly when hovered mid-drag.
const GroupDroppable = ({ groupId, children }: GroupDroppableProps) => {
  const { setNodeRef, isOver } = useDroppable({
    id: groupContainerId(groupId),
  });
  return (
    <Box
      ref={setNodeRef}
      sx={{
        minHeight: 28,
        bgcolor: isOver ? UI.hover : "transparent",
        borderRadius: "0 0 13px 13px",
        transition: "background-color 120ms",
      }}
    >
      {children}
    </Box>
  );
};

interface SubsectionBlockProps {
  subsection: BudgetSubsection;
  bills: BillRef[];
  personals: PersonalRef[];
  periods?: PayPeriod[];
  /** Drawn open? Always true while the subsection has no items. */
  open: boolean;
  /** True while an ITEM is being dragged anywhere in the table. */
  itemDragActive: boolean;
  onToggle: () => void;
  onAvailableClick: (item: BudgetItem, anchor: HTMLElement) => void;
  onDeleteItem: (item: BudgetItem) => void;
  onDeleteSubsection: () => void;
  onEditSubsection: () => void;
  onEditItem?: (item: BudgetItem) => void;
  /** Mark / un-mark one payment of a bill as "not charged" (a free month). */
  onToggleNotCharged?: (item: BudgetItem, payment: BillPaymentRef) => void;
}

// ── SubsectionBlock ──
// Simultaneously a `useSortable` node (draggable within its group) AND a
// `useDroppable` target (accepts items being dragged in). Own header row
// with edit/delete affordances plus its own item list.
//
// The header and the items under it read as ONE block: the header's left
// rail runs on down beside the items on a faint tint, and the block ends
// with a little space, so it is plain which rows are inside the subsection
// and which are back at the group's top level (user feedback, Dec 2026).
//
// A subsection with no items cannot be collapsed (no arrow, the header is
// not a toggle): there is nothing to hide, and its drop area — which says
// what it is for — has to stay put, or the rows below shift when it goes.
const SubsectionBlock = ({
  subsection,
  bills,
  personals,
  periods = [],
  open,
  itemDragActive,
  onToggle,
  onAvailableClick,
  onDeleteItem,
  onDeleteSubsection,
  onEditSubsection,
  onEditItem,
  onToggleNotCharged,
}: SubsectionBlockProps) => {
  const {
    attributes,
    listeners,
    setNodeRef: setSortableRef,
    transform,
    transition,
    isDragging,
    isOver: isOverBlock,
  } = useSortable({ id: subsection.id });
  const { setNodeRef: setDroppableRef, isOver } = useDroppable({
    id: subsectionContainerId(subsection.id),
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const itemIds = subsection.items.map((it) => it.id);
  const subTotal = subsectionAvailableCents(subsection);
  const empty = subsection.items.length === 0;
  // A collapsed subsection takes a dragged item only when it is dropped (the
  // row could not be drawn inside it while held), so its header shows that
  // it is the target.
  const dropTarget = itemDragActive && !open && (isOverBlock || isOver);

  return (
    // The rail and the tint belong to the whole block (header + items), so
    // where the subsection starts and ends is plain.
    <Box
      ref={setSortableRef}
      style={style}
      sx={{ my: 0.75, borderLeft: `3px solid ${SUBSECTION_RAIL}`, bgcolor: SUBSECTION_ITEMS_TINT }}
    >
      <Box
        onClick={empty ? undefined : onToggle}
        sx={{
          display: "grid",
          gridTemplateColumns: PLAN_COLUMNS,
          alignItems: "center",
          gap: { xs: 1, sm: 2 },
          // Like an envelope's row: the drag handle sits in the left padding,
          // so the arrow stands exactly above the names of the items inside.
          pl: 0.25,
          pr: PLAN_PADDING_RIGHT,
          minHeight: 48,
          borderTop: `1px solid ${UI.hairline}`,
          bgcolor: dropTarget ? UI.pickedGround : SUBSECTION_HEADER_TINT,
          boxShadow: dropTarget ? `inset 0 0 0 1px ${UI.pickedBorder}` : "none",
          transition: "background-color 120ms, box-shadow 120ms",
          cursor: empty ? "default" : "pointer",
          "&:hover .subsection-handle": { opacity: 1 },
        }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
          <Box
            {...attributes}
            {...listeners}
            className="subsection-handle"
            onClick={(e) => e.stopPropagation()}
            sx={{
              cursor: "grab",
              opacity: 0,
              transition: "opacity 120ms",
              // Touch screens have no hover to reveal it: always visible there.
              "@media (hover: none)": { opacity: 1 },
              color: "text.secondary",
              display: "flex",
            }}
          >
            <DragIndicatorIcon sx={{ fontSize: 16 }} />
          </Box>
          {empty ? (
            // No arrow: nothing to open or close. The spacer keeps the name
            // in line with the other subsections' names.
            <Box sx={{ width: 20, flexShrink: 0 }} />
          ) : open ? (
            <KeyboardArrowDownIcon sx={{ color: SUBSECTION_RAIL, fontSize: 20, flexShrink: 0 }} />
          ) : (
            <KeyboardArrowRightIcon sx={{ color: SUBSECTION_RAIL, fontSize: 20, flexShrink: 0 }} />
          )}
          <Typography sx={{ fontWeight: 600, fontSize: "0.875rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {subsection.name}
          </Typography>
          {/* Says what this row is: a subsection, and how much is in it. */}
          <Box component="span" sx={{ ...pillSx("personal"), fontWeight: 500, flexShrink: 0 }}>
            {/* The word is dropped on a phone-wide window: the rail and the
                tint already say what the row is, and the name needs the room. */}
            <Box component="span" sx={{ display: { xs: "none", sm: "inline" } }}>Subsection ·{"\u00a0"}</Box>
            {subsection.items.length} {subsection.items.length === 1 ? "item" : "items"}
          </Box>
        </Box>
        <Typography sx={{ fontWeight: 600, fontSize: "0.875rem", color: UI.textSecondary, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
          {formatMoney(subTotal)}
        </Typography>
        <Box sx={planActionsSx}>
          <IconButton
            onClick={(e) => {
              e.stopPropagation();
              onEditSubsection();
            }}
            aria-label={`Edit subsection ${subsection.name}`}
            sx={rowActionSx}
          >
            <EditOutlinedIcon data-testid="EditIcon" sx={{ fontSize: 18 }} />
          </IconButton>
          {/* A subsection can be deleted only once it is empty. */}
          {subsection.items.length === 0 && (
            <IconButton
              onClick={(e) => {
                e.stopPropagation();
                onDeleteSubsection();
              }}
              aria-label={`Delete subsection ${subsection.name}`}
              sx={rowDeleteSx}
            >
              <DeleteOutlineIcon data-testid="DeleteIcon" sx={{ fontSize: 18 }} />
            </IconButton>
          )}
        </Box>
      </Box>
      <SortableContext
        items={open ? itemIds : []}
        strategy={verticalListSortingStrategy}
      >
        <Box
          ref={setDroppableRef}
          sx={{
            minHeight: empty ? 40 : 0,
            bgcolor: isOver && empty ? UI.hover : "transparent",
            transition: "background-color 120ms",
          }}
        >
          {empty && (
            // Says what the space is for, so it does not read as a stray gap.
            <Typography
              sx={{
                // In line with the subsection's name (handle, arrow).
                pl: "50px",
                pr: 2.5,
                lineHeight: "40px",
                fontSize: "0.8125rem",
                color: UI.textMuted,
                borderTop: `1px solid ${UI.hairline}`,
              }}
            >
              No items yet. Drag one here.
            </Typography>
          )}
          {open &&
            subsection.items.map((item) => (
              <BudgetItemRow
                key={item.id}
                item={item}
                bills={bills}
                personals={personals}
                periods={periods}
                onAvailableClick={onAvailableClick}
                onDelete={() => onDeleteItem(item)}
                onEdit={onEditItem}
                onToggleNotCharged={onToggleNotCharged}
              />
            ))}
        </Box>
      </SortableContext>
    </Box>
  );
};


/** Teal: "this payment is not charged" — calm, unlike the amber of a warning. */
const NO_CHARGE_COLOR = "#2dd4bf";

interface BudgetItemRowProps {
  item: BudgetItem;
  bills: BillRef[];
  personals: PersonalRef[];
  periods?: PayPeriod[];
  onAvailableClick: (item: BudgetItem, anchor: HTMLElement) => void;
  onDelete: () => void;
  onEdit?: (item: BudgetItem) => void;
  onToggleNotCharged?: (item: BudgetItem, payment: BillPaymentRef) => void;
}

const formatItemDisplay = (
  item: BudgetItem,
  bills: BillRef[],
  personals: PersonalRef[],
): { displayName: string; cycles: string[] } => {
  const { displayName, cycles } = resolveItemDisplay(item, bills, personals);
  return { displayName, cycles };
};

// ── BudgetItemRow ──
// Sortable row rendering one BudgetCategoryItem. The Available cell is the
// primary interactive element — clicking opens MoveMoneyPopover. The edit and
// delete buttons stand after it at the row's right end, always visible; the
// drag handle and the "not charged" button fade in on row hover.
const BudgetItemRow = ({
  item,
  bills,
  personals,
  periods = [],
  onAvailableClick,
  onDelete,
  onEdit,
  onToggleNotCharged,
}: BudgetItemRowProps) => {
  // ── "Not charged" menu (BILL envelopes) ──
  // A bill's payment the vendor is not charging this time (a free month) can
  // be marked here; the Plan then treats it as settled — see
  // creditBillOccurrenceCents and BudgetPage.handleToggleNotCharged. The
  // MoneyOff button is hover-revealed like the drag handle, and stays visible
  // (teal) while a payment in this view is marked, so the mark is never
  // invisible.
  const [noChargeAnchor, setNoChargeAnchor] = useState<HTMLElement | null>(null);
  const billPayments = item.billPayments ?? [];
  const markedPayments = billPayments.filter((p) => p.notCharged);
  const showNoChargeButton = Boolean(onToggleNotCharged) && billPayments.length > 0;

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const { displayName } = formatItemDisplay(item, bills, personals);
  // "Rent ($1,400.00 - 1st)" → "Rent" + " ($1,400.00 - 1st)", for the two
  // tones of the label. The text itself is unchanged.
  const detailAt = displayName.lastIndexOf(" (");
  const labelName = detailAt > 0 && displayName.endsWith(")") ? displayName.slice(0, detailAt) : displayName;
  const labelDetail = labelName === displayName ? "" : displayName.slice(detailAt);

  // ── Out-of-sync badge visibility ──
  // Compares expected against TOTAL FUNDING this month: available + activity.
  //   available = max(0, prior_carryover) + assigned - activity
  //   available + activity = max(0, prior_carryover) + assigned
  // That's "money that has ever been in this envelope this month" — the
  // right yardstick for "did the plan get its funding". Two cases neither
  // `assigned` nor `available` alone gets right:
  //   1. Prior-month carryover funded the bill without a fresh assign
  //      → assigned would false-flag (assigned=$0 but $X carried over).
  //   2. Bill was assigned AND paid this month, so available is now $0
  //      → available would false-flag (envelope did its job then emptied).
  // available + activity handles both.
  //
  // For BILL envelopes we swap `activityCents` for `activityInBillGraceWindowCents`
  // when available — that excludes payments dated in this calendar month
  // that were actually FOR THE PREVIOUS month's occurrence (e.g. a bill due
  // Jul 31 paid Aug 1 lands in Aug's activity but belongs to July). Non-bill
  // envelopes fall back to raw activityCents since they don't have due
  // dates to define grace windows.
  //
  // Personal envelopes are excluded — repeatWeekly items (Gas, Spending)
  // fluctuate too much week to week to flag meaningfully, and dated
  // personals aren't tracked with the same pay-week rigor as bills.
  // Zero tolerance — funding is integer cents throughout so there's no
  // rounding noise, and any real drift (e.g. a $0.66 overpayment leaving the
  // next occurrence's envelope short) is the exact case Sync Plan exists to
  // catch. Overview plan is the source of truth; the badge fires until the
  // envelope matches it exactly.
  // For BILL envelopes: subtract already-consumed grace-window activity from
  // BOTH `expected` and `fundedCents`. This surfaces "still-to-save" numbers
  // instead of aggregate month-totals. Example (a $125 bill in the Sept view — Sep 4
  // firing paid, Oct 4 firing pending): aggregate says "expects $171.46,
  // currently $173.95, extra $2.49" — mathematically right but confusing.
  // Subtracting the paid $125 from both sides: "expects $46.46, currently
  // $48.95, extra $2.49" — same $2.49 diff, but the numbers are the ones the
  // user is actually thinking about (remaining need for Oct 4 vs available
  // balance right now). The identity holds because
  // (avail + activity) - expected_full == avail - (expected_full - activity).
  //
  // Non-BILL envelopes (CUSTOM null-cycle) keep the aggregate formula —
  // they have no per-occurrence concept and their activity isn't tied to a
  // scheduled event.
  //
  // The math itself lives in `evaluatePlanSync` (lib/budget-utils.ts), shared
  // with the Sync Plan button so the two can never disagree. Payday gating:
  // until this week's paycheck ("Income" memo) is recorded, under-funding is
  // only judged against the PREVIOUS pay week's target.
  // describePlanSync also picks the pay week the comparison is against (the
  // previous one while payday is pending) and words the tooltip's sentence.
  const { showOutOfSync, sentence: outOfSyncSentence } = describePlanSync(item, periods, new Date());

  return (
    <Box
      ref={setNodeRef}
      style={style}
      sx={{
        display: "grid",
        gridTemplateColumns: PLAN_COLUMNS,
        alignItems: "center",
        gap: { xs: 1, sm: 2 },
        // The drag handle sits in the row's left padding, so the names line
        // up with the group's name above them.
        pl: 0.25,
        pr: PLAN_PADDING_RIGHT,
        minHeight: 52,
        borderTop: `1px solid ${UI.hairline}`,
        "&:hover": { bgcolor: UI.hover },
        "&:hover .item-handle, &:hover .item-actions": { opacity: 1 },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
        <Box
          {...attributes}
          {...listeners}
          className="item-handle"
          sx={{
            cursor: "grab",
            opacity: 0,
            transition: "opacity 120ms",
            // Touch screens have no hover to reveal it: always visible there.
            "@media (hover: none)": { opacity: 1 },
            color: UI.textMuted,
            display: "flex",
            flexShrink: 0,
          }}
        >
          <DragIndicatorIcon sx={{ fontSize: 16 }} />
        </Box>
        {/* The label is the shared one ("Rent ($1,400.00 - 1st)"): the name
            in the text colour, what follows it (amount, due day) in grey. */}
        <Typography
          sx={{
            fontWeight: 500,
            fontSize: "0.875rem",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {labelName}
          {labelDetail && (
            <Box
              component="span"
              sx={{
                color: UI.textSecondary,
                fontWeight: 400,
                // Narrow window: the detail goes under the name instead of
                // pushing it out of the row.
                display: { xs: "block", sm: "inline" },
                fontSize: { xs: "0.75rem", sm: "inherit" },
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {labelDetail}
            </Box>
          )}
        </Typography>
        {showOutOfSync && (
          <Tooltip
            placement="top"
            arrow
            {...tooltipStyleProps(TOOLTIP_AMBER)}
            title={
              <>
                <TooltipTitle color={TOOLTIP_AMBER}>Out of sync with plan</TooltipTitle>
                <TooltipBody>
                  {outOfSyncSentence}
                </TooltipBody>
              </>
            }
          >
            <WarningAmberIcon
              sx={{
                fontSize: 16,
                color: TOOLTIP_AMBER,
                flexShrink: 0,
                cursor: "help",
              }}
            />
          </Tooltip>
        )}
        {showNoChargeButton && (
          <>
            <Tooltip
              placement="top"
              arrow
              {...tooltipStyleProps(NO_CHARGE_COLOR)}
              title={
                markedPayments.length > 0 ? (
                  <>
                    <TooltipTitle color={NO_CHARGE_COLOR}>
                      {notChargedNote(item)}
                    </TooltipTitle>
                    <TooltipBody>
                      {NOT_CHARGED_EXPLANATION} Click to change.
                    </TooltipBody>
                  </>
                ) : (
                  <>
                    <TooltipTitle color={NO_CHARGE_COLOR}>Not being charged?</TooltipTitle>
                    <TooltipBody>
                      Mark a payment you won&apos;t be charged for (a free month), so the plan stops saving for it.
                    </TooltipBody>
                  </>
                )
              }
            >
              <IconButton
                size="small"
                aria-label={`Payments of ${displayName} that are not charged`}
                // Hover-revealed unless something is marked.
                className={markedPayments.length > 0 ? undefined : "item-actions"}
                onClick={(e) => setNoChargeAnchor(e.currentTarget)}
                sx={{
                  p: 0.25,
                  flexShrink: 0,
                  color: markedPayments.length > 0 ? NO_CHARGE_COLOR : "text.secondary",
                  opacity: markedPayments.length > 0 ? 1 : 0,
                  transition: "opacity 120ms",
                  // Touch screens have no hover to reveal it: always visible there.
                  "@media (hover: none)": { opacity: 1 },
                }}
              >
                <MoneyOffIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
            <Menu
              anchorEl={noChargeAnchor}
              open={Boolean(noChargeAnchor)}
              onClose={() => setNoChargeAnchor(null)}
              slotProps={{
                paper: { sx: { borderRadius: 2, backgroundImage: "none", maxWidth: "min(300px, calc(100vw - 32px))" } },
              }}
            >
              <Box sx={{ px: 2, pt: 0.5, pb: 1 }}>
                <Typography sx={{ fontWeight: 700, fontSize: "0.85rem" }}>Not charged</Typography>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block", lineHeight: 1.4 }}>
                  Tick a payment you won&apos;t be charged for, like a free month. The plan stops saving for it. The
                  Overview still shows the bill.
                </Typography>
              </Box>
              {billPayments.map((p) => (
                <MenuItem
                  key={p.dueDateKey}
                  onClick={() => {
                    onToggleNotCharged?.(item, p);
                    setNoChargeAnchor(null);
                  }}
                  sx={{ gap: 1, fontSize: "0.9rem" }}
                >
                  {p.notCharged ? (
                    <CheckBoxIcon sx={{ fontSize: 18, color: NO_CHARGE_COLOR }} />
                  ) : (
                    <CheckBoxOutlineBlankIcon sx={{ fontSize: 18, color: "text.secondary" }} />
                  )}
                  Due {p.label}
                </MenuItem>
              ))}
            </Menu>
          </>
        )}
      </Box>
      <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
        <AvailableCell
          cents={item.availableCents}
          onClick={(anchor) => onAvailableClick(item, anchor)}
        />
      </Box>
      <Box sx={planActionsSx}>
        {onEdit && (
          <IconButton aria-label={`Edit ${displayName}`} sx={rowActionSx} onClick={() => onEdit(item)}>
            <EditOutlinedIcon data-testid="EditIcon" sx={{ fontSize: 18 }} />
          </IconButton>
        )}
        <IconButton aria-label={`Remove ${displayName}`} sx={rowDeleteSx} onClick={onDelete}>
          <DeleteOutlineIcon data-testid="DeleteIcon" sx={{ fontSize: 18 }} />
        </IconButton>
      </Box>
    </Box>
  );
};
