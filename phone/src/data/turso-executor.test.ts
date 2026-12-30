// @vitest-environment node
/**
 * The phone's REAL data path, end to end: connection.ts + the shared
 * `DataStore` + turso-executor.ts + the browser build of @libsql/client,
 * speaking Hrana over HTTP to the sync mock (tests/helpers/libsql-sync-server,
 * in its own process — the same mock the desktop's sync tests run against).
 * Nothing on the phone's side is faked; only the cloud is the mock.
 *
 * connection.test.ts pins the rules on an in-memory database; this file pins
 * that they still hold through the transport: a create is one request, a
 * delete is an interactive transaction (BEGIN … COMMIT over several requests),
 * a batch of several writes is one too (all or nothing), and an empty cloud
 * stays empty.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SCHEMA_VERSION, resolveModel, schemaStatementsIfNotExists } from "../../../shared/data";
import { startSyncServerProcess, type SyncServerProcess } from "../../../tests/helpers/libsql-sync-server";
import { Connection, type SavedSettings, type SettingsStorage } from "./connection";
import { runBatch } from "./queries";
import { openTurso } from "./turso-executor";

const TOKEN = "test-token-not-real";
let cloud: SyncServerProcess;

beforeAll(async () => {
  cloud = await startSyncServerProcess();
}, 60_000);

afterAll(async () => {
  await cloud?.close();
});

beforeEach(async () => {
  await cloud.reset();
});

/** What the desktop's first upload leaves in the cloud: the schema, stamped, no rows. */
async function giveTheCloudTheSchema(): Promise<void> {
  await cloud.batch(schemaStatementsIfNotExists().map((sql) => ({ sql, args: [] })));
}

function memoryStorage(): SettingsStorage & { saved: SavedSettings | null } {
  const storage = {
    saved: null as SavedSettings | null,
    load: async () => storage.saved,
    save: async (settings: SavedSettings) => {
      storage.saved = settings;
    },
    clear: async () => {
      storage.saved = null;
    },
  };
  return storage;
}

const model = (name: string) => resolveModel(name)!;

describe("phone data path against the sync mock (Hrana over HTTP)", () => {
  it("connects, then creates, updates and deletes a row in the cloud", async () => {
    await giveTheCloudTheSchema();
    const storage = memoryStorage();
    const connection = new Connection({ storage, open: openTurso });
    try {
      await connection.connect(cloud.url, TOKEN);
      expect(connection.getStatus()).toMatchObject({ state: "connected", gate: null });
      expect(storage.saved).toEqual({ url: cloud.url, token: TOKEN });
      // The token travelled as a bearer header, as Turso expects it.
      expect((await cloud.snapshot()).authHeaders).toContain(`Bearer ${TOKEN}`);

      const created = await connection.run((store) => store.create(model("Payee"), { name: "Corner shop" }));
      expect(await cloud.exec('SELECT "name" FROM "Payee"')).toEqual([{ name: "Corner shop" }]);

      const id = String(created.id);
      await connection.run((store) => store.update(model("Payee"), id, { name: "Corner shop & deli" }));
      const listed = await connection.run((store) => store.list(model("Payee")));
      expect(listed.items.map((p) => p.name)).toEqual(["Corner shop & deli"]);

      // remove = BEGIN, DELETE … RETURNING, COMMIT: one Hrana stream kept open
      // across several HTTP requests.
      await connection.run((store) => store.remove(model("Payee"), id));
      expect(await cloud.exec('SELECT count(*) AS n FROM "Payee"')).toEqual([{ n: 0 }]);

      // Still this app's version, and only the one stamp the schema came with.
      expect(await cloud.exec('SELECT "version" FROM "SchemaVersion"')).toEqual([{ version: SCHEMA_VERSION }]);
    } finally {
      await connection.forget();
    }
  }, 30_000);

  it("a batch is ONE transaction over the wire: all of it lands, or none of it (the bank inbox's answers)", async () => {
    await giveTheCloudTheSchema();
    const connection = new Connection({ storage: memoryStorage(), open: openTurso });
    try {
      await connection.connect(cloud.url, TOKEN);
      const payee = await connection.run((store) => store.create(model("Payee"), { name: "Corner Market" }));
      const rule = { merchantKey: "corner market", direction: "OUT", kind: "ASK", merchantName: "Corner Market", payeeId: null, categoryItemId: null };

      // Two writes to two tables, in the desktop API's shape (a resource name each): both are there afterwards.
      const results = await connection.run((store) =>
        runBatch(store, [
          { op: "update", resource: "Payee", id: String(payee.id), values: { name: "Corner Market & Fuel" } },
          { op: "create", resource: "BankRule", values: rule },
        ]),
      );
      expect(results).toHaveLength(2);
      expect(await cloud.exec('SELECT "name" FROM "Payee"')).toEqual([{ name: "Corner Market & Fuel" }]);
      expect(await cloud.exec('SELECT "merchantKey", "kind" FROM "BankRule"')).toEqual([{ merchantKey: "corner market", kind: "ASK" }]);

      // The second write breaks the table's rule (one rule per name and direction): the FIRST is taken back too.
      await expect(
        connection.run((store) =>
          runBatch(store, [
            { op: "update", resource: "Payee", id: String(payee.id), values: { name: "Renamed in a batch that fails" } },
            { op: "create", resource: "BankRule", values: rule },
          ]),
        ),
      ).rejects.toThrow();
      expect(await cloud.exec('SELECT "name" FROM "Payee"')).toEqual([{ name: "Corner Market & Fuel" }]);
      expect(await cloud.exec('SELECT count(*) AS n FROM "BankRule"')).toEqual([{ n: 1 }]);
      // The refused transaction was closed properly: the next write goes through on the same connection.
      // (What the status line says after a refusal is not checked here: the mock's error carries no
      // SQLite code, which is what connection.ts tells "the database said no" from "no answer" by.)
      await connection.run((store) => runBatch(store, [{ op: "delete", resource: "Payee", id: String(payee.id) }]));
      expect(await cloud.exec('SELECT count(*) AS n FROM "Payee"')).toEqual([{ n: 0 }]);
    } finally {
      await connection.forget();
    }
  }, 30_000);

  it("an empty cloud database is refused and stays empty", async () => {
    const storage = memoryStorage();
    const connection = new Connection({ storage, open: openTurso });
    await connection.start(); // as the app does before anything can be pressed
    await expect(connection.connect(cloud.url, TOKEN)).rejects.toThrow("This database has no Finances OS data yet.");
    expect(storage.saved).toBeNull();
    expect(connection.getStatus().state).toBe("notSetUp");
    expect(await cloud.exec("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).toEqual([{ n: 0 }]);
  }, 30_000);

  it("a cloud that cannot be reached saves nothing, and an open app goes offline and comes back", async () => {
    await giveTheCloudTheSchema();
    const storage = memoryStorage();
    const connection = new Connection({ storage, open: openTurso });
    try {
      await cloud.set("reachable", false);
      await expect(connection.connect(cloud.url, TOKEN)).rejects.toThrow();
      expect(storage.saved).toBeNull();

      await cloud.set("reachable", true);
      await connection.connect(cloud.url, TOKEN);
      expect(connection.getStatus().state).toBe("connected");

      await cloud.set("reachable", false);
      await connection.check();
      expect(connection.getStatus().state).toBe("offline");
      expect(connection.ready).toBe(false);

      await cloud.set("reachable", true);
      await connection.check();
      expect(connection.getStatus().state).toBe("connected");
    } finally {
      await cloud.set("reachable", true);
      await connection.forget();
    }
  }, 30_000);
});
