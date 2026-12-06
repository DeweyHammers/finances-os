import { describe, it, expect } from "vitest";
import type { BudgetGroup, BudgetItem } from "../../lib/plan-model";
import { unifiedGroupRows } from "./group-row-order";
import {
  groupHeaderId,
  groupContainerId,
  subsectionContainerId,
  findItemLoc,
  firstGroupRowId,
  groupHeaderAcceptsDrag,
  resolveOver,
  isSameContainer,
  moveItemBetweenContainers,
  isSameDragPosition,
  isSubsectionShownOpen,
  shouldMoveWhileHovering,
  isDropIntoCollapsedSubsection,
} from "./plan-drag";

// Generic sample data only (the repo is public).
//   Home   — rent, power, [Fun: movies, games], water
//   Goals  — [Later: trip, laptop]          ← a group whose ONLY row is a
//            subsection: the case that could not be emptied before the
//            group's header became a drop target (Dec 2026).
//   Empty  — nothing
const item = (
  id: string,
  groupId: string,
  sortOrder: number,
  subsectionId: string | null = null,
): BudgetItem => ({
  id,
  groupId,
  subsectionId,
  name: id,
  sortOrder,
  sourceType: "CUSTOM",
  assignedCents: 0,
  activityCents: 0,
  availableCents: 0,
});

const sampleGroups = (): BudgetGroup[] => [
  {
    id: "home",
    name: "Home",
    sortOrder: 0,
    items: [
      item("rent", "home", 0),
      item("power", "home", 1),
      item("water", "home", 3),
    ],
    subsections: [
      {
        id: "fun",
        groupId: "home",
        name: "Fun",
        sortOrder: 2,
        items: [item("movies", "home", 0, "fun"), item("games", "home", 1, "fun")],
      },
    ],
  },
  {
    id: "goals",
    name: "Goals",
    sortOrder: 1,
    items: [],
    subsections: [
      {
        id: "later",
        groupId: "goals",
        name: "Later",
        sortOrder: 0,
        items: [
          item("trip", "goals", 0, "later"),
          item("laptop", "goals", 1, "later"),
        ],
      },
    ],
  },
  { id: "empty", name: "Empty", sortOrder: 2, items: [], subsections: [] },
];

const group = (groups: BudgetGroup[], id: string) =>
  groups.find((g) => g.id === id) as BudgetGroup;

/** A group's top-level rows as the table draws them: ids in sortOrder. */
const order = (groups: BudgetGroup[], id: string) =>
  unifiedGroupRows(group(groups, id)).map((r) => r.id);

/** What a drop of `itemId` on the droppable `overId` does while hovering. */
const drop = (groups: BudgetGroup[], itemId: string, overId: string) => {
  const target = resolveOver(groups, overId);
  if (!target) throw new Error(`no drop target for ${overId}`);
  return moveItemBetweenContainers(groups, itemId, target);
};

