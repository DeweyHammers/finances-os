// @vitest-environment node
/**
 * The bank import's cloud job (cloud/job/src/job.ts), run exactly as the
 * Worker runs it — the same `handleRequest` and `tick` — with everything
 * outside replaced (cloud/job/test/stand-ins.ts): a made-up connector that
 * signs its reports like the real one, an in-memory storage, and the user's
 * "cloud database" as a real SQLite database with the app's own schema.
 *
 * What must never regress, in order of how bad it would be:
 *   - a key is never sent, never stored in the database, never logged;
 *   - nothing is imported twice, whatever arrives twice or at the same time;
 *   - the job never touches a database of another schema version;
 *   - nothing is imported for a bank account the user has not decided about;
 *   - a purchase is announced to the phone once, by the run that wrote it,
 *     and a notification that fails never fails the import;
 *   - the log holds counts and codes only — never a word of a notification.
 *
 * ALL DATA IS MADE UP: "Example Bank", Corner Market, Acme Payroll.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { DataStore, SCHEMA_VERSION, resolveModel } from "../../../shared/data";
import { bankRuleValues, type ConnectorTransaction } from "../../../renderer/lib/bank-matching";
import { DEFAULT_PUSH_SETTINGS, PLAN_UNCHANGED, PUSH_CHANNELS, pushSettingsJson, type PushSettings } from "../../../renderer/lib/bank-notify";
import { requestSignature, whoamiProof } from "./auth";
import { writeImport } from "./database";
import { DEFAULT_SETTINGS, JOB_NAME, handleRequest, tick, type JobDeps } from "./job";
import { FakeConnector, FakePush, MemoryKv, SqliteCloud, routedFetch } from "../test/stand-ins";

const ORIGIN = "https://bank-job.example.com";
/** A Saturday evening in the US: the job's own (UTC) day is the same one here. */
const START = Date.parse("2026-12-19T18:25:00.000Z");
const TODAY = 20261219;

const model = (name: string) => resolveModel(name)!;

/** A transaction as the connector reports it. Positive amount = money OUT. */
function txn(id: string, account: string, amount: number, date: string, rest: Partial<ConnectorTransaction> = {}): ConnectorTransaction {
  return { transaction_id: id, account_id: account, amount, date, pending: false, merchant_name: "Corner Market", original_description: "CORNER MARKET #2409", ...rest };
}

async function harness() {
  const kv = new MemoryKv();
  const cloud = await SqliteCloud.withSchema();
  const connector = new FakeConnector();
  const push = new FakePush();
  const clock = { now: START };
  const deps: JobDeps = { kv, fetch: routedFetch(connector, push), now: () => clock.now, openDatabase: cloud.open, connectorUrl: connector.baseUrl, pushUrls: { token: push.tokenUrl, send: push.sendUrl } };
  /** The app's own data layer on the same database: how the desktop's rows get there. */
  const store = new DataStore({ exec: async (sql, params = []) => cloud.run(sql, params as any[]), close: async () => undefined });
  let key = "";

  const h = {
    kv,
    cloud,
    connector,
    push,
    clock,
    deps,
    store,
    get key() {
      return key;
    },
    get: (path: string) => handleRequest(deps, new Request(ORIGIN + path)),
    /** Press "Show my key" on the job's own page. */
    async claim(): Promise<string> {
      const response = await handleRequest(deps, new Request(`${ORIGIN}/claim`, { method: "POST" }));
      key = /<code>([^<]+)<\/code>/.exec(await response.text())?.[1] ?? "";
      return key;
    },
    /** A request the way the desktop sends one: signed, the key itself never in it. */
    async app(door: string, body: unknown = {}, options: { key?: string; time?: number; signature?: string } = {}) {
      const raw = JSON.stringify(body);
      const time = String(options.time ?? clock.now);
      const signature = options.signature ?? (await requestSignature(options.key ?? key, time, door, raw));
      const response = await handleRequest(deps, new Request(`${ORIGIN}/app/${door}`, { method: "POST", headers: { "x-fos-time": time, "x-fos-signature": signature }, body: raw }));
      return { status: response.status, body: (await response.json()) as any };
    },
    /** A report as the connector sends it. */
    async report(report: object, options: { at?: number; tamper?: boolean; unsigned?: boolean } = {}) {
      const signed = await connector.sign(report, { at: options.at ?? clock.now, tamper: options.tamper });
      const headers: Record<string, string> = options.unsigned ? { "Content-Type": "application/json" } : signed.headers;
      return handleRequest(deps, new Request(`${ORIGIN}/hook`, { method: "POST", headers, body: signed.body }));
    },
    /** Both set-up steps of Settings → Bank, and the database the app hands over. */
    async setUp() {
      await h.claim();
      expect((await h.app("connector-keys", connector.keys)).status).toBe(200);
      expect((await h.app("database", { url: "libsql://made-up.example.com", token: "made-up-database-token" })).status).toBe(200);
    },
    /** "Add a bank", the login on the hosted page, and the connector's report of it. */
    async addBank() {
      const started = await h.app("connections/start", { today: TODAY });
      expect(started.status).toBe(200);
      const token = String(started.body.url).split("/").pop()!;
      const { report, item } = connector.finishLogin(token);
      expect((await h.report(report)).status).toBe(200);
      return item!;
    },
    /** Settings → Bank → Phone notifications: the push project's key file, handed to the job. */
    async pushKey() {
      expect((await h.app("push-key", await push.keyFile())).status).toBe(200);
    },
    /** The phone's Notifications switch: its push address in the database, with what it wants to hear. */
    async phone(address: string, settings: Partial<PushSettings> = {}) {
      return store.create(model("PushDevice"), { address, platform: "android", name: "Made-up phone", settings: pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, ...settings }) });
    },
    bank: (connectionId: string) => cloud.rows("BankSync").find((row) => row.connectionId === connectionId),
    ledger: () => cloud.rows("AccountTransaction", '"date", "id"'),
    /** The Bank page's two choices: this bank account feeds that app account / is not imported. */
    async feeds(bankAccountId: string, name: string) {
      return store.create(model("Account"), { name, notes: null, sortOrder: 0, bankAccountId });
    },
    async skip(connectionId: string, bankAccountId: string) {
      const row = h.bank(connectionId);
      const accounts = JSON.parse(row.accounts).map((a: any) => (a.id === bankAccountId ? { ...a, skip: true } : a));
      await store.update(model("BankSync"), row.id, { accounts: JSON.stringify(accounts) });
    },
    /** A connected bank whose checking account feeds "Checking" and whose savings account is not imported. */
    async connected() {
      await h.setUp();
      const item = await h.addBank();
      const [checking, savings] = item.accounts;
      const account = await h.feeds(checking.id, "Checking");
      await h.skip(item.itemId, savings.id);
      return { item, checking: checking.id, savings: savings.id, accountId: String(account.id) };
    },
  };
  return h;
}
type Harness = Awaited<ReturnType<typeof harness>>;

/** A Plan item and a rule "Corner Market → Groceries", as the desktop would have saved them. */
async function groceriesRule(h: Harness) {
  const group = await h.store.create(model("BudgetCategoryGroup"), { name: "Everyday", sortOrder: 0 });
  const item = await h.store.create(model("BudgetCategoryItem"), { groupId: group.id, name: "Groceries", sortOrder: 0, sourceType: "CUSTOM" });
  const payee = await h.store.create(model("Payee"), { name: "Corner Market" });
  await h.store.create(model("BankRule"), bankRuleValues({ merchantName: "Corner Market", direction: "OUT", kind: "CATEGORY", payeeId: String(payee.id), categoryItemId: String(item.id) }));
  return { itemId: String(item.id), payeeId: String(payee.id) };
}

let h: Harness;
beforeEach(async () => {
  h = await harness();
});

// ── The job's own page and its key ──────────────────────────────────────────

