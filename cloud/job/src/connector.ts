/**
 * connector.ts — the ONE file of the cloud job that knows the bank connector
 * (plans/bank-import.md → "Risks": "the connector sits behind one small
 * interface so that swapping it is a day's work, not a rewrite").
 *
 * Everything the job asks of the connector is a method of `Connector`; the
 * only implementation is Plaid's (`createPlaidConnector`). The transactions
 * themselves are passed through in the connector's own shape, because the
 * matching module has its own single reader for them
 * (renderer/lib/bank-matching.ts → readConnectorTransaction).
 *
 * The request and answer shapes were read from Plaid's documentation on
 * Dec 8 2026 (the spike) and Dec 19 2026 (Hosted Link's webhook, the webhook
 * signature, update mode, /accounts/get). What the spike proved on a real
 * connection: /transactions/sync and its pointer from a posted transaction
 * to its pending one, /transactions/refresh on the free plan, /item/get, the
 * hosted login page. NOT yet run against the real connector: the
 * SESSION_FINISHED webhook, /accounts/get, update mode, /item/remove.
 *
 * A failure is a `ConnectorError` carrying the connector's own error CODE
 * (ITEM_LOGIN_REQUIRED, INVALID_API_KEYS, …) and never its message text: the
 * code is safe to log and to store, the text may quote things that are not.
 */
import type { ConnectorChanges, ConnectorRemoved, ConnectorTransaction } from "../../../renderer/lib/bank-matching";

export interface ConnectorKeys {
  clientId: string;
  secret: string;
}

export class ConnectorError extends Error {
  constructor(
    /** The connector's own code, or "HTTP 503" / "UNREACHABLE" when it gave none. */
    public readonly code: string,
    public readonly endpoint: string,
  ) {
    super(`${endpoint}: ${code}`);
    this.name = "ConnectorError";
  }
}

/** A bank account as the connector lists it. */
export interface ConnectorAccount {
  id: string;
  name: string;
  /** The last digits the bank shows ("4821"), or "". */
  mask: string;
  /** "checking", "savings", "credit card" …, or "". */
  subtype: string;
}

/** One finished bank login of a hosted page. */
export interface LoginResult {
  /** The one-time token to trade for the connection's read-only token. */
  publicToken: string;
  bankName: string | null;
  accounts: ConnectorAccount[];
}

export interface LoginState {
  /** A session of the page ended (with or without a bank). */
  finished: boolean;
  /** … and at least one of them was gone through, not just closed. */
  completed: boolean;
  results: LoginResult[];
}

export interface ChangesAnswer extends Required<Pick<ConnectorChanges, "added" | "modified" | "removed">> {
  added: ConnectorTransaction[];
  modified: ConnectorTransaction[];
  removed: ConnectorRemoved[];
  /** Where the next question starts. "" while the connector has nothing yet. */
  cursor: string;
  /** Requests it took (one per page). */
  calls: number;
  /**
   * The balances that came with the answer: only of accounts that HAVE
   * something new (an account nothing happened in is not in the answer at
   * all — which is fine: its balance has not moved).
   */
  balances: ConnectorBalance[];
}

/**
 * An account's balance as the connector last read it — for the balance alert,
 * and for the balance check (the bank's number beside the app's own, see
 * renderer/lib/bank-balance.ts).
 */
export interface ConnectorBalance {
  accountId: string;
  /** "checking", "savings" …, or "". */
  subtype: string;
  /** Signed cents. "Available" when the bank gives it (that counts pending purchases), else "current". */
  cents: number;
  /**
   * The two numbers a bank has, each as given (null = the bank gave none):
   * "available" counts purchases that are still pending, "current" is what
   * has posted. The balance check needs both, because the app's own ledger
   * has both too (every row / the rows that are no longer pending).
   */
  availableCents: number | null;
  currentCents: number | null;
}

