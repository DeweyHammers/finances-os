// serve-local.ts — the WHOLE bank import on this PC, with nothing real in it:
//
//   npx tsx tests/helpers/libsql-sync-server-child.ts --port 18081   # the "cloud database" (launch.json: sync-mock)
//   npx tsx cloud/job/test/serve-local.ts --port 18095               # this: the job + a made-up connector
//
// The job is the real one (cloud/job/src/job.ts), writing over the real
// transport (Hrana) into whatever database it is handed — point the demo app's
// sync at the mock and it is that. The connector is the stand-in of the
// tests: made-up banks, made-up purchases. So the desktop's Settings → Bank,
// "Add a bank", the account tiles, the first import and the inbox can all be
// walked through in the demo app (start its API with FINANCES_OS_BANK_STANDIN=0
// so it uses the real transport instead of its own made-up job).
//
// What a bank, a user and a clock would do is done by hand, through
// addresses of this server that the real job does not have:
//
//   GET /_test/key       press "Show my key" (prints the key; once)
//   GET /_test/keys      the stand-in connector's two keys, to type into Settings
//   GET /_test/login     the "user" finishes the bank login on the open page
//   GET /_test/buy       the "bank" shows a few new purchases (add ?n=2 for another set)
//   GET /_test/post      the pending purchase of the first set posts
//   GET /_test/relogin   the "bank" wants a new login
//   GET /_test/pushkey   a made-up push project's key file (also written to the path given as ?file=)
//   GET /_test/pushes    what the made-up push service was asked to deliver
//   GET /_test/balance   the checking account's balance at the next read (?dollars=42.10)
//   GET /_test/tick      the scheduled run, now
//   GET /_test/log       the job's log
//
// EVERYTHING HERE IS MADE UP. It refuses to hand a database to anything but
// this machine: a trial must never write to a real cloud database.
import type { ConnectorTransaction } from "../../../renderer/lib/bank-matching";
import { openTursoDatabase } from "../src/database";
import { handleRequest, tick, type JobDeps } from "../src/job";
import { serveJob } from "./serve";
import { FakeConnector, FakePush, MemoryKv, routedFetch } from "./stand-ins";

const portArg = process.argv.indexOf("--port");
const port = portArg > -1 ? Number(process.argv[portArg + 1]) : 18095;

const kv = new MemoryKv();
const connector = new FakeConnector();
// The "push service": it keeps what it is asked to deliver instead of delivering it.
const push = new FakePush();
const deps: JobDeps = {
  kv,
  now: () => Date.now(),
  connectorUrl: connector.baseUrl,
  pushUrls: { token: push.tokenUrl, send: push.sendUrl },
  // The job's own requests go to the stand-in connector and the stand-in push service; nothing else is reachable.
  fetch: routedFetch(connector, push),
  openDatabase(url, token) {
    const host = new URL(url.replace(/^libsql:/i, "https:")).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") throw new Error("serve-local only writes to a database on this machine");
    return openTursoDatabase(url, token);
  },
};

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const txn = (id: string, account: string, amount: number, rest: Partial<ConnectorTransaction> = {}): ConnectorTransaction => ({ transaction_id: id, account_id: account, amount, date: today(), pending: false, ...rest });

/** Send a report to the job the way the connector does: signed, to its /hook. */
async function report(origin: string, body: object): Promise<number> {
  const signed = await connector.sign(body);
  return (await handleRequest(deps, new Request(`${origin}/hook`, { method: "POST", headers: signed.headers, body: signed.body }))).status;
}