describe("the job's key", () => {
  it("is made by the job and shown once, behind a button", async () => {
    // Merely opening the address shows no key and makes none.
    const first = await (await h.get("/")).text();
    expect(first).toContain("Show my key");
    expect(h.kv.entries.has("job-key")).toBe(false);

    const key = await h.claim();
    expect(key).toMatch(/^[\w-]{40,}$/);
    expect(h.kv.entries.get("job-key")?.value).toBe(key);

    // Never again: not by the button, not on the page.
    const again = await handleRequest(h.deps, new Request(`${ORIGIN}/claim`, { method: "POST" }));
    expect(again.status).toBe(409);
    expect(await again.text()).not.toContain(key);
    expect(await (await h.get("/")).text()).not.toContain(key);
  });

  it("whoami proves the job holds the key without the key being sent", async () => {
    const nonce = "0123456789abcdef0123456789abcdef";
    expect(await (await h.get(`/whoami?nonce=${nonce}`)).json()).toMatchObject({ job: JOB_NAME, proof: null });
    const key = await h.claim();
    const answer = (await (await h.get(`/whoami?nonce=${nonce}`)).json()) as any;
    expect(answer.proof).toBe(await whoamiProof(key, nonce));
    expect(JSON.stringify(answer)).not.toContain(key);
    expect((await h.get("/whoami?nonce=short")).status).toBe(400);
  });
});

describe("the app's doors", () => {
  it("open only to a request signed with the key, made now", async () => {
    expect((await h.app("verify", {}, { key: "anything" })).body.error.code).toBe("NOT_CLAIMED");
    await h.claim();
    expect((await h.app("verify")).status).toBe(200);
    expect(await h.app("verify", {}, { key: "another-key" })).toMatchObject({ status: 401, body: { error: { code: "WRONG_KEY" } } });
    expect(await h.app("verify", {}, { signature: "" })).toMatchObject({ status: 401, body: { error: { code: "WRONG_KEY" } } });
    // A recorded request sent again later.
    expect(await h.app("verify", {}, { time: START - 6 * 60_000 })).toMatchObject({ status: 401, body: { error: { code: "STALE" } } });
    expect((await h.app("no-such-door")).status).toBe(404);
    // A signature made for one door does not open another.
    const signature = await requestSignature(h.key, String(START), "verify", "{}");
    expect((await h.app("log", {}, { signature })).status).toBe(401);
  });

  it("verify says what the job holds", async () => {
    await h.claim();
    expect((await h.app("verify")).body).toMatchObject({ job: JOB_NAME, schemaVersion: SCHEMA_VERSION, connectorKeys: false, database: false, settings: DEFAULT_SETTINGS, connections: 0 });
    await h.app("connector-keys", h.connector.keys);
    await h.app("database", { url: "libsql://made-up.example.com", token: "made-up-database-token" });
    expect((await h.app("verify")).body).toMatchObject({ connectorKeys: true, database: true });
  });

  it("the connector's keys are kept only once the connector accepted them", async () => {
    await h.claim();
    expect(await h.app("connector-keys", { clientId: "bad", secret: "worse" })).toMatchObject({ status: 409, body: { error: { code: "CONNECTOR_REFUSED", detail: "INVALID_API_KEYS" } } });
    expect(h.kv.entries.has("connector")).toBe(false);
    expect((await h.app("connector-keys", { clientId: "", secret: "x" })).status).toBe(400);
    expect((await h.app("connector-keys", h.connector.keys)).status).toBe(200);
    expect(h.kv.json("connector")).toMatchObject(h.connector.keys);
  });

  it("the database is kept only once it answered, and the job says which version it found", async () => {
    await h.claim();
    h.cloud.down = true;
    expect(await h.app("database", { url: "libsql://made-up.example.com", token: "t" })).toMatchObject({ status: 502, body: { error: { code: "DATABASE_REFUSED" } } });
    expect(h.kv.entries.has("database")).toBe(false);
    h.cloud.down = false;
    expect((await h.app("database", { url: "not an address", token: "t" })).status).toBe(400);
    expect((await h.app("database", { url: "http://stranger.example.com", token: "t" })).status).toBe(400);
    expect((await h.app("database", { url: "libsql://made-up.example.com", token: "t" })).body).toMatchObject({ ok: true, databaseVersion: SCHEMA_VERSION, schemaVersion: SCHEMA_VERSION });
  });

  it("settings: careful by default, changed one at a time, nonsense ignored", async () => {
    await h.claim();
    expect((await h.app("settings", {})).body.settings).toEqual({ askMinutes: 30, suggestOnly: true });
    expect((await h.app("settings", { askMinutes: 10 })).body.settings).toEqual({ askMinutes: 10, suggestOnly: true });
    expect((await h.app("settings", { suggestOnly: false })).body.settings).toEqual({ askMinutes: 10, suggestOnly: false });
    expect((await h.app("settings", { askMinutes: 7, suggestOnly: "yes" })).body.settings).toEqual({ askMinutes: 10, suggestOnly: false });
  });
});

// ── Adding a bank ───────────────────────────────────────────────────────────

