// @vitest-environment node
/**
 * Sync (main/sync.ts + /api/sync routes), local-first (Oct 29 2026) — real
 * HTTP, a real temp database, the REAL libsql client in its offline-writes
 * mode and the app's REAL transport (@libsql/client), with the cloud stood
 * in by tests/helpers/libsql-sync-server.ts: a protocol-faithful mock of
 * Turso's side of libsql's sync protocol (and enough Hrana for
 * @libsql/client), running in its own process. Nothing here is faked inside
 * the app; what the mock can't prove is that Turso's live servers still
 * speak the protocol (the user's own Turso run).
 *
 * The contract pinned here: writes are local and never wait for the cloud,
 * a sync pushes them and pulls other devices' changes, offline = read-WRITE
 * with a pending count, a cloud that moved on while this PC had unpushed
 * changes is settled by REPLAY (this PC's journaled writes made again on the
 * cloud's copy — both sides survive) and becomes a `conflict` for the user
 * ("cloud" or "local", both with a .bak) only when replay is not possible,
 * and sandbox / backups / export / import / disconnect / restart all work on
 * the local copy. The route contract test
 * (api-server.routes.test.ts) stays untouched: sync off = exactly as before.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import request from "supertest";
import fs from "fs";
import os from "os";
import path from "path";
import type { Server } from "http";
import { startSyncServerProcess, type SyncServerProcess } from "../tests/helpers/libsql-sync-server";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-sync-test-"));
const tmpDb = path.join(tmpDir, "test.db");
const replicaDb = path.join(tmpDir, "replica.db");
const otherDb = path.join(tmpDir, "other-device.db");
const settingsFile = path.join(tmpDir, "sync.json");
const HOST = "127.0.0.1:5858";
const TOKEN = "test-token-not-real";
/** The sync is bounded this tightly only here (the app waits 30 s). */
const SYNC_TIMEOUT_MS = 3_000;

let server: Server;
let cloud: SyncServerProcess;
let sync: typeof import("./sync");
let db: typeof import("../shared/db");
let libsql: typeof import("../shared/data/backends/libsql");

const api = () => {
  const agent = request(server);
  return {
    get: (url: string) => agent.get(url).set("Host", HOST),
    post: (url: string) => agent.post(url).set("Host", HOST),
    patch: (url: string) => agent.patch(url).set("Host", HOST),
    delete: (url: string) => agent.delete(url).set("Host", HOST),
  };
};

/**
 * For requests sent IN PARALLEL. The server is not left listening between
 * requests in this file: supertest, handed a server that is not listening,
 * starts its listener for each request and closes it when that request ends
 * (found Dec 15 2026 — `server.address()` is null between requests). That is
 * invisible one request at a time, but a request that overlaps another one's
 * end has its fresh connection reset before the server ever sees it
 * (ECONNRESET, about one run in six). So a burst keeps the listener up itself
 * for as long as it lasts.
 */
