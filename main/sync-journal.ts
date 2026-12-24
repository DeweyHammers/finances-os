/**
 * sync-journal.ts — this device's writes that the cloud has not seen yet
 * (Dec 2026, plans/bank-import.md → "what has to change first — sync
 * conflicts"). No Electron imports; main/sync.ts owns the one instance.
 *
 * Why it exists. libsql refuses a push when the cloud moved on while this
 * device had unpushed changes, and it cannot merge: one side's whole
 * database wins. Until now the user picked the side. With this journal the
 * app can do better by itself: take the cloud's copy and make this device's
 * own writes AGAIN on top of it (main/sync.ts → settleByReplay). For that it
 * has to know what those writes were — which is all this file keeps.
 *
 * What an entry is: one write as the API made it — the resource, the
 * operation, the row's id and the values. For a create the values are the
 * STORED row (id, generated dates and all), so making it again gives the
 * same row and everything written later still points at it. For an update
 * they are the request's body as it was sent. This is the shape
 * `DataStore.batch` takes; its replay mode is what reads it back.
 *
 * Where it lives: in memory, and line by line in a file beside the local
 * copy (`replica.db.unpushed.jsonl`), because unpushed changes outlive the
 * app — they sit in the copy's WAL until the next start — and so must the
 * record of what they were. The file is NOT one of libsql's side files and
 * is not touched when the copy is thrown away and fetched again.
 *
 * `incomplete` is the honest flag: the copy holds unpushed changes this
 * journal has no record of (left by a build from before the journal existed,
 * or after a failed write to the file). Replay is then not safe — it would
 * drop them — and the user is asked, as before. It clears with the first
 * push that succeeds: from then on the journal is the whole truth again.
 *
 * Order and timing: a route appends AFTER its write committed, and a sync
 * that succeeded drops the entries that were there BEFORE it began
 * (`dropFirst`), never the whole journal — a write that lands while the sync
 * is on its way must stay. An entry can therefore outlive its own push by
 * one sync (appended a moment after the sync noted the length); replay
 * tolerates that, since every entry can be made twice with the same result.
 */
import fs from "fs";

/** One write this device made: `DataStore.batch`'s shape, by resource name. */
export interface JournalEntry {
  op: "create" | "update" | "delete";
  /** The model's name ("Bill", "AccountTransaction", …). */
  resource: string;
  id: string;
  /** create: the stored row. update: the body as sent. delete: absent. */
  values?: Record<string, unknown>;
}

/** The line that marks a journal as not covering everything unpushed. */
const INCOMPLETE_LINE = JSON.stringify({ incomplete: true });

function isEntry(value: unknown): value is JournalEntry {
  const entry = value as JournalEntry;
  return (
    !!entry &&
    (entry.op === "create" || entry.op === "update" || entry.op === "delete") &&
    typeof entry.resource === "string" &&
    typeof entry.id === "string"
  );
}

/**
 * Records nothing else points at and that the app deletes and makes anew
 * under the SAME unique key: Optimize's rows above all, and the per-month and
 * per-paycheck exceptions.
 */
const REMADE = new Set(["billsplit", "billoverride", "billnocharge", "incomeoverride"]);

/**
 * The entries to replay: of a REMADE row that was made and later deleted in
 * the same journal only the delete is kept.
 *
 * Why: a journal may be replayed onto a cloud that already has it (the app
 * died between the push and the swap of the copy). Making the FIRST of two
 * Optimize runs again there meets the second run's rows, which hold the same
 * bill, month and pay week: a unique key refuses it, and the user was asked
 * to choose a side for nothing. Nothing points at these rows, so leaving out
 * one that is gone at the end changes nothing else.
 */
export function compactForReplay(entries: readonly JournalEntry[]): { entries: JournalEntry[]; madeAndDeleted: Set<string> } {
  const remade = (entry: JournalEntry) => REMADE.has(entry.resource.toLowerCase());
  const deletedAt = new Map<string, number>();
  entries.forEach((entry, i) => {
    if (entry.op === "delete" && remade(entry)) deletedAt.set(entry.id, i);
  });
  const madeAndDeleted = new Set<string>();
  const kept = entries.filter((entry, i) => {
    if (entry.op === "delete" || !remade(entry) || !((deletedAt.get(entry.id) ?? -1) > i)) return true;
    if (entry.op === "create") madeAndDeleted.add(entry.id);
    return false;
  });
  return { entries: kept, madeAndDeleted };
}