describe("adding a bank", () => {
  it("needs the connector's keys and the database first", async () => {
    await h.claim();
    expect((await h.app("connections/start", { today: TODAY })).body.error.code).toBe("NO_CONNECTOR_KEYS");
    await h.app("connector-keys", h.connector.keys);
    expect((await h.app("connections/start", { today: TODAY })).body.error.code).toBe("NO_DATABASE");
  });

  it("hands back a login page; the bank arrives in the database when the connector reports the login", async () => {
    await h.setUp();
    const started = await h.app("connections/start", { today: TODAY });
    expect(started.body.url).toMatch(/^https:\/\//);
    // The connector was told to report to this job's own door.
    const token = String(started.body.url).split("/").pop()!;
    expect(h.connector.links.get(token)?.webhook).toBe(`${ORIGIN}/hook`);
    expect(h.cloud.rows("BankSync")).toHaveLength(0);

    const { report, item } = h.connector.finishLogin(token);
    expect((await h.report(report)).status).toBe(200);

    const [row] = h.cloud.rows("BankSync");
    expect(row).toMatchObject({ connectionId: item!.itemId, bankName: "Example Bank", importFromDay: TODAY, cursor: null, needsReconnect: 0, removedAt: null });
    expect(JSON.parse(row.accounts)).toEqual([
      { id: item!.accounts[0].id, name: "Everyday Checking", mask: "4821", subtype: "checking", skip: false },
      { id: item!.accounts[1].id, name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: false },
    ]);
    // The read-only bank token stays in the job's storage: it is nowhere in the database.
    expect(h.kv.json("connections")[item!.itemId].accessToken).toBe(item!.accessToken);
    expect(JSON.stringify(h.cloud.rows("BankSync"))).not.toContain(item!.accessToken);
    // The login page is forgotten.
    expect((await h.kv.list({ prefix: "link:" })).keys).toHaveLength(0);
  });

  it("the import's first day is the APP's calendar day, unless that is not a day near the job's own", async () => {
    await h.setUp();
    // 9 pm on the US west coast: the job's clock (UTC) already says the 20th.
    h.clock.now = Date.parse("2026-12-20T05:00:00.000Z");
    const item = await h.addBank();
    expect(h.bank(item.itemId).importFromDay).toBe(TODAY);
    const started = await h.app("connections/start", { today: 19990101 });
    const { report, item: second } = h.connector.finishLogin(String(started.body.url).split("/").pop()!);
    await h.report(report);
    expect(h.bank(second!.itemId).importFromDay).toBe(20261220);
  });

  it("a report that is not the connector's does nothing", async () => {
    await h.setUp();
    const started = await h.app("connections/start", { today: TODAY });
    const { report } = h.connector.finishLogin(String(started.body.url).split("/").pop()!);
    expect((await h.report(report, { unsigned: true })).status).toBe(401);
    expect((await h.report(report, { tamper: true })).status).toBe(401);
    expect((await h.report(report, { at: START - 6 * 60_000 })).status).toBe(401);
    expect(h.cloud.rows("BankSync")).toHaveLength(0);
    // The genuine one still works afterwards.
    expect((await h.report(report)).status).toBe(200);
    expect(h.cloud.rows("BankSync")).toHaveLength(1);
  });

  it("when the report never arrives, the app's check finishes the login — and both together make one bank", async () => {
    await h.setUp();
    const started = await h.app("connections/start", { today: TODAY });
    const token = String(started.body.url).split("/").pop()!;
    expect((await h.app("connections/check")).body).toMatchObject({ open: 1 });
    const { report } = h.connector.finishLogin(token);
    expect((await h.app("connections/check")).body).toMatchObject({ open: 0 });
    expect(h.cloud.rows("BankSync")).toHaveLength(1);
    // The late report finds nothing left to do.
    await h.report(report);
    expect(h.cloud.rows("BankSync")).toHaveLength(1);
    expect(Object.keys(h.kv.json("connections"))).toHaveLength(1);
  });
});

describe("a connector that fails while a login finishes", () => {
  const start = async () => {
    await h.setUp();
    const started = await h.app("connections/start", { today: TODAY });
    return h.connector.finishLogin(String(started.body.url).split("/").pop()!);
  };

  it("trading the login fails: the bank is not lost, the next run finishes it", async () => {
    const { report, item } = await start();
    h.connector.failNext.set("/item/public_token/exchange", 1);
    expect((await h.report(report)).status).toBe(200);
    expect(h.cloud.rows("BankSync")).toHaveLength(0);
    expect((await h.kv.list({ prefix: "link:" })).keys).toHaveLength(1);

    await tick(h.deps);
    expect(h.bank(item!.itemId)).toMatchObject({ bankName: "Example Bank" });
    expect((await h.kv.list({ prefix: "link:" })).keys).toHaveLength(0);
  });

  it("reading its accounts fails: the bank's token is kept, and the accounts arrive with the next run", async () => {
    const { report, item } = await start();
    h.connector.failNext.set("/accounts/get", 1);
    await h.report(report);
    expect(h.kv.json("connections")[item!.itemId].accessToken).toBe(item!.accessToken);
    expect(JSON.parse(h.bank(item!.itemId).accounts)).toEqual([]);

    await tick(h.deps);
    const row = h.bank(item!.itemId);
    expect(row.bankName).toBe("Example Bank");
    expect(JSON.parse(row.accounts).map((a: any) => a.name)).toEqual(["Everyday Checking", "Rainy Day Savings"]);
  });
});

// ── Importing ───────────────────────────────────────────────────────────────

describe("importing", () => {
  it("waits until every bank account has its answer, and does not ask the connector meanwhile", async () => {
    await h.setUp();
    const item = await h.addBank();
    h.connector.feed(item.itemId, { added: [txn("t1", item.accounts[0].id, 12.5, "2026-12-19")] });
    await tick(h.deps);
    expect(h.connector.calls).not.toContain("/transactions/sync");
    expect(h.kv.log().at(-1)).toMatchObject({ kind: "tick", waiting: 2 });

    await h.feeds(item.accounts[0].id, "Checking");
    await tick(h.deps);
    expect(h.kv.log().at(-1)).toMatchObject({ waiting: 1 });
    expect(h.ledger()).toHaveLength(0);

    // The second account gets "don't import": the first import runs at the app's next check.
    await h.skip(item.itemId, item.accounts[1].id);
    expect((await h.app("connections/check")).body).toMatchObject({ started: 1 });
    expect(h.ledger()).toHaveLength(1);
    expect(h.bank(item.itemId).cursor).toBe("c1");
    expect(h.kv.json("connections")[item.itemId].started).toBe(true);
  });

  it("writes what the matching decides, and the cursor with it, in one request", async () => {
    const { item, checking, savings, accountId } = await h.connected();
    const rule = await groceriesRule(h);
    await h.app("settings", { suggestOnly: false });
    const before = h.cloud.batches.length;
    await h.report(
      h.connector.feed(item.itemId, {
        added: [
          txn("m1", checking, 23.4, "2026-12-19", { pending: true }),
          txn("p1", checking, 12.49, "2026-12-19", { merchant_name: "Bright Pharmacy", original_description: "BRIGHT PHARMACY #114" }),
          // Not imported: the savings account is "don't import".
          txn("s1", savings, 5, "2026-12-19"),
        ],
      }),
    );
    const rows = h.ledger();
    expect(rows).toHaveLength(2);
    const market = rows.find((r) => r.bankTransactionId === "m1");
    expect(market).toMatchObject({ accountId, categoryItemId: rule.itemId, payeeId: rule.payeeId, outflowCents: 2340, cleared: 0, needsReview: 0, bankMerchant: "Corner Market", bankDescription: "CORNER MARKET #2409" });
    expect(rows.find((r) => r.bankTransactionId === "p1")).toMatchObject({ categoryItemId: null, needsReview: 1, cleared: 1 });
    expect(h.bank(item.itemId)).toMatchObject({ cursor: "c1" });
    expect(h.bank(item.itemId).lastTransactionAt).toBe(START);
    // Three requests to the database for the whole import: state, rows, the write.
    // (The state read also brings the phones and the Plan's names for the
    // notification — more statements, the same one request.)
    expect(h.cloud.batches.slice(before)).toEqual([
      ["read", 6],
      ["read", 2],
      ["write", 4],
    ]);
    expect(h.kv.log().at(-1)).toMatchObject({ kind: "hook", code: "SYNC_UPDATES_AVAILABLE", added: 3, writes: 2 });
  });

  it("the same report twice imports once", async () => {
    const { item, checking } = await h.connected();
    const report = h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] });
    await h.report(report);
    const writes = h.cloud.batches.filter(([mode]) => mode === "write").length;
    await h.report(report);
    await tick(h.deps);
    expect(h.ledger()).toHaveLength(1);
    // Nothing new at the connector: no second write at all.
    expect(h.cloud.batches.filter(([mode]) => mode === "write")).toHaveLength(writes);
  });

  it("two runs that start from the same cursor: one writes, the other writes nothing", async () => {
    const { item, checking, accountId } = await h.connected();
    const bank = h.bank(item.itemId);
    const write = () =>
      writeImport(h.cloud.open(), {
        bankRowId: bank.id,
        expectCursor: null,
        bank: { cursor: "c1" },
        operations: [{ op: "create", values: { accountId, date: "2026-12-19T18:25:00.000Z", inflowCents: 0, outflowCents: 500, isAdjustment: false, cleared: true, bankTransactionId: `x-${checking}`, importedAt: "2026-12-19T18:25:00.000Z", needsReview: true } }],
      });
    expect(await write()).toBe("written");
    expect(await write()).toBe("raced");
    expect(h.ledger()).toHaveLength(1);
  });

  it("by default a rule only suggests: the row waits in the inbox as imported", async () => {
    const { item, checking } = await h.connected();
    await groceriesRule(h);
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.ledger()[0]).toMatchObject({ categoryItemId: null, payeeId: null, needsReview: 1, memo: "CORNER MARKET #2409" });
    expect(h.kv.log().at(-1).steps).toBe("suggestion 1");
  });

  it("a pending purchase that posts stays ONE row and keeps the day it was made", async () => {
    const { item, checking } = await h.connected();
    await h.report(h.connector.feed(item.itemId, { added: [txn("j-pending", checking, 4.5, "2026-12-19", { pending: true })] }));
    const [pending] = h.ledger();
    expect(pending).toMatchObject({ bankTransactionId: "j-pending", cleared: 0 });

    // Two days later: the posted version points at the pending one, which is taken away in the same answer.
    h.clock.now = Date.parse("2026-12-21T09:25:00.000Z");
    await h.report(
      h.connector.feed(item.itemId, {
        added: [txn("j-posted", checking, 4.5, "2026-12-21", { pending_transaction_id: "j-pending" })],
        removed: [{ transaction_id: "j-pending" }],
      }),
    );
    const rows = h.ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: pending.id, bankTransactionId: "j-posted", cleared: 1, date: pending.date });
    expect(h.bank(item.itemId).cursor).toBe("c2");
  });

  it("steps over the history that comes with connecting, and links a purchase the user typed in already", async () => {
    const { item, checking, accountId } = await h.connected();
    const typed = await h.store.create(model("AccountTransaction"), { accountId, date: "2026-12-19T15:00:00.000Z", memo: "lunch", inflowCents: 0, outflowCents: 1875, isAdjustment: false, cleared: true });
    const history = Array.from({ length: 40 }, (_, i) => txn(`old-${i}`, checking, 10 + i, `2026-10-${String((i % 28) + 1).padStart(2, "0")}`));
    await h.report(h.connector.feed(item.itemId, { added: [...history, txn("d1", checking, 18.75, "2026-12-19", { merchant_name: "City Diner", original_description: "CITY DINER 0031" })] }));
    const rows = h.ledger();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: typed.id, memo: "lunch", bankTransactionId: "d1", importedAt: null });
    expect(h.kv.log().at(-1).steps).toBe("ignored 40 · typed 1");
  });

  it("never touches a database of another schema version", async () => {
    const { item, checking } = await h.connected();
    h.cloud.run('INSERT INTO "SchemaVersion" ("version", "appliedAt") VALUES (?, ?)', [SCHEMA_VERSION + 1, START]);
    const writes = h.cloud.batches.filter(([mode]) => mode === "write").length;
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.ledger()).toHaveLength(0);
    expect(h.cloud.batches.filter(([mode]) => mode === "write")).toHaveLength(writes);
    expect(h.connector.calls).not.toContain("/transactions/sync");
    expect(h.kv.log().at(-1).db).toBe(`database ${SCHEMA_VERSION + 1}, job ${SCHEMA_VERSION}`);
  });

  it("when the database loses the bank's row, it is put back with the user's answers and nothing is imported twice", async () => {
    const { item, checking, savings } = await h.connected();
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    // The rows are replaced by a set from before the bank was connected — except that the purchase is kept here.
    h.cloud.run('DELETE FROM "BankSync"');
    await h.report(h.connector.feed(item.itemId, { added: [txn("m2", checking, 7.1, "2026-12-19")] }));
    // Back, from the first day, read again from the beginning — and "don't import" is still the answer for savings.
    const row = h.bank(item.itemId);
    expect(row).toMatchObject({ cursor: "c2", importFromDay: TODAY });
    expect(JSON.parse(row.accounts).find((a: any) => a.id === savings).skip).toBe(true);
    expect(h.kv.log().at(-1)).toMatchObject({ restored: 1, writes: 1 });
    // m1 was still there and is recognised by its bank id; only m2 is new.
    expect(h.ledger().map((r) => r.bankTransactionId).sort()).toEqual(["m1", "m2"]);
  });
});

