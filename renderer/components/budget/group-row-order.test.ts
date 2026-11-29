import { describe, it, expect } from "vitest";
import {
  unifiedGroupRows,
  applyGroupRowOrder,
  moveGroupRow,
  insertGroupItem,
} from "./group-row-order";

// Generic sample data only (the repo is public): a "Home" group with three
// items directly in it and one subsection between them.
const item = (id: string, sortOrder: number) => ({ id, sortOrder, name: id });
const sub = (id: string, sortOrder: number, items: string[] = []) => ({
  id,
  sortOrder,
  items: items.map((i, idx) => item(i, idx)),
});

const homeGroup = () => ({
  id: "home",
  items: [item("rent", 0), item("power", 1), item("water", 3)],
  subsections: [sub("fun", 2, ["movies", "games"])],
});

/** The group's top-level rows as the table draws them: ids in sortOrder. */
const order = (g: Parameters<typeof unifiedGroupRows>[0]) =>
  unifiedGroupRows(g).map((r) => r.id);

describe("unifiedGroupRows", () => {
  it("orders items and subsections together by sortOrder, not by array order", () => {
    const g = homeGroup();
    // Shuffling the arrays must not matter — sortOrder alone decides.
    g.items.reverse();
    expect(order(g)).toEqual(["rent", "power", "fun", "water"]);
  });

  it("puts the item first when an item and a subsection share a sortOrder", () => {
    const g = { items: [item("rent", 1)], subsections: [sub("fun", 1)] };
    expect(order(g)).toEqual(["rent", "fun"]);
  });
});

describe("applyGroupRowOrder", () => {
  it("renumbers both kinds 0..n-1 in the given order and keeps other fields", () => {
    const g = homeGroup();
    const rows = unifiedGroupRows(g).reverse(); // water, fun, power, rent
    const next = applyGroupRowOrder(g, rows);
    expect(next.items).toEqual([
      { id: "water", sortOrder: 0, name: "water" },
      { id: "power", sortOrder: 2, name: "power" },
      { id: "rent", sortOrder: 3, name: "rent" },
    ]);
    expect(next.subsections.map((s) => [s.id, s.sortOrder])).toEqual([
      ["fun", 1],
    ]);
    // A subsection keeps its own items untouched.
    expect(next.subsections[0].items).toEqual(g.subsections[0].items);
    expect(next.id).toBe("home");
  });
});

describe("moveGroupRow — re-ordering the rows at a group's top level", () => {
  it("moves a direct item DOWN onto another direct item (the Nov 2026 bug)", () => {
    // rent dropped on power: before the fix only the `items` array was
    // re-ordered, sortOrder stayed, and the table (which sorts by sortOrder)
    // showed the old order and saved nothing.
    const next = moveGroupRow(homeGroup(), "rent", "power");
    expect(order(next)).toEqual(["power", "rent", "fun", "water"]);
    expect(next.items.map((i) => [i.id, i.sortOrder])).toEqual([
      ["power", 0],
      ["rent", 1],
      ["water", 3],
    ]);
  });

  it("moves a direct item UP onto another direct item", () => {
    const next = moveGroupRow(homeGroup(), "power", "rent");
    expect(order(next)).toEqual(["power", "rent", "fun", "water"]);
  });

  it("moves a direct item past a subsection, renumbering the subsection too", () => {
    const next = moveGroupRow(homeGroup(), "rent", "water");
    expect(order(next)).toEqual(["power", "fun", "water", "rent"]);
    expect(next.subsections[0].sortOrder).toBe(1);
    expect(next.items.find((i) => i.id === "rent")?.sortOrder).toBe(3);
  });

  it("moves a subsection between direct items (unchanged behaviour)", () => {
    const next = moveGroupRow(homeGroup(), "fun", "rent");
    expect(order(next)).toEqual(["fun", "rent", "power", "water"]);
  });

  it("sorts out tied sortOrders left by older data", () => {
    // Every row at 0 — what rows created before sortOrder was maintained
    // could look like. After one move every row has its own number.
    const g = {
      items: [item("rent", 0), item("power", 0), item("water", 0)],
      subsections: [] as ReturnType<typeof sub>[],
    };
    // Which tied row is drawn first is up to the sort — the move is relative
    // to whatever the table shows, so read that order instead of assuming it.
    const shown = order(g);
    const [first, second, last] = shown;
    const next = moveGroupRow(g, last, first);
    expect(order(next)).toEqual([last, first, second]);
    expect(next.items.map((i) => i.sortOrder)).toEqual([0, 1, 2]);
  });

  it("returns the same object when there is nothing to move", () => {
    const g = homeGroup();
    expect(moveGroupRow(g, "rent", "rent")).toBe(g);
    expect(moveGroupRow(g, "rent", "no-such-row")).toBe(g);
    expect(moveGroupRow(g, "no-such-row", "rent")).toBe(g);
    // An item INSIDE a subsection is not a top-level row.
    expect(moveGroupRow(g, "rent", "movies")).toBe(g);
  });
});

describe("insertGroupItem — an item arriving from another container", () => {
  it("lands in front of the row it was dropped on, whatever sortOrder it had", () => {
    // "movies" had sortOrder 0 inside its subsection; at the top level that
    // number would have put it first.
    const next = insertGroupItem(homeGroup(), item("movies", 0), "water");
    expect(order(next)).toEqual(["rent", "power", "fun", "movies", "water"]);
    expect(next.items.find((i) => i.id === "movies")?.sortOrder).toBe(3);
    expect(next.items.find((i) => i.id === "water")?.sortOrder).toBe(4);
  });

  it("goes to the end when dropped on the group itself", () => {
    const next = insertGroupItem(homeGroup(), item("movies", 0));
    expect(order(next)).toEqual(["rent", "power", "fun", "water", "movies"]);
  });

  it("goes to the end when the row it was dropped on is unknown", () => {
    const next = insertGroupItem(homeGroup(), item("movies", 0), "gone");
    expect(order(next).at(-1)).toBe("movies");
  });
});