(async () => {
  const job = await serveJob(
    {
      ...deps,
      // The stand-in's login pages are addresses of this server (plain http, which the app never opens by itself).
    },
    port,
  );
  connector.hostedBase = `${job.url}/_test/page`;
  const item = () => [...connector.items.values()].filter((i) => !i.removed).at(-1);

  const actions: Record<string, (query: URLSearchParams) => Promise<unknown>> = {
    async key() {
      const page = await (await fetch(`${job.url}/claim`, { method: "POST" })).text();
      return { key: /<code>([^<]+)<\/code>/.exec(page)?.[1] ?? "(already shown once)" };
    },
    async keys() {
      return connector.keys;
    },
    async login() {
      const open = [...connector.links.values()].filter((l) => !l.finished).at(-1);
      if (!open) return { error: "no login page is open: press Add a bank (or Log in again) first" };
      const { report: body, item: bank } = connector.finishLogin(open.token);
      return { status: await report(job.url, body), bank: bank?.bankName };
    },
    async buy(query) {
      const bank = item();
      if (!bank) return { error: "no bank is connected" };
      const [checking, savings] = bank.accounts.map((a) => a.id);
      const n = query.get("n") ?? "1";
      const set: ConnectorTransaction[] =
        n === "1"
          ? [
              txn(`${n}-market`, checking, 23.4, { merchant_name: "Corner Market", original_description: "CORNER MARKET #2409" }),
              txn(`${n}-juice-pending`, checking, 4.5, { pending: true, merchant_name: "Juice Bar", original_description: "JUICE BAR ANYTOWN" }),
              txn(`${n}-pay`, checking, -700, { merchant_name: "Acme Payroll", original_description: "ACME PAYROLL DIRECT DEP", personal_finance_category: { primary: "INCOME" } }),
              txn(`${n}-out`, checking, 150, { original_description: "ONLINE TRANSFER TO SAVINGS", personal_finance_category: { primary: "TRANSFER_OUT" } }),
              txn(`${n}-in`, savings, -150, { original_description: "ONLINE TRANSFER FROM CHECKING", personal_finance_category: { primary: "TRANSFER_IN" } }),
            ]
          : [
              txn(`${n}-market`, checking, 9.99, { merchant_name: "Corner Market", original_description: "CORNER MARKET #2409" }),
              txn(`${n}-fuel`, checking, 41.8, { merchant_name: "Corner Market", original_description: "CORNER MARKET FUEL2409" }),
              txn(`${n}-pharmacy`, checking, 12.49, { pending: true, merchant_name: "Bright Pharmacy", original_description: "BRIGHT PHARMACY #114" }),
            ];
      return { status: await report(job.url, connector.feed(bank.itemId, { added: set })), added: set.length };
    },
    async post() {
      const bank = item();
      if (!bank) return { error: "no bank is connected" };
      const checking = bank.accounts[0].id;
      const body = connector.feed(bank.itemId, {
        added: [txn("1-juice-posted", checking, 4.5, { pending_transaction_id: "1-juice-pending", merchant_name: "Juice Bar", original_description: "JUICE BAR ANYTOWN" })],
        removed: [{ transaction_id: "1-juice-pending" }],
      });
      return { status: await report(job.url, body) };
    },
    async relogin() {
      const bank = item();
      if (!bank) return { error: "no bank is connected" };
      bank.error = "ITEM_LOGIN_REQUIRED";
      return { status: await report(job.url, { webhook_type: "ITEM", webhook_code: "ERROR", item_id: bank.itemId, error: { error_code: "ITEM_LOGIN_REQUIRED" } }) };
    },
    async pushkey(query) {
      const file = await push.keyFile();
      const target = query.get("file");
      if (target) (await import("node:fs")).writeFileSync(target, JSON.stringify(file, null, 2));
      return target ? { written: target } : file;
    },
    async pushes() {
      return push.sent;
    },
    async balance(query) {
      const bank = item();
      if (!bank) return { error: "no bank is connected" };
      bank.balances[bank.accounts[0].id] = Number(query.get("dollars") ?? 42.1);
      return { checking: bank.balances[bank.accounts[0].id], note: "reported with the next purchase" };
    },
    async tick() {
      await tick(deps);
      return { ok: true };
    },
    async log() {
      return kv.log();
    },
  };

  // The by-hand addresses, on a second port so they can never be mistaken for the job's own doors.
  const http = await import("node:http");
  http
    .createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const action = actions[url.pathname.replace(/^\/_test\//, "")];
      const answer = action ? await action(url.searchParams).catch((e) => ({ error: String(e?.message ?? e) })) : { error: "no such action", actions: Object.keys(actions) };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(answer, null, 2));
    })
    .listen(port + 1, "127.0.0.1", () => {
      console.log(`The bank job (made-up connector) is at ${job.url}`);
      console.log(`By hand: http://127.0.0.1:${port + 1}/_test/key  …/keys  …/login  …/buy  …/post  …/relogin  …/pushkey  …/pushes  …/balance  …/tick  …/log`);
    });
})();
