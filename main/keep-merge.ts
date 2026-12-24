/**
 * keep-merge.ts — what the cloud got while a sandbox was open, carried into
 * the sandbox's data before that replaces the cloud's (Sandbox "Keep" on a
 * synced PC, main/sync.ts → keepSandboxToSync).
 *
 * Keep used to replace the cloud's rows with the sandbox's, full stop. The
 * phone and the bank import write to the cloud on their own, so a purchase
 * logged while the sandbox was open was gone, and in no backup (Dec 2026
 * audit).
 *
 * Three sets of rows decide it, row by row, by table and id:
 *   base    this PC's copy as it was when the sandbox was entered (it does
 *           not move while a sandbox is open: sync is paused)
 *   theirs  the cloud now
 *   mine    the sandbox
 * A row that differs between base and theirs was changed by another device —
 * unless this PC had an unpushed change of its own to it (`ownIds`). It is
 * taken over when the sandbox left that row alone. Where both changed the
 * same row the sandbox wins, because Keep is the user's own choice; the
 * cloud's version is in the .bak that the caller writes first.
 *
 * The result has to be a database the cloud accepts, so it is put together in
 * a real SQLite file: a row that breaks a unique rule is left out, and one
 * that points at something the sandbox deleted is unlinked or left out, the
 * way the schema's own ON DELETE rules have it.
 */
import fs from "fs";
import { openLibsql } from "../shared/data/backends/libsql";
import { dumpDatabase, loadDatabase, type DatabaseDump, type SqlValue } from "../shared/data";

type Rows = Map<string, SqlValue[]>;

/** A table's rows by id; null for the one table without an id (SchemaVersion). */
function rowsById(dump: DatabaseDump, table: string): Rows | null {
  const found = dump.tables.find((t) => t.table === table);
  const idAt = found?.columns.indexOf("id") ?? -1;
  if (!found || idAt < 0) return null;
  return new Map(found.rows.map((row) => [String(row[idAt]), row]));
}

const same = (a: SqlValue[] | undefined, b: SqlValue[] | undefined): boolean => JSON.stringify(a) === JSON.stringify(b);
const quote = (name: string): string => `"${name}"`;

export interface KeepMerge {
  dump: DatabaseDump;
  /** Rows of other devices that were taken over. */
  carried: number;
}

/** `scratchPath`: a file this may create and delete. `ownIds`: "Table:id" of this PC's unpushed changes. */
export async function carryCloudChanges(params: {
  base: DatabaseDump;
  theirs: DatabaseDump;
  mine: DatabaseDump;
  ownIds: ReadonlySet<string>;
  scratchPath: string;
}): Promise<KeepMerge> {
  const { base, theirs, mine, ownIds, scratchPath } = params;

  const changes: { sql: string; args: SqlValue[] }[] = [];
  for (const { table, columns } of mine.tables) {
    const [before, cloud, sandbox] = [rowsById(base, table), rowsById(theirs, table), rowsById(mine, table)];
    if (!before || !cloud || !sandbox) continue;
    for (const id of Array.from(new Set([...Array.from(before.keys()), ...Array.from(cloud.keys())]))) {
      if (same(before.get(id), cloud.get(id))) continue; // nobody touched it out there
      if (ownIds.has(`${table}:${id}`)) continue; // that difference is this PC's own, not pushed yet
      if (!same(before.get(id), sandbox.get(id))) continue; // changed in the sandbox too: the sandbox wins
      const row = cloud.get(id);
      if (!row) {
        changes.push({ sql: `DELETE FROM ${quote(table)} WHERE "id" = ?`, args: [id] });
      } else if (before.has(id)) {
        changes.push({ sql: `UPDATE OR IGNORE ${quote(table)} SET ${columns.map((c) => `${quote(c)} = ?`).join(", ")} WHERE "id" = ?`, args: [...row, id] });
      } else {
        changes.push({
          sql: `INSERT OR IGNORE INTO ${quote(table)} (${columns.map(quote).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
          args: row,
        });
      }
    }
  }
  if (changes.length === 0) return { dump: mine, carried: 0 };

  const removeScratch = () => {
    for (const suffix of ["", "-journal", "-wal", "-shm"]) fs.rmSync(`${scratchPath}${suffix}`, { force: true, maxRetries: 10, retryDelay: 50 });
  };
  removeScratch();
  const db = openLibsql(scratchPath);
  try {
    await loadDatabase(db, mine);
    // Off while the rows go in, whatever their order; checked right after.
    await db.exec("PRAGMA foreign_keys = OFF");
    for (const change of changes) await db.exec(change.sql, change.args);
    // Again and again: taking one row out can leave another without its parent.
    for (;;) {
      const broken = await db.exec("PRAGMA foreign_key_check");
      if (broken.length === 0) break;
      for (const { table, rowid, fkid } of broken) {
        const links = await db.exec(`PRAGMA foreign_key_list(${quote(String(table))})`);
        const link = links.find((l) => Number(l.id) === Number(fkid));
        await db.exec(
          link && String(link.on_delete).toUpperCase() === "SET NULL"
            ? `UPDATE ${quote(String(table))} SET ${quote(String(link.from))} = NULL WHERE rowid = ?`
            : `DELETE FROM ${quote(String(table))} WHERE rowid = ?`,
          [rowid],
        );
      }
    }
    return { dump: await dumpDatabase(db), carried: changes.length };
  } finally {
    await db.close();
    removeScratch();
  }
}
