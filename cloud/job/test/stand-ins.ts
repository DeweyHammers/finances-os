/**
 * stand-ins.ts — everything OUTSIDE the cloud job, replaced for its tests and
 * for trying it on this PC (cloud/job/test/serve-local.ts):
 *
 *   FakeConnector   the bank connector: logins, accounts, the change feed,
 *                   "read the bank now", and reports signed the way the real
 *                   one signs them (ES256) — so the job's signature check is
 *                   really exercised
 *   MemoryKv        the job's private storage
 *   SqliteCloud     the user's cloud database, as a real SQLite database
 *                   (node:sqlite) built from the app's own schema
 *
 * ALL DATA IS MADE UP: the banks ("Example Bank"), the accounts, the digits.
 * The connector's shapes follow its documentation; it is not a faithful copy
 * of the connector — it proves the job's plumbing, not the connector's
 * behaviour.
 */
import { DatabaseSync } from "node:sqlite";
import { createDatabase, type Row, type SqlStatement } from "../../../shared/data";
import type { ConnectorChanges } from "../../../renderer/lib/bank-matching";
import type { JobDatabase } from "../src/database";
import type { Kv, KvKey } from "../src/job";

// ── Storage ─────────────────────────────────────────────────────────────────

export class MemoryKv implements Kv {
  readonly entries = new Map<string, { value: string; metadata?: unknown }>();
  /** How many writes were made (the free plan counts them). */
  writes = 0;

  async get(key: string) {
    return this.entries.get(key)?.value ?? null;
  }
  async put(key: string, value: string, options?: { metadata?: unknown }) {
    this.writes += 1;
    this.entries.set(key, { value, metadata: options?.metadata });
  }
  async delete(key: string) {
    this.entries.delete(key);
  }
  async list({ prefix }: { prefix: string }) {
    const keys: KvKey[] = [...this.entries].filter(([name]) => name.startsWith(prefix)).map(([name, entry]) => ({ name, metadata: entry.metadata }));
    keys.sort((a, b) => a.name.localeCompare(b.name));
    return { keys, list_complete: true };
  }
  json<T = any>(key: string): T | null {
    const raw = this.entries.get(key)?.value;
    return raw ? (JSON.parse(raw) as T) : null;
  }
  /** The log lines, oldest first. */
  log(): any[] {
    return [...this.entries].filter(([name]) => name.startsWith("log:")).map(([, entry]) => entry.metadata);
  }
}

// ── The cloud database ──────────────────────────────────────────────────────

export class SqliteCloud {
  readonly db = new DatabaseSync(":memory:");
  /** Batches sent, as [mode, number of statements] — every batch is ONE request for the real job. */
  readonly batches: ["read" | "write", number][] = [];
  /** Set to make every request fail, as an unreachable or revoked database would. */
  down = false;

  /** A database with the app's schema and no rows. */
  static async withSchema(): Promise<SqliteCloud> {
    const cloud = new SqliteCloud();
    await createDatabase({ exec: async (sql, params = []) => cloud.run(sql, params as any[]) });
    return cloud;
  }

  run(sql: string, params: any[] = []): Row[] {
    return this.db.prepare(sql).all(...params) as Row[];
  }

  /** What the job gets when it "opens" the database. */
  open = (): JobDatabase => ({
    batch: async (statements: SqlStatement[], mode) => {
      if (this.down) throw new Error("fetch failed");
      this.batches.push([mode, statements.length]);
      this.db.exec("BEGIN");
      try {
        const results = statements.map((s) => this.run(s.sql, s.args as any[]));
        this.db.exec("COMMIT");
        return results;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    },
    close: () => undefined,
  });

  rows(table: string, orderBy = "rowid"): any[] {
    return this.run(`SELECT * FROM "${table}" ORDER BY ${orderBy}`);
  }
}

// ── The connector ───────────────────────────────────────────────────────────

const base64url = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString("base64url");

export interface FakeBank {
  bankName: string;
  accounts: { id: string; name: string; mask: string; subtype: string }[];
}

interface FakeItem extends FakeBank {
  itemId: string;
  accessToken: string;
  /** The change feed: answer N is what a question with cursor "c<N>" (or none, for 0) gets, merged to the end. */
  feed: ConnectorChanges[];
  /** The connection's own error (ITEM_LOGIN_REQUIRED …), or null. */
  error: string | null;
  removed: boolean;
}

interface FakeLink {
  token: string;
  update: FakeItem | null;
  webhook: string;
  finished: boolean;
  results: { public_token: string; institution: { name: string }; accounts: FakeBank["accounts"] }[];
}

export const EXAMPLE_BANK: FakeBank = {
  bankName: "Example Bank",
  accounts: [
    { id: "ex-checking", name: "Everyday Checking", mask: "4821", subtype: "checking" },
    { id: "ex-savings", name: "Rainy Day Savings", mask: "7730", subtype: "savings" },
  ],
};

export class FakeConnector {
  /** The only keys it accepts. */
  readonly keys = { clientId: "made-up-client-id", secret: "made-up-connector-secret" };
  readonly baseUrl: string;
  readonly items = new Map<string, FakeItem>();
  readonly links = new Map<string, FakeLink>();
  /** Every endpoint called, in order. */
  readonly calls: string[] = [];
  /** How "read the bank now" is answered: null = accepted, else the refusal code. */
  refuseReads: string | null = null;
  /** Called a moment after an accepted "read the bank now", like the real one reporting what the read found. */
  onRead: ((item: FakeItem) => void) | null = null;
  private publicTokens = new Map<string, FakeItem>();
  private counter = 0;
  private signing: Promise<{ kid: string; privateKey: CryptoKey; jwk: Record<string, unknown> }>;

