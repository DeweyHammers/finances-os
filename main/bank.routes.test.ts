// @vitest-environment node
/**
 * The bank import's set-up routes (/api/bank…, main/bank.ts) against a REAL
 * SQLite database in a temp folder and the MADE-UP stand-in job
 * (main/bank-job-standin.ts) — step 3 part 2 of plans/bank-import.md.
 *
 * What is pinned here:
 *   - the job's address and key are saved only after the job answered as the
 *     job and accepted the key; a typo leaves nothing behind;
 *   - no key ever comes back out of the API, and none is written into the
 *     database; the connector's keys are kept nowhere on this PC;
 *   - Add / Log in again / Remove go through the job, which writes the
 *     connection into the database — where the Bank page reads it;
 *   - removing a bank leaves what was imported;
 *   - the three wait while a sandbox is open;
 *   - without the stand-in the real transport is used (its own tests:
 *     main/bank-job-transport.test.ts).
 *
 * ALL DATA IS MADE UP: the job's address, the keys, the banks, the accounts.
 * Same safety as api-server.routes.test.ts: FINANCES_OS_TEST_DB_URL points at
 * an empty database in a temp dir before anything is imported, and the
 * settings file (bank-job.json) is written beside it.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import fs from "fs";
import os from "os";
import path from "path";
import type { Server } from "http";
import type { BankJobDoor } from "./bank-job";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-bank-test-"));
const tmpDb = path.join(tmpDir, "test.db");
const settingsFile = path.join(tmpDir, "bank-job.json");

/** A made-up job. The address is an example on purpose; the keys are just words. */
const JOB_URL = "https://bank-job.example.com";
const JOB_KEY = "made-up-job-key-for-tests";
const CLIENT_ID = "made-up-client-id";
const CLIENT_SECRET = "made-up-connector-secret";

let server: Server;
let prisma: any;
let bankJob: typeof import("./bank-job");
let standIn: typeof import("./bank-job-standin");

const HOST = "127.0.0.1:5858";
const api = () => {
  const agent = request(server);
  return {
    get: (url: string) => agent.get(url).set("Host", HOST),
    post: (url: string) => agent.post(url).set("Host", HOST),
    patch: (url: string) => agent.patch(url).set("Host", HOST),
  };
};

/** Both set-up steps, as Settings → Bank does them. */
async function setUp() {
  await api().post("/api/bank/setup").send({ url: JOB_URL, key: JOB_KEY }).expect(200);
  await api().post("/api/bank/connector-keys").send({ clientId: CLIENT_ID, secret: CLIENT_SECRET }).expect(200);
}

/** The connections the Bank page would list. */
const connections = async () => (await api().get("/api/BankSync?_sort=createdAt&_order=asc").expect(200)).body as any[];

beforeAll(async () => {
  const { createEmptyDatabase } = await import("../scripts/empty-db.mjs");
  createEmptyDatabase(tmpDb);
  process.env.FINANCES_OS_TEST_DB_URL = `file:${tmpDb.replace(/\\/g, "/")}`;
  process.env.FINANCES_OS_BANK_STANDIN = "1";

  const mod = await import("./api-server");
  ({ prisma } = await import("../shared/prisma"));
  bankJob = await import("./bank-job");
  standIn = await import("./bank-job-standin");
  server = mod.startServer(0);
});