export interface Connector {
  /** Throws `ConnectorError` unless the connector accepts these keys. */
  checkKeys(): Promise<void>;
  /**
   * A hosted login page. Without `accessToken`: a NEW bank; the connector
   * reports to `webhook` when the page is done. With it: the same page in its
   * "update" form for a connection that needs a new login.
   */
  startLogin(input: { userId: string; webhook: string; accessToken?: string }): Promise<{ token: string; url: string }>;
  /** What became of a hosted login page (the net for a report that never arrived). */
  readLogin(token: string): Promise<LoginState>;
  /** Trade a finished login for the connection: its id and its read-only token. */
  exchange(publicToken: string): Promise<{ connectionId: string; accessToken: string }>;
  /** The bank's name and the accounts of a connection. */
  describe(accessToken: string): Promise<{ bankName: string | null; accounts: ConnectorAccount[] }>;
  /** Everything that changed since `cursor` (null = from the beginning). */
  changes(accessToken: string, cursor: string | null): Promise<ChangesAnswer>;
  /** Ask the connector to read the bank now. What it finds is reported to the webhook. */
  askForRead(accessToken: string): Promise<void>;
  /** The connection's own error code, or null when it is fine. */
  connectionError(accessToken: string): Promise<string | null>;
  /** The connector forgets the connection; its token stops working. */
  remove(accessToken: string): Promise<void>;
  /** The public key a webhook was signed with, as a JWK. */
  webhookKey(keyId: string): Promise<Record<string, unknown>>;
}

/** The connector's two real addresses. Anything else is refused (see `connectorBaseUrl`). */
const PLAID_HOSTS = ["https://production.plaid.com", "https://sandbox.plaid.com"];

/**
 * The connector's address: its production one unless the job's settings name
 * another. The keys and bank tokens are sent there with every request, so the
 * only other values accepted are the connector's own sandbox and THIS machine
 * (a local test against the stand-in) — never an arbitrary host.
 */