  /** Where its made-up login pages "live". A local trial points this at itself (see serve-local.ts). */
  hostedBase = "https://hosted.example.com";

  constructor(baseUrl = "http://127.0.0.1:1") {
    this.baseUrl = baseUrl;
    this.signing = (async () => {
      const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
      const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
      const kid = "fake-key-1";
      return { kid, privateKey: pair.privateKey, jwk: { ...jwk, alg: "ES256", kid, use: "sig", created_at: 1, expired_at: null } };
    })();
  }

  /** `fetch`, for the job. Anything not addressed to the connector is refused: a test must not reach the network. */
  fetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (!url.startsWith(this.baseUrl + "/")) throw new Error(`unexpected request to ${url}`);
    const endpoint = url.slice(this.baseUrl.length);
    const body = JSON.parse(String(init?.body ?? "{}"));
    this.calls.push(endpoint);
    const answer = await this.answer(endpoint, body);
    const { __status = 200, ...payload } = answer as any;
    return new Response(JSON.stringify(payload), { status: __status, headers: { "Content-Type": "application/json" } });
  };

  private error(code: string) {
    return { __status: 400, error_type: "INVALID_REQUEST", error_code: code, error_message: "made-up text that must never reach a log" };
  }

  private itemOf(accessToken: unknown): FakeItem | null {
    for (const item of this.items.values()) if (item.accessToken === accessToken && !item.removed) return item;
    return null;
  }

  private async answer(endpoint: string, body: any): Promise<object> {
    if (body.client_id !== this.keys.clientId || body.secret !== this.keys.secret) return this.error("INVALID_API_KEYS");
    switch (endpoint) {
      case "/institutions/get":
        return { institutions: [], total: 0 };

      case "/link/token/create": {
        if (!body.hosted_link) return this.error("INVALID_FIELD");
        const update = body.access_token ? this.itemOf(body.access_token) : null;
        if (body.access_token && !update) return this.error("INVALID_ACCESS_TOKEN");
        const token = `link-fake-${++this.counter}`;
        this.links.set(token, { token, update, webhook: String(body.webhook ?? ""), finished: false, results: [] });
        return { link_token: token, hosted_link_url: `${this.hostedBase}/${token}`, expiration: new Date(Date.now() + 30 * 60_000).toISOString() };
      }

      case "/link/token/get": {
        const link = this.links.get(body.link_token);
        if (!link) return this.error("INVALID_LINK_TOKEN");
        return { link_token: link.token, link_sessions: link.finished ? [{ link_session_id: "s1", finished_at: new Date().toISOString(), results: { item_add_results: link.results } }] : [] };
      }

      case "/item/public_token/exchange": {
        const item = this.publicTokens.get(body.public_token);
        if (!item) return this.error("INVALID_PUBLIC_TOKEN");
        // One use, like the real one.
        this.publicTokens.delete(body.public_token);
        return { access_token: item.accessToken, item_id: item.itemId };
      }

      case "/accounts/get": {
        const item = this.itemOf(body.access_token);
        if (!item) return this.error("INVALID_ACCESS_TOKEN");
        return {
          accounts: item.accounts.map((a) => ({ account_id: a.id, name: a.name, mask: a.mask, type: "depository", subtype: a.subtype, balances: { available: 100, current: 100 } })),
          item: { item_id: item.itemId, institution_name: item.bankName },
        };
      }

      case "/transactions/sync": {
        const item = this.itemOf(body.access_token);
        if (!item) return this.error("INVALID_ACCESS_TOKEN");
        if (item.error) return this.error(item.error);
        if (body.options?.include_original_description !== true) return this.error("INVALID_FIELD");
        const from = body.cursor ? Number(String(body.cursor).slice(1)) : 0;
        if (!Number.isInteger(from) || from > item.feed.length) return this.error("INVALID_FIELD");
        const pending = item.feed.slice(from);
        return {
          added: pending.flatMap((p) => p.added ?? []),
          modified: pending.flatMap((p) => p.modified ?? []),
          removed: pending.flatMap((p) => p.removed ?? []),
          // "" while there is nothing at all yet, as the real one answers.
          next_cursor: item.feed.length === 0 ? "" : `c${item.feed.length}`,
          has_more: false,
        };
      }

      case "/transactions/refresh": {
        const item = this.itemOf(body.access_token);
        if (!item) return this.error("INVALID_ACCESS_TOKEN");
        if (this.refuseReads) return this.error(this.refuseReads);
        this.onRead?.(item);
        return { request_id: "r" };
      }

      case "/item/get": {
        const item = this.itemOf(body.access_token);
        if (!item) return this.error("INVALID_ACCESS_TOKEN");
        return { item: { item_id: item.itemId, institution_name: item.bankName, error: item.error ? { error_code: item.error, error_message: "made-up text" } : null }, status: {} };
      }

      case "/item/remove": {
        const item = this.itemOf(body.access_token);
        if (!item) return this.error("ITEM_NOT_FOUND");
        item.removed = true;
        return { request_id: "r" };
      }

      case "/webhook_verification_key/get": {
        const signing = await this.signing;
        return body.key_id === signing.kid ? { key: signing.jwk } : this.error("INVALID_WEBHOOK_VERIFICATION_KEY_ID");
      }

      default:
        return this.error("NOT_FOUND");
    }
  }

