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
import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";

const portArg = process.argv.indexOf("--port");
const PORT = portArg > -1 ? Number(process.argv[portArg + 1]) : 18090;

// Optional: --key <service-account.json> (a THROWAWAY key made for the test).
// With it the token stand-in also verifies the JWT's signature, which is the
// one thing the real service would refuse and the shape check cannot see.
const keyArg = process.argv.indexOf("--key");
const VERIFY_KEY = keyArg > -1 ? createPublicKey(JSON.parse(readFileSync(process.argv[keyArg + 1], "utf8")).private_key) : null;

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
  // Like the real one: a changed webhook address is acknowledged by a webhook
  // sent TO that address — the first proof that the cloud job's door works.
  "/item/webhook/update": (body) => {
    setTimeout(() => {
      fetch(body.webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          webhook_type: "ITEM",
          webhook_code: "WEBHOOK_UPDATE_ACKNOWLEDGED",
          item_id: "item-fake-1",
          new_webhook_url: body.webhook,
          environment: "sandbox",
        }),
      }).catch((e) => console.error(`could not deliver the acknowledgement: ${e.message}`));
    }, 100);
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