describe("resolveOver — what a drop target stands for", () => {
  it("a group's header = the top of the group: in front of its first row", () => {
    const groups = sampleGroups();
    expect(resolveOver(groups, groupHeaderId("home"))).toEqual({
      kind: "direct",
      groupId: "home",
      overItemId: "rent",
    });
    // The first row may be a SUBSECTION — the header still means "before it".
    expect(resolveOver(groups, groupHeaderId("goals"))).toEqual({
      kind: "direct",
      groupId: "goals",
      overItemId: "later",
    });
  });

  it("the header of an empty group has no row to go in front of", () => {
    expect(resolveOver(sampleGroups(), groupHeaderId("empty"))).toEqual({
      kind: "direct",
      groupId: "empty",
      overItemId: undefined,
    });
  });

  it("the header of a group that no longer exists is no target", () => {
    expect(resolveOver(sampleGroups(), groupHeaderId("gone"))).toBeNull();
  });

  it("keeps the older targets as they were", () => {
    const groups = sampleGroups();
    // The group's direct-items zone: append.
    expect(resolveOver(groups, groupContainerId("home"))).toEqual({
      kind: "direct",
      groupId: "home",
    });
    // A subsection's item list, and a subsection's own row: into it.
    expect(resolveOver(groups, subsectionContainerId("fun"))).toEqual({
      kind: "sub",
      groupId: "home",
      subsectionId: "fun",
    });
    expect(resolveOver(groups, "fun")).toEqual({
      kind: "sub",
      groupId: "home",
      subsectionId: "fun",
    });
    // A direct item / an item inside a subsection: in front of it.
    expect(resolveOver(groups, "power")).toEqual({
      kind: "direct",
      groupId: "home",
      overItemId: "power",
    });
    expect(resolveOver(groups, "games")).toEqual({
      kind: "sub",
      groupId: "home",
      subsectionId: "fun",
      overItemId: "games",
    });
    expect(resolveOver(groups, "no-such-row")).toBeNull();
  });
});

describe("pulling items out of a subsection (the Dec 2026 report)", () => {
  it("a drop on the group's header moves the item to the group's top level", () => {
    // "Goals" holds nothing but the subsection "Later", so there is no
    // top-level item to drop on — the header is the way out.
    const next = drop(sampleGroups(), "trip", groupHeaderId("goals"));
    const goals = group(next, "goals");

    expect(order(next, "goals")).toEqual(["trip", "later"]);
    expect(goals.items).toEqual([
      expect.objectContaining({
        id: "trip",
        groupId: "goals",
        subsectionId: null,
        sortOrder: 0,
      }),
    ]);
    // The subsection moved down one and lost the item.
    expect(goals.subsections[0].sortOrder).toBe(1);
    expect(goals.subsections[0].items.map((i) => i.id)).toEqual(["laptop"]);
    expect(findItemLoc(next, "trip")).toEqual({
      kind: "direct",
      groupId: "goals",
    });
  });

  it("every item can leave, which leaves the subsection empty (deletable)", () => {
    let groups = sampleGroups();
    groups = drop(groups, "trip", groupHeaderId("goals"));
    groups = drop(groups, "laptop", groupHeaderId("goals"));

    // The table shows a subsection's delete button only when it has no items.
    expect(group(groups, "goals").subsections[0].items).toEqual([]);
    // Each drop lands first, so the later one is on top.
    expect(order(groups, "goals")).toEqual(["laptop", "trip", "later"]);
    expect(
      unifiedGroupRows(group(groups, "goals")).map((r) => r.sortOrder),
    ).toEqual([0, 1, 2]);
  });

  it("does not touch any other group", () => {
    const before = sampleGroups();
    const next = drop(before, "trip", groupHeaderId("goals"));
    expect(group(next, "home")).toBe(group(before, "home"));
    expect(group(next, "empty")).toBe(group(before, "empty"));
  });

  it("a drop on a direct item still lands in front of that item", () => {
    const next = drop(sampleGroups(), "movies", "water");
    expect(order(next, "home")).toEqual([
      "rent",
      "power",
      "fun",
      "movies",
      "water",
    ]);
    expect(findItemLoc(next, "movies")).toEqual({
      kind: "direct",
      groupId: "home",
    });
  });
});

describe("other drops on a group's header", () => {
  it("an item from another group lands first in that group", () => {
    const next = drop(sampleGroups(), "trip", groupHeaderId("home"));
    expect(order(next, "home")).toEqual([
      "trip",
      "rent",
      "power",
      "fun",
      "water",
    ]);
    expect(group(next, "home").items.find((i) => i.id === "trip")).toEqual(
      expect.objectContaining({ groupId: "home", subsectionId: null }),
    );
  });

  it("an item lands in an empty group", () => {
    const next = drop(sampleGroups(), "rent", groupHeaderId("empty"));
    expect(order(next, "empty")).toEqual(["rent"]);
    expect(order(next, "home")).toEqual(["power", "fun", "water"]);
  });

  it("counts as a move between containers for an item in a subsection", () => {
    const groups = sampleGroups();
    const from = findItemLoc(groups, "trip");
    const target = resolveOver(groups, groupHeaderId("goals"));
    // Same GROUP, different container: the table moves it while hovering.
    expect(from && target && isSameContainer(from, target)).toBe(false);
  });
});