// ── The schedule ────────────────────────────────────────────────────────────

describe("the scheduled run", () => {
  const at = (time: string) => Date.parse(`2026-12-19T${time}:00.000Z`);

  it("asks for a read at the interval; what the read finds is imported by the report's run", async () => {
    const { item, checking } = await h.connected();
    await h.app("connections/check"); // the first import (nothing yet)
    const asks = () => h.connector.calls.filter((c) => c === "/transactions/refresh").length;
    const syncs = () => h.connector.calls.filter((c) => c === "/transactions/sync").length;

    // 18:40 — between two asking times of the default half hour: a quiet run. Nothing asked, read or logged.
    h.clock.now = at("18:40");
    const [logBefore, syncsBefore] = [h.kv.log().length, syncs()];
    await tick(h.deps);
    expect([asks(), syncs(), h.kv.log().length]).toEqual([0, syncsBefore, logBefore]);

    // 18:30 — an asking time. The request is accepted, and this run reads nothing itself.
    h.clock.now = at("18:30");
    let reported: object | null = null;
    h.connector.onRead = (bank) => {
      reported = h.connector.feed(bank.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] });
    };
    await tick(h.deps);
    expect([asks(), syncs()]).toEqual([1, syncsBefore]);
    expect(h.kv.log().at(-1)).toMatchObject({ kind: "tick", ask: "accepted" });
    expect(h.ledger()).toHaveLength(0);
    await h.report(reported!);
    expect(h.ledger()).toHaveLength(1);
    expect(item.feed).toHaveLength(1);
  });

  it("a refused request makes the run the net: it imports itself", async () => {
    const { item, checking } = await h.connected();
    await h.app("connections/check");
    h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] });
    h.connector.refuseReads = "TRANSACTIONS_REFRESH_LIMIT";
    h.clock.now = at("18:30");
    await tick(h.deps);
    expect(h.kv.log().at(-1)).toMatchObject({ ask: "TRANSACTIONS_REFRESH_LIMIT", writes: 1 });
    expect(h.ledger()).toHaveLength(1);
  });

  it("on the hour it imports without being told, and refreshes 'last checked'", async () => {
    const { item, checking } = await h.connected();
    await h.app("settings", { askMinutes: 0 });
    await h.app("connections/check");
    const checkedAt = h.bank(item.itemId).lastCheckedAt;
    // A report that never arrived.
    h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] });
    h.clock.now = at("18:50");
    await tick(h.deps);
    expect(h.ledger()).toHaveLength(0);
    h.clock.now = at("19:00");
    await tick(h.deps);
    expect(h.ledger()).toHaveLength(1);
    // And an hour with nothing new still says it looked.
    h.clock.now = at("20:00");
    await tick(h.deps);
    expect(h.bank(item.itemId).lastCheckedAt).toBe(at("20:00"));
    expect(h.bank(item.itemId).lastCheckedAt).not.toBe(checkedAt);
    expect(h.connector.calls).not.toContain("/transactions/refresh");
  });
});

// ── A bank that wants a new login, and removing a bank ──────────────────────

describe("log in again", () => {
  it("the connector's report marks the bank; the re-login clears it and keeps the user's 'don't import'", async () => {
    const { item, savings } = await h.connected();
    await h.report({ webhook_type: "ITEM", webhook_code: "ERROR", item_id: item.itemId, error: { error_code: "ITEM_LOGIN_REQUIRED", error_message: "made-up text" } });
    expect(h.bank(item.itemId)).toMatchObject({ needsReconnect: 1, lastError: "ITEM_LOGIN_REQUIRED" });
    item.error = "ITEM_LOGIN_REQUIRED";

    const started = await h.app("connections/reconnect", { connectionId: item.itemId });
    expect(started.body.url).toMatch(/^https:\/\//);
    // Still on the bank's page: nothing changes.
    expect((await h.app("connections/check")).body.open).toBe(1);
    expect(h.bank(item.itemId).needsReconnect).toBe(1);

    h.connector.finishLogin(String(started.body.url).split("/").pop()!);
    expect((await h.app("connections/check")).body.open).toBe(0);
    const row = h.bank(item.itemId);
    expect(row).toMatchObject({ needsReconnect: 0, lastError: null });
    expect(JSON.parse(row.accounts).find((a: any) => a.id === savings).skip).toBe(true);
    expect((await h.app("connections/reconnect", { connectionId: "no-such" })).status).toBe(404);
  });

  it("closing the page without logging in leaves an early warning standing", async () => {
    const { item } = await h.connected();
    await h.report({ webhook_type: "ITEM", webhook_code: "PENDING_EXPIRATION", item_id: item.itemId });
    expect(h.bank(item.itemId)).toMatchObject({ needsReconnect: 1, lastError: "PENDING_EXPIRATION" });
    const started = await h.app("connections/reconnect", { connectionId: item.itemId });
    h.connector.leaveLogin(String(started.body.url).split("/").pop()!);
    await h.app("connections/check");
    expect(h.bank(item.itemId)).toMatchObject({ needsReconnect: 1, lastError: "PENDING_EXPIRATION" });
  });

  it("an import that the bank refuses says so once, and a later one that works takes it back", async () => {
    const { item, checking } = await h.connected();
    item.error = "ITEM_LOGIN_REQUIRED";
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.bank(item.itemId)).toMatchObject({ needsReconnect: 1, lastError: "ITEM_LOGIN_REQUIRED", cursor: null });
    expect(h.kv.log().at(-1).error).toBe("ITEM_LOGIN_REQUIRED");
    item.error = null;
    await h.report({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId });
    expect(h.bank(item.itemId)).toMatchObject({ needsReconnect: 0, lastError: null, cursor: "c1" });
    expect(h.ledger()).toHaveLength(1);
  });
});

