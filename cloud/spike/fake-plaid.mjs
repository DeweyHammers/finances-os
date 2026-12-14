#!/usr/bin/env node
// A stand-in for the connector, for testing bank-check.mjs on this PC with no
// account and no bank:
//
//   node cloud/spike/fake-plaid.mjs --port 18090
//
// It answers the endpoints the script calls, in the shapes Plaid's docs
// give (read Dec 8 2026), and plays one small story across eleven checks,
// shaped like what the real connector did in its first days:
//   1  two posted purchases and a pending one
//   2  the pending one posts at a different amount (a tip); a new pending one
//   3  that one posts at the same amount; a third pending one
//   4  the third posts at the same amount
//   5  two pending ones of the SAME amount, made on two days
//   6  two posted ones that name pending ids from before the job was
//      watching — one of them with that same amount — are NEW, and the two
//      pending ones must stay remembered
//   7  the second day's one posts   8  the first day's one posts
//   9  a hold appears as pending    10 the hold is released: it is taken
//      away and nothing posts       11 nothing new
// ALL DATA IS MADE UP. It is not a faithful Plaid: it proves the script's
// plumbing, not Plaid's behaviour — the real run is the proof of that.

import http from "node:http";
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";

const portArg = process.argv.indexOf("--port");
const PORT = portArg > -1 ? Number(process.argv[portArg + 1]) : 18090;

// Optional: --key <service-account.json> (a THROWAWAY key made for the test).
// With it the token stand-in also verifies the JWT's signature, which is the
// one thing the real service would refuse and the shape check cannot see.
const keyArg = process.argv.indexOf("--key");
const VERIFY_KEY = keyArg > -1 ? createPublicKey(JSON.parse(readFileSync(process.argv[keyArg + 1], "utf8")).private_key) : null;

// How the stand-in answers "read the bank now" (/transactions/refresh) and
// what it says about the connection (/item/get), for the Dec 9 2026 checks:
//   (nothing)      the request is accepted; two seconds later the "bank" has
//                  been read and the webhook address gets SYNC_UPDATES_AVAILABLE
//   --no-refresh   the plan does not include the call (INVALID_PRODUCT)
//   --stuck        a connection that cannot be read without the user: the
//                  request is accepted, the read FAILS, the item carries an error
const NO_REFRESH = process.argv.includes("--no-refresh");
const STUCK = process.argv.includes("--stuck");

let linkPolls = 0; // the "user" finishes the bank login after two polls

// The connection's state. The "last read" time stands still until something
// reads the "bank" again — like the real one, and unlike this file's first
// version, which answered "just now" every time.
let lastSuccess = new Date().toISOString();
let lastFail = null;
let webhookUrl = ""; // set by /item/webhook/update
let lastWebhook = null; // { sent_at, code_sent }

/** Send one webhook to the registered address, the way the connector does. */
function sendWebhook(type, code, extra = {}) {
  if (!webhookUrl) return;
  lastWebhook = { sent_at: new Date().toISOString(), code_sent: code };
  fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ webhook_type: type, webhook_code: code, item_id: "item-fake-1", environment: "sandbox", ...extra }),
  }).catch((e) => console.error(`could not deliver ${code}: ${e.message}`));
}

/** A transaction in Plaid's shape. Positive amount = money OUT. */
function txn(id, overrides) {
  return {
    transaction_id: id,
    account_id: "acc-checking",
    pending: false,
    pending_transaction_id: null,
    amount: 10,
    date: "2026-10-02",
    authorized_date: "2026-10-01",
    authorized_datetime: null,
    name: "CORNER MARKET",
    merchant_name: "Corner Market",
    original_description: "PURCHASE AUTHORIZED ON 10/01 CORNER MARKET #12 ANYTOWN",
    counterparties: [{ name: "Corner Market", type: "merchant" }],
    payment_channel: "in store",
    personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_SUPERSTORES" },
    ...overrides,
  };
}