describe("groupHeaderAcceptsDrag — which drags a group's header takes", () => {
  /** Where an item is when its drag starts. */
  const originOf = (id: string) => findItemLoc(sampleGroups(), id);

  it("an item that started inside one of the group's own subsections", () => {
    expect(groupHeaderAcceptsDrag(originOf("trip"), "goals")).toBe(true);
    expect(groupHeaderAcceptsDrag(originOf("movies"), "home")).toBe(true);
  });

  it("an item from another group, direct or in a subsection", () => {
    expect(groupHeaderAcceptsDrag(originOf("rent"), "goals")).toBe(true);
    expect(groupHeaderAcceptsDrag(originOf("movies"), "empty")).toBe(true);
  });

  it("not an item that started at the group's top level — that drag stays as it was", () => {
    expect(groupHeaderAcceptsDrag(originOf("rent"), "home")).toBe(false);
  });

  it("not a subsection, and nothing while no drag is going on", () => {
    // A subsection is no item, so its drag has no origin.
    expect(originOf("fun")).toBeNull();
    expect(groupHeaderAcceptsDrag(null, "home")).toBe(false);
  });

  it("keeps taking the item after it has arrived at the top level", () => {
    // The origin is fixed at the start of the drag. While hovering, the item
    // is moved into the group at once — the header must stay the target under
    // it, or the nearest row decides and the item can bounce back.
    const groups = sampleGroups();
    const origin = findItemLoc(groups, "trip");
    const next = drop(groups, "trip", groupHeaderId("goals"));
    expect(findItemLoc(next, "trip")).toEqual({ kind: "direct", groupId: "goals" });
    expect(groupHeaderAcceptsDrag(origin, "goals")).toBe(true);

    // …and still hovering the header is then a no-op re-order: the target is
    // the item's own container, aimed at the first row — the item itself.
    const from = findItemLoc(next, "trip");
    const target = resolveOver(next, groupHeaderId("goals"));
    expect(from && target && isSameContainer(from, target)).toBe(true);
    expect(target?.overItemId).toBe("trip");
  });
});

describe("moving an item into a subsection (unchanged behaviour)", () => {
  it("lands in front of the item it was dropped on", () => {
    const next = drop(sampleGroups(), "rent", "games");
    const fun = group(next, "home").subsections[0];
    expect(fun.items.map((i) => i.id)).toEqual(["movies", "rent", "games"]);
    expect(fun.items[1].subsectionId).toBe("fun");
  });

  it("goes to the end when dropped on the subsection itself", () => {
    const next = drop(sampleGroups(), "rent", "fun");
    expect(
      group(next, "home").subsections[0].items.map((i) => i.id),
    ).toEqual(["movies", "games", "rent"]);
  });

  it("returns the same groups for an item that does not exist", () => {
    const groups = sampleGroups();
    expect(drop(groups, "no-such-item", "rent")).toBe(groups);
  });
});

describe("firstGroupRowId", () => {
  it("follows sortOrder, not the order of the arrays", () => {
    const groups = sampleGroups();
    group(groups, "home").items.reverse();
    expect(firstGroupRowId(groups, "home")).toBe("rent");
    expect(firstGroupRowId(groups, "empty")).toBeUndefined();
    expect(firstGroupRowId(groups, "gone")).toBeUndefined();
  });
});

