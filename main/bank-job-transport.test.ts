// @vitest-environment node
/**
 * The desktop's REAL way to the bank import's cloud job
 * (main/bank-job-transport.ts), against the REAL job (cloud/job/src/job.ts)
 * running behind a local HTTP server — nothing between the two is faked.
 * What stands in is what lies behind the job: the connector, its storage and
 * the cloud database (cloud/job/test/stand-ins.ts).
 *
 * The first half talks to the job directly. The second goes the whole way a
 * user's click goes: the app's own routes (/api/bank…) → main/bank.ts → the
 * transport → the job → the "cloud database".
 *
 * What must never regress:
 *   - the job's key is never sent, to anyone;
 *   - nothing at all is sent to an address that did not prove it is the job;
 *   - the cloud database's token reaches the job and nothing else, and is
 *     stored nowhere new on this PC.
 *
 * ALL DATA IS MADE UP.
 *
 * Like the other route tests, the app's database module is pointed at an
 * empty database in a temp folder BEFORE it is loaded — which is why
 * everything from main/ is imported inside `beforeAll` and not at the top:
 * the settings files (bank-job.json, sync.json) are read and written beside
 * that database, never beside dev.db.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import type { JobDeps } from "../cloud/job/src/job";
import { serveJob, type ServedJob } from "../cloud/job/test/serve";
import { FakeConnector, FakePush, MemoryKv, SqliteCloud, routedFetch } from "../cloud/job/test/stand-ins";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-bank-transport-"));
const tmpDb = path.join(tmpDir, "test.db");
const settingsFile = path.join(tmpDir, "bank-job.json");
const syncFile = path.join(tmpDir, "sync.json");

/** The cloud database this "PC" syncs with — made up; the job's stand-in database answers for it. */
const DATABASE_URL = "libsql://made-up-database.example.com";
const DATABASE_TOKEN = "made-up-database-token-not-real";

let server: Server;
let prisma: any;
let BankJobError: typeof import("./bank-job").BankJobError;
let createBankJob: typeof import("./bank-job").createBankJob;
let httpsTransport: typeof import("./bank-job-transport").httpsTransport;

beforeAll(async () => {
  const { createEmptyDatabase } = await import("../scripts/empty-db.mjs");
  createEmptyDatabase(tmpDb);
  process.env.FINANCES_OS_TEST_DB_URL = `file:${tmpDb.replace(/\\/g, "/")}`;
  delete process.env.FINANCES_OS_BANK_STANDIN;
  ({ BankJobError, createBankJob } = await import("./bank-job"));
  ({ httpsTransport } = await import("./bank-job-transport"));
  const mod = await import("./api-server");
  ({ prisma } = await import("../shared/prisma"));
  server = mod.startServer(0);
  // The guard of this file: the settings really are beside the temp database.
  const { bankSettingsPath } = await import("./bank-settings");
  expect(bankSettingsPath()).toBe(settingsFile);
});

