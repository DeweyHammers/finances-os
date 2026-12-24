import express, { Request, Response, NextFunction } from "express";
import { getStore } from "../shared/db";
import { transformBody, type BatchOperation } from "../shared/data";
import {
  BackupError,
  createBackup,
  getAppMeta,
  listBackups,
} from "./meta";
import {
  SandboxError,
  discardSandbox,
  enterSandbox,
  getSandboxStatus,
  keepSandbox,
} from "./sandbox";
import {
  SyncError,
  connectSync,
  disconnectSync,
  exportDatabase,
  getSyncStatus,
  importDatabase,
  enterDataRoute,
  noteLocalWrite,
  probeRemote,
  syncNow,
  resolveConflict,
  writeBlockReason,
} from "./sync";
import {
  BankError,
  checkBankConnections,
  forgetBankJob,
  getBankJobFacts,
  getBankStatus,
  handDatabaseToJob,
  reconnectBank,
  refreshBankJobDatabase,
  removeBank,
  saveBankJobSettings,
  saveConnectorKeys,
  savePushKey,
  sendTestPush,
  setUpBankJob,
  startBankConnection,
} from "./bank";
import fs from "fs";
import os from "os";
import path from "path";

// ── Network exposure ──
// This server fronts the whole finance database with no auth, so it must only
// be reachable by the app's own renderer:
//   1. It listens on the IPv4 loopback only (see startServer) — never on the
//      LAN. The renderer calls http://127.0.0.1:5858 explicitly (providers.tsx)
//      so `localhost` resolving to ::1 can't miss the listener.
//   2. Browser requests must come from an allowed Origin (isAllowedOrigin).
//      CORS headers alone aren't enough: a random website could still fire
//      "simple" POSTs blind, so disallowed origins get a 403 before any route.
//   3. The Host header must name the loopback (isAllowedHost) — blocks DNS
//      rebinding, where a hostile domain re-resolves to 127.0.0.1 and reads
//      data with same-origin GETs (which carry no Origin header).
// Requests with NO Origin header (curl, scripts, same-origin GETs) are allowed:
// they can only come from this machine since we're bound to loopback.
export const API_HOST = "127.0.0.1";
export const API_PORT = 5858;

/**
 * Origins allowed to call the API from a browser context.
 *  - `app://…` — the PROD renderer, served by electron-serve on the privileged
 *    `app` scheme (main.ts loads `app://./`, serialized origin `app://.`).
 *  - `http://localhost:<port>` / `http://127.0.0.1:<port>` — the Nextron dev
 *    renderer (`next dev`, port 8888 by default but overridable via argv).
 *    Only honored outside production.
 */