async function whileListening<T>(run: () => Promise<T>): Promise<T> {
  const mine = !server.listening;
  if (mine) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try {
    return await run();
  } finally {
    if (mine) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** Rows straight from the cloud (through its own Hrana-less exec), bypassing the app. */
const cloudRows = (sql: string) => cloud.exec(sql);
const billNames = async () => (await cloudRows('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name);
const apiBillNames = async () => ((await api().get("/api/Bill")).body as any[]).map((b) => b.name).sort();

/**
 * A second device: another real libsql synced database on the same cloud,
 * driven directly (no app). Its own files live in the temp dir.
 */
async function otherDevice() {
  const conn = libsql.openLibsql(otherDb, { sync: { syncUrl: cloud.url, authToken: TOKEN, offline: true } });
  await conn.open();
  await conn.sync();
  return {
    conn,
    /** Add a bill and push it. */
    async addBill(name: string) {
      await conn.exec('INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, 1, 1)', [`other-${name}`, name]);
      return conn.sync();
    },
    bills: async () => (await conn.exec('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name),
    async close() {
      await conn.close();
      for (const f of fs.readdirSync(tmpDir).filter((f) => f.startsWith("other-device.db"))) {
        fs.rmSync(path.join(tmpDir, f), { force: true, maxRetries: 10, retryDelay: 50 });
      }
    },
  };
}
let other: Awaited<ReturnType<typeof otherDevice>> | null = null;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function timedPosts(count: number, prefix: string): Promise<number[]> {
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = performance.now();
    expect((await api().post("/api/Bill").send({ name: `${prefix} ${i}`, amount: 1, dueDate: 1 })).status).toBe(200);
    times.push(performance.now() - t);
  }
  return times;
}

beforeAll(async () => {
  const { createEmptyDatabase } = await import("../scripts/empty-db.mjs");
  createEmptyDatabase(tmpDb);
  process.env.FINANCES_OS_TEST_DB_URL = `file:${tmpDb.replace(/\\/g, "/")}`;

  db = await import("../shared/db");
  libsql = await import("../shared/data/backends/libsql");
  sync = await import("./sync");
  sync.__setSyncTimeoutForTests(SYNC_TIMEOUT_MS);
  cloud = await startSyncServerProcess();

  const mod = await import("./api-server");
  server = mod.startServer(0);
}, 60_000);

afterAll(async () => {
  await sync.__resetSyncForTests();
  server?.close();
  await db.prisma.$disconnect();
  await cloud.close();
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

beforeEach(async () => {
  // Every test starts local only, on an empty local database and an empty cloud.
  if ((await api().get("/api/sandbox")).body.active) await api().post("/api/sandbox/discard");
  await sync.__resetSyncForTests();
  await cloud.reset();
  const tables: { name: string }[] = await db.prisma.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> 'SchemaVersion'",
  );
  await db.prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
  for (const t of tables) await db.prisma.$executeRawUnsafe(`DELETE FROM "${t.name}"`);
  await db.prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON");
  for (const f of fs.readdirSync(tmpDir).filter((f) => f.endsWith(".bak"))) fs.unlinkSync(path.join(tmpDir, f));
});

afterEach(async () => {
  // Unstick the cloud first (a test that failed mid-way may have left it
  // hanging or unreachable), so the clean-up below can't wait on it.
  await cloud.set("hang", false);
  await cloud.set("reachable", true);
  if (other) await other.close();
  other = null;
  if ((await api().get("/api/sandbox")).body.active) await api().post("/api/sandbox/discard");
});

const connect = (extra: Record<string, unknown> = {}) =>
  api().post("/api/sync/connect").send({ url: cloud.url, token: TOKEN, ...extra });

describe("local only (sync off)", () => {
  it("reports local, blocks nothing, and refuses sync-only actions", async () => {
    const status = (await api().get("/api/sync")).body;
    expect(status).toMatchObject({
      configured: false,
      state: "local",
      url: null,
      writesBlocked: null,
      replicaPath: null,
      pendingChanges: 0,
      pendingPush: false,
      conflict: null,
    });
    expect((await api().post("/api/sync/now")).status).toBe(409);
    expect((await api().post("/api/sync/disconnect")).status).toBe(409);
    expect((await api().post("/api/sync/resolve").send({ keep: "cloud" })).status).toBe(409);
    expect((await api().post("/api/Bill").send({ name: "Local", amount: 1, dueDate: 1 })).status).toBe(200);
    expect(fs.existsSync(settingsFile)).toBe(false);
  });

  it("validates the URL and token before touching anything", async () => {
    expect((await connect({ url: "not a url" })).status).toBe(400);
    expect((await connect({ token: "" })).status).toBe(400);
    expect((await api().post("/api/sync/probe").send({ url: "ftp://x", token: "t" })).status).toBe(400);
    expect((await cloud.snapshot()).requests).toEqual([]);
  });

  it("says when the cloud can't be reached", async () => {
    await cloud.set("reachable", false);
    const res = await connect();
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/can't be reached/);
    expect((await api().get("/api/sync")).body.configured).toBe(false);
    expect(fs.existsSync(replicaDb)).toBe(false);
  });
});

describe("connect", () => {
  it("uploads the local database into an empty cloud and switches to a local copy of it", async () => {
    await api().post("/api/Bill").send({ name: "Uploaded", amount: 12, dueDate: 3 });
    const probe = await api().post("/api/sync/probe").send({ url: cloud.url, token: TOKEN });
    expect(probe.status).toBe(200);
    expect(probe.body).toMatchObject({ empty: true, schemaVersion: 0, dataRows: 0, tables: 0 });

    const res = await connect();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      configured: true,
      state: "synced",
      url: cloud.url,
      readOnly: false,
      writesBlocked: null,
      pendingChanges: 0,
      conflict: null,
    });
    expect(res.body.lastSyncedAt).toBeTruthy();
    // The token went to the cloud as a bearer token (both the Hrana upload and libsql's sync).
    expect((await cloud.snapshot()).authHeaders).toEqual([`Bearer ${TOKEN}`]);

    // The cloud holds the schema + the row; the local copy was bootstrapped
    // beside the local file (libsql's db + -info pair); the local file is untouched.
    expect(await billNames()).toEqual(["Uploaded"]);
    expect(await cloudRows('SELECT version FROM "SchemaVersion"')).toEqual([{ version: (await import("../shared/data")).SCHEMA_VERSION }]);
    expect(fs.existsSync(replicaDb)).toBe(true);
    expect(fs.existsSync(`${replicaDb}-info`)).toBe(true);
    const localConn = libsql.openLibsql(tmpDb);
    expect(await localConn.exec('SELECT name FROM "Bill"')).toEqual([{ name: "Uploaded" }]);
    await localConn.close();

    // Reads and writes go to the local copy; a write is pending until the next sync pushes it.
    expect(await apiBillNames()).toEqual(["Uploaded"]);
    await api().post("/api/Bill").send({ name: "Via copy", amount: 5, dueDate: 9 });
    expect((await api().get("/api/sync")).body).toMatchObject({ state: "synced", pendingChanges: 1, pendingPush: true });
    expect(await billNames()).toEqual(["Uploaded"]);
    const pushed = await api().post("/api/sync/now");
    expect(pushed.status).toBe(200);
    expect(pushed.body).toMatchObject({ state: "synced", pendingChanges: 0, pendingPush: false });
    expect(await billNames()).toEqual(["Uploaded", "Via copy"]);

    // Settings are saved beside the database — token in the plain fallback
    // (no safeStorage outside Electron), URL in clear.
    const saved = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    expect(saved.url).toBe(cloud.url);
    expect(saved.token).toEqual({ kind: "plain", data: TOKEN });
    expect((await api().get("/api/meta")).body.databasePath.replace(/\\/g, "/")).toBe(tmpDb.replace(/\\/g, "/"));
  });

  it("asks which side wins when the cloud already holds data", async () => {
    await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });
    // A cloud database another device already filled.
    const { loadStatements, dumpDatabase } = await import("../shared/data");
    const localDump = await dumpDatabase({ exec: (s, p) => db.getStore().raw(s, p) });
    const theirs = JSON.parse(JSON.stringify(localDump));
    const bills = theirs.tables.find((t: any) => t.table === "Bill");
    bills.rows[0][bills.columns.indexOf("name")] = "Theirs";
    await cloud.batch(loadStatements(theirs));

    const refused = await connect();
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe("REMOTE_HAS_DATA");
    expect(refused.body.details).toMatchObject({ empty: false, dataRows: 1, schemaVersion: (await import("../shared/data")).SCHEMA_VERSION });
    expect((await api().get("/api/sync")).body.configured).toBe(false);
    expect(await billNames()).toEqual(["Theirs"]);

    // "cloud": the cloud's rows win, the local file keeps its own as the before-sync copy.
    expect((await connect({ source: "cloud" })).status).toBe(200);
    expect(await apiBillNames()).toEqual(["Theirs"]);
    await sync.__resetSyncForTests();

    // "local": this device's rows replace the cloud's.
    expect((await connect({ source: "local" })).status).toBe(200);
    expect(await billNames()).toEqual(["Mine"]);
    expect(await apiBillNames()).toEqual(["Mine"]);
  });

  it("refuses a cloud database made by a newer app", async () => {
    const { loadStatements, dumpDatabase, SCHEMA_VERSION } = await import("../shared/data");
    const dump = await dumpDatabase({ exec: (s, p) => db.getStore().raw(s, p) });
    const v = dump.tables.find((t) => t.table === "SchemaVersion")!;
    v.rows.push([SCHEMA_VERSION + 5, Date.now()]);
    await cloud.batch(loadStatements(dump));

    const res = await connect({ source: "cloud" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SCHEMA_NEWER");
    expect(res.body.error).toMatch(/update the app/i);
    expect((await api().get("/api/sync")).body.configured).toBe(false);
  });

  it("cannot connect twice, nor from inside a sandbox", async () => {
    expect((await connect()).status).toBe(200);
    expect((await connect()).status).toBe(409);
    await sync.__resetSyncForTests();
    await api().post("/api/sandbox/enter");
    expect((await connect()).status).toBe(409);
  });
});

describe("while synced", () => {
  beforeEach(async () => {
    await api().post("/api/Bill").send({ name: "Seed", amount: 1, dueDate: 1 });
    expect((await connect()).status).toBe(200);
  });

  it("writes are local — as fast as with sync off — and one sync pushes them all", async () => {
    // Same writes, sync off (fresh local-only state) vs sync on.
    await sync.__resetSyncForTests();
    const local = await timedPosts(20, "Local");
    await api().post("/api/sync/probe").send({ url: cloud.url, token: TOKEN }); // warm the transport
    await cloud.reset();
    expect((await connect()).status).toBe(200);
    const pushesBefore = (await cloud.snapshot()).pushes;
    const synced = await timedPosts(20, "Synced");
    console.log(`write through the API — sync off: median ${median(local).toFixed(1)} ms, sync on: median ${median(synced).toFixed(1)} ms`);
    // Nothing reached the cloud yet, and no write waited for it.
    expect((await cloud.snapshot()).pushes).toBe(pushesBefore);
    expect(synced.every((ms) => ms < 250)).toBe(true);
    expect(median(synced)).toBeLessThan(median(local) * 4 + 25);
    expect((await api().get("/api/sync")).body.pendingChanges).toBe(20);

    const res = await api().post("/api/sync/now");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "synced", pendingChanges: 0 });
    expect((await billNames()).filter((n) => String(n).startsWith("Synced"))).toHaveLength(20);
  });

  it("a batch of writes is one commit: a fraction of the frames, counted as pending, pushed by one sync", async () => {
    // Optimize's shape — a BillSplit row per bill per pay week, months deep.
    // Until Nov 6 2026 each row was its own request and its own commit; the
    // frames those commits left took many pushes to send and the background
    // sync kept starting mid-run (the app froze, then a sync conflict).
    const bill = (await api().post("/api/Bill").send({ name: "Batched", amount: 1, dueDate: 1 })).body;
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");
    const split = (i: number, monthKey: string) => ({ billId: bill.id, monthKey, weekIndex: i % 5, amountCents: 1 + i, occurrenceCoord: Math.floor(i / 5) + 1 });

    // The old way: 100 single requests, then one sync.
    const before = (await cloud.snapshot()).maxFrame;
    for (let i = 0; i < 100; i++) expect((await api().post("/api/BillSplit").send(split(i, "2030-01"))).status).toBe(200);
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");
    const singleFrames = (await cloud.snapshot()).maxFrame - before;

    // The new way: the same 100 rows as one batch.
    const pushesBefore = (await cloud.snapshot()).pushes;
    const mid = (await cloud.snapshot()).maxFrame;
    const operations = Array.from({ length: 100 }, (_, i) => ({ op: "create", resource: "BillSplit", values: split(i, "2030-02") }));
    const res = await api().post("/api/batch").send({ operations });
    expect(res.status).toBe(200);
    expect(res.body.results).toHaveLength(100);
    // Local, like every write: nothing pushed yet, every row counted as pending.
    expect((await cloud.snapshot()).pushes).toBe(pushesBefore);
    expect((await api().get("/api/sync")).body.pendingChanges).toBe(100);
    expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
    const batchFrames = (await cloud.snapshot()).maxFrame - mid;
    console.log(`100 BillSplit rows pushed as WAL frames — single requests: ${singleFrames}, one batch: ${batchFrames}`);
    expect(batchFrames).toBeGreaterThan(0);
    expect(batchFrames).toBeLessThan(singleFrames / 4);
    expect((await cloudRows('SELECT count(*) AS n FROM "BillSplit"'))[0].n).toBe(200);
  }, 30_000);

  it("the background timer never starts a sync while writes are still landing; the after-write pause pushes once they stop", async () => {
    // A sync holds the store's lock for its round trips to the cloud, so one
    // started in the middle of a run of saves made every further write and
    // every read wait on the network (Nov 6 2026). The pause after a write is
    // 3 s in the app; shortened here.
    sync.__setSyncAfterWriteMsForTests(400);
    try {
      const pushesBefore = (await cloud.snapshot()).pushes;
      expect((await api().post("/api/Bill").send({ name: "Mid-run", amount: 1, dueDate: 1 })).status).toBe(200);
      // The 60 s timer fires right after the write: it stands down.
      await sync.__intervalTickForTests();
      expect((await cloud.snapshot()).pushes).toBe(pushesBefore);
      expect((await api().get("/api/sync")).body.pendingChanges).toBe(1);
      // 400 ms of quiet later the after-write timer has pushed it.
      await new Promise((r) => setTimeout(r, 1_000));
      expect((await api().get("/api/sync")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
      expect((await cloud.snapshot()).pushes).toBeGreaterThan(pushesBefore);
      expect(await billNames()).toEqual(["Mid-run", "Seed"]);
      // With nothing landing, the timer's tick syncs as usual (here: a pull that finds nothing new).
      const requestsBefore = (await cloud.snapshot()).requests.length;
      await sync.__intervalTickForTests();
      expect((await cloud.snapshot()).requests.length).toBeGreaterThan(requestsBefore);
    } finally {
      sync.__setSyncAfterWriteMsForTests(null);
    }
  });

  it("pulls what another device pushed", async () => {
    other = await otherDevice();
    expect(await other.bills()).toEqual(["Seed"]);
    await other.addBill("From the phone");
    expect(await billNames()).toEqual(["From the phone", "Seed"]);
    expect(await apiBillNames()).toEqual(["Seed"]);
    const res = await api().post("/api/sync/now");
    expect(res.status).toBe(200);
    expect(await apiBillNames()).toEqual(["From the phone", "Seed"]);
    // And the other way round: a write here reaches the other device on its next sync.
    await api().post("/api/Bill").send({ name: "From the PC", amount: 2, dueDate: 2 });
    await api().post("/api/sync/now");
    await other.conn.sync();
    expect(await other.bills()).toEqual(["From the PC", "From the phone", "Seed"]);
  });

  it("counts the syncs that brought in another device's changes — and no others — so the open page knows to reload", async () => {
    const remoteChanges = async () => (await api().get("/api/sync")).body.remoteChanges as number;
    const start = await remoteChanges();
    expect(typeof start).toBe("number");

    // A sync with nothing to exchange.
    expect((await api().post("/api/sync/now")).status).toBe(200);
    expect(await remoteChanges()).toBe(start);

    // This PC's own save and its push: the page that saved already has it.
    await api().post("/api/Bill").send({ name: "From the PC", amount: 2, dueDate: 2 });
    expect(await remoteChanges()).toBe(start);
    expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
    expect(await remoteChanges()).toBe(start);

    // Another device's row arrives: exactly one step, reported by the sync
    // that pulled it (the renderer reads it off that very answer).
    other = await otherDevice();
    await other.addBill("From the phone");
    expect(await remoteChanges()).toBe(start);
    const pulled = await api().post("/api/sync/now");
    expect(pulled.body.remoteChanges).toBe(start + 1);
    expect(await apiBillNames()).toEqual(["From the PC", "From the phone", "Seed"]);

    // Quiet again: nothing new, no step.
    expect((await api().post("/api/sync/now")).body.remoteChanges).toBe(start + 1);

    // A push and a pull in the same sync still count as a pull.
    await other.addBill("Second from the phone");
    expect((await api().post("/api/sync/now")).body.remoteChanges).toBe(start + 2);
  });

  // plans/phone-app.md, step 1(b). The phone app has no local copy: it sends
  // plain SQL to the cloud over Hrana (HTTP), the way @libsql/client/web does
  // from its WebView. The "other device" above is a second FRAME-PUSHING
  // copy, and every Hrana write the app itself makes is followed by fetching
  // the copy again — so "SQL written on the cloud, then an ordinary pull on
  // this PC" was never exercised before Nov 9 2026. Pinned here against the
  // mock (whose Hrana writes land in its frame log); the user's live run
  // against Turso is what proves the real server does the same.
  describe("a phone that writes straight to the cloud (Hrana over HTTP)", () => {
    /** The phone's whole transport: the browser build of @libsql/client. */
    async function phone() {
      const { createClient } = await import("@libsql/client/web");
      return createClient({ url: cloud.url, authToken: TOKEN });
    }
    const exportsSeen = async () => (await cloud.snapshot()).requests.filter((r) => r.startsWith("GET /export"));
    const backups = () => fs.readdirSync(tmpDir).filter((f) => f.endsWith(".bak"));

    it("its write reaches this PC through an ordinary pull: no conflict, no copy fetched again, and this PC's next save pushes cleanly", async () => {
      const client = await phone();
      try {
        // One autocommitted statement with RETURNING: the data layer's create.
        const added = await client.execute({
          sql: 'INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, 1, 1) RETURNING "id"',
          args: ["phone-1", "From the phone"],
        });
        expect(added.rows).toHaveLength(1);
        expect(await apiBillNames()).toEqual(["Seed"]);

        await cloud.clearRequests();
        const changesBefore = (await api().get("/api/sync")).body.remoteChanges as number;
        const pulled = await api().post("/api/sync/now");
        expect(pulled.status).toBe(200);
        expect(pulled.body).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
        // …and the status says so, which is what makes the open page reload.
        expect(pulled.body.remoteChanges).toBe(changesBefore + 1);
        expect(await apiBillNames()).toEqual(["From the phone", "Seed"]);
        // An ordinary pull: the copy was not thrown away and bootstrapped again.
        expect(await exportsSeen()).toEqual([]);
        expect(backups()).toEqual([]);

        // An interactive transaction over several HTTP requests: the data
        // layer's remove (BEGIN, DELETE … RETURNING, COMMIT).
        const tx = await client.transaction("write");
        const gone = await tx.execute({ sql: 'DELETE FROM "Bill" WHERE "id" = ? RETURNING "id"', args: ["phone-1"] });
        expect(gone.rows).toHaveLength(1);
        await tx.commit();
        // …and one that is rolled back leaves nothing behind.
        const undone = await client.transaction("write");
        await undone.execute({ sql: 'INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, 1, 1)', args: ["phone-2", "Never saved"] });
        await undone.rollback();
        expect(await billNames()).toEqual(["Seed"]);
        expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", conflict: null });
        expect(await apiBillNames()).toEqual(["Seed"]);

        // This PC writes on top of what it pulled, and the phone reads it back.
        await api().post("/api/Bill").send({ name: "From the PC", amount: 2, dueDate: 2 });
        const pushed = await api().post("/api/sync/now");
        expect(pushed.status).toBe(200);
        expect(pushed.body).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
        const seenByPhone = await client.execute('SELECT "name" FROM "Bill" ORDER BY "name"');
        expect(seenByPhone.rows.map((r) => r.name)).toEqual(["From the PC", "Seed"]);
        expect(await exportsSeen()).toEqual([]);
        expect(backups()).toEqual([]);
      } finally {
        client.close();
      }
    });

    it("its write while this PC holds an unpushed change is combined with it: neither row is lost and nobody is asked", async () => {
      const client = await phone();
      try {
        await client.execute({
          sql: 'INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES (?, ?, 1, 1)',
          args: ["phone-1", "From the phone"],
        });
        // This PC has not pulled it yet and saves on top of the old state.
        await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });
        const res = await api().post("/api/sync/now");
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
        expect(res.body.lastReplay).toMatchObject({ applied: 1, skipped: 0 });
        expect(await apiBillNames()).toEqual(["From the phone", "Mine", "Seed"]);
        // The phone reads this PC's row back from the cloud.
        const seenByPhone = await client.execute('SELECT "name" FROM "Bill" ORDER BY "name"');
        expect(seenByPhone.rows.map((r) => r.name)).toEqual(["From the phone", "Mine", "Seed"]);
      } finally {
        client.close();
      }
    });
  });

  it("keeps working read-write offline, counts the changes, and pushes them when the cloud is back", async () => {
    await cloud.set("reachable", false);
    expect((await api().post("/api/Bill").send({ name: "Offline write", amount: 1, dueDate: 1 })).status).toBe(200);
    expect((await api().patch("/api/AppSettings/global").send({ wifeWeeklyTargetCents: 1 })).status).toBe(200);
    const res = await api().post("/api/sync/now");
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/can't be reached/);
    const offline = (await api().get("/api/sync")).body;
    expect(offline).toMatchObject({ state: "offline", readOnly: false, writesBlocked: null, pendingPush: true });
    expect(offline.pendingChanges).toBeGreaterThanOrEqual(2);
    expect(await apiBillNames()).toEqual(["Offline write", "Seed"]);
    expect(await billNames()).toEqual(["Seed"]);

    await cloud.set("reachable", true);
    const back = await api().post("/api/sync/now");
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ state: "synced", pendingChanges: 0, lastError: null });
    expect(await billNames()).toEqual(["Offline write", "Seed"]);
  });

  it("a cloud that accepts connections and never answers delays no write", async () => {
    await cloud.set("hang", true);
    const t = performance.now();
    expect((await api().post("/api/Bill").send({ name: "During hang", amount: 1, dueDate: 1 })).status).toBe(200);
    expect(performance.now() - t).toBeLessThan(500);
    const res = await api().post("/api/sync/now");
    expect(res.status).toBe(502);
    expect((await api().get("/api/sync")).body).toMatchObject({ state: "offline" });
    expect((await api().get("/api/sync")).body.lastError).toMatch(/timed out/);
    // Reads and writes carried on meanwhile, and recover with the cloud.
    expect(await apiBillNames()).toEqual(["During hang", "Seed"]);
    await cloud.set("hang", false);
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");
    expect(await billNames()).toEqual(["During hang", "Seed"]);
  }, 15_000);

  it("a save made while a stuck sync is still on the wire is sent by the next one, not taken for sent", async () => {
    await api().post("/api/Bill").send({ name: "Before", amount: 1, dueDate: 1 });
    await cloud.set("hang", true);
    expect((await api().post("/api/sync/now")).status).toBe(502); // gave up waiting; the native call goes on
    await api().post("/api/Bill").send({ name: "Meanwhile", amount: 1, dueDate: 1 });
    const next = api().post("/api/sync/now").then((r) => r);
    await new Promise((r) => setTimeout(r, 200));
    await cloud.set("hang", false);
    const answer = await next;
    // Whatever that sync says, a save counted as sent IS in the cloud.
    if (answer.status === 200 && answer.body.pendingChanges === 0) expect(await billNames()).toContain("Meanwhile");
    await expect.poll(async () => (await api().post("/api/sync/now")).body.state, { timeout: 15_000 }).toBe("synced");
    expect(await billNames()).toEqual(["Before", "Meanwhile", "Seed"]);
  });

  describe("quitting the app (syncBeforeQuit — the cloud is never left behind this PC)", () => {
    it("pushes a save that had not been sent yet, and does nothing when nothing is waiting", async () => {
      // Nothing unpushed after the connect: quitting must not touch the cloud.
      const pushesBefore = (await cloud.snapshot()).pushes;
      expect(sync.hasUnpushedChanges()).toBe(false);
      expect(await sync.syncBeforeQuit()).toEqual({ attempted: false, pushed: false });
      expect((await cloud.snapshot()).pushes).toBe(pushesBefore);

      // A save, and the app closes before the 3 s after-write pause is over.
      expect((await api().post("/api/Bill").send({ name: "Saved just before closing", amount: 1, dueDate: 1 })).status).toBe(200);
      expect(await billNames()).toEqual(["Seed"]);
      expect(sync.hasUnpushedChanges()).toBe(true);
      expect(await sync.syncBeforeQuit()).toEqual({ attempted: true, pushed: true });
      expect(await billNames()).toEqual(["Saved just before closing", "Seed"]);
      expect((await api().get("/api/sync")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
      expect(sync.hasUnpushedChanges()).toBe(false);
    });

    it("is what keeps a phone's write from becoming a conflict at the next start", async () => {
      // Closing WITH the push: the phone then writes, and the restarted app
      // simply pulls its row.
      expect((await api().post("/api/Bill").send({ name: "Edited, then closed", amount: 1, dueDate: 1 })).status).toBe(200);
      expect((await sync.syncBeforeQuit()).pushed).toBe(true);
      // The phone's transport: the browser build of @libsql/client (Hrana).
      const { createClient } = await import("@libsql/client/web");
      const phone = createClient({ url: cloud.url, authToken: TOKEN });
      try {
        await phone.execute({ sql: 'INSERT INTO "Payee" ("id", "name") VALUES (?, ?)', args: ["phone-payee-1", "Logged on the phone"] });
      } finally {
        phone.close();
      }
      await sync.__resetSyncForTests({ keepFiles: true });
      const restarted = await sync.initSync();
      expect(restarted).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
      expect(((await api().get("/api/Payee")).body as any[]).map((p) => p.name)).toEqual(["Logged on the phone"]);
      expect(await apiBillNames()).toEqual(["Edited, then closed", "Seed"]);
    });

    it("never keeps the app from closing: an unreachable or silent cloud costs at most the bound, and the changes wait for the next start", async () => {
      await cloud.set("reachable", false);
      expect((await api().post("/api/Bill").send({ name: "Saved offline", amount: 1, dueDate: 1 })).status).toBe(200);
      let t = performance.now();
      expect(await sync.syncBeforeQuit(2_000)).toEqual({ attempted: true, pushed: false });
      expect(performance.now() - t).toBeLessThan(2_500);
      expect(sync.hasUnpushedChanges()).toBe(true);
      await cloud.set("reachable", true);

      // A cloud that takes the connection and never answers: the bound ends the wait.
      await cloud.set("hang", true);
      t = performance.now();
      expect(await sync.syncBeforeQuit(400)).toEqual({ attempted: true, pushed: false });
      expect(performance.now() - t).toBeLessThan(1_500);
      // In the app the process ends here. In the test the sync that is still
      // in flight has to settle before the next test starts.
      await cloud.set("hang", false);
      for (let i = 0; i < 200 && (await api().get("/api/sync")).body.syncing; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
      expect(await billNames()).toEqual(["Saved offline", "Seed"]);
    }, 20_000);

    it("does not wait for a sync that could not help: inside a sandbox (a conflict is covered with the conflict tests)", async () => {
      expect((await api().post("/api/sandbox/enter")).status).toBe(200);
      expect((await api().post("/api/Bill").send({ name: "Sandbox only", amount: 1, dueDate: 1 })).status).toBe(200);
      expect(await sync.syncBeforeQuit()).toEqual({ attempted: false, pushed: false });
      expect((await api().post("/api/sandbox/discard")).status).toBe(200);
    });
  });

  describe("the cloud moved on while this PC had unpushed changes: settled by replay", () => {
    const backups = () => fs.readdirSync(tmpDir).filter((f) => f.endsWith(".bak"));
    const journalLines = () =>
      fs.existsSync(sync.__journalPathForTests())
        ? fs.readFileSync(sync.__journalPathForTests(), "utf8").split("\n").filter(Boolean).length
        : 0;

    it("both sides' changes survive, on this PC, in the cloud and on the other device — and nobody is asked", async () => {
      other = await otherDevice();
      await other.addBill("Theirs");
      // This PC has not pulled "Theirs" yet and writes on top of the old state.
      const mine = (await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 })).body;
      expect(journalLines()).toBe(1);
      const changesBefore = (await api().get("/api/sync")).body.remoteChanges as number;

      const res = await api().post("/api/sync/now");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0, lastError: null });
      expect(res.body.lastReplay).toMatchObject({ applied: 1, skipped: 0 });
      // The open page is told that the rows under it changed.
      expect(res.body.remoteChanges).toBeGreaterThan(changesBefore);

      expect(await apiBillNames()).toEqual(["Mine", "Seed", "Theirs"]);
      expect(await billNames()).toEqual(["Mine", "Seed", "Theirs"]);
      // The row is the SAME row: its id did not change on the way.
      const after = ((await api().get("/api/Bill")).body as any[]).find((b) => b.name === "Mine");
      expect(after.id).toBe(mine.id);
      expect(after.createdAt).toBe(mine.createdAt);
      await other.conn.sync();
      expect(await other.bills()).toEqual(["Mine", "Seed", "Theirs"]);

      // This PC's rows as they were just before, in a safety copy; nothing left to push.
      expect(res.body.lastReplay.backupPath).toMatch(/test\.db\..*-before-combine\.bak$/);
      const bak = libsql.openLibsql(res.body.lastReplay.backupPath);
      expect((await bak.exec('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name)).toEqual(["Mine", "Seed"]);
      await bak.close();
      expect(journalLines()).toBe(0);
      // The working copy the replay used is gone.
      expect(fs.readdirSync(tmpDir).filter((f) => f.startsWith("replica.db.replay"))).toEqual([]);

      // Writes flow again, with no second round.
      await api().post("/api/Bill").send({ name: "After", amount: 1, dueDate: 1 });
      expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", conflict: null });
      expect(await billNames()).toEqual(["After", "Mine", "Seed", "Theirs"]);
      expect(backups()).toHaveLength(1);
    });

    it("makes every kind of write again, in order and with the app's rules: creates, edits, deletes, a batch, a row pointing at another", async () => {
      other = await otherDevice();
      await other.addBill("Theirs");
      const seed = ((await api().get("/api/Bill")).body as any[])[0];

      // Edits of a row that existed, a row created then edited, one created then deleted…
      await api().patch(`/api/Bill/${seed.id}`).send({ amount: 42 });
      const kept = (await api().post("/api/Bill").send({ name: "Created here", amount: 1, dueDate: 1 })).body;
      await api().patch(`/api/Bill/${kept.id}`).send({ amount: 7, name: "Created, then renamed" });
      const gone = (await api().post("/api/Bill").send({ name: "Created, then deleted", amount: 1, dueDate: 1 })).body;
      expect((await api().delete(`/api/Bill/${gone.id}`)).status).toBe(200);
      // …a row that points at one created a moment ago (the id must survive)…
      const split = (
        await api().post("/api/BillSplit").send({ billId: kept.id, monthKey: "2026-10", weekIndex: 1, amountCents: 700, occurrenceCoord: 5 })
      ).body;
      // …a batch, and the one resource with a rule of its own on update.
      const batch = await api()
        .post("/api/batch")
        .send({
          operations: [
            { op: "create", resource: "Payee", values: { name: "Batch payee" } },
            { op: "update", resource: "Bill", id: seed.id, values: { dueDate: 9 } },
          ],
        });
      expect(batch.status).toBe(200);
      await api().patch("/api/AppSettings/global").send({ wifeWeeklyTargetCents: 12345 });

      const res = await api().post("/api/sync/now");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
      expect(res.body.lastReplay).toMatchObject({ applied: 9, skipped: 0 });

      const bills = await cloudRows('SELECT "id", "name", "amount", "dueDate" FROM "Bill" ORDER BY "name"');
      expect(bills).toEqual([
        { id: kept.id, name: "Created, then renamed", amount: 7, dueDate: 1 },
        { id: seed.id, name: "Seed", amount: 42, dueDate: 9 },
        { id: "other-Theirs", name: "Theirs", amount: 1, dueDate: 1 },
      ]);
      expect(await cloudRows('SELECT "id", "billId", "amountCents" FROM "BillSplit"')).toEqual([
        { id: split.id, billId: kept.id, amountCents: 700 },
      ]);
      expect((await cloudRows('SELECT "name" FROM "Payee"')).map((r) => r.name)).toEqual(["Batch payee"]);
      expect((await cloudRows('SELECT "wifeWeeklyTargetCents" AS t FROM "AppSettings"'))[0].t).toBe(12345);
      // And this PC shows exactly what the cloud holds.
      expect(await apiBillNames()).toEqual(["Created, then renamed", "Seed", "Theirs"]);
    });

    it("a row another device deleted: this PC's edit of it is left out and said so, everything else is combined", async () => {
      other = await otherDevice();
      const seed = ((await api().get("/api/Bill")).body as any[])[0];
      await other.conn.exec('DELETE FROM "Bill" WHERE "id" = ?', [seed.id]);
      await other.conn.sync();
      await api().patch(`/api/Bill/${seed.id}`).send({ amount: 99 });
      await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });

      const res = await api().post("/api/sync/now");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ state: "synced", conflict: null });
      expect(res.body.lastReplay).toMatchObject({ applied: 1, skipped: 1 });
      expect(await billNames()).toEqual(["Mine"]);
      expect(await apiBillNames()).toEqual(["Mine"]);
      // The edit that had nowhere to go is still in the safety copy.
      const bak = libsql.openLibsql(res.body.lastReplay.backupPath);
      expect(await bak.exec('SELECT "name", "amount" FROM "Bill" ORDER BY "name"')).toEqual([
        { name: "Mine", amount: 1 },
        { name: "Seed", amount: 99 },
      ]);
      await bak.close();
    });

    it("saves made while it is settling are not lost: they are made again too, or wait a moment and land on the new copy", async () => {
      other = await otherDevice();
      await other.addBill("Theirs");
      await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });

      const [settled, ...saves] = await whileListening(async () => {
        const settling = api().post("/api/sync/now");
        const during: Promise<any>[] = [];
        for (let i = 0; i < 6; i++) {
          during.push(
            new Promise((resolve) => setTimeout(resolve, i * 40)).then(() =>
              api().post("/api/Bill").send({ name: `During ${i}`, amount: 1, dueDate: 1 }),
            ),
          );
        }
        return Promise.all([settling, ...during]);
      });
      expect(settled.status).toBe(200);
      expect(settled.body).toMatchObject({ conflict: null });
      for (const save of saves) expect(save.status).toBe(200);

      const expected = ["During 0", "During 1", "During 2", "During 3", "During 4", "During 5", "Mine", "Seed", "Theirs"];
      expect(await apiBillNames()).toEqual(expected);
      // Whatever landed after the swap is pushed by an ordinary sync.
      expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
      expect(await billNames()).toEqual(expected);
    });

    it("cut short half-way it changes nothing, says 'offline' and not 'conflict', and finishes at the next try", async () => {
      other = await otherDevice();
      await other.addBill("Theirs");
      await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });

      sync.__cutNextReplayShortForTests();
      const cut = await api().post("/api/sync/now");
      expect(cut.status).toBe(502);
      const status = (await api().get("/api/sync")).body;
      expect(status).toMatchObject({ state: "offline", conflict: null, writesBlocked: null, pendingPush: true });
      // Neither side was touched.
      expect(await apiBillNames()).toEqual(["Mine", "Seed"]);
      expect(await billNames()).toEqual(["Seed", "Theirs"]);
      expect(journalLines()).toBe(1);
      // Quitting may still try: there is something a sync could push.
      expect(sync.hasUnpushedChanges()).toBe(true);

      const again = await api().post("/api/sync/now");
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
      expect(await billNames()).toEqual(["Mine", "Seed", "Theirs"]);
    });

    it("two Optimize runs replayed onto a cloud that already has them (the app died in between) ask nobody", async () => {
      const billId = (await api().post("/api/Bill").send({ name: "Rent", amount: 100, dueDate: 4 })).body.id;
      await api().post("/api/sync/now");
      const row = { billId, monthKey: "2026-11", weekIndex: 0, amountCents: 100, occurrenceCoord: 4 };
      const first = (await api().post("/api/batch").send({ operations: [{ op: "create", resource: "BillSplit", values: row }] })).body.results[0].id;
      await api().post("/api/batch").send({ operations: [{ op: "delete", resource: "BillSplit", id: first }, { op: "create", resource: "BillSplit", values: row }] });
      // Pushed, but the app "dies" before its journal hears of it …
      const journalFile = fs.readFileSync(sync.__journalPathForTests(), "utf8");
      expect((await api().post("/api/sync/now")).status).toBe(200);
      await sync.__resetSyncForTests({ keepFiles: true });
      fs.writeFileSync(sync.__journalPathForTests(), journalFile);
      // … and after the restart, offline at first, both sides change something.
      await cloud.set("reachable", false);
      await sync.initSync();
      await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });
      await cloud.set("reachable", true);
      other = await otherDevice();
      await other.addBill("Theirs");
      const settled = await api().post("/api/sync/now");
      expect(settled.status).toBe(200);
      expect(settled.body).toMatchObject({ state: "synced", conflict: null });
      expect(await billNames()).toEqual(["Mine", "Rent", "Seed", "Theirs"]);
      expect((await cloudRows('SELECT id FROM "BillSplit"')).length).toBe(1);
    });

    it("a sandbox entered while the two sides are being combined is a sandbox: the edits in it stay in it", async () => {
      other = await otherDevice();
      await other.addBill("Theirs");
      await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });
      await whileListening(async () => {
        const settling = api().post("/api/sync/now").then((r) => r.status);
        await new Promise((r) => setTimeout(r, 40));
        expect((await api().post("/api/sandbox/enter")).status).toBe(200);
        await settling;
      });
      expect((await api().get("/api/sync")).body.state).toBe("paused");
      expect(db.getCurrentDatabaseUrl()).toMatch(/sandbox\.db$/);
      await api().post("/api/Bill").send({ name: "Only a try", amount: 1, dueDate: 1 });
      expect((await api().post("/api/sandbox/discard")).status).toBe(200);
      await api().post("/api/sync/now");
      expect(await apiBillNames()).toEqual(["Mine", "Seed", "Theirs"]);
      expect(await billNames()).toEqual(["Mine", "Seed", "Theirs"]);
    });

    it("the journal outlives the app: closed with changes waiting, the next start combines them", async () => {
      other = await otherDevice();
      await api().post("/api/Bill").send({ name: "Saved, then closed", amount: 1, dueDate: 1 });
      // The app closes without its push (no syncBeforeQuit), and the other device writes meanwhile.
      await sync.__resetSyncForTests({ keepFiles: true });
      await other.addBill("Theirs");
      expect(journalLines()).toBe(1);

      const restarted = await sync.initSync();
      expect(restarted).toMatchObject({ state: "synced", conflict: null, pendingChanges: 0 });
      expect(restarted.lastReplay).toMatchObject({ applied: 1, skipped: 0 });
      expect(await apiBillNames()).toEqual(["Saved, then closed", "Seed", "Theirs"]);
      expect(await billNames()).toEqual(["Saved, then closed", "Seed", "Theirs"]);
    });

    it("quitting settles it too when there is time", async () => {
      other = await otherDevice();
      await other.addBill("Theirs");
      await api().post("/api/Bill").send({ name: "Saved just before closing", amount: 1, dueDate: 1 });
      expect(await sync.syncBeforeQuit()).toEqual({ attempted: true, pushed: true });
      expect(await billNames()).toEqual(["Saved just before closing", "Seed", "Theirs"]);
    });

    it("keeps only the newest safety copies", async () => {
      other = await otherDevice();
      for (let i = 0; i < 7; i++) {
        // The other device takes in what this PC pushed last round, then writes again.
        await other.conn.sync();
        await other.addBill(`Theirs ${i}`);
        await api().post("/api/Bill").send({ name: `Mine ${i}`, amount: 1, dueDate: 1 });
        expect((await api().post("/api/sync/now")).status).toBe(200);
        // The stamp in the name is to the millisecond; keep two rounds apart.
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      expect(backups().filter((f) => f.endsWith("-before-combine.bak"))).toHaveLength(5);
      expect(await billNames()).toHaveLength(15);
    }, 60_000);
  });

  describe("conflict: when replay is not possible, the user chooses", () => {
    /**
     * A conflict the app cannot settle by itself: this PC's unpushed change
     * was made by a build from before the journal existed — played by
     * removing the journal's file, then starting the app again.
     */
    async function makeConflict() {
      other = await otherDevice();
      await other.addBill("Theirs");
      // This PC has not pulled "Theirs" yet and writes on top of the old state.
      await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });
      await sync.__resetSyncForTests({ keepFiles: true });
      fs.rmSync(sync.__journalPathForTests(), { force: true });
      await sync.initSync();

      const status = (await api().get("/api/sync")).body;
      expect(status.state).toBe("conflict");
      expect(status.conflict.message).toMatch(/InvalidPushFrame/);
      expect(status.conflict.reason).toMatch(/before the app could combine/);
      expect(status.lastError).toMatch(/Choose which side to keep/);
      expect(status.pendingChanges).toBeGreaterThanOrEqual(1);
      expect(status.writesBlocked).toBeNull();
      const res = await api().post("/api/sync/now");
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SYNC_CONFLICT");
      return status;
    }

    it("is reported, keeps the local data usable, and stays until settled", async () => {
      await makeConflict();
      expect(await apiBillNames()).toEqual(["Mine", "Seed"]);
      expect((await api().post("/api/Bill").send({ name: "Still writing", amount: 1, dueDate: 1 })).status).toBe(200);
      const again = await api().post("/api/sync/now");
      expect(again.status).toBe(409);
      expect(again.body.code).toBe("SYNC_CONFLICT");
      expect(await billNames()).toEqual(["Seed", "Theirs"]);
      // The background timer leaves it alone too.
      await sync.__intervalTickForTests();
      expect((await api().get("/api/sync")).body.state).toBe("conflict");
      // Quitting does not wait for a push that cannot happen until the user chose.
      expect(sync.hasUnpushedChanges()).toBe(false);
      expect(await sync.syncBeforeQuit()).toEqual({ attempted: false, pushed: false });
      expect((await api().post("/api/sync/resolve").send({ keep: "sideways" })).status).toBe(400);
    });

    it("'cloud': this PC's rows go into a .bak and the copy is fetched again", async () => {
      await makeConflict();
      const res = await api().post("/api/sync/resolve").send({ keep: "cloud" });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ state: "synced", pendingChanges: 0, conflict: null });
      expect(res.body.backupPath).toMatch(/test\.db\..*\.bak$/);
      const bak = libsql.openLibsql(res.body.backupPath);
      expect((await bak.exec('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name)).toEqual(["Mine", "Seed"]);
      await bak.close();
      expect(await apiBillNames()).toEqual(["Seed", "Theirs"]);
      expect(await billNames()).toEqual(["Seed", "Theirs"]);
      // Writes flow again — and the journal is whole again, so the next conflict is settled without a question.
      await other!.addBill("Theirs again");
      await api().post("/api/Bill").send({ name: "After", amount: 1, dueDate: 1 });
      expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", conflict: null });
      expect(await billNames()).toEqual(["After", "Seed", "Theirs", "Theirs again"]);
    });

    it("'local': the cloud's rows go into a .bak and the cloud takes this PC's rows", async () => {
      await makeConflict();
      const res = await api().post("/api/sync/resolve").send({ keep: "local" });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ state: "synced", pendingChanges: 0, conflict: null });
      const bak = libsql.openLibsql(res.body.backupPath);
      expect((await bak.exec('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name)).toEqual(["Seed", "Theirs"]);
      await bak.close();
      expect(await billNames()).toEqual(["Mine", "Seed"]);
      expect(await apiBillNames()).toEqual(["Mine", "Seed"]);
      // The other device pulls the settled state.
      await other!.conn.sync();
      expect(await other!.bills()).toEqual(["Mine", "Seed"]);
    });

    it("settling needs the cloud; nothing to settle is a 409", async () => {
      await makeConflict();
      await cloud.set("reachable", false);
      expect((await api().post("/api/sync/resolve").send({ keep: "cloud" })).status).toBe(502);
      expect((await api().get("/api/sync")).body.state).toBe("conflict");
      await cloud.set("reachable", true);
      expect((await api().post("/api/sync/resolve").send({ keep: "cloud" })).status).toBe(200);
      const none = await api().post("/api/sync/resolve").send({ keep: "cloud" });
      expect(none.status).toBe(409);
      expect(none.body.code).toBe("NO_CONFLICT");
    });

    it("a change that no longer fits the cloud's data is not forced: this PC's copy is left as it was and the user is asked", async () => {
      other = await otherDevice();
      // Both devices create a payee of the same name; the name must be unique.
      await other.conn.exec('INSERT INTO "Payee" ("id", "name") VALUES (?, ?)', ["other-payee", "Corner Shop"]);
      await other.conn.sync();
      expect((await api().post("/api/Payee").send({ name: "Corner Shop" })).status).toBe(200);
      await api().post("/api/Bill").send({ name: "Mine", amount: 1, dueDate: 1 });

      const res = await api().post("/api/sync/now");
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("SYNC_CONFLICT");
      const status = (await api().get("/api/sync")).body;
      expect(status.state).toBe("conflict");
      expect(status.conflict.reason).toMatch(/no longer fits the cloud's data/);
      // All or nothing: not even the bill that would have fitted went to the cloud.
      expect(await billNames()).toEqual(["Seed"]);
      expect(await apiBillNames()).toEqual(["Mine", "Seed"]);
      // Both of the old answers still work from here.
      const settled = await api().post("/api/sync/resolve").send({ keep: "local" });
      expect(settled.status).toBe(200);
      expect(await billNames()).toEqual(["Mine", "Seed"]);
      expect((await cloudRows('SELECT "id" FROM "Payee"')).map((r) => r.id)).not.toContain("other-payee");
    });
  });

  it("refuses to sync or write once the database is stamped by a newer app", async () => {
    const { SCHEMA_VERSION } = await import("../shared/data");
    await cloud.exec('INSERT INTO "SchemaVersion" ("version", "appliedAt") VALUES (?, ?)', [SCHEMA_VERSION + 1, Date.now()]);

    expect((await api().post("/api/sync/now")).body.state).toBe("blocked");
    const status = (await api().get("/api/sync")).body;
    expect(status.schemaGate).toEqual({ app: SCHEMA_VERSION, database: SCHEMA_VERSION + 1 });
    expect(status.writesBlocked).toMatch(/update the app/i);
    expect((await api().get("/api/Bill")).status).toBe(200);
    const write = await api().post("/api/Bill").send({ name: "No", amount: 1, dueDate: 1 });
    expect(write.status).toBe(409);
    expect(write.body).toMatchObject({ code: "WRITES_BLOCKED" });
    expect((await api().delete("/api/Bill/whatever")).status).toBe(409);
    const again = await api().post("/api/sync/now");
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("SCHEMA_NEWER");
  });

  it("sandbox: pauses sync, Discard reopens the copy, Keep pushes the kept rows", async () => {
    const entered = await api().post("/api/sandbox/enter");
    expect(entered.status).toBe(200);
    expect((await api().get("/api/sync")).body.state).toBe("paused");
    expect((await api().post("/api/sync/now")).status).toBe(409);
    expect((await api().post("/api/sync/disconnect")).status).toBe(409);
    const sandboxFile = path.join(tmpDir, "sandbox.db");
    expect(fs.readFileSync(sandboxFile).subarray(0, 15).toString()).toBe("SQLite format 3");

    // Edits inside the sandbox never reach the cloud …
    await api().post("/api/Bill").send({ name: "Sandboxed", amount: 2, dueDate: 2 });
    expect(await billNames()).toEqual(["Seed"]);
    // … and Discard forgets them. Reopening the copy needs no network.
    await cloud.set("reachable", false);
    expect((await api().post("/api/sandbox/discard")).status).toBe(200);
    expect(await apiBillNames()).toEqual(["Seed"]);
    await cloud.set("reachable", true);
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");

    // Keep: the sandbox's rows replace the cloud's, with a .bak of this PC's rows first.
    await api().post("/api/sandbox/enter");
    await api().post("/api/Bill").send({ name: "Kept", amount: 3, dueDate: 3 });
    const kept = await api().post("/api/sandbox/keep");
    expect(kept.status).toBe(200);
    expect(kept.body.backupPath).toMatch(/test\.db\..*\.bak$/);
    expect(fs.existsSync(kept.body.backupPath)).toBe(true);
    expect(await billNames()).toEqual(["Kept", "Seed"]);
    expect((await api().get("/api/sync")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
    expect(await apiBillNames()).toEqual(["Kept", "Seed"]);
    expect(fs.existsSync(sandboxFile)).toBe(false);
  });

  it("Keep takes over what other devices wrote while the sandbox was open, and backs up the cloud's rows first", async () => {
    // Two rows everyone has: the phone edits one and deletes the other.
    const edited = (await api().post("/api/Bill").send({ name: "Edited by the phone", amount: 5, dueDate: 5 })).body.id;
    const both = (await api().post("/api/Bill").send({ name: "Edited on both", amount: 5, dueDate: 5 })).body.id;
    const gone = (await api().post("/api/Bill").send({ name: "Deleted by the phone", amount: 5, dueDate: 5 })).body.id;
    await api().post("/api/sync/now");

    await api().post("/api/sandbox/enter");
    await api().post("/api/Bill").send({ name: "Kept", amount: 3, dueDate: 3 });
    await api().patch(`/api/Bill/${both}`).send({ name: "Edited on both, sandbox" });
    // The phone, straight to the cloud, meanwhile:
    await cloud.exec(`INSERT INTO "Bill" ("id", "name", "amount", "dueDate") VALUES ('phone-1', 'From the phone', 9, 9)`);
    await cloud.exec(`UPDATE "Bill" SET "amount" = 55 WHERE "id" = '${edited}'`);
    await cloud.exec(`UPDATE "Bill" SET "name" = 'Edited on both, phone' WHERE "id" = '${both}'`);
    await cloud.exec(`DELETE FROM "Bill" WHERE "id" = '${gone}'`);

    const kept = await api().post("/api/sandbox/keep");
    expect(kept.status).toBe(200);
    const names = ["Edited by the phone", "Edited on both, sandbox", "From the phone", "Kept", "Seed"];
    expect(await billNames()).toEqual(names);
    expect(await apiBillNames()).toEqual(names);
    expect((await api().get(`/api/Bill/${edited}`)).body.amount).toBe(55);
    // Whatever the sandbox won over is in the cloud's own backup.
    const cloudBackup = fs.readdirSync(tmpDir).find((f) => f.endsWith("-cloud.bak"))!;
    const saved = libsql.openLibsql(path.join(tmpDir, cloudBackup), { readOnly: true });
    expect((await saved.exec(`SELECT name FROM "Bill" WHERE "id" = '${both}'`))[0].name).toBe("Edited on both, phone");
    await saved.close();
  });

  it("Keep does not bring back this PC's own unsent changes that the sandbox undid", async () => {
    // Saved but not sent when the sandbox opens: the cloud's copy still lacks it.
    const unsent = (await api().post("/api/Bill").send({ name: "Unsent", amount: 1, dueDate: 1 })).body.id;
    await api().post("/api/sandbox/enter");
    await api().patch(`/api/Bill/${unsent}`).send({ name: "Unsent, renamed" });
    expect((await api().post("/api/sandbox/keep")).status).toBe(200);
    expect(await billNames()).toEqual(["Seed", "Unsent, renamed"]);
  });

  it("Keep needs the cloud and leaves the sandbox active when it is away", async () => {
    await api().post("/api/sandbox/enter");
    await cloud.set("reachable", false);
    const res = await api().post("/api/sandbox/keep");
    expect(res.status).toBe(502);
    expect((await api().get("/api/sandbox")).body.active).toBe(true);
    await cloud.set("reachable", true);
    expect((await api().post("/api/sandbox/keep")).status).toBe(200);
  });

  it("backs up the local copy through the data layer, offline too", async () => {
    await cloud.set("reachable", false);
    await api().post("/api/Bill").send({ name: "Unpushed", amount: 1, dueDate: 1 });
    const res = await api().post("/api/backups");
    expect(res.status).toBe(200);
    expect(res.body.method).toBe("dump");
    const bak = libsql.openLibsql(res.body.file);
    expect((await bak.exec('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name)).toEqual(["Seed", "Unpushed"]);
    await bak.close();
  });

  it("disconnect keeps the copy's rows — unpushed ones included — as the local file and forgets the token", async () => {
    await api().post("/api/Bill").send({ name: "Pushed", amount: 4, dueDate: 4 });
    await api().post("/api/sync/now");
    await cloud.set("reachable", false);
    await api().post("/api/Bill").send({ name: "Never pushed", amount: 5, dueDate: 5 });
    const res = await api().post("/api/sync/disconnect");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ configured: false, state: "local", pendingChanges: 0 });
    expect(res.body.backupPath).toMatch(/test\.db\..*\.bak$/);
    expect(fs.existsSync(settingsFile)).toBe(false);
    expect(fs.existsSync(replicaDb)).toBe(false);
    expect(fs.existsSync(`${replicaDb}-info`)).toBe(false);
    expect(await apiBillNames()).toEqual(["Never pushed", "Pushed", "Seed"]);
    // The .bak is the local file from before ("Seed" only, uploaded at connect).
    const bak = libsql.openLibsql(res.body.backupPath);
    expect(await bak.exec('SELECT name FROM "Bill"')).toEqual([{ name: "Seed" }]);
    await bak.close();
    // Writes work locally again; the cloud never saw the unpushed row.
    expect((await api().post("/api/Bill").send({ name: "Local again", amount: 1, dueDate: 1 })).status).toBe(200);
    await cloud.set("reachable", true);
    expect(await billNames()).toEqual(["Pushed", "Seed"]);
  });

  it("restart: the saved settings reopen the copy without the network and the previous run's unpushed changes are pushed", async () => {
    await cloud.set("reachable", false);
    await api().post("/api/Bill").send({ name: "Before restart", amount: 1, dueDate: 1 });
    // Simulate a restart: forget the in-memory state, keep sync.json + the copy.
    await sync.__resetSyncForTests({ keepFiles: true });
    const offlineStart = await sync.initSync();
    expect(offlineStart).toMatchObject({ configured: true, state: "offline", url: cloud.url, readOnly: false, pendingPush: true });
    expect(offlineStart.pendingChanges).toBeGreaterThanOrEqual(1);
    expect(await apiBillNames()).toEqual(["Before restart", "Seed"]);
    expect((await api().post("/api/Bill").send({ name: "After restart", amount: 1, dueDate: 1 })).status).toBe(200);

    await cloud.set("reachable", true);
    await sync.__resetSyncForTests({ keepFiles: true });
    const status = await sync.initSync();
    expect(status).toMatchObject({ configured: true, state: "synced", pendingChanges: 0 });
    expect(await billNames()).toEqual(["After restart", "Before restart", "Seed"]);
    expect(await apiBillNames()).toEqual(["After restart", "Before restart", "Seed"]);
  });

  it("follows the cloud into a new generation (its checkpoint) and keeps pulling", async () => {
    await cloud.newGeneration();
    other = await otherDevice();
    await other.addBill("Next generation");
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");
    expect(await apiBillNames()).toEqual(["Next generation", "Seed"]);
    await api().post("/api/Bill").send({ name: "Pushed after", amount: 1, dueDate: 1 });
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");
    expect(await billNames()).toEqual(["Next generation", "Pushed after", "Seed"]);
  });

  it("a copy left by the old remote-replica mode (no mode marker) is backed up and fetched again", async () => {
    await api().post("/api/Bill").send({ name: "Pushed before", amount: 1, dueDate: 1 });
    await api().post("/api/sync/now");
    await sync.__resetSyncForTests({ keepFiles: true });
    expect(fs.readFileSync(`${replicaDb}-mode`, "utf8").trim()).toBe("offline-writes");
    fs.rmSync(`${replicaDb}-mode`);
    const status = await sync.initSync();
    expect(status).toMatchObject({ configured: true, state: "synced", readOnly: false, pendingChanges: 0 });
    const baks = fs.readdirSync(tmpDir).filter((f) => f.endsWith(".bak"));
    expect(baks).toHaveLength(1);
    const bak = libsql.openLibsql(path.join(tmpDir, baks[0]));
    expect((await bak.exec('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name)).toEqual(["Pushed before", "Seed"]);
    await bak.close();
    expect(fs.existsSync(`${replicaDb}-mode`)).toBe(true);
    expect(await apiBillNames()).toEqual(["Pushed before", "Seed"]);
    expect((await api().post("/api/Bill").send({ name: "After", amount: 1, dueDate: 1 })).status).toBe(200);
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");
    expect(await billNames()).toEqual(["After", "Pushed before", "Seed"]);
  });

  it("a damaged metadata file beside the copy is backed up and the copy fetched again", async () => {
    await sync.__resetSyncForTests({ keepFiles: true });
    fs.writeFileSync(`${replicaDb}-info`, '{"hash":1,"version":0,"durable_frame_num":999,"generation":1}');
    const status = await sync.initSync();
    expect(status).toMatchObject({ configured: true, state: "synced", readOnly: false });
    expect(fs.readdirSync(tmpDir).filter((f) => f.endsWith(".bak"))).toHaveLength(1);
    expect(await apiBillNames()).toEqual(["Seed"]);
  });

  it("a copy that lost its bookkeeping file is backed up, and unsent changes are made again on the new one", async () => {
    await api().post("/api/Bill").send({ name: "Unsent", amount: 1, dueDate: 1 });
    await sync.__resetSyncForTests({ keepFiles: true });
    fs.rmSync(`${replicaDb}-info`);
    const status = await sync.initSync();
    expect(status).toMatchObject({ configured: true, readOnly: false });
    expect(fs.readdirSync(tmpDir).filter((f) => f.endsWith(".bak"))).toHaveLength(1);
    expect(await apiBillNames()).toEqual(["Seed", "Unsent"]);
    expect((await api().post("/api/sync/now")).body.state).toBe("synced");
    expect(await billNames()).toEqual(["Seed", "Unsent"]);
  });

  describe("sync cannot be opened at the start: read-only, and it says so", () => {
    it("sync.json cannot be read: no save is accepted, no sandbox; Forget keeps the copy's rows and connecting works again", async () => {
      await api().post("/api/Bill").send({ name: "Only in the copy", amount: 1, dueDate: 1 });
      await sync.__resetSyncForTests({ keepFiles: true });
      fs.writeFileSync(settingsFile, "{ damaged");
      const status = await sync.initSync();
      expect(status.configured).toBe(true);
      expect(status.problem).toMatch(/can't be read/);
      const write = await api().post("/api/Bill").send({ name: "Nope", amount: 1, dueDate: 1 });
      expect(write.status).toBe(409);
      expect(write.body.code).toBe("WRITES_BLOCKED");
      expect((await api().post("/api/sandbox/enter")).status).toBe(409);
      expect((await connect()).status).toBe(409);

      expect((await api().post("/api/sync/disconnect")).status).toBe(200);
      expect((await api().get("/api/sync")).body).toMatchObject({ configured: false, problem: null });
      expect(await apiBillNames()).toEqual(["Only in the copy", "Seed"]);
      expect((await connect({ source: "local" })).status).toBe(200);
      expect(await billNames()).toEqual(["Only in the copy", "Seed"]);
    });

    it("the copy cannot be opened: read-only until it can", async () => {
      await sync.__resetSyncForTests({ keepFiles: true });
      const openReal = (target: any) => libsql.openLibsql(db.databaseUrlToPath(target.url), { sync: target.sync, readOnly: target.readOnly });
      db.__setConnectionOpenerForTests((target: any) => {
        if (target.sync) throw new Error("disk trouble");
        return openReal(target);
      });
      try {
        const status = await sync.initSync();
        expect(status).toMatchObject({ configured: true, readOnly: true });
        expect(status.writesBlocked).toMatch(/disk trouble/);
        expect((await api().post("/api/Bill").send({ name: "Nope", amount: 1, dueDate: 1 })).status).toBe(409);
      } finally {
        db.__setConnectionOpenerForTests(null);
      }
      expect((await api().post("/api/sync/now")).body).toMatchObject({ state: "synced", readOnly: false, problem: null });
      expect((await api().post("/api/Bill").send({ name: "Works again", amount: 1, dueDate: 1 })).status).toBe(200);
    });
  });

  it("a sandbox is refused while the old pre-sync data is on screen", async () => {
    await sync.__resetSyncForTests({ keepFiles: true });
    for (const f of fs.readdirSync(tmpDir).filter((f) => f.startsWith("replica.db"))) fs.rmSync(path.join(tmpDir, f), { force: true });
    await cloud.set("reachable", false);
    expect((await sync.initSync()).readOnly).toBe(true);
    const res = await api().post("/api/sandbox/enter");
    expect(res.status).toBe(409);
    expect((await api().get("/api/sandbox")).body.active).toBe(false);
  });

  it("a save sent while an import replaces the data waits for it and lands on the new data", async () => {
    const file = (
      await api().get("/api/sync/export").buffer(true).parse((res: any, cb: any) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      })
    ).body as Buffer;
    await whileListening(async () => {
      const importing = api().post("/api/sync/import").set("Content-Type", "application/octet-stream").send(file).then((r) => r);
      const saves = [];
      for (let i = 0; i < 8; i++) {
        saves.push(api().post("/api/Bill").send({ name: `During ${i}`, amount: 1, dueDate: 1 }).then((r) => r.status));
        await new Promise((r) => setTimeout(r, 15));
      }
      expect((await importing).status).toBe(200);
      expect(await Promise.all(saves)).toEqual(Array(8).fill(200));
    });
    // Saved before the import began = replaced by it; from the moment it holds saves back, none is lost.
    const names = await apiBillNames();
    expect(names).toContain("Seed");
    expect(names).toContain("During 7");
  });

  it("a request given up while it waits does not count as a save in progress for ever", async () => {
    await whileListening(async () => {
      sync.__closeDoorForTests();
      const { port } = server.address() as { port: number };
      const { default: http } = await import("http");
      const req = http.request({ host: "127.0.0.1", port, path: "/api/Bill", method: "POST", headers: { Host: HOST, "Content-Type": "application/json" } });
      req.on("error", () => {});
      req.end(JSON.stringify({ name: "Given up", amount: 1, dueDate: 1 }));
      await new Promise((r) => setTimeout(r, 150));
      req.destroy();
      await new Promise((r) => setTimeout(r, 100));
      sync.__openDoorForTests();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(sync.__savesInsideForTests()).toBe(0);
    expect(await apiBillNames()).toEqual(["Seed"]);
  });

  it("no local copy and no cloud at startup: the pre-sync file is shown read-only until the cloud is back", async () => {
    await api().post("/api/Bill").send({ name: "Only in the copy", amount: 1, dueDate: 1 });
    await api().post("/api/sync/now");
    await sync.__resetSyncForTests({ keepFiles: true });
    for (const f of fs.readdirSync(tmpDir).filter((f) => f.startsWith("replica.db"))) fs.rmSync(path.join(tmpDir, f), { force: true });
    await cloud.set("reachable", false);
    const status = await sync.initSync();
    expect(status).toMatchObject({ configured: true, state: "offline", readOnly: true });
    expect(status.writesBlocked).toMatch(/read-only/);
    expect(await apiBillNames()).toEqual(["Seed"]);
    const write = await api().post("/api/Bill").send({ name: "Nope", amount: 1, dueDate: 1 });
    expect(write.status).toBe(409);
    expect(write.body.code).toBe("WRITES_BLOCKED");

    await cloud.set("reachable", true);
    const back = await api().post("/api/sync/now");
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ state: "synced", readOnly: false, writesBlocked: null });
    expect(await apiBillNames()).toEqual(["Only in the copy", "Seed"]);
  });

  // ── Upgrading the app while synced (schema version 1 → 2, Nov 2026) ──
  // The installed app is a synced copy of the user's cloud database, so a
  // schema change cannot arrive by copying a file: the new build migrates its
  // local copy on first use (shared/data/migrations.ts) and the next sync
  // pushes that like any other write.
  describe("a database made by the previous build (schema 1)", () => {
    /** Put the CLOUD back into the version-1 shape, as the previous build left it. */
    async function downgradeCloud() {
      await cloud.exec('DROP TABLE "IncomeOverride"');
      await cloud.exec('DROP TABLE "BillNoCharge"'); // schema 3
      await cloud.exec('DROP TABLE "BillOverride"'); // schema 4
      // Schema 5 (bank import): three tables, and columns on two existing
      // tables. A column with a unique index cannot be dropped while the
      // index exists, so the two indexes go first.
      for (const table of ["BankRule", "BankSync", "PushDevice"]) await cloud.exec(`DROP TABLE "${table}"`);
      await cloud.exec('DROP INDEX "Account_bankAccountId_key"');
      await cloud.exec('DROP INDEX "AccountTransaction_bankTransactionId_key"');
      await cloud.exec('ALTER TABLE "Account" DROP COLUMN "bankAccountId"');
      for (const column of ["needsReview", "importedAt", "bankMerchant", "bankDescription", "bankTransactionId"]) {
        await cloud.exec(`ALTER TABLE "AccountTransaction" DROP COLUMN "${column}"`);
      }
      for (const column of ["workWeekStart", "baseFlatDeductions", "baseTaxes", "baseHours"]) {
        await cloud.exec(`ALTER TABLE "Income" DROP COLUMN "${column}"`);
      }
      await cloud.exec('DELETE FROM "SchemaVersion"');
      await cloud.exec('INSERT INTO "SchemaVersion" ("version", "appliedAt") VALUES (1, 0)');
    }
    const cloudTables = async () => (await cloudRows("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
    const cloudIncomeSql = async () => String((await cloudRows("SELECT sql FROM sqlite_master WHERE name = 'Income'"))[0].sql);
    const cloudVersion = async () => Number((await cloudRows('SELECT max("version") AS v FROM "SchemaVersion"'))[0].v);

    it("the new build migrates its copy on first use and the next sync gives the cloud the new shape", async () => {
      const { SCHEMA_VERSION } = await import("../shared/data");
      await api().post("/api/Income").send({ name: "Paycheck", amount: 700, isPrimary: true });
      await api().post("/api/sync/now");
      await downgradeCloud();
      // The copy pulls the old shape: this PC now holds exactly what the
      // previous build left behind — copy and cloud both at version 1.
      await api().post("/api/sync/now");
      expect(await cloudTables()).not.toContain("IncomeOverride");
      expect(await cloudVersion()).toBe(1);

      // "Install the new build": restart on the same files.
      await sync.__resetSyncForTests({ keepFiles: true });
      const status = await sync.initSync();
      expect(status).toMatchObject({ configured: true, state: "synced", schemaGate: null });

      // First use migrates the copy — locally, no network needed for it …
      const incomes = await api().get("/api/Income");
      expect(incomes.status).toBe(200);
      expect(incomes.body).toEqual([expect.objectContaining({ name: "Paycheck", amount: 700, baseHours: null })]);
      expect((await api().get("/api/IncomeOverride")).body).toEqual([]);
      expect(await cloudTables()).not.toContain("IncomeOverride"); // not pushed yet
      // … and the new table is usable at once.
      const incomeId = incomes.body[0].id;
      const made = await api().post("/api/IncomeOverride").send({ incomeId, payDate: 20261118, amount: 560, hours: 32 });
      expect(made.status).toBe(200);

      // The next sync pushes the new shape and the row: no conflict, no gate.
      const synced = await api().post("/api/sync/now");
      expect(synced.body).toMatchObject({ state: "synced", conflict: null, schemaGate: null, pendingChanges: 0 });
      expect(await cloudTables()).toContain("IncomeOverride");
      expect(await cloudTables()).toContain("BillNoCharge");
      expect(await cloudTables()).toContain("BillOverride");
      for (const table of ["BankRule", "BankSync", "PushDevice"]) expect(await cloudTables()).toContain(table);
      for (const column of ["baseHours", "baseTaxes", "baseFlatDeductions", "workWeekStart"]) expect(await cloudIncomeSql()).toContain(`"${column}"`);
      // Schema 5's columns on the two existing tables, and their unique indexes.
      const cloudSqlOf = async (name: string) => String((await cloudRows(`SELECT sql FROM sqlite_master WHERE name = '${name}'`))[0]?.sql ?? "");
      expect(await cloudSqlOf("Account")).toContain('"bankAccountId"');
      for (const column of ["bankTransactionId", "bankDescription", "bankMerchant", "importedAt", "needsReview"]) {
        expect(await cloudSqlOf("AccountTransaction")).toContain(`"${column}"`);
      }
      expect(await cloudSqlOf("Account_bankAccountId_key")).toContain("CREATE UNIQUE INDEX");
      expect(await cloudSqlOf("AccountTransaction_bankTransactionId_key")).toContain("CREATE UNIQUE INDEX");
      expect(await cloudVersion()).toBe(SCHEMA_VERSION);
      expect(await cloudRows('SELECT "payDate", "amount", "hours" FROM "IncomeOverride"')).toEqual([{ payDate: 20261118, amount: 560, hours: 32 }]);
      expect(await billNames()).toEqual(["Seed"]);

      // Another device on the same cloud sees it all through an ordinary pull.
      other = await otherDevice();
      expect((await other.conn.exec('SELECT "amount" FROM "IncomeOverride"')).map((r) => r.amount)).toEqual([560]);
    });

    it("loading a whole database into an old-shaped cloud migrates the cloud first (Sandbox Keep)", async () => {
      const { SCHEMA_VERSION } = await import("../shared/data");
      await api().post("/api/Income").send({ name: "Paycheck", amount: 700, isPrimary: true, baseHours: 40 });
      await api().post("/api/sync/now");
      // The cloud is still as the previous build left it; this PC's copy is
      // already migrated (its push has not happened yet, say).
      await downgradeCloud();

      await api().post("/api/sandbox/enter");
      await api().post("/api/Bill").send({ name: "Kept", amount: 3, dueDate: 3 });
      const kept = await api().post("/api/sandbox/keep");
      expect(kept.status).toBe(200);

      expect(await cloudTables()).toContain("IncomeOverride");
      expect(await cloudTables()).toContain("BillNoCharge");
      expect(await cloudTables()).toContain("BillOverride");
      for (const table of ["BankRule", "BankSync", "PushDevice"]) expect(await cloudTables()).toContain(table);
      expect(await cloudVersion()).toBe(SCHEMA_VERSION);
      expect(await cloudRows('SELECT "name", "baseHours" FROM "Income"')).toEqual([{ name: "Paycheck", baseHours: 40 }]);
      expect(await billNames()).toEqual(["Kept", "Seed"]);
      expect((await api().get("/api/sync")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
      expect((await api().get("/api/Income")).body[0]).toMatchObject({ name: "Paycheck", baseHours: 40 });
    });
  });
});

describe("export / import", () => {
  const binary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  };
  const exportDb = () => api().get("/api/sync/export").buffer(true).parse(binary);
  const importDb = (file: Buffer) =>
    api().post("/api/sync/import").set("Content-Type", "application/octet-stream").send(file);

  it("exports a plain SQLite download and imports it back, local only", async () => {
    await api().post("/api/Bill").send({ name: "Exported", amount: 7, dueDate: 7 });
    const res = await exportDb();
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="Finances OS .*\.db"/);
    const file = res.body as Buffer;
    expect(file.subarray(0, 15).toString()).toBe("SQLite format 3");

    // Change the data, then import the export: the rows come back, a .bak is written.
    await api().post("/api/Bill").send({ name: "After export", amount: 8, dueDate: 8 });
    const imported = await importDb(file);
    expect(imported.status).toBe(200);
    expect(imported.body).toMatchObject({ dataRows: 1, schemaVersion: (await import("../shared/data")).SCHEMA_VERSION, target: "local" });
    expect(fs.existsSync(imported.body.backupPath)).toBe(true);
    expect(await apiBillNames()).toEqual(["Exported"]);
  });

  it("refuses files that are not a database, or come from a newer app", async () => {
    expect((await importDb(Buffer.from("hello"))).status).toBe(400);
    // A SQLite file of some other program would have imported as "no rows at all".
    await api().post("/api/Bill").send({ name: "Still here", amount: 1, dueDate: 1 });
    const foreign = path.join(tmpDir, "foreign.db");
    const f = libsql.openLibsql(foreign);
    await f.exec('CREATE TABLE "bookmarks" ("id" TEXT)');
    await f.close();
    const refused = await importDb(fs.readFileSync(foreign));
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/not a Finances OS database/);
    expect(await apiBillNames()).toEqual(["Still here"]);
    expect((await api().post("/api/sync/import").send()).status).toBe(400);
    const newer = path.join(tmpDir, "newer.db");
    const { createEmptyDatabase } = await import("../scripts/empty-db.mjs");
    createEmptyDatabase(newer);
    const { SCHEMA_VERSION } = await import("../shared/data");
    const c = libsql.openLibsql(newer);
    await c.exec('INSERT INTO "SchemaVersion" ("version", "appliedAt") VALUES (?, ?)', [SCHEMA_VERSION + 1, 0]);
    await c.close();
    const res = await importDb(fs.readFileSync(newer));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("SCHEMA_NEWER");
  });

  it("while synced, an import replaces the cloud's rows and an export reads the local copy", async () => {
    await api().post("/api/Bill").send({ name: "Before", amount: 1, dueDate: 1 });
    const exported = (await exportDb()).body as Buffer;
    expect((await connect()).status).toBe(200);
    await api().post("/api/Bill").send({ name: "Cloud extra", amount: 2, dueDate: 2 });

    // The export reads the copy, unpushed row included.
    const synced = await exportDb();
    expect(synced.status).toBe(200);
    const check = path.join(tmpDir, "check.db");
    fs.writeFileSync(check, synced.body as Buffer);
    const c = libsql.openLibsql(check);
    expect((await c.exec('SELECT name FROM "Bill" ORDER BY name')).map((r) => r.name)).toEqual(["Before", "Cloud extra"]);
    await c.close();

    const imported = await importDb(exported);
    expect(imported.status).toBe(200);
    expect(imported.body.target).toBe("cloud");
    expect(await billNames()).toEqual(["Before"]);
    expect(await apiBillNames()).toEqual(["Before"]);
    expect((await api().get("/api/sync")).body).toMatchObject({ state: "synced", pendingChanges: 0 });
  });

  it("neither works from inside a sandbox", async () => {
    await api().post("/api/sandbox/enter");
    expect((await exportDb()).status).toBe(409);
    expect((await importDb(Buffer.from("x"))).status).toBe(409);
  });
});
