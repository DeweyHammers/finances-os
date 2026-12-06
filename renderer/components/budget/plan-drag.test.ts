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