afterAll(async () => {
  server?.close();
  await prisma?.$disconnect();
  delete process.env.FINANCES_OS_BANK_STANDIN;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(async () => {
  // Empty tables, no saved set-up, a stand-in that remembers nothing and
  // "logs in" at once (no timers in tests).
  const tables: { name: string }[] = await prisma.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma%'",
  );
  await prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
  for (const t of tables) if (t.name !== "SchemaVersion") await prisma.$executeRawUnsafe(`DELETE FROM "${t.name}"`);
  await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON");
  fs.rmSync(settingsFile, { force: true });
  process.env.FINANCES_OS_BANK_STANDIN = "1";
  bankJob.__setBankJobTransportForTests(null);
  standIn.__resetStandInForTests();
  standIn.__setStandInLoginDelayForTests(0);
});

describe("before set-up", () => {
  it("says nothing is set up, and carries no key", async () => {
    const res = await api().get("/api/bank").expect(200);
    expect(res.body).toEqual({ configured: false, jobUrl: null, connectorKeysSavedAt: null, syncConfigured: false, databaseHandedOver: false, ready: false, pushKeySavedAt: null, standIn: true });
  });

  it("refuses everything that needs the job, and says where to go", async () => {
    const keys = await api().post("/api/bank/connector-keys").send({ clientId: CLIENT_ID, secret: CLIENT_SECRET }).expect(409);
    expect(keys.body).toMatchObject({ code: "NOT_SET_UP" });
    expect(keys.body.error).toContain("Settings");
    expect((await api().post("/api/bank/connections/start").send({}).expect(409)).body).toMatchObject({ code: "NOT_SET_UP" });
    expect(await connections()).toEqual([]);
  });
});

describe("Settings → Bank: the job's address and key", () => {
  it("saves them once the job answered as the job and accepted the key", async () => {
    const res = await api().post("/api/bank/setup").send({ url: `  ${JOB_URL}/some/path?x=1  `, key: ` ${JOB_KEY} ` }).expect(200);
    // The address is stored bare; the connector's keys are a second step.
    expect(res.body).toEqual({ configured: true, jobUrl: JOB_URL, connectorKeysSavedAt: null, syncConfigured: false, databaseHandedOver: false, ready: false, pushKeySavedAt: null, standIn: true });
    expect((await api().get("/api/bank").expect(200)).body).toEqual(res.body);
  });

  it("never sends the key back, and never writes it into the database", async () => {
    const setup = await api().post("/api/bank/setup").send({ url: JOB_URL, key: JOB_KEY }).expect(200);
    const status = await api().get("/api/bank").expect(200);
    expect(JSON.stringify(setup.body)).not.toContain(JOB_KEY);
    expect(JSON.stringify(status.body)).not.toContain(JOB_KEY);
    // It lives in the settings file beside the database (plain text here only
    // because there is no Electron safeStorage in a test — see bank-settings.ts).
    const stored = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    expect(stored).toMatchObject({ url: JOB_URL, key: { kind: "plain", data: JOB_KEY }, connectorKeysSavedAt: null });

    // Every row of every table: no key anywhere.
    await setUp();
    await api().post("/api/bank/connections/start").send({}).expect(200);
    const tables: { name: string }[] = await prisma.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
    for (const t of tables) {
      const rows = JSON.stringify(await prisma.$queryRawUnsafe(`SELECT * FROM "${t.name}"`));
      for (const secret of [JOB_KEY, CLIENT_ID, CLIENT_SECRET]) expect(rows).not.toContain(secret);
    }
  });

  it.each([
    [{ key: JOB_KEY }, "URL_MISSING"],
    [{ url: "http://bank-job.example.com", key: JOB_KEY }, "URL_INVALID"], // not https
    [{ url: "https://someone:secret@bank-job.example.com", key: JOB_KEY }, "URL_INVALID"], // a password in the address
    [{ url: "not an address", key: JOB_KEY }, "URL_INVALID"],
    [{ url: JOB_URL, key: "   " }, "KEY_MISSING"],
  ])("refuses %j (%s) and saves nothing", async (body, code) => {
    const res = await api().post("/api/bank/setup").send(body).expect(400);
    expect(res.body).toMatchObject({ code });
    expect(fs.existsSync(settingsFile)).toBe(false);
  });

  it("accepts plain http only for this PC itself (a job tried locally)", async () => {
    const res = await api().post("/api/bank/setup").send({ url: "http://127.0.0.1:8787/", key: JOB_KEY }).expect(200);
    expect(res.body.jobUrl).toBe("http://127.0.0.1:8787");
  });

  it("an address that is not the job gets nothing, and nothing is saved", async () => {
    const res = await api().post("/api/bank/setup").send({ url: "https://not-a-job.example.com", key: JOB_KEY }).expect(400);
    expect(res.body).toMatchObject({ code: "NOT_THE_JOB" });
    expect(res.body.error).toContain("nothing was sent");
    expect(fs.existsSync(settingsFile)).toBe(false);
    expect((await api().get("/api/bank")).body.configured).toBe(false);
  });

  it("a wrong key is refused, and nothing is saved", async () => {
    const res = await api().post("/api/bank/setup").send({ url: JOB_URL, key: "wrong-key" }).expect(400);
    expect(res.body).toMatchObject({ code: "WRONG_KEY" });
    expect(fs.existsSync(settingsFile)).toBe(false);
  });

  it("a job that already holds connector keys does not need them typed again", async () => {
    await setUp();
    await api().post("/api/bank/forget").send({}).expect(200);
    // Set up again (a reinstall, another PC): the job still has the keys.
    const res = await api().post("/api/bank/setup").send({ url: JOB_URL, key: JOB_KEY }).expect(200);
    expect(res.body.ready).toBe(true);
    expect(res.body.connectorKeysSavedAt).toEqual(expect.any(String));
  });

  it("forget removes the address and key from this PC — and leaves the banks alone", async () => {
    await setUp();
    await api().post("/api/bank/connections/start").send({}).expect(200);
    const res = await api().post("/api/bank/forget").send({}).expect(200);
    expect(res.body).toMatchObject({ configured: false, jobUrl: null, ready: false });
    expect(fs.existsSync(settingsFile)).toBe(false);
    expect(await connections()).toHaveLength(1);
  });
});

describe("Settings → Bank: the connector's keys", () => {
  beforeEach(async () => {
    await api().post("/api/bank/setup").send({ url: JOB_URL, key: JOB_KEY }).expect(200);
  });

  it("are handed to the job and kept nowhere on this PC", async () => {
    const sent: { door: BankJobDoor; body: Record<string, unknown> }[] = [];
    bankJob.__setBankJobTransportForTests(() => async (door, body) => {
      sent.push({ door, body });
      return { ok: true };
    });
    const res = await api().post("/api/bank/connector-keys").send({ clientId: ` ${CLIENT_ID} `, secret: CLIENT_SECRET }).expect(200);
    expect(sent).toEqual([{ door: "connector-keys", body: { clientId: CLIENT_ID, secret: CLIENT_SECRET } }]);
    expect(res.body).toMatchObject({ configured: true, ready: true, connectorKeysSavedAt: expect.any(String) });
    // Only the date is remembered.
    const file = fs.readFileSync(settingsFile, "utf8");
    expect(file).not.toContain(CLIENT_ID);
    expect(file).not.toContain(CLIENT_SECRET);
    expect(JSON.stringify(res.body)).not.toContain(CLIENT_SECRET);
  });

  it("need both of them", async () => {
    expect((await api().post("/api/bank/connector-keys").send({ clientId: CLIENT_ID }).expect(400)).body).toMatchObject({ code: "KEYS_MISSING" });
    expect((await api().get("/api/bank")).body.ready).toBe(false);
  });

  it("keys the connector refuses are not marked as saved; its code is passed on", async () => {
    const res = await api().post("/api/bank/connector-keys").send({ clientId: "bad-client-id", secret: CLIENT_SECRET }).expect(409);
    expect(res.body).toMatchObject({ code: "CONNECTOR_REFUSED", details: "INVALID_API_KEYS" });
    expect((await api().get("/api/bank")).body.ready).toBe(false);
  });

  it("\"Add a bank\" is refused until they are in", async () => {
    expect((await api().post("/api/bank/connections/start").send({}).expect(409)).body).toMatchObject({ code: "NO_CONNECTOR_KEYS" });
    expect(await connections()).toEqual([]);
  });
});

describe("the Bank page: add, log in again, remove", () => {
  beforeEach(setUp);

  it("Add a bank: the JOB writes the connection and its accounts into the database", async () => {
    const res = await api().post("/api/bank/connections/start").send({}).expect(200);
    // The answer is where to log in (nothing, for the stand-in) — never a bank.
    expect(res.body).toEqual({ url: null });

    const [bank] = await connections();
    expect(bank).toMatchObject({ bankName: "Example Bank", needsReconnect: false, removedAt: null, lastError: null, cursor: null });
    expect(bank.connectionId).toMatch(/^standin-/);
    expect(String(bank.importFromDay)).toMatch(/^\d{8}$/);
    expect(JSON.parse(bank.accounts)).toEqual([
      { id: `${bank.connectionId}-a1`, name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false },
      { id: `${bank.connectionId}-a2`, name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false },
    ]);
    // No key or token in the row.
    expect(Object.keys(bank).some((k) => /token|secret|key/i.test(k))).toBe(false);
  });

  it("a second bank is a second connection", async () => {
    await api().post("/api/bank/connections/start").send({}).expect(200);
    await api().post("/api/bank/connections/start").send({}).expect(200);
    const banks = await connections();
    expect(banks.map((b) => b.bankName)).toEqual(["Example Bank", "Sample Credit Union"]);
    expect(new Set(banks.map((b) => b.connectionId)).size).toBe(2);
    expect(JSON.parse(banks[1].accounts)).toHaveLength(3);
  });

  it("opens only an https page: anything else in the job's answer is dropped", async () => {
    bankJob.__setBankJobTransportForTests(() => async () => ({ url: "https://login.example.com/start?attempt=1" }));
    expect((await api().post("/api/bank/connections/start").send({}).expect(200)).body).toEqual({ url: "https://login.example.com/start?attempt=1" });
    for (const url of ["javascript:alert(1)", "file:///C:/x", "http://login.example.com", 42, null]) {
      bankJob.__setBankJobTransportForTests(() => async () => ({ url }));
      expect((await api().post("/api/bank/connections/start").send({}).expect(200)).body).toEqual({ url: null });
    }
  });

  it("Log in again clears the flag on the SAME connection", async () => {
    await api().post("/api/bank/connections/start").send({}).expect(200);
    const [bank] = await connections();
    // What the job writes when the bank wants a new login.
    await api().patch(`/api/BankSync/${bank.id}`).send({ needsReconnect: true, lastError: "ITEM_LOGIN_REQUIRED" }).expect(200);

    expect((await api().post("/api/bank/connections/reconnect").send({ connectionId: bank.connectionId }).expect(200)).body).toEqual({ url: null });
    const after = await connections();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: bank.id, connectionId: bank.connectionId, needsReconnect: false, lastError: null });
  });

  it("Remove marks the connection and leaves everything that was imported", async () => {
    await api().post("/api/bank/connections/start").send({}).expect(200);
    const [bank] = await connections();
    const bankAccountId = JSON.parse(bank.accounts)[0].id;
    const account = (await api().post("/api/Account").send({ name: "Everyday", bankAccountId }).expect(200)).body;
    const imported = (
      await api()
        .post("/api/AccountTransaction")
        .send({ accountId: account.id, date: "2026-12-14T18:00:00.000Z", inflowCents: 0, outflowCents: 2340, memo: "CORNER MARKET #2409", cleared: true, bankTransactionId: "t-1", bankMerchant: "Corner Market", importedAt: "2026-12-14T18:00:00.000Z" })
        .expect(200)
    ).body;
    const rule = (await api().post("/api/BankRule").send({ merchantKey: "corner market", direction: "OUT", kind: "ASK", merchantName: "Corner Market" }).expect(200)).body;

    expect((await api().post("/api/bank/connections/remove").send({ connectionId: bank.connectionId }).expect(200)).body).toEqual({ removed: true });

    const [after] = await connections();
    expect(after.removedAt).toEqual(expect.any(String));
    // The ledger row and the rule are still there.
    expect((await api().get(`/api/AccountTransaction/${imported.id}`).expect(200)).body).toMatchObject({ outflowCents: 2340, bankTransactionId: "t-1" });
    expect((await api().get(`/api/BankRule/${rule.id}`).expect(200)).body).toMatchObject({ merchantKey: "corner market" });
    // A removed connection is gone for the job: a second remove says so.
    expect((await api().post("/api/bank/connections/remove").send({ connectionId: bank.connectionId }).expect(404)).body).toMatchObject({ code: "UNKNOWN_CONNECTION" });
  });

  it("a connection the job does not know is a 404, not a crash", async () => {
    expect((await api().post("/api/bank/connections/reconnect").send({ connectionId: "nope" }).expect(404)).body).toMatchObject({ code: "UNKNOWN_CONNECTION" });
    expect((await api().post("/api/bank/connections/remove").send({}).expect(400)).body).toMatchObject({ code: "CONNECTION_MISSING" });
  });

  it("all three wait while a sandbox is open: the job writes to the real database, the app shows a copy", async () => {
    await api().post("/api/bank/connections/start").send({}).expect(200);
    const [bank] = await connections();
    await api().post("/api/sandbox/enter").send({}).expect(200);
    try {
      for (const [url, body] of [
        ["/api/bank/connections/start", {}],
        ["/api/bank/connections/reconnect", { connectionId: bank.connectionId }],
        ["/api/bank/connections/remove", { connectionId: bank.connectionId }],
      ] as const) {
        expect((await api().post(url).send(body).expect(409)).body).toMatchObject({ code: "SANDBOX_ACTIVE" });
      }
    } finally {
      await api().post("/api/sandbox/discard").send({}).expect(200);
    }
    expect((await connections())[0].removedAt).toBeNull();
  });

  it("what the job answers is worded for the user, with its code", async () => {
    bankJob.__setBankJobTransportForTests(() => async () => {
      throw new bankJob.BankJobError("UNREACHABLE", "fetch failed");
    });
    const offline = await api().post("/api/bank/connections/start").send({}).expect(502);
    expect(offline.body).toMatchObject({ code: "UNREACHABLE" });
    expect(offline.body.error).toContain("could not be reached");

    bankJob.__setBankJobTransportForTests(() => async () => {
      throw new bankJob.BankJobError("CONNECTOR_REFUSED", "limit", "ITEM_LIMIT_REACHED");
    });
    const refused = await api().post("/api/bank/connections/start").send({}).expect(409);
    expect(refused.body).toMatchObject({ code: "CONNECTOR_REFUSED", details: "ITEM_LIMIT_REACHED" });
    expect(refused.body.error).toContain("ITEM_LIMIT_REACHED");
  });
});