// The story, one entry per cursor the script may send.
const PAGES = {
  "": {
    added: [
      txn("t1", { amount: 42.1 }),
      txn("t2", { amount: -700, name: "ACME PAYROLL", merchant_name: null, counterparties: [], original_description: "ACME PAYROLL DIRECT DEP", personal_finance_category: { primary: "INCOME", detailed: "INCOME_WAGES" } }),
      txn("t3-pending", { pending: true, amount: 30, name: "DINER", merchant_name: "Diner", date: "2026-10-03", authorized_date: "2026-10-03" }),
    ],
    modified: [],
    removed: [],
    next_cursor: "c1",
  },
  c1: {
    // The pending one posts: removed, and added again under a new id that
    // points back — with the tip on top.
    added: [
      txn("t3-posted", { pending_transaction_id: "t3-pending", amount: 36, name: "DINER", merchant_name: "Diner", date: "2026-10-04", authorized_date: "2026-10-03" }),
      txn("t4-pending", { pending: true, amount: 55.25, name: "FUEL STOP", merchant_name: null, counterparties: [] }),
    ],
    modified: [],
    removed: [{ transaction_id: "t3-pending", account_id: "acc-checking" }],
    next_cursor: "c2",
  },
  c2: {
    // Posts at the same amount and points back: nothing the user has not heard of.
    added: [
      txn("t4-posted", { pending_transaction_id: "t4-pending", amount: 55.25, name: "FUEL STOP", merchant_name: null, counterparties: [] }),
      txn("t5-pending", { pending: true, amount: 12, name: "BAKERY", merchant_name: "Bakery" }),
    ],
    modified: [],
    removed: [{ transaction_id: "t4-pending", account_id: "acc-checking" }],
    next_cursor: "c3",
  },
  c3: {
    added: [txn("t5-posted", { pending_transaction_id: "t5-pending", amount: 12, name: "BAKERY", merchant_name: "Bakery" })],
    modified: [],
    removed: [{ transaction_id: "t5-pending", account_id: "acc-checking" }],
    next_cursor: "c4",
  },
  c4: {
    added: [
      txn("t7-pending", { pending: true, amount: 4.5, date: "2026-10-03", authorized_date: "2026-10-03", name: "JUICE BAR", merchant_name: "Juice Bar" }),
      txn("t8-pending", { pending: true, amount: 4.5, date: "2026-10-04", authorized_date: "2026-10-04", name: "JUICE BAR", merchant_name: "Juice Bar" }),
    ],
    modified: [],
    removed: [],
    next_cursor: "c5",
  },
  c5: {
    // Both name a pending one from before the job was watching. One has the
    // very amount of the two pending ones: it must NOT use either of them up.
    added: [
      txn("t0-posted", { pending_transaction_id: "t0-pending-before-start", amount: 4.5, date: "2026-10-04", name: "JUICE BAR", merchant_name: "Juice Bar" }),
      txn("t9-posted", { pending_transaction_id: "t9-pending-before-start", amount: -150, date: "2026-10-04", name: "TRANSFER IN", merchant_name: null, counterparties: [], personal_finance_category: { primary: "TRANSFER_IN", detailed: "TRANSFER_IN_ACCOUNT_TRANSFER" } }),
    ],
    modified: [],
    removed: [
      { transaction_id: "t0-pending-before-start", account_id: "acc-checking" },
      { transaction_id: "t9-pending-before-start", account_id: "acc-checking" },
    ],
    next_cursor: "c6",
  },
  c6: {
    added: [txn("t8-posted", { pending_transaction_id: "t8-pending", amount: 4.5, date: "2026-10-06", name: "JUICE BAR", merchant_name: "Juice Bar" })],
    modified: [],
    removed: [{ transaction_id: "t8-pending", account_id: "acc-checking" }],
    next_cursor: "c7",
  },
  c7: {
    added: [txn("t7-posted", { pending_transaction_id: "t7-pending", amount: 4.5, date: "2026-10-05", name: "JUICE BAR", merchant_name: "Juice Bar" })],
    modified: [],
    removed: [{ transaction_id: "t7-pending", account_id: "acc-checking" }],
    next_cursor: "c8",
  },
  c8: {
    added: [
      txn("t10-pending", { pending: true, amount: 75, name: "FUEL STOP", merchant_name: null, counterparties: [] }),
      // The two the user's bank app used to announce, in made-up wording.
      txn("t11", { amount: 12.5, name: "OVERDRAFT PROTECTION ADVANCE FEE", merchant_name: null, counterparties: [], original_description: "OVERDRAFT PROTECTION ADVANCE FEE", personal_finance_category: { primary: "BANK_FEES", detailed: "BANK_FEES_OVERDRAFT_FEES" } }),
      txn("t12", { amount: 200, name: "DEPOSITED ITEM RETURNED", merchant_name: null, counterparties: [], original_description: "DEPOSITED ITEM RETURNED UNPAID", personal_finance_category: { primary: "TRANSFER_OUT", detailed: "TRANSFER_OUT_ACCOUNT_TRANSFER" } }),
    ],
    modified: [],
    removed: [],
    next_cursor: "c9",
  },
  c9: {
    // A released hold: taken away, and nothing posts in its place.
    added: [],
    modified: [],
    removed: [{ transaction_id: "t10-pending", account_id: "acc-checking" }],
    next_cursor: "c10",
  },
  c10: { added: [], modified: [], removed: [], next_cursor: "c10" },
};