export class WriteJournal {
  private entries: JournalEntry[] = [];
  private flaggedIncomplete = false;

  /** `filePath` is asked for each time: the copy's folder is only known once sync is set up. */
  constructor(private readonly filePath: () => string) {}

  get length(): number {
    return this.entries.length;
  }

  /** True when the copy may hold unpushed changes this journal does not list. */
  get incomplete(): boolean {
    return this.flaggedIncomplete;
  }

  /** The entries from `from` on (a copy: the caller may keep it across awaits). */
  snapshot(from = 0): JournalEntry[] {
    return this.entries.slice(from);
  }

  /**
   * Read what the previous run left. A line that cannot be read (the app
   * died in the middle of writing it, or the file was damaged) makes the
   * journal incomplete: something was meant to be there and is not.
   */
  load(): void {
    this.entries = [];
    this.flaggedIncomplete = false;
    let text: string;
    try {
      text = fs.readFileSync(this.filePath(), "utf8");
    } catch {
      return; // no file = nothing was waiting
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        const value = JSON.parse(line);
        if (value && value.incomplete === true) this.flaggedIncomplete = true;
        else if (isEntry(value)) this.entries.push(value);
        else this.flaggedIncomplete = true;
      } catch {
        this.flaggedIncomplete = true;
      }
    }
  }

  /** Note writes that just committed. Never throws: a journal problem must not fail the user's save. */
  append(entries: readonly JournalEntry[]): void {
    if (entries.length === 0) return;
    this.entries.push(...entries);
    try {
      // Dates become ISO text here; DataStore reads that back as dates.
      fs.appendFileSync(this.filePath(), entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""), "utf8");
    } catch (e) {
      // The memory copy still serves this run; the next one must not trust the file.
      console.warn("[Sync] could not write the journal of unpushed changes:", e instanceof Error ? e.message : e);
      this.markIncomplete();
    }
  }

  /** The copy holds unpushed changes that are not listed here. */
  markIncomplete(): void {
    if (this.flaggedIncomplete) return;
    this.flaggedIncomplete = true;
    try {
      fs.appendFileSync(this.filePath(), `${INCOMPLETE_LINE}\n`, "utf8");
    } catch {
      /* in memory is what this run goes by */
    }
  }

  /**
   * A push succeeded: the first `count` entries (the ones noted before it
   * began) are in the cloud. Whatever is left is the whole of what is
   * unpushed, so the journal is complete again.
   */
  dropFirst(count: number): void {
    if (count <= 0 && !this.flaggedIncomplete) return;
    this.entries = this.entries.slice(Math.max(0, count));
    this.flaggedIncomplete = false;
    this.rewrite();
  }

  /** Nothing of this device's is unpushed any more (the copy was fetched again, or sync was switched off). */
  clear(): void {
    this.entries = [];
    this.flaggedIncomplete = false;
    this.rewrite();
  }

  /** Forget the memory copy and leave the file: the app "closing", in tests. */
  forget(): void {
    this.entries = [];
    this.flaggedIncomplete = false;
  }

  private rewrite(): void {
    try {
      if (this.entries.length === 0) {
        fs.rmSync(this.filePath(), { force: true });
        return;
      }
      // Written beside and moved over, so a crash leaves the old file or the new one.
      const next = `${this.filePath()}.tmp`;
      fs.writeFileSync(next, this.entries.map((entry) => `${JSON.stringify(entry)}\n`).join(""), "utf8");
      fs.renameSync(next, this.filePath());
    } catch (e) {
      console.warn("[Sync] could not rewrite the journal of unpushed changes:", e instanceof Error ? e.message : e);
      // The file may now list entries that were pushed. Replay tolerates
      // that (an entry made twice gives the same row), so it stays trusted.
    }
  }
}