// ── Moving an item while it is still held (Dec 2026) ──
// User report: "I was moving the items around a lot between subsection and
// main category without clicking them in … and I crashed the app". These pin
// the two rules that keep a held item from being moved where it cannot be
// drawn, or moved twice with the mouse standing still.

describe("isSubsectionShownOpen — an empty subsection cannot be closed", () => {
  it("a subsection with items follows the user's own choice", () => {
    expect(isSubsectionShownOpen(2, undefined)).toBe(true); // never touched
    expect(isSubsectionShownOpen(2, true)).toBe(true);
    expect(isSubsectionShownOpen(2, false)).toBe(false);
  });

  it("a subsection without items is drawn open, whatever was stored", () => {
    // Collapsing an empty one used to take its drop area away and shift the
    // rows below it.
    expect(isSubsectionShownOpen(0, undefined)).toBe(true);
    expect(isSubsectionShownOpen(0, true)).toBe(true);
    expect(isSubsectionShownOpen(0, false)).toBe(true);
  });
});

describe("isSameDragPosition", () => {
  it("is false before the first move of a drag", () => {
    expect(isSameDragPosition(null, { x: 0, y: 0 })).toBe(false);
  });

  it("is true within a pixel, false once the pointer has travelled", () => {
    expect(isSameDragPosition({ x: 10, y: 40 }, { x: 10, y: 40 })).toBe(true);
    expect(isSameDragPosition({ x: 10, y: 40 }, { x: 10.4, y: 39.5 })).toBe(true);
    expect(isSameDragPosition({ x: 10, y: 40 }, { x: 10, y: 41 })).toBe(false);
    expect(isSameDragPosition({ x: 10, y: 40 }, { x: 12, y: 40 })).toBe(false);
  });
});

describe("shouldMoveWhileHovering — when a held item changes container", () => {
  /** No subsection is collapsed, no move has happened yet. */
  const fresh = {
    isCollapsed: () => false,
    lastMoveAt: null,
    at: { x: 0, y: 30 },
  };
  /** "Fun" is collapsed (the user's own choice). */
  const funCollapsed = { ...fresh, isCollapsed: (id: string) => id === "fun" };

  /** Where `itemId` is, and what hovering `overId` aims at. */
  const hover = (groups: BudgetGroup[], itemId: string, overId: string) => {
    const from = findItemLoc(groups, itemId);
    const target = resolveOver(groups, overId);
    if (!from || !target) throw new Error(`cannot hover ${itemId} on ${overId}`);
    return { from, target };
  };

  it("moves into an open subsection, and out of one", () => {
    const groups = sampleGroups();
    const into = hover(groups, "rent", "games");
    expect(shouldMoveWhileHovering(into.from, into.target, fresh)).toBe(true);
    const out = hover(groups, "movies", "water");
    expect(shouldMoveWhileHovering(out.from, out.target, fresh)).toBe(true);
    const viaHeader = hover(groups, "trip", groupHeaderId("goals"));
    expect(
      shouldMoveWhileHovering(viaHeader.from, viaHeader.target, fresh),
    ).toBe(true);
  });

  it("does not move an item that is already in that container", () => {
    const groups = sampleGroups();
    const sameGroup = hover(groups, "rent", "water");
    expect(
      shouldMoveWhileHovering(sameGroup.from, sameGroup.target, fresh),
    ).toBe(false);
    const sameSub = hover(groups, "movies", "games");
    expect(shouldMoveWhileHovering(sameSub.from, sameSub.target, fresh)).toBe(
      false,
    );
  });

  it("never moves into a collapsed subsection — the row would not be drawn", () => {
    const groups = sampleGroups();
    // A collapsed subsection shows only its header row, so that is the target.
    const { from, target } = hover(groups, "rent", "fun");
    expect(shouldMoveWhileHovering(from, target, funCollapsed)).toBe(false);
    // Another subsection, still open, takes the item as before.
    const other = hover(groups, "rent", "later");
    expect(
      shouldMoveWhileHovering(other.from, other.target, funCollapsed),
    ).toBe(true);
    // And an item can still leave towards the group's top level.
    const out = hover(groups, "trip", "rent");
    expect(shouldMoveWhileHovering(out.from, out.target, funCollapsed)).toBe(
      true,
    );
  });

  it("moves only once while the pointer stands still", () => {
    // The loop this ends: the item moves into the subsection, the changed
    // layout puts a top-level row under the same pointer, the item moves
    // back, and so on with nobody touching the mouse.
    let groups = sampleGroups();
    const at = { x: 0, y: 30 };
    let lastMoveAt: { x: number; y: number } | null = null;
    let moves = 0;
    // The two targets the layout alternates between at that one position.
    for (const overId of ["games", "water", "games", "water", "games"]) {
      const from = findItemLoc(groups, "rent");
      const target = resolveOver(groups, overId);
      if (!from || !target) throw new Error("lost the item");
      if (
        shouldMoveWhileHovering(from, target, {
          isCollapsed: () => false,
          lastMoveAt,
          at,
        })
      ) {
        groups = moveItemBetweenContainers(groups, "rent", target);
        lastMoveAt = at;
        moves += 1;
      }
    }
    expect(moves).toBe(1);
    expect(findItemLoc(groups, "rent")).toEqual({
      kind: "sub",
      groupId: "home",
      subsectionId: "fun",
    });

    // The pointer moves on: the next move is allowed again.
    const from = findItemLoc(groups, "rent");
    const target = resolveOver(groups, "water");
    expect(
      from &&
        target &&
        shouldMoveWhileHovering(from, target, {
          isCollapsed: () => false,
          lastMoveAt,
          at: { x: 0, y: 34 },
        }),
    ).toBe(true);
  });
});

