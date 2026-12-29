// @vitest-environment node
/**
 * The phone's connection rules (connection.ts), pinned.
 *
 * The "cloud" here is a real SQLite database in memory (node:sqlite) built
 * from the app's own schema.sql, so the shared `DataStore` runs for real on
 * top of it — only the network is replaced, by a switch that makes every
 * request fail. turso-executor.test.ts runs the same rules through the real
 * transport against the sync mock.
 *
 * What must never regress, in order of how bad it would be:
 *   - the phone creates or migrates NOTHING: not in an empty database, not in
 *     an older one, not ever;
 *   - a typo, a wrong token or an unreachable host saves nothing;
 *   - a schema mismatch means no reads and no writes until the apps agree;
 *   - the status follows what the database last said.
 *
 * Generic data only.
 */
import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_VERSION, createDatabase, resolveModel } from "../../../shared/data";
import type { Row, SqlConnection, SqlValue } from "../../../shared/data";
import {
  ConnectError,
  Connection,
  hostOf,
  inspectDatabase,
  isConnectionFailure,
  isValidDatabaseUrl,
  refuseStructureChanges,
  type SavedSettings,
  type SettingsStorage,
} from "./connection";
import { agoWords, describeStatus, explainStatus } from "./status-words";

const URL_OK = "libsql://my-budget.turso.io";
const TOKEN = "not-a-real-token";

// ── Test doubles ────────────────────────────────────────────────────────────

/** An in-memory "cloud database" with a log of what was sent and an off switch. */
class FakeCloud {
  readonly db = new DatabaseSync(":memory:");
  /** Every statement that reached the database, in order. */
  readonly statements: string[] = [];
  /** Set to make every request fail the way a dead network or a bad token does. */
  failWith: Error | null = null;
  opened = 0;
  closed = 0;

  /** What `openTurso` returns on the phone. */
  open = (): SqlConnection => {
    this.opened += 1;
    return {
      exec: async (sql: string, params: SqlValue[] = []): Promise<Row[]> => {
        if (this.failWith) throw this.failWith;
        this.statements.push(sql);
        return this.db.prepare(sql).all(...(params as never[])) as Row[];
      },
      close: async () => {
        this.closed += 1;
      },
    };
  };

  /** Straight to SQLite, not through the "network" and not in the log. */
  query(sql: string): Row[] {
    return this.db.prepare(sql).all() as Row[];
  }

  tableNames(): string[] {
    return this.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((r) => String(r.name));
  }