export function connectorBaseUrl(configured: string | undefined): string {
  const url = (configured || PLAID_HOSTS[0]).replace(/\/+$/, "");
  const host = new URL(url).hostname;
  const local = host === "127.0.0.1" || host === "localhost";
  if (!local && !PLAID_HOSTS.includes(url)) throw new Error("The connector's address is not the connector's.");
  return url;
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** Only the connector's UPPER_CASE codes are ever kept. */
const codeOf = (value: unknown): string | null => (typeof value === "string" && /^[A-Z0-9_]{1,60}$/.test(value) ? value : null);

function readAccounts(list: unknown, idField: "id" | "account_id"): ConnectorAccount[] {
  if (!Array.isArray(list)) return [];
  const accounts: ConnectorAccount[] = [];
  for (const raw of list) {
    const id = text(raw?.[idField]);
    if (!id) continue;
    accounts.push({
      id,
      name: text(raw.name).replace(/\s+/g, " ").trim().slice(0, 60) || "Account",
      // Digits only, at most the last four: this ends up on a screen.
      mask: text(raw.mask).replace(/\D/g, "").slice(-4),
      subtype: text(raw.subtype).slice(0, 40),
    });
  }
  return accounts;
}

/** The longest a change feed is followed in one run: ten pages of 500. A runaway loop must not eat the run's request limit. */
const MAX_PAGES = 10;

export function createPlaidConnector(baseUrl: string, keys: ConnectorKeys, fetcher: typeof fetch): Connector {
  async function call(endpoint: string, body: Record<string, unknown>): Promise<any> {
    let response: Response;
    try {
      response = await fetcher(`${baseUrl}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: keys.clientId, secret: keys.secret, ...body }),
      });
    } catch {
      throw new ConnectorError("UNREACHABLE", endpoint);
    }
    const json: any = await response.json().catch(() => ({}));
    if (!response.ok || json?.error_code) throw new ConnectorError(codeOf(json?.error_code) ?? `HTTP ${response.status}`, endpoint);
    return json;
  }

  return {
    async checkKeys() {
      // The cheapest call that needs valid keys and nothing else.
      await call("/institutions/get", { count: 1, offset: 0, country_codes: ["US"] });
    },

    async startLogin({ userId, webhook, accessToken }) {
      const body: Record<string, unknown> = {
        client_name: "Finances OS",
        language: "en",
        country_codes: ["US"],
        user: { client_user_id: userId },
        // An empty object is what asks for the hosted page.
        hosted_link: {},
      };
      if (accessToken) {
        // Update mode: the existing connection, no products. (The connector
        // ignores `webhook` here: the connection keeps the one it has.)
        body.access_token = accessToken;
      } else {
        body.products = ["transactions"];
        body.webhook = webhook;
      }
      const answer = await call("/link/token/create", body);
      const token = text(answer.link_token);
      const url = text(answer.hosted_link_url);
      if (!token || !url) throw new ConnectorError("NO_HOSTED_PAGE", "/link/token/create");
      return { token, url };
    },

    async readLogin(token) {
      const answer = await call("/link/token/get", { link_token: token });
      const sessions: any[] = Array.isArray(answer.link_sessions) ? answer.link_sessions : [];
      const results: LoginResult[] = [];
      let finished = false;
      let completed = false;
      for (const session of sessions) {
        if (session?.finished_at) {
          finished = true;
          // `exit` (once `on_exit`) is there only when the user left without finishing.
          if (!session.exit && !session.on_exit) completed = true;
        }
        for (const added of session?.results?.item_add_results ?? []) {
          const publicToken = text(added?.public_token);
          if (!publicToken) continue;
          results.push({
            publicToken,
            bankName: text(added?.institution?.name).trim().slice(0, 80) || null,
            accounts: readAccounts(added?.accounts, "id"),
          });
        }
      }
      return { finished, completed, results };
    },

    async exchange(publicToken) {
      const answer = await call("/item/public_token/exchange", { public_token: publicToken });
      const connectionId = text(answer.item_id);
      const accessToken = text(answer.access_token);
      if (!connectionId || !accessToken) throw new ConnectorError("NO_TOKEN", "/item/public_token/exchange");
      return { connectionId, accessToken };
    },

    async describe(accessToken) {
      const answer = await call("/accounts/get", { access_token: accessToken });
      return {
        bankName: text(answer.item?.institution_name).trim().slice(0, 80) || null,
        accounts: readAccounts(answer.accounts, "account_id"),
      };
    },

    async changes(accessToken, cursor) {
      const start = cursor || null;
      // The connector's rule: when the data changes while it is being paged
      // through, begin again from the cursor the loop started with.
      for (let attempt = 0; ; attempt++) {
        const out: ChangesAnswer = { added: [], modified: [], removed: [], cursor: start ?? "", calls: 0, balances: [] };
        const balances = new Map<string, ConnectorBalance>();
        let at = start;
        try {
          for (let page = 0; page < MAX_PAGES; page++) {
            const body: Record<string, unknown> = {
              access_token: accessToken,
              count: 500,
              // The bank's own line: what a rule's specific key is read from.
              options: { include_original_description: true },
            };
            if (at) body.cursor = at;
            const answer = await call("/transactions/sync", body);
            out.calls += 1;
            out.added.push(...(Array.isArray(answer.added) ? answer.added : []));
            out.modified.push(...(Array.isArray(answer.modified) ? answer.modified : []));
            out.removed.push(...(Array.isArray(answer.removed) ? answer.removed : []));
            // The answer also describes the accounts its transactions belong to, balance included.
            for (const account of Array.isArray(answer.accounts) ? answer.accounts : []) {
              const accountId = text(account?.account_id);
              const cents = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) : null);
              const availableCents = cents(account?.balances?.available);
              const currentCents = cents(account?.balances?.current);
              const amount = availableCents ?? currentCents;
              if (!accountId || amount === null) continue;
              balances.set(accountId, { accountId, subtype: text(account.subtype).slice(0, 40), cents: amount, availableCents, currentCents });
            }
            at = text(answer.next_cursor);
            out.cursor = at;
            if (!answer.has_more) break;
          }
          out.balances = [...balances.values()];
          return out;
        } catch (error) {
          const mutated = error instanceof ConnectorError && error.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION";
          if (!mutated || attempt >= 1) throw error;
        }
      }
    },

    async askForRead(accessToken) {
      await call("/transactions/refresh", { access_token: accessToken });
    },

    async connectionError(accessToken) {
      const answer = await call("/item/get", { access_token: accessToken });
      return codeOf(answer.item?.error?.error_code);
    },

    async remove(accessToken) {
      await call("/item/remove", { access_token: accessToken });
    },

    async webhookKey(keyId) {
      const answer = await call("/webhook_verification_key/get", { key_id: keyId });
      if (!answer.key || typeof answer.key !== "object") throw new ConnectorError("NO_KEY", "/webhook_verification_key/get");
      return answer.key as Record<string, unknown>;
    },
  };
}