describe("removing a bank", () => {
  it("the connector forgets it, its token is deleted, the row is marked — and what was imported stays", async () => {
    const { item, checking } = await h.connected();
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect((await h.app("connections/remove", { connectionId: item.itemId })).status).toBe(200);
    expect(item.removed).toBe(true);
    expect(h.kv.json("connections")).toEqual({});
    expect(h.bank(item.itemId).removedAt).toBe(START);
    expect(h.ledger()).toHaveLength(1);
    // Asked again: the job no longer knows it.
    expect(await h.app("connections/remove", { connectionId: item.itemId })).toMatchObject({ status: 404, body: { error: { code: "UNKNOWN_CONNECTION" } } });
    // And nothing is imported for it any more.
    await h.report(h.connector.feed(item.itemId, { added: [txn("m2", checking, 1, "2026-12-19")] }));
    expect(h.ledger()).toHaveLength(1);
  });
});

// ── Telling the phone ───────────────────────────────────────────────────────

const PHONE = "made-up-push-address-of-one-phone-0001";
const TABLET = "made-up-push-address-of-another-one-0002";

describe("the push project's key", () => {
  it("is kept only once the push service accepted it, and verify says so", async () => {
    await h.claim();
    expect((await h.app("verify")).body.pushKey).toBe(false);
    // Not a key file at all.
    expect((await h.app("push-key", { project_id: "x" })).status).toBe(400);
    // A key file of ANOTHER project: well-formed, and not what the service knows.
    const other = await new FakePush().keyFile();
    expect(await h.app("push-key", { ...other, project_id: (await h.push.keyFile()).project_id, client_email: (await h.push.keyFile()).client_email })).toMatchObject({ status: 409, body: { error: { code: "PUSH_REFUSED", detail: "INVALID_GRANT" } } });
    expect(h.kv.entries.has("push")).toBe(false);
    expect(h.kv.entries.has("push-token")).toBe(false);

    await h.pushKey();
    expect(h.kv.json("push")).toMatchObject({ projectId: "made-up-push-project" });
    expect((await h.app("verify")).body.pushKey).toBe(true);
    // Nothing of it comes back out, and nothing of it is logged.
    const key = (await h.push.keyFile()).private_key;
    expect(JSON.stringify((await h.app("verify")).body)).not.toContain(key.slice(40, 80));
    expect(JSON.stringify(h.kv.log())).not.toContain(key.slice(40, 80));
  });

  it("'send a test' reaches every phone that has notifications on — and says when there is none", async () => {
    await h.setUp();
    expect((await h.app("push/test")).body.error.code).toBe("NO_PUSH_KEY");
    await h.pushKey();
    expect((await h.app("push/test")).body.error.code).toBe("NO_PHONE");
    await h.phone(PHONE);
    await h.phone(TABLET);
    h.push.gone.add(TABLET);
    expect((await h.app("push/test")).body).toEqual({ devices: 2, sent: 1, gone: 1, failed: null });
    expect(h.push.sent).toEqual([{ address: PHONE, title: "Finances OS", body: "Test: your cloud job can reach this phone.", channel: PUSH_CHANNELS.alerts.id, data: null }]);
    // The address the service no longer knows is forgotten.
    expect(h.cloud.rows("PushDevice").map((row) => row.address)).toEqual([PHONE]);
  });
});