export function isAllowedOrigin(origin: string, isProd: boolean): boolean {
  if (origin.startsWith("app://")) return true;
  if (!isProd && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return true;
  // Hosted mode (server/index.ts): the UI is served from the same origin as
  // the API, so its requests carry that origin. Only the hosts the operator
  // listed are accepted; https only once NODE_ENV=production.
  for (const host of publicHosts()) {
    if (origin === `https://${host}`) return true;
    if (!isProd && origin === `http://${host}`) return true;
  }
  return false;
}

/**
 * Hosts (host or host:port, exact match) the server may be reached as when it
 * runs in hosted mode — set by server/index.ts from FINANCES_OS_PUBLIC_HOSTS.
 * Empty in the Electron app, where only the loopback is ever allowed.
 */
export function publicHosts(): string[] {
  return (process.env.FINANCES_OS_PUBLIC_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Port the server is actually listening on. `startServer(port)` records it so
 * the Host check below matches a non-default port (the demo server can run on
 * another port while the installed app owns 5858); until then it is API_PORT.
 */
let listeningPort = API_PORT;

/** Host header must point at the loopback listener (DNS-rebinding guard). */
export function isAllowedHost(host: string | undefined, port = listeningPort): boolean {
  if (!host) return false;
  if (host === `${API_HOST}:${port}` || host === `localhost:${port}`) return true;
  return publicHosts().includes(host.toLowerCase());
}

// Exported so server/index.ts (hosted mode) can mount the renderer's static
// export on the same Express app. The Electron app never touches it directly.
export const app = express();
// Express's default JSON limit is 100 kb; one Optimize plan sent as a batch
// (POST /api/batch, ~2000 BillSplit rows) is several hundred kb. Loopback
// only, so a generous cap costs nothing.
app.use(express.json({ limit: "16mb" }));

// Origin / Host gate + CORS. Runs before every route (and before preflight
// handling), so a rejected caller never reaches the database.
app.use((req: Request, res: Response, next: NextFunction) => {
  const isProd = process.env.NODE_ENV === "production";
  const origin = req.headers.origin;

  if (!isAllowedHost(req.headers.host)) {
    res.status(403).json({ error: "Forbidden host" });
    return;
  }
  if (origin !== undefined && !isAllowedOrigin(origin, isProd)) {
    res.status(403).json({ error: "Forbidden origin" });
    return;
  }

  // Echo the (allowed) origin back instead of "*", and tell caches the
  // response varies by Origin.
  if (origin !== undefined) {
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Vary", "Origin");
  }
  res.header(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  );
  res.header("Access-Control-Allow-Headers", "Content-Type, x-total-count");
  // Content-Disposition: the export download's file name (GET /api/sync/export).
  res.header("Access-Control-Expose-Headers", "x-total-count, Content-Disposition");
  if (req.method === "OPTIONS") {
    res.sendStatus(200);
    return;
  }
  next();
});

// Body normalisation moved to shared/data/coerce.ts (the data layer applies
// it itself); re-exported so main/api-server.test.ts keeps its import.
export { transformBody };

// ── Data layer ───────────────────────────────────────────────────────────────
// Every /api/:resource route is a thin HTTP wrapper over shared/data (the
// DataStore behind getStore(), on whichever file is current — real or
// sandbox). The rules that used to live here — Income's single primary, the
// AppSettings/global upsert, the BudgetCategoryItem delete snapshot — are the
// store's now, so the phone app gets them too. Status codes are unchanged:
// 404 for an unknown resource or a missing row on GET, 500 for everything
// the Prisma client used to throw (bad values, missing rows on PATCH/DELETE,
// unique-constraint violations).
function failed(req: Request, res: Response, error: any, withDetails = false) {
  console.error(`API Error on ${req.method} ${req.url}:`, error);
  res.status(500).json(
    withDetails
      ? { error: error.message, stack: error.stack, details: error }
      : { error: error.message },
  );
}
// ─────────────────────────────────────────────────────────────────────────────

// ── App meta for the Settings page (main/meta.ts) ────────────────────────────
// Registered BEFORE /api/:resource so "meta" and "backups" are never treated
// as model names.
app.get("/api/meta", (_req: Request, res: Response) => {
  res.json(getAppMeta());
});

app.get("/api/backups", (_req: Request, res: Response) => {
  res.json(listBackups());
});

app.post("/api/backups", async (_req: Request, res: Response) => {
  try {
    res.json(await createBackup());
  } catch (error: any) {
    const status = error instanceof BackupError ? error.status : 500;
    if (status === 500) console.error("API Error POST /api/backups:", error);
    res.status(status).json({ error: error.message });
  }
});

// ── Sandbox: try changes on a copy of the database (main/sandbox.ts) ─────────
// Registered BEFORE the generic /api/:resource routes, which would otherwise
// treat "sandbox" as a model name and 404.
app.get("/api/sandbox", async (_req: Request, res: Response) => {
  try {
    res.json(await getSandboxStatus());
  } catch (error: any) {
    console.error("API Error GET /api/sandbox:", error);
    res.status(500).json({ error: error.message });
  }
});

const sandboxActions = {
  enter: enterSandbox,
  discard: discardSandbox,
  keep: keepSandbox,
} as const;

app.post("/api/sandbox/:action", async (req: Request, res: Response) => {
  const action = req.params.action as keyof typeof sandboxActions;
  const run = sandboxActions[action];
  if (!run) {
    res.status(404).json({ error: `Unknown sandbox action ${String(action)}` });
    return;
  }
  try {
    res.json(await run());
  } catch (error: any) {
    // A wrong-state call (enter twice, discard when inactive) is the caller's
    // mistake, not a server failure; a cloud problem during Keep (sync on)
    // carries its own status (502).
    const status = error instanceof SandboxError ? 409 : error instanceof SyncError ? error.status : 500;
    console.error(`API Error POST /api/sandbox/${action}:`, error);
    res.status(status).json({ error: error.message });
  }
});
// ── Sync with a cloud database (main/sync.ts) ────────────────────────────────
// Registered BEFORE /api/:resource like the others. The token travels only in
// POST bodies (never in a URL, never back out in a status).
function syncFailed(req: Request, res: Response, error: any) {
  const status = error instanceof SyncError ? error.status : 500;
  if (status >= 500) console.error(`API Error ${req.method} ${req.url}:`, error);
  res.status(status).json({
    error: error.message,
    ...(error instanceof SyncError && error.code ? { code: error.code, details: error.details } : {}),
  });
}

app.get("/api/sync", (_req: Request, res: Response) => {
  res.json(getSyncStatus());
});

app.post("/api/sync/probe", async (req: Request, res: Response) => {
  try {
    res.json(await probeRemote({ url: req.body?.url, authToken: req.body?.token }));
  } catch (error: any) {
    syncFailed(req, res, error);
  }
});

app.post("/api/sync/connect", async (req: Request, res: Response) => {
  try {
    res.json(await connectSync({ url: req.body?.url, authToken: req.body?.token, source: req.body?.source }));
    // The bank import's cloud job writes to this cloud database: when one is
    // set up, it needs the new address and token (never fails the connect).
    void refreshBankJobDatabase();
  } catch (error: any) {
    syncFailed(req, res, error);
  }
});

app.post("/api/sync/now", async (req: Request, res: Response) => {
  try {
    res.json(await syncNow());
  } catch (error: any) {
    syncFailed(req, res, error);
  }
});

app.post("/api/sync/resolve", async (req: Request, res: Response) => {
  try {
    res.json(await resolveConflict(req.body?.keep));
  } catch (error) {
    syncFailed(req, res, error);
  }
});

app.post("/api/sync/disconnect", async (req: Request, res: Response) => {
  try {
    res.json(await disconnectSync());
  } catch (error: any) {
    syncFailed(req, res, error);
  }
});

// Export: a plain SQLite file of the current data as a download. Written to
// a temp file first (VACUUM INTO or a data-layer dump), streamed, deleted.
app.get("/api/sync/export", async (req: Request, res: Response) => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-export-")), `Finances OS ${stamp}.db`);
  try {
    await exportDatabase(tmp);
  } catch (error: any) {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
    syncFailed(req, res, error);
    return;
  }
  res.download(tmp, path.basename(tmp), () => {
    // Windows may still hold the file for a moment after the stream ends
    // (ENOTEMPTY on the folder); retry quietly and never throw from this
    // callback — an exception here is an uncaught error in the main process.
    removeTempDir(path.dirname(tmp));
  });
});

function removeTempDir(dir: string, attempt = 0): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (e) {
    if (attempt < 10) setTimeout(() => removeTempDir(dir, attempt + 1), 500);
    else console.warn(`Could not remove export temp folder ${dir}:`, e);
  }
}

// Import: the request body IS the SQLite file (application/octet-stream).
// 512 MB is far above any budget database; the JSON parser above ignores
// this content type, so the raw parser here sees the bytes untouched.
app.post(
  "/api/sync/import",
  express.raw({ type: () => true, limit: "512mb" }),
  async (req: Request, res: Response) => {
    const body = req.body as Buffer | undefined;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ error: "Send the database file as the request body." });
      return;
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "finances-os-import-"));
    const tmp = path.join(dir, "import.db");
    try {
      fs.writeFileSync(tmp, body);
      res.json(await importDatabase(tmp));
    } catch (error: any) {
      syncFailed(req, res, error);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);