  /** The statements that would change structure or the version stamp. */
  structureChanges(): string[] {
    return this.statements.filter((sql) => /^\s*(CREATE|ALTER|DROP)\b|INTO\s+"?SchemaVersion/i.test(sql));
  }
}

/** A cloud that holds this app's schema (what the desktop's first upload leaves). */
async function cloudAtVersion(version: number = SCHEMA_VERSION): Promise<FakeCloud> {
  const cloud = new FakeCloud();
  await createDatabase({ exec: async (sql, params = []) => cloud.db.prepare(sql).all(...(params as never[])) as Row[] });
  if (version !== SCHEMA_VERSION) cloud.db.exec(`UPDATE "SchemaVersion" SET "version" = ${version}`);
  return cloud;
}

class MemoryStorage implements SettingsStorage {
  constructor(public saved: SavedSettings | null = null) {}
  load = async () => this.saved;
  save = async (settings: SavedSettings) => {
    this.saved = settings;
  };
  clear = async () => {
    this.saved = null;
  };
}

function connectionTo(cloud: FakeCloud, storage = new MemoryStorage(), now = () => 1_000_000) {
  return { connection: new Connection({ storage, open: cloud.open, now }), storage };
}

const model = (name: string) => resolveModel(name)!;
const offline = () => new TypeError("Failed to fetch");

// ── Tests ───────────────────────────────────────────────────────────────────

describe("phone connection — start", () => {
  it("is 'connecting' until the phone's storage was read: never 'not set up' on the way to a saved database", async () => {
    const cloud = await cloudAtVersion();
    const { connection } = connectionTo(cloud, new MemoryStorage({ url: URL_OK, token: TOKEN }));
    const seen = [connection.getStatus().state];
    connection.subscribe(() => seen.push(connection.getStatus().state));
    await connection.start();
    expect(seen[0]).toBe("connecting");
    expect(seen).not.toContain("notSetUp");
    expect(seen[seen.length - 1]).toBe("connected");
  });

  it("storage that cannot be read ends as 'not set up', not in an endless 'connecting'", async () => {
    const storage = new MemoryStorage();
    storage.load = async () => {
      throw new Error("no storage");
    };
    const { connection } = connectionTo(await cloudAtVersion(), storage);
    await connection.start();
    expect(connection.getStatus().state).toBe("notSetUp");
  });

  it("with nothing saved it is 'not set up' and opens no connection", async () => {
    const cloud = await cloudAtVersion();
    const { connection } = connectionTo(cloud);
    await connection.start();
    expect(connection.getStatus()).toMatchObject({ state: "notSetUp", configured: false, host: null });
    expect(cloud.opened).toBe(0);
    expect(connection.ready).toBe(false);
  });

  it("with saved values it connects by itself and the data layer reads", async () => {
    const cloud = await cloudAtVersion();
    const { connection } = connectionTo(cloud, new MemoryStorage({ url: URL_OK, token: TOKEN }), () => 42);
    await connection.start();
    expect(connection.getStatus()).toEqual({
      state: "connected",
      configured: true,
      host: "my-budget.turso.io",
      lastOkAt: 42,
      lastError: null,
      gate: null,
      checking: false,
    });
    const accounts = await connection.run((store) => store.list(model("Account")));
    expect(accounts.items).toEqual([]);
  });

  it("with saved values and no network it is offline, and recovers on the next check", async () => {
    const cloud = await cloudAtVersion();
    cloud.failWith = offline();
    const { connection } = connectionTo(cloud, new MemoryStorage({ url: URL_OK, token: TOKEN }));
    await connection.start();
    expect(connection.getStatus()).toMatchObject({
      state: "offline",
      configured: true,
      lastOkAt: null,
      lastError: "Can't reach the database. Check the URL and your connection.",
    });
    expect(connection.ready).toBe(false);
    await expect(connection.run((store) => store.list(model("Account")))).rejects.toBeInstanceOf(ConnectError);

    cloud.failWith = null;
    await connection.check();
    expect(connection.getStatus()).toMatchObject({ state: "connected", lastError: null });
    expect(connection.ready).toBe(true);
  });
});

describe("phone connection — the Connect button", () => {
  it("saves the two values (trimmed) only after the database answered", async () => {
    const cloud = await cloudAtVersion();
    const { connection, storage } = connectionTo(cloud);
    await connection.start();
    await connection.connect(`  ${URL_OK}\n`, `  ${TOKEN}  `);
    expect(storage.saved).toEqual({ url: URL_OK, token: TOKEN });
    expect(connection.getStatus()).toMatchObject({ state: "connected", configured: true, host: "my-budget.turso.io" });
  });

  it("refuses a malformed URL or a missing token without opening anything", async () => {
    const cloud = await cloudAtVersion();
    const { connection, storage } = connectionTo(cloud);
    await connection.start(); // as the app does before anything can be pressed
    await expect(connection.connect("my-budget.turso.io", TOKEN)).rejects.toThrow("Enter the database URL as Turso shows it");
    await expect(connection.connect(URL_OK, "   ")).rejects.toThrow("Enter the database token.");
    expect(cloud.opened).toBe(0);
    expect(storage.saved).toBeNull();
    expect(connection.getStatus().state).toBe("notSetUp");
  });

  it("an unreachable host saves nothing and leaves the phone as it was", async () => {
    const cloud = await cloudAtVersion();
    cloud.failWith = offline();
    const { connection, storage } = connectionTo(cloud);
    await connection.start(); // as the app does before anything can be pressed
    await expect(connection.connect(URL_OK, TOKEN)).rejects.toThrow("Can't reach the database. Check the URL and your connection.");
    expect(storage.saved).toBeNull();
    expect(connection.getStatus()).toMatchObject({ state: "notSetUp", configured: false, checking: false });
    expect(cloud.closed).toBe(1); // the probe was closed again
  });

  it("a rejected token says so", async () => {
    const cloud = await cloudAtVersion();
    cloud.failWith = new Error("Server returned HTTP status 401");
    const { connection, storage } = connectionTo(cloud);
    const failure = await connection.connect(URL_OK, TOKEN).catch((e) => e);
    expect(failure).toBeInstanceOf(ConnectError);
    expect(failure.message).toBe("The token was not accepted. Copy it again from Turso.");
    expect(failure.message).not.toContain(TOKEN);
    expect(storage.saved).toBeNull();
  });

  it("an EMPTY database is refused and stays empty — the phone never creates the schema", async () => {
    const cloud = new FakeCloud(); // no tables at all: a mistyped or brand-new database
    const { connection, storage } = connectionTo(cloud);
    await connection.start(); // as the app does before anything can be pressed
    await expect(connection.connect(URL_OK, TOKEN)).rejects.toThrow("This database has no Finances OS data yet.");
    expect(storage.saved).toBeNull();
    expect(connection.getStatus().state).toBe("notSetUp");
    expect(cloud.tableNames()).toEqual([]);
    expect(cloud.structureChanges()).toEqual([]);
    await expect(connection.run((store) => store.list(model("Account")))).rejects.toBeInstanceOf(ConnectError);
    expect(cloud.tableNames()).toEqual([]);
  });
});

describe("phone connection — schema versions", () => {
  it("a database OLDER than the app is never migrated: update needed, no reads, no writes", async () => {
    const older = SCHEMA_VERSION - 1;
    const cloud = await cloudAtVersion(older);
    const tablesBefore = cloud.tableNames();
    const { connection, storage } = connectionTo(cloud);
    await connection.connect(URL_OK, TOKEN);

    // It IS the user's database, so the values are kept for after the update.
    expect(storage.saved).toEqual({ url: URL_OK, token: TOKEN });
    expect(connection.getStatus()).toMatchObject({ state: "updateNeeded", configured: true, gate: { database: older, app: SCHEMA_VERSION } });
    expect(describeStatus(connection.getStatus(), 0)).toMatchObject({ label: "Update needed", detail: "Update the desktop app" });
    expect(connection.ready).toBe(false);
    await expect(connection.run((store) => store.create(model("Payee"), { name: "Corner shop" }))).rejects.toBeInstanceOf(ConnectError);

    // The cloud is exactly as it was.
    expect(cloud.query('SELECT max("version") AS v FROM "SchemaVersion"')[0].v).toBe(older);
    expect(cloud.tableNames()).toEqual(tablesBefore);
    expect(cloud.structureChanges()).toEqual([]);
    expect(cloud.query('SELECT count(*) AS n FROM "Payee"')[0].n).toBe(0);
  });

  it("a database NEWER than the app: update the phone app, nothing read or written", async () => {
    const newer = SCHEMA_VERSION + 1;
    const cloud = await cloudAtVersion(newer);
    const { connection } = connectionTo(cloud);
    await connection.connect(URL_OK, TOKEN);
    expect(connection.getStatus()).toMatchObject({ state: "updateNeeded", gate: { database: newer, app: SCHEMA_VERSION } });
    expect(describeStatus(connection.getStatus(), 0).detail).toBe("Update the phone app");
    expect(explainStatus(connection.getStatus())).toContain("Install the newest phone app");
    await expect(connection.run((store) => store.list(model("Account")))).rejects.toBeInstanceOf(ConnectError);
    expect(cloud.structureChanges()).toEqual([]);
  });

  it("a desktop update that migrates the cloud while the phone app is open is noticed by the next check", async () => {
    const cloud = await cloudAtVersion();
    const { connection } = connectionTo(cloud);
    await connection.connect(URL_OK, TOKEN);
    expect(connection.ready).toBe(true);

    cloud.db.exec(`UPDATE "SchemaVersion" SET "version" = ${SCHEMA_VERSION + 1}`);
    await connection.check();
    expect(connection.getStatus().state).toBe("updateNeeded");
    expect(connection.ready).toBe(false);
    await expect(connection.run((store) => store.list(model("Account")))).rejects.toBeInstanceOf(ConnectError);

    // …and once the phone app matches again (here: the stamp goes back) it works.
    cloud.db.exec(`UPDATE "SchemaVersion" SET "version" = ${SCHEMA_VERSION}`);
    await connection.check();
    expect(connection.getStatus()).toMatchObject({ state: "connected", gate: null });
    expect(connection.ready).toBe(true);
  });

  it("inspectDatabase tells the three cases apart with SELECTs only", async () => {
    const ok = await cloudAtVersion();
    expect(await inspectDatabase(ok.open())).toEqual({ kind: "ok" });
    expect(await inspectDatabase(new FakeCloud().open())).toEqual({ kind: "empty" });
    const old = await cloudAtVersion(2);
    expect(await inspectDatabase(old.open())).toEqual({ kind: "mismatch", database: 2 });
    for (const cloud of [ok, old]) expect(cloud.statements.every((sql) => /^SELECT\b/i.test(sql))).toBe(true);
  });

  it("the store's connection refuses every structure change, whatever asked for it", async () => {
    const cloud = await cloudAtVersion();
    const guarded = refuseStructureChanges(cloud.open());
    for (const sql of [
      'CREATE TABLE "X" ("id" TEXT)',
      '  create index "i" ON "Bill" ("name")',
      'ALTER TABLE "Bill" ADD COLUMN "x" TEXT',
      'DROP TABLE "Bill"',
      'INSERT INTO "SchemaVersion" ("version", "appliedAt") VALUES (9, 0)',
      'INSERT OR IGNORE INTO SchemaVersion ("version", "appliedAt") VALUES (9, 0)',
    ]) {
      await expect(guarded.exec(sql)).rejects.toThrow("never changes the database's structure");
    }
    expect(cloud.statements).toEqual([]);
    await expect(guarded.exec('SELECT count(*) AS n FROM "Bill"')).resolves.toEqual([{ n: 0 }]);
    await expect(guarded.exec('SELECT max("version") AS v FROM "SchemaVersion"')).resolves.toEqual([{ v: SCHEMA_VERSION }]);
  });
});

describe("phone connection — reading and writing through the shared data layer", () => {
  it("create, update and delete work, and send no structure change", async () => {
    const cloud = await cloudAtVersion();
    const { connection } = connectionTo(cloud);
    await connection.connect(URL_OK, TOKEN);

    const created = await connection.run((store) => store.create(model("Payee"), { name: "Corner shop" }));
    expect(created).toMatchObject({ name: "Corner shop" });
    const id = String(created.id);
    await connection.run((store) => store.update(model("Payee"), id, { name: "Corner shop & deli" }));
    expect(cloud.query('SELECT "name" FROM "Payee"')).toEqual([{ name: "Corner shop & deli" }]);
    await connection.run((store) => store.remove(model("Payee"), id)); // BEGIN … COMMIT
    expect(cloud.query('SELECT count(*) AS n FROM "Payee"')[0].n).toBe(0);

    expect(cloud.structureChanges()).toEqual([]);
  });

  it("a failed REQUEST turns the status to offline; the database answering 'no' does not", async () => {
    const cloud = await cloudAtVersion();
    let clock = 100;
    const { connection } = connectionTo(cloud, new MemoryStorage(), () => clock);
    await connection.connect(URL_OK, TOKEN);

    // The data layer's own rule (an unknown column): the connection is fine.
    await expect(connection.run((store) => store.create(model("Payee"), { nonsense: 1 }))).rejects.toThrow();
    expect(connection.getStatus().state).toBe("connected");

    // The network goes away mid-use.
    cloud.failWith = offline();
    await expect(connection.run((store) => store.list(model("Payee")))).rejects.toThrow("Failed to fetch");
    expect(connection.getStatus()).toMatchObject({ state: "offline", lastError: "Can't reach the database. Check the URL and your connection." });
    expect(connection.ready).toBe(false);

    // …and the next request that gets through says "connected" again.
    cloud.failWith = null;
    clock = 500;
    await connection.run((store) => store.list(model("Payee")));
    expect(connection.getStatus()).toMatchObject({ state: "connected", lastOkAt: 500, lastError: null });
  });

  it("tells a request failure from a database answer", () => {
    expect(isConnectionFailure(offline())).toBe(true);
    expect(isConnectionFailure(new Error("Server returned HTTP status 500"))).toBe(true);
    expect(isConnectionFailure(Object.assign(new Error("UNIQUE constraint failed"), { code: "SQLITE_CONSTRAINT" }))).toBe(false);
  });
});

describe("phone connection — forget", () => {
  it("removes the saved values and closes the connection; the database is untouched", async () => {
    const cloud = await cloudAtVersion();
    const { connection, storage } = connectionTo(cloud);
    await connection.connect(URL_OK, TOKEN);
    await connection.run((store) => store.create(model("Payee"), { name: "Corner shop" }));

    await connection.forget();
    expect(storage.saved).toBeNull();
    expect(connection.getStatus()).toEqual({
      state: "notSetUp",
      configured: false,
      host: null,
      lastOkAt: null,
      lastError: null,
      gate: null,
      checking: false,
    });
    expect(cloud.closed).toBe(1);
    await expect(connection.run((store) => store.list(model("Payee")))).rejects.toBeInstanceOf(ConnectError);
    expect(cloud.query('SELECT count(*) AS n FROM "Payee"')[0].n).toBe(1);

    // A check after forgetting asks nobody.
    const sent = cloud.statements.length;
    await connection.check();
    expect(cloud.statements.length).toBe(sent);
  });

  it("subscribers hear every change", async () => {
    const cloud = await cloudAtVersion();
    const { connection } = connectionTo(cloud);
    const seen: string[] = [];
    const stop = connection.subscribe(() => seen.push(connection.getStatus().state));
    await connection.connect(URL_OK, TOKEN);
    await connection.forget();
    stop();
    await connection.connect(URL_OK, TOKEN);
    expect(seen[0]).toBe("connecting");
    expect(seen).toContain("connected");
    expect(seen[seen.length - 1]).toBe("notSetUp");
  });
});

describe("phone connection — words", () => {
  it("accepts the URL forms Turso hands out, plus http for the local mock", () => {
    expect(isValidDatabaseUrl("libsql://my-budget.turso.io")).toBe(true);
    expect(isValidDatabaseUrl("https://my-budget.turso.io")).toBe(true);
    expect(isValidDatabaseUrl("http://127.0.0.1:18081")).toBe(true);
    expect(isValidDatabaseUrl("my-budget.turso.io")).toBe(false);
    expect(isValidDatabaseUrl("libsql://")).toBe(false);
    expect(hostOf("libsql://my-budget.turso.io")).toBe("my-budget.turso.io");
    expect(hostOf("http://127.0.0.1:18081/")).toBe("127.0.0.1:18081");
  });

  it("says how long ago the database last answered, coarsely", () => {
    const now = 10_000_000;
    expect(agoWords(null, now)).toBe("not yet");
    expect(agoWords(now - 3_000, now)).toBe("just now");
    expect(agoWords(now - 27_000, now)).toBe("20 s ago");
    expect(agoWords(now - 185_000, now)).toBe("3 min ago");
    expect(agoWords(now - 2 * 3_600_000, now)).toBe("2 h ago");
  });

  it("has a label and a detail for every state", () => {
    const base = { configured: true, host: "my-budget.turso.io", lastOkAt: 1_000, lastError: null, gate: null, checking: false };
    expect(describeStatus({ ...base, state: "notSetUp", configured: false }, 1_000)).toMatchObject({ label: "Not set up", detail: "Open Settings to connect" });
    expect(describeStatus({ ...base, state: "connecting" }, 1_000)).toMatchObject({ label: "Connecting…" });
    expect(describeStatus({ ...base, state: "connected" }, 31_000)).toMatchObject({ label: "Connected", detail: "Checked 30 s ago" });
    expect(describeStatus({ ...base, state: "offline" }, 1_000)).toMatchObject({ label: "Offline", detail: "Can't reach your database" });
    // A database that lost its tables after the phone was set up: not an "update".
    const emptied = { ...base, state: "updateNeeded" as const, gate: { database: 0, app: SCHEMA_VERSION } };
    expect(describeStatus(emptied, 1_000)).toMatchObject({ label: "No data", detail: "The database is empty" });
    expect(explainStatus(emptied)).toContain("holds no Finances OS data");
  });
});