// The checking account's balance as each step's answer reports it (made up;
// the test's limit is $100): comfortable → under the limit (step 5: said
// once) → back above it → under it again (step 7: said again) → still under
// (step 8: NOT said again) → below zero (step 9: said) → still below (not
// said). A step that is not listed reports no accounts at all.
const BALANCES = { "": 900, c1: 860, c2: 800, c3: 790, c4: 90, c5: 240, c6: 60, c7: 55, c8: -232.5, c9: -232.5 };

// What the cloud job sent to the stand-in push service, for the test to read.
const pushes = [];

const ROUTES = {
  "/link/token/create": (body) => {
    // Hosted Link is requested by sending a `hosted_link` object.
    if (!body.hosted_link) return error("INVALID_FIELD", "hosted_link missing");
    linkPolls = 0;
    return {
      link_token: "link-fake-1",
      hosted_link_url: `http://127.0.0.1:${PORT}/hl/fake`,
      expiration: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      request_id: "req-1",
    };
  },
  "/link/token/get": () => {
    linkPolls += 1;
    if (linkPolls < 3) return { link_sessions: [], request_id: "req-2" };
    return {
      link_sessions: [
        {
          link_session_id: "session-1",
          started_at: new Date().toISOString(),
          finished_at: new Date().toISOString(),
          results: { item_add_results: [{ public_token: "public-fake-1" }] },
        },
      ],
      request_id: "req-2",
    };
  },
  "/item/public_token/exchange": (body) =>
    body.public_token === "public-fake-1"
      ? { access_token: "access-fake-1", item_id: "item-fake-1", request_id: "req-3" }
      : error("INVALID_PUBLIC_TOKEN", "unknown public token"),
  "/transactions/sync": (body) => {
    const page = PAGES[body.cursor ?? ""];
    if (!page) return error("INVALID_FIELD", "unknown cursor");
    const available = BALANCES[body.cursor ?? ""];
    return {
      ...page,
      has_more: false,
      transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
      // Like the real one: the accounts the answer's transactions belong to,
      // with their balance — and a savings account, which must never alert.
      accounts:
        available === undefined
          ? []
          : [
              { account_id: "acc-checking", type: "depository", subtype: "checking", name: "Everyday", mask: "0000", balances: { available, current: available, iso_currency_code: "USD" } },
              { account_id: "acc-savings", type: "depository", subtype: "savings", name: "Rainy Day", mask: "1111", balances: { available: 5, current: 5, iso_currency_code: "USD" } },
            ],
      request_id: "req-4",
    };
  },
  "/item/get": () => ({
    item: {
      item_id: "item-fake-1",
      webhook: webhookUrl,
      update_type: STUCK ? "user_present_required" : "background",
      // An error appears on the item once a read has failed.
      error:
        STUCK && lastFail
          ? { error_type: "ITEM_ERROR", error_code: "ITEM_LOGIN_REQUIRED", error_message: "made-up text that must never reach a log" }
          : null,
    },
    status: {
      transactions: { last_successful_update: lastSuccess, last_failed_update: lastFail },
      last_webhook: lastWebhook,
    },
    request_id: "req-5",
  }),
  // "Read the bank now." The real call answers when the read is done or
  // under way; here the read "finishes" two seconds later.
  "/transactions/refresh": () => {
    if (NO_REFRESH) {
      return {
        __status: 400,
        error_type: "INVALID_INPUT",
        error_code: "INVALID_PRODUCT",
        error_message: 'client is not authorized to access the following products: ["transactions_refresh"]',
      };
    }
    setTimeout(() => {
      if (STUCK) {
        lastFail = new Date().toISOString();
        sendWebhook("ITEM", "ERROR", { error: { error_type: "ITEM_ERROR", error_code: "ITEM_LOGIN_REQUIRED" } });
      } else {
        lastSuccess = new Date().toISOString();
        sendWebhook("TRANSACTIONS", "SYNC_UPDATES_AVAILABLE", { initial_update_complete: true, historical_update_complete: true });
      }
    }, 2000);
    return { request_id: "req-8" };
  },
  "/item/remove": () => ({ request_id: "req-6" }),
  // Like the real one: a changed webhook address is acknowledged by a webhook
  // sent TO that address — the first proof that the cloud job's door works.
  "/item/webhook/update": (body) => {
    webhookUrl = body.webhook;
    setTimeout(() => sendWebhook("ITEM", "WEBHOOK_UPDATE_ACKNOWLEDGED", { new_webhook_url: body.webhook }), 100);
    return { item: { item_id: "item-fake-1", webhook: body.webhook }, request_id: "req-7" };
  },
};