afterAll(async () => {
  server?.close();
  await prisma?.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

let kv: MemoryKv;
let cloud: SqliteCloud;
let connector: FakeConnector;
let push: FakePush;
let job: ServedJob;
let key: string;
/** What the job was asked to open, in order: the address and token it was handed. */
let opened: { url: string; token: string }[];

beforeEach(async () => {
  kv = new MemoryKv();
  cloud = await SqliteCloud.withSchema();
  connector = new FakeConnector();
  push = new FakePush();
  opened = [];
  const deps: JobDeps = {
    kv,
    fetch: routedFetch(connector, push),
    pushUrls: { token: push.tokenUrl, send: push.sendUrl },
    now: () => Date.now(),
    openDatabase: (url, token) => {
      opened.push({ url, token });
      return cloud.open();
    },
    connectorUrl: connector.baseUrl,
  };
  job = await serveJob(deps);
  // "Show my key" on the job's own page.
  const page = await (await fetch(`${job.url}/claim`, { method: "POST" })).text();
  key = /<code>([^<]+)<\/code>/.exec(page)![1];
  job.seen.length = 0;
});

afterEach(async () => {
  await job.close();
});

/** Everything that was sent to the job, as one text. */
const everythingSent = () => JSON.stringify(job.seen);

describe("the transport, straight to the job", () => {
  it("proves the address is the job, then asks — and the key itself is never sent", async () => {
    const facts = await createBankJob(httpsTransport(job.url, key)).verify();
    expect(facts).toEqual({ jobVersion: "5", connectorKeys: false, database: false, schemaVersion: expect.any(Number), pushKey: false, settings: { askMinutes: 30, suggestOnly: true } });
    expect(job.seen.map((r) => `${r.method} ${r.path.split("?")[0]}`)).toEqual(["GET /whoami", "POST /app/verify"]);
    expect(everythingSent()).not.toContain(key);
  });

  it("a wrong key: the job is recognised, the key is not — and no door is knocked on", async () => {
    const error = await createBankJob(httpsTransport(job.url, "not-this-jobs-key")).verify().catch((e) => e);
    expect(error).toBeInstanceOf(BankJobError);
    expect(error.code).toBe("WRONG_KEY");
    expect(job.seen.map((r) => r.method)).toEqual(["GET"]);
    expect(everythingSent()).not.toContain("not-this-jobs-key");
  });

  it("an address that is not the job gets nothing: not the key, not the connector's keys, not a single door", async () => {
    const seen: string[] = [];
    const stranger = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        seen.push(`${req.method} ${req.url} ${JSON.stringify(req.headers)} ${body}`);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ hello: "world", proof: "0".repeat(64) }));
      });
    });
    await new Promise<void>((resolve) => stranger.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${(stranger.address() as AddressInfo).port}`;
    try {
      const error = await createBankJob(httpsTransport(address, key)).setConnectorKeys(connector.keys).catch((e) => e);
      expect(error.code).toBe("NOT_THE_JOB");
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatch(/^GET \/whoami\?nonce=[0-9a-f]{32} /);
      expect(seen.join()).not.toContain(key);
      expect(seen.join()).not.toContain(connector.keys.secret);
    } finally {
      await new Promise((resolve) => stranger.close(resolve));
    }
  });

  it("a job nobody has asked for its key yet says so", async () => {
    kv.entries.delete("job-key");
    expect((await createBankJob(httpsTransport(job.url, key)).verify().catch((e) => e)).code).toBe("NOT_CLAIMED");
  });

  it("nothing answering is 'unreachable'", async () => {
    expect((await createBankJob(httpsTransport("http://127.0.0.1:1", key)).verify().catch((e) => e)).code).toBe("UNREACHABLE");
  });

  it("the job's own refusals come through with their code and the connector's", async () => {
    const error = await createBankJob(httpsTransport(job.url, key)).setConnectorKeys({ clientId: "bad", secret: "worse" }).catch((e) => e);
    expect(error).toMatchObject({ code: "CONNECTOR_REFUSED", detail: "INVALID_API_KEYS" });
    expect((await createBankJob(httpsTransport(job.url, key)).startConnection(20261219).catch((e) => e)).code).toBe("NO_CONNECTOR_KEYS");
  });
});

// ── The whole way: the app's routes → the transport → the job ───────────────

describe("the app's routes against the real job", () => {
  const HOST = "127.0.0.1:5858";
  const api = () => {
    const agent = request(server);
    return { get: (url: string) => agent.get(url).set("Host", HOST), post: (url: string) => agent.post(url).set("Host", HOST) };
  };
  /** Turn "sync" on for this PC: the settings file the app reads the cloud database's address and token from. */
  const syncOn = (token = DATABASE_TOKEN) => fs.writeFileSync(syncFile, JSON.stringify({ url: DATABASE_URL, token: { kind: "plain", data: token }, savedAt: new Date().toISOString() }));

  beforeEach(() => {
    fs.rmSync(settingsFile, { force: true });
    fs.rmSync(syncFile, { force: true });
  });

  it("set-up hands the job the cloud database this PC syncs with — and keeps only a fingerprint of it", async () => {
    syncOn();
    const res = await api().post("/api/bank/setup").send({ url: job.url, key }).expect(200);
    expect(res.body).toMatchObject({ configured: true, jobUrl: job.url, syncConfigured: true, databaseHandedOver: true, ready: false, standIn: false });
    // The job got exactly the address and token of sync.json…
    expect(opened.at(-1)).toEqual({ url: DATABASE_URL, token: DATABASE_TOKEN });
    expect(kv.json("database")).toMatchObject({ url: DATABASE_URL, token: DATABASE_TOKEN });
    // …and the bank settings file holds neither the token nor the job's key in the clear… (the key is "plain" only outside Electron)
    const saved = fs.readFileSync(settingsFile, "utf8");
    expect(saved).not.toContain(DATABASE_TOKEN);
    expect(JSON.parse(saved).databaseFingerprint).toMatch(/^[0-9a-f]{64}$/);
    // No answer of the API carries a key or a token.
    for (const body of [res.body, (await api().get("/api/bank")).body, (await api().get("/api/bank/job")).body]) {
      expect(JSON.stringify(body)).not.toContain(key);
      expect(JSON.stringify(body)).not.toContain(DATABASE_TOKEN);
    }

    await api().post("/api/bank/connector-keys").send(connector.keys).expect(200);
    expect((await api().get("/api/bank")).body).toMatchObject({ ready: true });
    expect(everythingSent()).not.toContain(key);
  });

  it("without sync there is no cloud database: set-up works, adding a bank says what is missing", async () => {
    await api().post("/api/bank/setup").send({ url: job.url, key }).expect(200);
    await api().post("/api/bank/connector-keys").send(connector.keys).expect(200);
    expect((await api().get("/api/bank")).body).toMatchObject({ configured: true, syncConfigured: false, databaseHandedOver: false, ready: false });
    const refused = await api().post("/api/bank/connections/start").send({}).expect(409);
    expect(refused.body.code).toBe("NO_DATABASE");
    expect(refused.body.error).toContain("Phone & sync");
    expect((await api().post("/api/bank/database").send({}).expect(409)).body.code).toBe("NO_DATABASE");
    // Sync is turned on later: the hand-over is one click, and then it is ready.
    syncOn();
    expect((await api().post("/api/bank/database").send({}).expect(200)).body).toMatchObject({ databaseHandedOver: true, ready: true });
  });

  it("a changed token is handed over again before the next thing the job has to write", async () => {
    syncOn();
    await api().post("/api/bank/setup").send({ url: job.url, key }).expect(200);
    await api().post("/api/bank/connector-keys").send(connector.keys).expect(200);
    syncOn("a-newer-made-up-token");
    expect((await api().get("/api/bank")).body).toMatchObject({ databaseHandedOver: false, ready: false });
    await api().post("/api/bank/connections/start").send({}).expect(200);
    expect(kv.json("database").token).toBe("a-newer-made-up-token");
    expect((await api().get("/api/bank")).body).toMatchObject({ databaseHandedOver: true, ready: true });
  });

  it("Add a bank, the login, the job's settings and Remove — every step through the real doors", async () => {
    syncOn();
    await api().post("/api/bank/setup").send({ url: job.url, key }).expect(200);
    await api().post("/api/bank/connector-keys").send(connector.keys).expect(200);

    // The login page's address is the connector's (https), and the job told the connector where to report.
    const started = await api().post("/api/bank/connections/start").send({}).expect(200);
    expect(started.body.url).toMatch(/^https:\/\/hosted\.example\.com\//);
    const token = String(started.body.url).split("/").pop()!;
    expect(connector.links.get(token)?.webhook).toBe(`${job.url}/hook`);
    // The job was told this PC's calendar day.
    const now = new Date();
    const today = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();

    // Still on the bank's page: the Bank page's "look now" finds one login open.
    expect((await api().post("/api/bank/connections/check").send({}).expect(200)).body).toEqual({ open: 1 });
    const { item } = connector.finishLogin(token);
    expect((await api().post("/api/bank/connections/check").send({}).expect(200)).body).toEqual({ open: 0 });
    const [bank] = cloud.rows("BankSync");
    expect(bank).toMatchObject({ connectionId: item!.itemId, bankName: "Example Bank", importFromDay: today });

    expect((await api().post("/api/bank/job/settings").send({ askMinutes: 10, suggestOnly: false }).expect(200)).body).toEqual({ settings: { askMinutes: 10, suggestOnly: false } });
    expect((await api().get("/api/bank/job").expect(200)).body).toMatchObject({ connectorKeys: true, database: true, settings: { askMinutes: 10, suggestOnly: false } });

    await api().post("/api/bank/connections/remove").send({ connectionId: item!.itemId }).expect(200);
    expect(item!.removed).toBe(true);
    expect(cloud.rows("BankSync")[0].removedAt).not.toBeNull();
    expect((await api().post("/api/bank/connections/remove").send({ connectionId: item!.itemId }).expect(404)).body.code).toBe("UNKNOWN_CONNECTION");
    expect(everythingSent()).not.toContain(key);
  });

  it("phone notifications: the key file goes to the job, and 'Send a test' reaches the phone the database names", async () => {
    syncOn();
    await api().post("/api/bank/setup").send({ url: job.url, key }).expect(200);
    await api().post("/api/bank/connector-keys").send(connector.keys).expect(200);
    expect((await api().get("/api/bank/job").expect(200)).body.pushKey).toBe(false);

    // The file the user picks: a (made-up) push project's key file, as text.
    const file = await push.keyFile();
    const saved = await api().post("/api/bank/push-key").send({ keyFile: JSON.stringify(file) }).expect(200);
    expect(saved.body.pushKeySavedAt).toEqual(expect.any(String));
    // The job signed in to the push service with it before keeping it.
    expect(push.tokens).toBe(1);
    expect(kv.json("push")).toMatchObject({ projectId: file.project_id, clientEmail: file.client_email });
    expect((await api().get("/api/bank/job").expect(200)).body.pushKey).toBe(true);
    // On this PC: the date, and nothing of the key — not in an answer, not in the settings file.
    const secret = file.private_key.split("\n")[1];
    for (const text of [JSON.stringify(saved.body), fs.readFileSync(settingsFile, "utf8")]) expect(text).not.toContain(secret);

    // No phone has notifications on yet.
    expect((await api().post("/api/bank/push-test").send({}).expect(409)).body.code).toBe("NO_PHONE");
    // The phone app's switch writes its address into the cloud database; the job reads it there.
    cloud.run('INSERT INTO "PushDevice" ("id", "address", "platform", "name", "settings", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)', ["dev-1", "made-up-push-address-0001", "android", "Made-up phone", null, Date.now()]);
    expect((await api().post("/api/bank/push-test").send({}).expect(200)).body).toEqual({ devices: 1, sent: 1, gone: 0, failed: null });
    expect(push.sent).toMatchObject([{ address: "made-up-push-address-0001", title: "Finances OS" }]);
    expect(everythingSent()).not.toContain(key);
  });
});
