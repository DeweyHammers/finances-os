#!/usr/bin/env node
// A stand-in for the connector, for testing bank-check.mjs on this PC with no
// account and no bank:
//
//   node cloud/spike/fake-plaid.mjs --port 18090
//
// It answers the six endpoints the script calls, in the shapes Plaid's docs
// give (read Dec 8 2026), and plays one small story across three checks:
// two posted purchases and a pending one → the pending one posts at a
// different amount (a tip) while a new pending one appears → nothing new.
// ALL DATA IS MADE UP. It is not a faithful Plaid: it proves the script's
// plumbing, not Plaid's behaviour — the real run is the proof of that.

import http from "node:http";

const portArg = process.argv.indexOf("--port");
const PORT = portArg > -1 ? Number(process.argv[portArg + 1]) : 18090;

let linkPolls = 0; // the "user" finishes the bank login after two polls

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
    ...overrides,
  };
}

// The story, one entry per cursor the script may send.
const PAGES = {
  "": {
    added: [
      txn("t1", { amount: 42.1 }),
      txn("t2", { amount: -700, name: "ACME PAYROLL", merchant_name: null, counterparties: [], original_description: "ACME PAYROLL DIRECT DEP" }),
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
  c2: { added: [], modified: [], removed: [], next_cursor: "c2" },
};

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
    return {
      ...page,
      has_more: false,
      transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
      accounts: [{ account_id: "acc-checking", type: "depository", subtype: "checking", name: "Everyday", mask: "0000" }],
      request_id: "req-4",
    };
  },
  "/item/get": () => ({
    item: { item_id: "item-fake-1" },
    status: { transactions: { last_successful_update: new Date().toISOString(), last_failed_update: null } },
    request_id: "req-5",
  }),
  "/item/remove": () => ({ request_id: "req-6" }),
};

/** Plaid's error body. */
function error(code, message) {
  return { __status: 400, error_type: "INVALID_REQUEST", error_code: code, error_message: message };
}

http
  .createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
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