  // ── What a test (or the local server) makes happen ──

  /** The "user" finishes the bank login on a hosted page. Returns the report the connector then sends. */
  finishLogin(token: string, bank: FakeBank = EXAMPLE_BANK): { report: object; item: FakeItem | null } {
    const link = this.links.get(token);
    if (!link) throw new Error(`no login page ${token}`);
    link.finished = true;
    if (link.update) {
      // Update mode: the same connection, repaired. Nothing to trade.
      link.update.error = null;
      return { report: { webhook_type: "LINK", webhook_code: "SESSION_FINISHED", status: "success", link_session_id: "s1", link_token: token, public_tokens: [], environment: "sandbox" }, item: link.update };
    }
    const n = ++this.counter;
    const item: FakeItem = { ...bank, accounts: bank.accounts.map((a) => ({ ...a, id: `${a.id}-${n}` })), itemId: `item-fake-${n}`, accessToken: `access-fake-${n}`, feed: [], error: null, removed: false };
    this.items.set(item.itemId, item);
    const publicToken = `public-fake-${n}`;
    this.publicTokens.set(publicToken, item);
    link.results.push({ public_token: publicToken, institution: { name: item.bankName }, accounts: item.accounts });
    return { report: { webhook_type: "LINK", webhook_code: "SESSION_FINISHED", status: "success", link_session_id: "s1", link_token: token, public_tokens: [publicToken], environment: "sandbox" }, item };
  }

  /** The bank has something new for this connection. Returns the report the connector sends. */
  feed(itemId: string, changes: ConnectorChanges): object {
    const item = this.items.get(itemId);
    if (!item) throw new Error(`no connection ${itemId}`);
    item.feed.push(changes);
    return { webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: itemId, environment: "sandbox" };
  }

  /** A report as the connector sends it: the raw body and the signature header. */
  async sign(report: object, options: { at?: number; tamper?: boolean } = {}): Promise<{ body: string; headers: Record<string, string> }> {
    const signing = await this.signing;
    // Two spaces, as the connector's own bodies are written (its hash is over the exact text).
    const body = JSON.stringify(report, null, 2);
    const hash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))).toString("hex");
    const head = base64url(new TextEncoder().encode(JSON.stringify({ alg: "ES256", kid: signing.kid, typ: "JWT" })));
    const claims = base64url(new TextEncoder().encode(JSON.stringify({ iat: Math.floor((options.at ?? Date.now()) / 1000), request_body_sha256: hash })));
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signing.privateKey, new TextEncoder().encode(`${head}.${claims}`));
    return {
      body: options.tamper ? body.replace("sandbox", "production") : body,
      headers: { "Content-Type": "application/json", "Plaid-Verification": `${head}.${claims}.${base64url(signature)}` },
    };
  }
}