describe("telling the phone", () => {
  /** A connected bank, the push key at the job, and one phone that hears everything. */
  async function listening(settings: Partial<PushSettings> = {}) {
    const bank = await h.connected();
    await h.pushKey();
    await h.phone(PHONE, settings);
    return bank;
  }
  const bodies = (address = PHONE) => h.push.sent.filter((sent) => sent.address === address).map((sent) => sent.body);

  it("a purchase is announced once, when it is first seen — the same report twice says it once", async () => {
    const { item, checking, accountId } = await listening();
    const report = h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19", { pending: true })] });
    await h.report(report);
    await h.report(report);
    // No rule knows the shop, so it waits in the inbox: the phone is asked to tap, and the tap lands on the account.
    expect(h.push.sent).toEqual([{ address: PHONE, title: "Finances OS", body: "Corner Market $23.40\nTap to assign", channel: PUSH_CHANNELS.alerts.id, data: { open: "cash", account: accountId } }]);
    expect(h.kv.log().filter((entry) => entry.push)).toMatchObject([{ push: "sent 1" }]);
    expect(h.ledger()).toHaveLength(1);
  });

  it("two runs from the same cursor: one writes, and only that one tells the phone", async () => {
    const { item, checking } = await listening();
    h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] });
    const report = { webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId };
    await Promise.all([h.report(report), h.report(report)]);
    expect(h.ledger()).toHaveLength(1);
    expect(bodies()).toEqual(["Corner Market $23.40\nTap to assign"]);
  });

  it("says where a tap lands: the one account it is all about, else the Cash tab — an id and nothing more", async () => {
    await h.setUp();
    const item = await h.addBank();
    const [checking, savings] = item.accounts.map((a) => a.id);
    const everyday = await h.feeds(checking, "Checking");
    const rainyDay = await h.feeds(savings, "Savings");
    await h.pushKey();
    await h.phone(PHONE);

    // One account: its ledger (the inbox of that account is on top of it).
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.push.sent.at(-1)!.data).toEqual({ open: "cash", account: String(everyday.id) });
    await h.report(h.connector.feed(item.itemId, { added: [txn("m2", savings, 5, "2026-12-19")] }));
    expect(h.push.sent.at(-1)!.data).toEqual({ open: "cash", account: String(rainyDay.id) });

    // Both accounts in one notification: the Cash tab, where every account's inbox is.
    await h.report(h.connector.feed(item.itemId, { added: [txn("m3", checking, 1, "2026-12-19"), txn("m4", savings, 2, "2026-12-19")] }));
    expect(h.push.sent.at(-1)!.data).toEqual({ open: "cash" });

    // A balance alert is a line like any other: checking's alert with a checking purchase is still one account.
    item.balances[checking] = 12;
    await h.report(h.connector.feed(item.itemId, { added: [txn("m5", checking, 1, "2026-12-19")] }));
    expect(h.push.sent.at(-1)).toMatchObject({ body: "Low balance: Checking $12.00\nCorner Market $1.00\nTap to assign", data: { open: "cash", account: String(everyday.id) } });

    // What travels beside the text is where to open and nothing else: no name, no amount, no bank id.
    for (const sent of h.push.sent) {
      expect(Object.keys(sent.data ?? {}).every((key) => key === "open" || key === "account")).toBe(true);
      expect(JSON.stringify(sent.data)).not.toMatch(/Corner|Checking|Savings|23\.4|bank/i);
    }
  });

  it("says where a rule put it — and nothing of the kind while rules only suggest", async () => {
    const { item, checking } = await listening();
    await groceriesRule(h);
    const payee = await h.store.create(model("Payee"), { name: "Acme Payroll" });
    await h.store.create(model("BankRule"), bankRuleValues({ merchantName: "Acme Payroll", direction: "IN", kind: "INCOME", payeeId: String(payee.id), categoryItemId: null }));
    const paycheck = (id: string) => txn(id, checking, -700, "2026-12-19", { merchant_name: "Acme Payroll", original_description: "ACME PAYROLL DIRECT DEP", personal_finance_category: { primary: "INCOME" } });

    // Suggest-only (a fresh job): the rows wait in the inbox, so no envelope is named.
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19"), paycheck("p1")] }));
    expect(bodies().at(-1)).toBe("Deposit: Acme Payroll +$700.00\nCorner Market $23.40\nTap to assign");

    await h.app("settings", { suggestOnly: false });
    await h.report(h.connector.feed(item.itemId, { added: [txn("m2", checking, 9.99, "2026-12-19"), paycheck("p2")] }));
    // Rules assign: nothing waits, so nothing is asked.
    expect(bodies().at(-1)).toBe("Deposit: Acme Payroll +$700.00 → Income\nCorner Market $9.99 → Groceries");
  });

  it("a posting at the same amount is silent; at another amount it is said once more, quietly", async () => {
    const { item, checking, accountId } = await listening();
    await h.report(h.connector.feed(item.itemId, { added: [txn("a-pending", checking, 20, "2026-12-19", { pending: true, merchant_name: "Diner", original_description: "DINER" }), txn("b-pending", checking, 4.5, "2026-12-19", { pending: true })] }));
    expect(bodies()).toHaveLength(1);

    h.clock.now += 2 * 86_400_000;
    await h.report(h.connector.feed(item.itemId, { added: [txn("b-posted", checking, 4.5, "2026-12-21", { pending_transaction_id: "b-pending" })], removed: [{ transaction_id: "b-pending" }] }));
    expect(bodies()).toHaveLength(1);

    await h.report(h.connector.feed(item.itemId, { added: [txn("a-posted", checking, 24, "2026-12-21", { pending_transaction_id: "a-pending", merchant_name: "Diner", original_description: "DINER" })], removed: [{ transaction_id: "a-pending" }] }));
    expect(h.push.sent.at(-1)).toEqual({ address: PHONE, title: "Finances OS", body: "Diner $24.00 (was $20.00)", channel: PUSH_CHANNELS.quiet.id, data: { open: "cash", account: accountId } });
    expect(h.ledger()).toHaveLength(2);
  });

  it("says nothing about a purchase the user typed in themselves, and one line about a move between their own accounts", async () => {
    await h.setUp();
    const item = await h.addBank();
    const [checking, savings] = item.accounts.map((a) => a.id);
    const account = await h.feeds(checking, "Checking");
    await h.feeds(savings, "Savings");
    await h.pushKey();
    await h.phone(PHONE);
    await h.store.create(model("AccountTransaction"), { accountId: account.id, date: "2026-12-19T10:00:00.000Z", payeeId: null, categoryItemId: null, memo: "lunch", inflowCents: 0, outflowCents: 1250, isAdjustment: false, cleared: true });
    await h.report(
      h.connector.feed(item.itemId, {
        added: [
          txn("typed", checking, 12.5, "2026-12-19", { merchant_name: "Sandwich Shop", original_description: "SANDWICH SHOP" }),
          txn("out", checking, 150, "2026-12-19", { merchant_name: null, original_description: "ONLINE TRANSFER TO SAVINGS", personal_finance_category: { primary: "TRANSFER_OUT" } }),
          txn("in", savings, -150, "2026-12-19", { merchant_name: null, original_description: "ONLINE TRANSFER FROM CHECKING", personal_finance_category: { primary: "TRANSFER_IN" } }),
        ],
      }),
    );
    expect(h.ledger()).toHaveLength(3);
    // One line for the transfer's two halves; the typed lunch is not in it. A tap opens the Plan.
    expect(h.push.sent).toEqual([
      { address: PHONE, title: "Finances OS", body: `Transfer: Checking → Savings $150.00\n${PLAN_UNCHANGED}`, channel: PUSH_CHANNELS.alerts.id, data: { open: "plan" } },
    ]);
  });

  it("each phone hears what its own switches ask for; three lines, then 'and N more'", async () => {
    const { item, checking } = await listening({ purchases: false });
    await h.phone(TABLET);
    const fee = txn("fee", checking, 35, "2026-12-19", { merchant_name: null, name: "Monthly service fee", original_description: "MONTHLY SERVICE FEE", personal_finance_category: { primary: "BANK_FEES", detailed: "BANK_FEES_OTHER_BANK_FEES" } });
    const shops = ["Corner Market", "Juice Bar", "Bright Pharmacy"].map((name, i) => txn(`s${i}`, checking, 5 + i, "2026-12-19", { merchant_name: name, original_description: name.toUpperCase() }));
    await h.report(h.connector.feed(item.itemId, { added: [...shops, fee] }));
    // The phone with purchases off hears only the fee.
    // (No rule knows any of them, so each notification ends by asking for a tap.)
    expect(bodies(PHONE)).toEqual(["Bank fee: Monthly Service Fee $35.00\nTap to assign"]);
    // The other one: the fee first, two purchases, and the rest counted.
    expect(bodies(TABLET)).toEqual(["Bank fee: Monthly Service Fee $35.00\nCorner Market $5.00\nJuice Bar $6.00\nand 1 more\nTap to assign"]);
    expect(h.kv.log().at(-1).push).toBe("sent 2");

    // Everything off: nothing is sent to it at all.
    const row = h.cloud.rows("PushDevice").find((r) => r.address === PHONE);
    await h.store.update(model("PushDevice"), row.id, { settings: pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, purchases: false, fees: false }) });
    await h.report(h.connector.feed(item.itemId, { added: [{ ...fee, transaction_id: "fee2" }] }));
    expect(bodies(PHONE)).toHaveLength(1);
    expect(bodies(TABLET)).toHaveLength(2);
  });

  it("a low balance is said once per crossing, by each phone's own limit", async () => {
    const { item, checking } = await listening({ lowBalanceCents: 50_00, purchases: false });
    await h.phone(TABLET, { lowBalanceCents: 200_00, purchases: false });
    let n = 0;
    const buy = async (balance: number) => {
      item.balances[checking] = balance;
      await h.report(h.connector.feed(item.itemId, { added: [txn(`b${++n}`, checking, 1, "2026-12-19")] }));
    };

    await buy(500); // fine for both
    expect(h.push.sent).toEqual([]);
    await buy(150); // under the tablet's limit only
    expect(bodies(TABLET)).toEqual(["Low balance: Checking $150.00"]);
    expect(bodies(PHONE)).toEqual([]);
    await buy(140); // still low: not news
    expect(h.push.sent).toHaveLength(1);
    await buy(42.1); // now under the phone's limit too
    expect(bodies(PHONE)).toEqual(["Low balance: Checking $42.10"]);
    await buy(0);
    await buy(-12.5);
    expect(bodies(PHONE).slice(1)).toEqual(["Balance at zero: Checking $0.00", "Overdrawn: Checking -$12.50"]);
    await buy(30); // back up to merely low: remembered, not said
    expect(bodies(PHONE)).toHaveLength(3);
    await buy(900); // recovered: forgotten, and a recovery is not announced
    expect(h.kv.json("balance-said")).toEqual({});
    await buy(20); // the next dip is news again
    expect(bodies(PHONE).at(-1)).toBe("Low balance: Checking $20.00");
    expect(bodies(TABLET).at(-1)).toBe("Low balance: Checking $20.00");
  });

  it("a savings account near nothing is not news, and a phone with the alert off hears none", async () => {
    await h.setUp();
    const item = await h.addBank();
    const [checking, savings] = item.accounts.map((a) => a.id);
    await h.feeds(checking, "Checking");
    await h.feeds(savings, "Savings");
    await h.pushKey();
    await h.phone(PHONE, { balance: false, purchases: false });
    await h.phone(TABLET, { purchases: false });
    item.balances[savings] = 3;
    await h.report(h.connector.feed(item.itemId, { added: [txn("s1", savings, 1, "2026-12-19")] }));
    expect(h.push.sent).toEqual([]);
    item.balances[checking] = 3;
    await h.report(h.connector.feed(item.itemId, { added: [txn("c1", checking, 1, "2026-12-19")] }));
    expect(h.push.sent.map((sent) => sent.address)).toEqual([TABLET]);
  });

  it("a notification that cannot be sent never fails the import — and a balance alert is tried again", async () => {
    const { item, checking } = await listening();
    item.balances[checking] = 10;
    h.push.failWith = { status: 503, code: "UNAVAILABLE" };
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.ledger()).toHaveLength(1);
    expect(h.bank(item.itemId).cursor).toBe("c1");
    expect(h.kv.log().at(-1)).toMatchObject({ writes: 1, push: "UNAVAILABLE 1" });
    expect(h.kv.entries.has("balance-said")).toBe(false);

    h.push.failWith = null;
    await h.report(h.connector.feed(item.itemId, { added: [txn("m2", checking, 1, "2026-12-19")] }));
    expect(bodies()).toEqual(["Low balance: Checking $10.00\nCorner Market $1.00\nTap to assign"]);
  });

  it("a phone the push service no longer knows is forgotten; the others still hear", async () => {
    const { item, checking } = await listening();
    await h.phone(TABLET);
    h.push.gone.add(PHONE);
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.push.sent.map((sent) => sent.address)).toEqual([TABLET]);
    expect(h.cloud.rows("PushDevice").map((row) => row.address)).toEqual([TABLET]);
    expect(h.kv.log().at(-1).push).toBe("gone 1 · sent 1");
  });

  it("with no phone, or no push key, the import runs and the log says which is missing", async () => {
    const { item, checking } = await h.connected();
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.kv.log().at(-1)).toMatchObject({ writes: 1, push: "no phone" });
    await h.phone(PHONE);
    await h.report(h.connector.feed(item.itemId, { added: [txn("m2", checking, 1, "2026-12-19")] }));
    expect(h.kv.log().at(-1)).toMatchObject({ writes: 1, push: "not set up" });
    expect(h.ledger()).toHaveLength(2);
    expect(h.push.sent).toEqual([]);
  });

  it("signs in to the push service once, not for every message — and again when its token is refused", async () => {
    const { item, checking } = await listening();
    const tokensAfterKey = h.push.tokens; // handing the key over made one
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 1, "2026-12-19")] }));
    await h.report(h.connector.feed(item.itemId, { added: [txn("m2", checking, 2, "2026-12-19")] }));
    expect(h.push.tokens).toBe(tokensAfterKey);
    h.push.revokeTokens();
    await h.report(h.connector.feed(item.itemId, { added: [txn("m3", checking, 3, "2026-12-19")] }));
    expect(h.push.tokens).toBe(tokensAfterKey + 1);
    expect(bodies()).toHaveLength(3);
    // An hour later the kept token has run out: a new one is made.
    h.clock.now += 61 * 60_000;
    await h.report(h.connector.feed(item.itemId, { added: [txn("m4", checking, 4, "2026-12-19")] }));
    expect(h.push.tokens).toBe(tokensAfterKey + 2);
  });
});