describe("isDropIntoCollapsedSubsection — the move the hover left for the drop", () => {
  const funCollapsed = (id: string) => id === "fun";
  const nothingCollapsed = () => false;

  it("an item dropped on a collapsed subsection goes in at the drop", () => {
    const groups = sampleGroups();
    const from = findItemLoc(groups, "rent");
    const target = resolveOver(groups, "fun");
    if (!from || !target) throw new Error("no target");
    expect(isDropIntoCollapsedSubsection(from, target, funCollapsed)).toBe(true);

    // What the table then does with it: the item joins the end of the
    // subsection and leaves the group's top level.
    const next = moveItemBetweenContainers(groups, "rent", target);
    expect(
      group(next, "home").subsections[0].items.map((i) => i.id),
    ).toEqual(["movies", "games", "rent"]);
    expect(order(next, "home")).toEqual(["power", "fun", "water"]);
  });

  it("comes from another group just the same", () => {
    const groups = sampleGroups();
    const from = findItemLoc(groups, "trip");
    const target = resolveOver(groups, "fun");
    expect(
      from && target && isDropIntoCollapsedSubsection(from, target, funCollapsed),
    ).toBe(true);
  });

  it("not for an open subsection — the hover already moved the item", () => {
    const groups = sampleGroups();
    const from = findItemLoc(groups, "rent");
    const target = resolveOver(groups, "fun");
    expect(
      from &&
        target &&
        isDropIntoCollapsedSubsection(from, target, nothingCollapsed),
    ).toBe(false);
  });

  it("not for a drop at a group's top level, nor for an item already inside", () => {
    const groups = sampleGroups();
    const toTop = resolveOver(groups, "water");
    const movies = findItemLoc(groups, "movies");
    expect(
      movies && toTop && isDropIntoCollapsedSubsection(movies, toTop, funCollapsed),
    ).toBe(false);
    const ownSub = resolveOver(groups, "fun");
    expect(
      movies &&
        ownSub &&
        isDropIntoCollapsedSubsection(movies, ownSub, funCollapsed),
    ).toBe(false);
  });
});