/** Plaid's error body. */
function error(code, message) {
  return { __status: 400, error_type: "INVALID_REQUEST", error_code: code, error_message: message };
}

/**
 * Stand-ins for Google's token address and the push service (spike check 3).
 * They check the SHAPE of what the job sends — a three-part RS256 JWT with
 * the right claims, a bearer token, one device, a title and a body — not the
 * signature, unless the test's own key was passed with --key. Returns null
 * for any other request.
 */
function googleStandIn(req, raw) {
  if (req.method === "GET" && req.url === "/_pushes") return pushes;
  if (req.method !== "POST") return null;
  if (req.url === "/token") {
    const form = new URLSearchParams(raw);
    const parts = (form.get("assertion") ?? "").split(".");
    const decode = (part) => JSON.parse(Buffer.from(part ?? "", "base64url").toString("utf8") || "{}");
    const claims = parts.length === 3 ? decode(parts[1]) : {};
    const ok =
      form.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer" &&
      parts.length === 3 &&
      decode(parts[0]).alg === "RS256" &&
      claims.aud === "https://oauth2.googleapis.com/token" &&
      claims.scope === "https://www.googleapis.com/auth/firebase.messaging" &&
      claims.exp - claims.iat === 3600 &&
      parts[2].length > 300 && // an RSA-2048 signature, base64url
      (!VERIFY_KEY || verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), VERIFY_KEY, Buffer.from(parts[2], "base64url")));
    return ok
      ? { access_token: "fake-google-token", expires_in: 3600, token_type: "Bearer" }
      : { __status: 400, error: "invalid_grant" };
  }
  const send = /^\/v1\/projects\/([^/]+)\/messages:send$/.exec(req.url);
  if (send) {
    const message = JSON.parse(raw || "{}").message ?? {};
    if (req.headers.authorization !== "Bearer fake-google-token") return { __status: 401, error: { status: "UNAUTHENTICATED" } };
    // A token the real service would no longer know.
    if (message.token === "gone-token-0000000000000") {
      return { __status: 404, error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } };
    }
    pushes.push({ project: send[1], title: message.notification?.title, body: message.notification?.body, priority: message.android?.priority });
    return { name: `projects/${send[1]}/messages/fake-1` };
  }
  return null;
}

http
  .createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const google = googleStandIn(req, raw);
      if (google) {
        const { __status = 200, ...body } = Array.isArray(google) ? { list: google } : google;
        res.writeHead(__status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(Array.isArray(google) ? google : body));
        return;
      }
      const route = ROUTES[req.url];
      let answer;
      if (req.method !== "POST" || !route) {
        answer = error("NOT_FOUND", `no such endpoint: ${req.url}`);
      } else {
        const body = raw ? JSON.parse(raw) : {};
        // Like the real thing: every call must carry the keys.
        answer = body.client_id && body.secret ? route(body) : error("MISSING_FIELDS", "client_id / secret missing");
      }
      const { __status = 200, ...json } = answer;
      res.writeHead(__status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(json));
    });
  })
  .listen(PORT, "127.0.0.1", () => console.log(`fake connector on http://127.0.0.1:${PORT}`));