// ── Bank import: the connection to the cloud job (main/bank.ts) ──────────────
// Registered BEFORE /api/:resource like the others, so "bank" is never taken
// for a model. The keys travel only in POST bodies, are never logged (these
// routes print no body) and never come back out: every answer is the status
// (address + yes / no facts) or the address of a login page.
function bankFailed(req: Request, res: Response, error: any) {
  const status = error instanceof BankError ? error.status : 500;
  if (status >= 500 && status !== 501 && status !== 502) console.error(`API Error ${req.method} ${req.url}:`, error);
  res.status(status).json({
    error: error.message,
    ...(error instanceof BankError && error.code ? { code: error.code, details: error.detail } : {}),
  });
}

app.get("/api/bank", (req: Request, res: Response) => {
  try {
    res.json(getBankStatus());
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

// Settings → Bank: the job's address and key, the connector's keys, forget.
app.post("/api/bank/setup", async (req: Request, res: Response) => {
  try {
    res.json(await setUpBankJob({ url: req.body?.url, key: req.body?.key }));
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/connector-keys", async (req: Request, res: Response) => {
  try {
    res.json(await saveConnectorKeys({ clientId: req.body?.clientId, secret: req.body?.secret }));
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/forget", (req: Request, res: Response) => {
  try {
    res.json(forgetBankJob());
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

// Settings → Bank: what the job says about itself, how it imports, and the
// hand-over of the cloud database it writes to.
app.get("/api/bank/job", async (req: Request, res: Response) => {
  try {
    res.json(await getBankJobFacts());
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/job/settings", async (req: Request, res: Response) => {
  try {
    res.json(await saveBankJobSettings(req.body ?? {}));
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/database", async (req: Request, res: Response) => {
  try {
    res.json(await handDatabaseToJob());
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

// Settings → Bank: phone notifications. The key file's content travels in the
// body, is handed to the job and kept nowhere on this PC.
app.post("/api/bank/push-key", async (req: Request, res: Response) => {
  try {
    res.json(await savePushKey({ keyFile: req.body?.keyFile }));
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/push-test", async (req: Request, res: Response) => {
  try {
    res.json(await sendTestPush());
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/connections/check", async (req: Request, res: Response) => {
  try {
    res.json(await checkBankConnections());
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

// The Bank page: add a bank, log in again, remove. The connection id is not
// a secret (it is in the database), but it goes in the body like everything
// else here.
app.post("/api/bank/connections/start", async (req: Request, res: Response) => {
  try {
    res.json(await startBankConnection());
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/connections/reconnect", async (req: Request, res: Response) => {
  try {
    res.json(await reconnectBank(typeof req.body?.connectionId === "string" ? req.body.connectionId : ""));
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

app.post("/api/bank/connections/remove", async (req: Request, res: Response) => {
  try {
    res.json(await removeBank(typeof req.body?.connectionId === "string" ? req.body.connectionId : ""));
  } catch (error: any) {
    bankFailed(req, res, error);
  }
});

// Writes are local even while synced (local-first since Oct 29 2026), so
// they are refused only when the cloud database is newer than this app
// (schema-version gate) or when a synced device has no local copy yet and
// the cloud can't be reached to fetch one. Reads keep working either way.
// A synchronous check: no probe, no network on the write path.
//
// First, the replay's door (main/sync.ts → enterDataRoute, Dec 2026): while a
// sync conflict is being settled the local copy is swapped for the cloud's,
// and for those few seconds every data request WAITS here instead of failing
// — a read would hit a closing store, a save would land in the copy that is
// about to go. A save also tells the door when it is over (its journal entry
// is written before its answer goes out).
app.use("/api/:resource", async (req: Request, res: Response, next: NextFunction) => {
  const isWrite = req.method !== "GET" && req.method !== "OPTIONS";
  // Listened for BEFORE the wait: a request given up while it stood at the
  // door has its "close" behind it by the time the door opens, and would count
  // as a save in progress for ever (every later replay then waits for it).
  let leave: (() => void) | null = null;
  let gone = false;
  res.once("close", () => {
    gone = true;
    leave?.();
  });
  leave = await enterDataRoute(isWrite);
  if (gone) {
    leave();
    return;
  }
  if (!isWrite) {
    next();
    return;
  }
  const reason = writeBlockReason();
  if (reason) {
    // `message` too: Refine's REST provider reads that field into the error
    // toast, while every other route (and the tests) use `error`.
    res.status(409).json({ error: reason, message: reason, code: "WRITES_BLOCKED" });
    return;
  }
  next();
});
// ─────────────────────────────────────────────────────────────────────────────

// ── Batch writes ─────────────────────────────────────────────────────────────
// Many creates / updates / deletes in ONE transaction (DataStore.batch):
//   POST /api/batch { operations: [{ op: "create", resource, values },
//                                  { op: "update", resource, id, values },
//                                  { op: "delete", resource, id }] }
//   → { results: [row | row | { success: true }] }, one per operation, in order.
// All or nothing: any failure rolls the whole batch back (500, like the
// single routes). Overview's Optimize sends its whole 36-month plan this way
// since Nov 6 2026 — one request per row (~2000 commits, each a few WAL frames)
// took long enough for the background sync to start in the middle, and a sync
// holds the store's lock for its round trips to the cloud: the UI's reads and
// the remaining writes queued behind it (the app froze) and the pile of frames
// ended in a sync conflict. Sits behind the write gate above and BEFORE the
// generic `/api/:resource` POST, which would otherwise take "batch" as a model.
app.post("/api/batch", async (req: Request, res: Response) => {
  const list = req.body?.operations;
  if (!Array.isArray(list)) {
    res.status(400).json({ error: "Expected a body of { operations: [...] }." });
    return;
  }
  const operations: BatchOperation[] = [];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    const resource = raw && typeof raw.resource === "string" ? raw.resource : "";
    const model = resource ? getStore().resolveResource(resource) : undefined;
    if (!model) {
      res.status(404).json({ error: `Model ${resource || "(missing)"} not found (operation ${i})` });
      return;
    }
    const needsId = raw.op === "update" || raw.op === "delete";
    if (needsId && typeof raw.id !== "string") {
      res.status(400).json({ error: `Operation ${i} (${raw.op} ${resource}) needs an id.` });
      return;
    }
    if (raw.op === "create") operations.push({ op: "create", model, values: raw.values ?? {} });
    else if (raw.op === "update") operations.push({ op: "update", model, id: raw.id, values: raw.values ?? {} });
    else if (raw.op === "delete") operations.push({ op: "delete", model, id: raw.id });
    else {
      res.status(400).json({ error: `Unknown operation "${String(raw?.op)}" (operation ${i}); expected create, update or delete.` });
      return;
    }
  }
  // Not the body: a full Optimize plan is hundreds of kb of rows.
  console.log(`POST /api/batch - ${operations.length} operations`);
  try {
    const results = await getStore().batch(operations);
    // What was written, row by row — a create with the row it became (its id
    // is what later operations point at).
    noteLocalWrite(
      operations.map((op, i) =>
        op.op === "create"
          ? { op: "create" as const, resource: op.model.name, id: String((results[i] as any)[op.model.idColumn]), values: results[i] as Record<string, unknown> }
          : op.op === "update"
            ? { op: "update" as const, resource: op.model.name, id: op.id, values: op.values }
            : { op: "delete" as const, resource: op.model.name, id: op.id },
      ),
    );
    res.json({ results });
  } catch (error: any) {
    failed(req, res, error, true);
  }
});

// List & Create
app.get("/api/:resource", async (req: Request, res: Response) => {
  const resource = req.params.resource as string;
  const model = getStore().resolveResource(resource);
  if (!model) {
    res.status(404).json({ error: `Model ${resource} not found` });
    return;
  }

  try {
    // The query object is passed through as-is: `field=value` filters,
    // `field_like=`, `_sort` / `_order` (and the ignored `_start`, `_end`,
    // `q`) are interpreted by the store (shared/data/store.ts → list).
    const { items, total } = await getStore().list(model, req.query as any);
    res.header("x-total-count", total.toString());
    res.json(items);
  } catch (error: any) {
    failed(req, res, error);
  }
});

app.post("/api/:resource", async (req: Request, res: Response) => {
  const resource = req.params.resource as string;
  console.log(`POST /api/${resource} - Body:`, JSON.stringify(req.body));
  const model = getStore().resolveResource(resource);
  if (!model) {
    res.status(404).json({ error: `Model ${resource} not found` });
    return;
  }

  try {
    // The store normalises the body, drops a client-sent id and the legacy
    // relation keys, fills defaults and applies the Income primary rule.
    const item = await getStore().create(model, req.body ?? {});
    // Noted as the row it became: a replay makes it again under the same id.
    noteLocalWrite([{ op: "create", resource: model.name, id: String(item[model.idColumn]), values: item }]);
    res.json(item);
  } catch (error: any) {
    failed(req, res, error, true);
  }
});

// Show, Update, Delete
app.get("/api/:resource/:id", async (req: Request, res: Response) => {
  const resource = req.params.resource as string;
  const id = req.params.id as string;
  const model = getStore().resolveResource(resource);
  if (!model) {
    res.status(404).json({ error: `Model ${resource} not found` });
    return;
  }

  try {
    const item = await getStore().getOne(model, id);
    if (!item) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json(item);
  } catch (error: any) {
    failed(req, res, error);
  }
});

app.patch("/api/:resource/:id", async (req: Request, res: Response) => {
  const resource = req.params.resource as string;
  const id = req.params.id as string;
  console.log(`PATCH /api/${resource}/${id} - Body:`, JSON.stringify(req.body));
  const model = getStore().resolveResource(resource);
  if (!model) {
    res.status(404).json({ error: `Model ${resource} not found` });
    return;
  }

  try {
    // The URL id wins over a body id. `AppSettings/global` is created on its
    // first save (a brand-new database has no settings row yet); every other
    // missing row is a 500, as under Prisma.
    const item = await getStore().update(model, id, req.body ?? {});
    // Noted as the body that was sent: a replay changes the same fields again.
    noteLocalWrite([{ op: "update", resource: model.name, id, values: req.body ?? {} }]);
    res.json(item);
  } catch (error: any) {
    failed(req, res, error, true);
  }
});

app.delete("/api/:resource/:id", async (req: Request, res: Response) => {
  const resource = req.params.resource as string;
  const id = req.params.id as string;
  const model = getStore().resolveResource(resource);
  if (!model) {
    res.status(404).json({ error: `Model ${resource} not found` });
    return;
  }

  try {
    // BudgetCategoryItem: the store snapshots the item's name onto its
    // transactions first, so the historical category stays visible.
    await getStore().remove(model, id);
    noteLocalWrite([{ op: "delete", resource: model.name, id }]);
    res.json({ success: true });
  } catch (error: any) {
    failed(req, res, error);
  }
});

/** `onFailure`: the port could not be opened (another program, or a second copy of the app, has it). */
export function startServer(port = API_PORT, host = API_HOST, onFailure?: (error: Error) => void) {
  // Port 0 = "any free port" (the route tests). Those callers keep sending
  // Host 127.0.0.1:5858, so the check stays on API_PORT for them.
  if (port > 0) listeningPort = port;
  // Loopback only by default — see "Network exposure" at the top of this
  // file. Only server/index.ts (hosted mode, behind its own login) passes
  // another bind address; the Electron app never does.
  return app.listen(port, host, (error?: Error) => {
    // Express 5 hands a failed listen to this callback too.
    if (error) {
      console.error(`API Server could not start on http://${host}:${port}: ${error.message}`);
      onFailure?.(error);
      return;
    }
    console.log(`API Server running on http://${host}:${port}`);
  });
}
