// @vitest-environment node
/**
 * The journal of unpushed writes (main/sync-journal.ts) on a real file in a
 * temp dir. Generic sample data only. What a conflict replay does with these
 * entries is pinned in sync.routes.test.ts; here: what is kept, what survives
 * the app closing, and when the journal says it cannot be trusted.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { compactForReplay, WriteJournal, type JournalEntry } from "./sync-journal";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-journal-test-"));
const file = path.join(tmpDir, "replica.db.unpushed.jsonl");
const fresh = () => new WriteJournal(() => file);

const created: JournalEntry = {
  op: "create",
  resource: "Bill",
  id: "bill-1",
  values: { id: "bill-1", name: "Phone plan", amount: 30, createdAt: new Date("2026-10-02T12:00:00.000Z") },
};
const edited: JournalEntry = { op: "update", resource: "Bill", id: "bill-1", values: { amount: 35 } };
const removed: JournalEntry = { op: "delete", resource: "Bill", id: "bill-1" };

beforeEach(() => {
  for (const f of fs.readdirSync(tmpDir)) fs.rmSync(path.join(tmpDir, f), { force: true });
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("compactForReplay — the entries to make again", () => {
  const split = (id: string): JournalEntry => ({ op: "create", resource: "BillSplit", id, values: { id, billId: "b", monthKey: "2026-11", weekIndex: 0, amountCents: 100, occurrenceCoord: 4 } });

  it("of two Optimize runs only the second one's rows are made: both hold the same bill, month and week", () => {
    const entries: JournalEntry[] = [split("first"), { op: "delete", resource: "BillSplit", id: "first" }, split("second")];
    const { entries: kept, madeAndDeleted } = compactForReplay(entries);
    expect(kept).toEqual(entries.slice(1));
    expect(Array.from(madeAndDeleted)).toEqual(["first"]);
  });

  it("everything else stays, in order", () => {
    const entries = [created, edited, removed, { op: "update", resource: "BillSplit", id: "old", values: { amountCents: 5 } } as JournalEntry];
    expect(compactForReplay(entries).entries).toEqual(entries);
  });
});

describe("the journal of unpushed writes", () => {
  it("keeps what was written, in order, and hands out copies", () => {
    const journal = fresh();
    expect(journal.length).toBe(0);
    journal.append([created]);
    journal.append([edited, removed]);
    expect(journal.length).toBe(3);
    expect(journal.snapshot().map((e) => e.op)).toEqual(["create", "update", "delete"]);
    expect(journal.snapshot(1).map((e) => e.op)).toEqual(["update", "delete"]);
    // A copy: what the caller does with it does not reach the journal.
    journal.snapshot().pop();
    expect(journal.length).toBe(3);
    // Nothing to note is nothing written.
    journal.append([]);
    expect(journal.length).toBe(3);
  });

  it("outlives the app: the next run reads the same entries back, dates as ISO text", () => {
    fresh().append([created, edited]);
    const next = fresh();
    next.load();
    expect(next.incomplete).toBe(false);
    expect(next.snapshot()).toEqual([
      { ...created, values: { ...created.values, createdAt: "2026-10-02T12:00:00.000Z" } },
      edited,
    ]);
  });

  it("no file means nothing was waiting, and that is a complete journal", () => {
    const journal = fresh();
    journal.load();
    expect(journal.length).toBe(0);
    expect(journal.incomplete).toBe(false);
  });

  it("a push that succeeded drops what was noted before it began and keeps what came after", () => {
    const journal = fresh();
    journal.append([created, edited]);
    const noted = journal.length;
    journal.append([removed]); // lands while the sync is on its way
    journal.dropFirst(noted);
    expect(journal.snapshot()).toEqual([removed]);
    const next = fresh();
    next.load();
    expect(next.snapshot()).toEqual([removed]);
    // Everything pushed: the file goes too.
    journal.dropFirst(journal.length);
    expect(journal.length).toBe(0);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("says when it does not cover everything, across a restart, until a push succeeds", () => {
    const journal = fresh();
    journal.markIncomplete();
    journal.append([created]);
    expect(journal.incomplete).toBe(true);

    const next = fresh();
    next.load();
    expect(next.incomplete).toBe(true);
    expect(next.length).toBe(1);

    // A push went through: what is left is all there is, so it is whole again.
    next.dropFirst(1);
    expect(next.incomplete).toBe(false);
    const after = fresh();
    after.load();
    expect(after.incomplete).toBe(false);
    expect(after.length).toBe(0);
  });

  it("a line that cannot be read (the app died while writing it) makes the journal incomplete, and the rest is kept", () => {
    fresh().append([created]);
    fs.appendFileSync(file, '{"op":"update","resource":"Bill","id":"bill-1","values":{"amo');
    const journal = fresh();
    journal.load();
    expect(journal.length).toBe(1);
    expect(journal.incomplete).toBe(true);

    // So does a line that is JSON but not an entry.
    fs.writeFileSync(file, `${JSON.stringify(created)}\n${JSON.stringify({ something: "else" })}\n`);
    const other = fresh();
    other.load();
    expect(other.length).toBe(1);
    expect(other.incomplete).toBe(true);
  });

  it("clear empties it for good; forget only empties the memory (the app closing)", () => {
    const journal = fresh();
    journal.append([created, edited]);
    journal.forget();
    expect(journal.length).toBe(0);
    journal.load();
    expect(journal.length).toBe(2);

    journal.markIncomplete();
    journal.clear();
    expect(journal.length).toBe(0);
    expect(journal.incomplete).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("a file that cannot be written never fails the save: this run goes by its memory and the next one is told not to trust it", () => {
    // The journal's "file" is a folder: appending to it fails.
    const blocked = path.join(tmpDir, "a-folder");
    fs.mkdirSync(blocked);
    const journal = new WriteJournal(() => blocked);
    expect(() => journal.append([created])).not.toThrow();
    expect(journal.length).toBe(1);
    expect(journal.incomplete).toBe(true);
  });
});