// ── What is written down ────────────────────────────────────────────────────

// ── The bank's balance, noted for the balance check ─────────────────────────

describe("the bank's balance", () => {
  const listed = (connectionId: string) => JSON.parse(h.bank(connectionId).accounts) as any[];

  it("is noted on its account with the rows it came with — both of the bank's numbers, in the same write", async () => {
    const { item, checking, savings } = await h.connected();
    item.balances[checking] = 812.4; // what is left once the pending purchase is through
    item.posted = { [checking]: 835.8 }; // what has posted
    h.clock.now = Date.parse("2026-12-19T18:31:00.000Z");
    const requests = h.cloud.batches.length;
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19", { pending: true })] }));

    const [first, second] = listed(item.itemId);
    expect(first).toMatchObject({ id: checking, skip: false, availableCents: 81240, currentCents: 83580, balanceAt: "2026-12-19T18:31:00.000Z" });
    // An account nothing happened in is not in the answer: nothing is noted, and the user's "don't import" stands.
    expect(second).toEqual({ id: savings, name: "Rainy Day Savings", mask: "7730", subtype: "savings", skip: true });
    // Still three requests for an import: state, rows, one write.
    expect(h.cloud.batches.length - requests).toBe(3);
    expect(h.ledger()).toHaveLength(1);
  });

  it("a list the desktop changed meanwhile is not overwritten: that run writes nothing, the next one everything", async () => {
    const { item, checking, savings } = await h.connected();
    // Stale by one edit: the user un-skips the savings account between this run's read and its write.
    const row = h.bank(item.itemId);
    const answer = { bankRowId: String(row.id), expectCursor: null, expectAccounts: String(row.accounts), bank: { cursor: "c1", accounts: "[]" }, operations: [] };
    await h.store.update(model("BankSync"), row.id, { accounts: JSON.stringify(listed(item.itemId).map((a) => ({ ...a, skip: false }))) });
    const db = h.cloud.open();
    expect(await writeImport(db, answer)).toBe("raced");
    db.close();
    expect(h.bank(item.itemId).cursor).toBe(null);
    expect(listed(item.itemId).map((a) => a.skip)).toEqual([false, false]);

    // The real thing afterwards: savings now waits for an answer, so nothing is imported …
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.ledger()).toHaveLength(0);
    // … until it has one; then rows and balance arrive together.
    await h.skip(item.itemId, savings);
    await h.report({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId });
    expect(h.ledger()).toHaveLength(1);
    expect(listed(item.itemId)[0]).toMatchObject({ availableCents: 250000, currentCents: 250000 });
    expect(listed(item.itemId)[1].skip).toBe(true);
  });

  it("survives the list being rewritten by a new login", async () => {
    const { item, checking } = await h.connected();
    item.balances[checking] = 640;
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    await h.report({ webhook_type: "ITEM", webhook_code: "LOGIN_REPAIRED", item_id: item.itemId });
    expect(listed(item.itemId)[0]).toMatchObject({ id: checking, availableCents: 64000, currentCents: 64000 });
    expect(listed(item.itemId)[1].skip).toBe(true);
  });
});

// ── The import itself in trouble: the phone is told, once ───────────────────