describe("without the stand-in the real transport is used", () => {
  it("an address where nothing answers is said to be unreachable, and nothing is saved", async () => {
    process.env.FINANCES_OS_BANK_STANDIN = "0";
    // Port 1 on this machine: nothing listens there.
    const res = await api().post("/api/bank/setup").send({ url: "http://127.0.0.1:1", key: JOB_KEY }).expect(502);
    expect(res.body).toMatchObject({ code: "UNREACHABLE" });
    expect(fs.existsSync(settingsFile)).toBe(false);
    expect((await api().get("/api/bank").expect(200)).body).toMatchObject({ configured: false, standIn: false });
  });
});

describe("how the job imports (Settings → Bank)", () => {
  it("reads the job's settings and changes them one at a time", async () => {
    await setUp();
    expect((await api().get("/api/bank/job").expect(200)).body).toMatchObject({ jobVersion: "stand-in", connectorKeys: true, settings: { askMinutes: 30, suggestOnly: true } });
    expect((await api().post("/api/bank/job/settings").send({ suggestOnly: false }).expect(200)).body).toEqual({ settings: { askMinutes: 30, suggestOnly: false } });
    expect((await api().post("/api/bank/job/settings").send({ askMinutes: 10 }).expect(200)).body).toEqual({ settings: { askMinutes: 10, suggestOnly: false } });
    expect((await api().post("/api/bank/job/settings").send({ askMinutes: "soon" }).expect(400)).body).toMatchObject({ code: "SETTINGS_INVALID" });
    expect((await api().post("/api/bank/job/settings").send({ suggestOnly: "no" }).expect(400)).body).toMatchObject({ code: "SETTINGS_INVALID" });
  });

  it("needs the set-up, and the page's 'look now' is quietly nothing without it", async () => {
    expect((await api().get("/api/bank/job").expect(409)).body).toMatchObject({ code: "NOT_SET_UP" });
    expect((await api().post("/api/bank/connections/check").send({}).expect(200)).body).toEqual({ open: 0 });
    await setUp();
    expect((await api().post("/api/bank/connections/check").send({}).expect(200)).body).toEqual({ open: 0 });
  });
});

