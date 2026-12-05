/**
 * phone-fill-mock.ts — give the local sync mock something for the phone's
 * browser check to connect to (plans/phone-app.md → "Checking it without a
 * phone").
 *
 *   npx tsx tests/helpers/libsql-sync-server-child.ts --port 18081   # the mock (launch.json → sync-mock)
 *   npx tsx scripts/phone-fill-mock.ts                               # schema + the demo tour's FAKE data
 *   npx tsx scripts/phone-fill-mock.ts --stamp 5                     # …then stamp another schema version (the "Update needed" state)
 *   npm run phone:dev                                                # connect to http://127.0.0.1:18081, any token
 *
 * The rows come from prisma/demo/demo.db — the picture tour's made-up
 * household ("Alex"; `node scripts/demo/tour.mjs` fills it). dev.db and the
 * installed app's database are never opened.
 *
 * SAFETY: this script replaces every row of its target. It therefore refuses
 * any address that is not this PC itself (127.0.0.1 / localhost), so it can
 * never be pointed at a real database — not by a typo, not by an argument.
 * A restart of the mock empties it again.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@libsql/client";
import { dumpDatabase, loadStatements } from "../shared/data";
import { openLibsql } from "../shared/data/backends/libsql";

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = argValue("--url") ?? "http://127.0.0.1:18081";
const stamp = argValue("--stamp");
const source = path.resolve("prisma/demo/demo.db");
/** Statements per request: the same size the desktop uses for its own uploads. */
const BATCH_SIZE = 200;

function fail(message: string): never {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") {
  fail(`Refusing to fill ${url}: this script only ever writes to the local mock (127.0.0.1 / localhost).`);
}
if (!fs.existsSync(source)) {
  fail("prisma/demo/demo.db is missing. Create it with:  node scripts/demo/create-db.mjs   (and fill it with the tour: scripts/demo/tour.mjs)");
}
if (stamp !== undefined && !/^\d+$/.test(stamp)) fail("--stamp takes a whole number, e.g. --stamp 5");

async function main(): Promise<void> {
  // The demo database is only read (query_only): the dump is taken in memory.
  const demo = openLibsql(source, { readOnly: true });
  const dump = await dumpDatabase(demo);
  await demo.close();

  const client = createClient({ url, authToken: "mock" });
  try {
    const statements = loadStatements(dump);
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
      await client.batch(statements.slice(i, i + BATCH_SIZE), "write");
    }
    if (stamp !== undefined) {
      await client.execute({ sql: 'UPDATE "SchemaVersion" SET "version" = ?', args: [Number(stamp)] });
    }
    const version = await client.execute('SELECT max("version") AS v FROM "SchemaVersion"');
    const rows = dump.tables.reduce((sum, table) => sum + table.rows.length, 0);
    console.log(`✔ ${url} now holds the demo data: ${rows} rows in ${dump.tables.length} tables, schema version ${version.rows[0]?.v}.`);
  } finally {
    client.close();
  }
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