describe("when the import is in trouble", () => {
  const LOGIN_TEXT = "Example Bank wants you to log in again.\nNothing is imported from it until you do. On your PC: Bank → Log in again.";
  const SOON_TEXT = "Example Bank will want a new login soon.\nOn your PC: Bank → Log in again, before the import stops.";
  const STALE_TEXT = "Nothing could be checked at Example Bank for a day.\nThe import is not running. On your PC: look at the Bank page and Settings → Bank.";
  const bodies = () => h.push.sent.map((sent) => sent.body);
  const said = (connectionId: string) => h.kv.json("connections")[connectionId].said;

  /** A bank that has imported once (so it is "started"), the push key at the job, one phone listening. */
  async function running(settings: Partial<PushSettings> = {}) {
    const bank = await h.connected();
    await h.app("connections/check");
    await h.pushKey();
    await h.phone(PHONE, settings);
    return bank;
  }

  it("a bank that wants a new login is said once, however often the job meets the refusal", async () => {
    const { item } = await running();
    item.error = "ITEM_LOGIN_REQUIRED";
    await h.report({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId });
    // No `data`: a tap just opens the app (the fix is on the desktop).
    expect(h.push.sent).toEqual([{ address: PHONE, title: "Finances OS", body: LOGIN_TEXT, channel: PUSH_CHANNELS.alerts.id, data: null }]);
    expect(h.kv.log().at(-1)).toMatchObject({ error: "ITEM_LOGIN_REQUIRED", push: "sent 1" });
    expect(said(item.itemId)).toEqual({ login: "now" });

    // The connector's own report of it, and three more runs: nothing more is said.
    await h.report({ webhook_type: "ITEM", webhook_code: "ERROR", item_id: item.itemId, error: { error_code: "ITEM_LOGIN_REQUIRED", error_message: "made-up text" } });
    for (const time of ["19:00", "20:00", "21:00"]) {
      h.clock.now = Date.parse(`2026-12-19T${time}:00.000Z`);
      await tick(h.deps);
    }
    expect(h.push.sent).toHaveLength(1);
  });

  it("once it works again that is forgotten, so the next time is news", async () => {
    const { item } = await running();
    await h.report({ webhook_type: "ITEM", webhook_code: "ERROR", item_id: item.itemId, error: { error_code: "ITEM_LOGIN_REQUIRED" } });
    expect(bodies()).toEqual([LOGIN_TEXT]);
    // The user logs in again on the desktop.
    item.error = "ITEM_LOGIN_REQUIRED";
    const started = await h.app("connections/reconnect", { connectionId: item.itemId });
    h.connector.finishLogin(String(started.body.url).split("/").pop()!);
    await h.app("connections/check");
    expect(said(item.itemId)).toBeUndefined();
    // Months later the bank asks once more.
    await h.report({ webhook_type: "ITEM", webhook_code: "ERROR", item_id: item.itemId, error: { error_code: "ITEM_LOGIN_REQUIRED" } });
    expect(bodies()).toEqual([LOGIN_TEXT, LOGIN_TEXT]);
  });

  it("'will lapse soon' is said once and stands while the import goes on; the lapse itself is said after it", async () => {
    const { item, checking } = await running({ purchases: false });
    await h.report({ webhook_type: "ITEM", webhook_code: "PENDING_EXPIRATION", item_id: item.itemId });
    await h.report({ webhook_type: "ITEM", webhook_code: "PENDING_EXPIRATION", item_id: item.itemId });
    expect(bodies()).toEqual([SOON_TEXT]);
    // Still importing — and an import that works does not take the warning back.
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19")] }));
    expect(h.ledger()).toHaveLength(1);
    expect(said(item.itemId)).toEqual({ login: "soon" });
    await h.report({ webhook_type: "ITEM", webhook_code: "PENDING_EXPIRATION", item_id: item.itemId });
    expect(bodies()).toEqual([SOON_TEXT]);
    // Then it lapses.
    item.error = "ITEM_LOGIN_REQUIRED";
    await h.report({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId });
    expect(bodies()).toEqual([SOON_TEXT, LOGIN_TEXT]);
  });

  it("each phone decides: 'Bank connection' off hears none of it, and that is not tried again", async () => {
    const { item } = await running({ connection: false });
    await h.phone(TABLET);
    item.error = "ITEM_LOGIN_REQUIRED";
    await h.report({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId });
    expect(h.push.sent.map((sent) => sent.address)).toEqual([TABLET]);
  });

  it("with no phone yet it stays unsaid, and a phone switched on later still hears of it", async () => {
    const { item } = await h.connected();
    await h.app("connections/check");
    await h.pushKey();
    item.error = "ITEM_LOGIN_REQUIRED";
    await h.report({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId });
    expect(h.kv.log().at(-1)).toMatchObject({ error: "ITEM_LOGIN_REQUIRED", push: "no phone" });
    expect(said(item.itemId)).toBeUndefined();
    await h.phone(PHONE);
    h.clock.now = Date.parse("2026-12-19T19:00:00.000Z");
    await tick(h.deps);
    expect(bodies()).toEqual([LOGIN_TEXT]);
    expect(said(item.itemId)).toEqual({ login: "now" });
  });

  it("nothing checked for a day — the connector refusing for another reason — is said once, and forgotten when a check works", async () => {
    const { item } = await running();
    await h.app("settings", { askMinutes: 0 });
    item.error = "INSTITUTION_DOWN";
    // Twenty-three hours of failed hourly runs: tried again by itself, nothing said.
    h.clock.now = Date.parse("2026-12-20T17:00:00.000Z");
    await tick(h.deps);
    expect(h.push.sent).toEqual([]);
    expect(h.kv.log().at(-1)).toMatchObject({ error: "INSTITUTION_DOWN" });
    // A day and more.
    h.clock.now = Date.parse("2026-12-20T19:00:00.000Z");
    await tick(h.deps);
    h.clock.now = Date.parse("2026-12-20T20:00:00.000Z");
    await tick(h.deps);
    expect(h.push.sent).toEqual([{ address: PHONE, title: "Finances OS", body: STALE_TEXT, channel: PUSH_CHANNELS.alerts.id, data: null }]);
    expect(said(item.itemId)).toEqual({ stale: true });
    // The bank is back: forgotten, and "last checked" moves again.
    item.error = null;
    h.clock.now = Date.parse("2026-12-20T21:00:00.000Z");
    await tick(h.deps);
    expect(said(item.itemId)).toBeUndefined();
    expect(h.bank(item.itemId).lastCheckedAt).toBe(Date.parse("2026-12-20T21:00:00.000Z"));
    // Down for a day once more is news once more.
    item.error = "INSTITUTION_DOWN";
    h.clock.now = Date.parse("2026-12-21T22:00:00.000Z");
    await tick(h.deps);
    expect(bodies()).toEqual([STALE_TEXT, STALE_TEXT]);
  });

  it("a database the job can no longer write to (the app was updated, the job was not) is said after a day too", async () => {
    const { item } = await running();
    await h.app("settings", { askMinutes: 0 });
    h.cloud.run('UPDATE "SchemaVersion" SET "version" = ?', [SCHEMA_VERSION + 1]);
    h.clock.now = Date.parse("2026-12-19T19:00:00.000Z");
    await tick(h.deps);
    expect(h.push.sent).toEqual([]);
    h.clock.now = Date.parse("2026-12-20T19:00:00.000Z");
    await tick(h.deps);
    expect(bodies()).toEqual([STALE_TEXT]);
    expect(h.kv.log().at(-1)).toMatchObject({ db: `database ${SCHEMA_VERSION + 1}, job ${SCHEMA_VERSION}`, push: "sent 1" });
    expect(said(item.itemId)).toEqual({ stale: true });
  });

  it("a bank that was only just added, and still waits for its accounts' answers, is not nagged about", async () => {
    await h.setUp();
    await h.addBank();
    await h.pushKey();
    await h.phone(PHONE);
    h.clock.now = Date.parse("2026-12-21T19:00:00.000Z");
    await tick(h.deps);
    expect(h.kv.log().at(-1)).toMatchObject({ waiting: 2 });
    expect(h.push.sent).toEqual([]);
  });

  it("the notice's words go to the push service and into no log line", async () => {
    const { item } = await running();
    item.error = "ITEM_LOGIN_REQUIRED";
    await h.report({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: item.itemId });
    expect(bodies()).toEqual([LOGIN_TEXT]);
    const text = JSON.stringify((await h.app("log")).body);
    for (const word of ["Example Bank", "log in again", "Log in again", "On your PC", PHONE]) expect(text).not.toContain(word);
  });
});

describe("the log", () => {
  it("holds counts and codes — never a merchant, an amount, an account number or a key", async () => {
    const { item, checking, accountId } = await h.connected();
    await groceriesRule(h);
    // With a phone listening: the notification's words go to the push service and into no log line.
    await h.pushKey();
    await h.phone(PHONE);
    item.balances[checking] = 12.34;
    await h.report(h.connector.feed(item.itemId, { added: [txn("m1", checking, 23.4, "2026-12-19"), txn("p1", checking, 700.55, "2026-12-19", { merchant_name: "Acme Payroll", original_description: "ACME PAYROLL DIRECT DEP" })] }));
    expect(h.push.sent[0].body).toContain("Corner Market $23.40");
    await h.app("push/test");
    h.clock.now = Date.parse("2026-12-19T19:00:00.000Z");
    await tick(h.deps);
    const log = (await h.app("log")).body;
    expect(log.entries.length).toBeGreaterThanOrEqual(2);
    expect(log.entries.some((entry: any) => entry.push === "sent 1")).toBe(true);
    const text = JSON.stringify(log);
    // (…nor where a tap lands: the app's account id travels with the notification, not into the log.)
    for (const secret of ["Corner", "CORNER", "Acme", "ACME", "23.4", "2340", "700", "4821", "7730", "12.34", "1234", "Checking", "Low balance", "Tap to assign", accountId, PHONE, h.key, h.connector.keys.secret, item.accessToken, "made-up-database-token"]) {
      expect(text).not.toContain(secret);
    }
  });
});