describe("phone notifications (Settings → Bank)", () => {
  // What a push project's key file holds — every value made up. The key text
  // is built from pieces: the repo's secret scan refuses a line that looks
  // like a private key.
  const MADE_UP_PEM = `-----BEGIN ${"PRIVATE"} KEY-----\nbWFkZS11cA==\n-----END ${"PRIVATE"} KEY-----\n`;
  const keyFile = (over: Record<string, unknown> = {}) =>
    JSON.stringify({ type: "service_account", project_id: "made-up-push-project", client_email: "push@made-up-push-project.example.com", private_key: MADE_UP_PEM, ...over });

  it("the key file is handed to the job and kept nowhere on this PC", async () => {
    await setUp();
    expect((await api().get("/api/bank").expect(200)).body.pushKeySavedAt).toBeNull();
    const sent: { door: BankJobDoor; body: Record<string, unknown> }[] = [];
    bankJob.__setBankJobTransportForTests(() => async (door, body) => {
      sent.push({ door, body });
      return { ok: true };
    });
    const res = await api().post("/api/bank/push-key").send({ keyFile: keyFile() }).expect(200);
    // Three values of the file go to the job, and nothing else of it.
    expect(sent).toEqual([{ door: "push-key", body: { projectId: "made-up-push-project", clientEmail: "push@made-up-push-project.example.com", privateKey: MADE_UP_PEM.trim() } }]);
    expect(res.body).toMatchObject({ ready: true, pushKeySavedAt: expect.any(String) });
    // Only the date is remembered: not in the answer, not in the settings file.
    const file = fs.readFileSync(settingsFile, "utf8");
    for (const text of [JSON.stringify(res.body), file]) {
      expect(text).not.toContain("bWFkZS11cA");
      expect(text).not.toContain("made-up-push-project");
    }
  });

  it("a file that is not a key file is said to be one — the phone app's config file by name", async () => {
    await setUp();
    expect((await api().post("/api/bank/push-key").send({ keyFile: "not json" }).expect(400)).body).toMatchObject({ code: "PUSH_KEY_INVALID" });
    expect((await api().post("/api/bank/push-key").send({ keyFile: keyFile({ type: "authorized_user" }) }).expect(400)).body).toMatchObject({ code: "PUSH_KEY_INVALID" });
    const wrongFile = await api().post("/api/bank/push-key").send({ keyFile: JSON.stringify({ project_info: { project_id: "x" }, client: [] }) }).expect(400);
    expect(wrongFile.body.error).toContain("google-services.json");
    expect((await api().get("/api/bank")).body.pushKeySavedAt).toBeNull();
  });

  it("a key the push service refuses is not marked as saved; its code is passed on", async () => {
    await setUp();
    const res = await api().post("/api/bank/push-key").send({ keyFile: keyFile({ project_id: "bad-project" }) }).expect(409);
    expect(res.body).toMatchObject({ code: "PUSH_REFUSED", details: "INVALID_GRANT" });
    expect((await api().get("/api/bank")).body.pushKeySavedAt).toBeNull();
  });

  it("a cloud job from before notifications says it has to be deployed again", async () => {
    await setUp();
    bankJob.__setBankJobTransportForTests(() => async () => {
      throw new bankJob.BankJobError("FAILED", "No such door.");
    });
    const res = await api().post("/api/bank/push-key").send({ keyFile: keyFile() }).expect(409);
    expect(res.body).toMatchObject({ code: "JOB_TOO_OLD" });
    expect(res.body.error).toContain("bank-job:deploy");
  });

  it("'Send a test' needs the key and a phone that has notifications on", async () => {
    await setUp();
    expect((await api().post("/api/bank/push-test").send({}).expect(409)).body).toMatchObject({ code: "NO_PUSH_KEY" });
    await api().post("/api/bank/push-key").send({ keyFile: keyFile() }).expect(200);
    const none = await api().post("/api/bank/push-test").send({}).expect(409);
    expect(none.body).toMatchObject({ code: "NO_PHONE" });
    expect(none.body.error).toContain("phone app");
    // The phone app's switch writes this row; the job reads where to send from it.
    await api().post("/api/PushDevice").send({ address: "made-up-push-address-0001", platform: "android", name: "Made-up phone", settings: null }).expect(200);
    expect((await api().post("/api/bank/push-test").send({}).expect(200)).body).toEqual({ devices: 1, sent: 1, gone: 0, failed: null });
    expect((await api().get("/api/bank/job").expect(200)).body.pushKey).toBe(true);
  });
});

describe("the stand-in's made-up login takes a moment, like a real one", () => {
  it("the connection appears after the delay, not with the answer", async () => {
    await setUp();
    standIn.__setStandInLoginDelayForTests(40);
    await api().post("/api/bank/connections/start").send({}).expect(200);
    expect(await connections()).toEqual([]);
    await new Promise((r) => setTimeout(r, 120));
    expect(await connections()).toHaveLength(1);
  });
});
