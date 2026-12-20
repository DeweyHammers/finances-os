/**
 * bank-job-standin.ts — a MADE-UP cloud job, for the tests and the browser
 * check of the Bank page (plans/bank-import.md, step 3 part 2).
 *
 * The real job does not exist in its final form yet (part 4). This stand-in
 * answers the same five doors (main/bank-job.ts → BankJobDoor) with no
 * network and no bank: "Add a bank" gives one of two invented banks with
 * invented accounts, "Log in again" clears the flag, "Remove" marks the
 * connection removed. It only runs when FINANCES_OS_BANK_STANDIN=1 (the demo
 * server and the tests) — never in the installed app.
 *
 * LIKE THE REAL JOB, it writes the connection into the DATABASE and the Bank
 * page finds it there: the real job writes `BankSync` rows to the cloud
 * database and the desktop gets them by sync; the stand-in writes them
 * straight into the local database (and notes them in the sync journal like
 * any save made through the API, so a demo with sync on stays consistent).
 * A "login" takes a moment in real life — the user is on the bank's page — so
 * the row appears after `STANDIN_LOGIN_DELAY_MS`, which lets the page's
 * "Waiting for your bank…" state be seen.
 *
 * Its four ways to say no, so the error paths can be tried by hand too:
 *   an address containing "not-a-job" → NOT_THE_JOB
 *   the key "wrong-key"               → WRONG_KEY
 *   a connector client id "bad-…"     → CONNECTOR_REFUSED
 *   a push project id "bad-…"         → PUSH_REFUSED
 *
 * EVERYTHING HERE IS INVENTED: the banks, the account names, the digits.
 */
import { getStore } from "../shared/db";
import { noteLocalWrite } from "./sync";
import { BankJobError, type BankJobDoor, type BankJobTransport } from "./bank-job";

/** How long the made-up login takes before the connection shows up. */
export const STANDIN_LOGIN_DELAY_MS = 1500;
let loginDelayMs = STANDIN_LOGIN_DELAY_MS;

/** Tests: 0 = the connection is written before the door answers. */
export function __setStandInLoginDelayForTests(ms: number | null): void {
  loginDelayMs = ms ?? STANDIN_LOGIN_DELAY_MS;
}

/** The made-up banks "Add a bank" hands out, in turn. */
const STANDIN_BANKS = [
  {
    bankName: "Example Bank",
    accounts: [
      { name: "Everyday Checking", mask: "4821", subtype: "checking" },
      { name: "Rainy Day Savings", mask: "7730", subtype: "savings" },
    ],
  },
  {
    bankName: "Sample Credit Union",
    accounts: [
      { name: "Share Draft", mask: "1054", subtype: "checking" },
      { name: "Holiday Club", mask: "6612", subtype: "savings" },
      { name: "Rewards Card", mask: "9001", subtype: "credit card" },
    ],
  },
];

/** Whether the stand-in was handed connector keys in this run (it has no storage of its own). */
let hasConnectorKeys = false;
/** Whether it was handed a push key in this run. */
let hasPushKey = false;
/** Its settings, for the same run. It starts as a fresh job does: careful. */
let settings = { askMinutes: 30, suggestOnly: true };

const bankSyncModel = () => {
  const model = getStore().resolveResource("BankSync");
  if (!model) throw new BankJobError("FAILED", "This database has no BankSync table.");
  return model;
};

const todayKey = (now: Date) => now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();

/** Write a new connection, as the job does once the login page is done. */
async function addConnection(): Promise<void> {
  const store = getStore();
  const model = bankSyncModel();
  // Which made-up bank: the next one after however many were ever added.
  const taken = await store.count(model);
  const bank = STANDIN_BANKS[taken % STANDIN_BANKS.length];
  const now = new Date();
  const connectionId = `standin-${now.getTime().toString(36)}-${taken + 1}`;
  const row = await store.create(model, {
    connectionId,
    bankName: bank.bankName,
    // Nothing from before today is imported.
    importFromDay: todayKey(now),
    cursor: null,
    accounts: JSON.stringify(bank.accounts.map((a, i) => ({ id: `${connectionId}-a${i + 1}`, ...a, skip: false }))),
    lastCheckedAt: now.toISOString(),
    lastTransactionAt: null,
    lastError: null,
    needsReconnect: false,
    removedAt: null,
  });
  noteLocalWrite([{ op: "create", resource: model.name, id: String(row[model.idColumn]), values: row }]);
}

/** The row of a connection the stand-in "knows", or UNKNOWN_CONNECTION. */
async function findConnection(connectionId: unknown) {
  const store = getStore();
  const model = bankSyncModel();
  const { items } = await store.list(model, { connectionId: String(connectionId ?? "") });
  const row = items[0];
  if (!row || row.removedAt) throw new BankJobError("UNKNOWN_CONNECTION", "The cloud job knows no such bank connection.");
  return { store, model, id: String(row[model.idColumn]) };
}

async function patchConnection(connectionId: unknown, values: Record<string, unknown>): Promise<void> {
  const { store, model, id } = await findConnection(connectionId);
  await store.update(model, id, values);
  noteLocalWrite([{ op: "update", resource: model.name, id, values }]);
}

/** Run `work` now (delay 0) or a moment later, as a login on the bank's page would finish. */
async function afterLogin(work: () => Promise<void>): Promise<void> {
  if (loginDelayMs <= 0) return work();
  const timer = setTimeout(() => {
    work().catch((error) => console.error("[Bank stand-in] the made-up login failed:", error));
  }, loginDelayMs);
  // Never keeps the process alive on its own.
  timer.unref?.();
}

/** The stand-in job at `address`, asked with `key`. */
export function standInTransport(address: string, key: string): BankJobTransport {
  return async (door: BankJobDoor, body: Record<string, unknown>) => {
    // Every door first checks who is asking, as the real job will.
    if (/not-a-job/i.test(address)) throw new BankJobError("NOT_THE_JOB", "That address did not answer like the cloud job.");
    if (key === "wrong-key") throw new BankJobError("WRONG_KEY", "The cloud job did not accept that key.");

    switch (door) {
      case "verify":
        // It writes into this PC's own database, so it never needs one handed over.
        return { jobVersion: "stand-in", connectorKeys: hasConnectorKeys, database: true, schemaVersion: null, pushKey: hasPushKey, settings };

      case "connector-keys": {
        const clientId = String(body.clientId ?? "");
        if (!clientId || !String(body.secret ?? "")) throw new BankJobError("FAILED", "Both connector keys are needed.");
        if (clientId.startsWith("bad-")) throw new BankJobError("CONNECTOR_REFUSED", "The connector did not accept those keys.", "INVALID_API_KEYS");
        hasConnectorKeys = true;
        return { ok: true };
      }

      case "database":
        return { ok: true };

      case "settings":
        settings = {
          askMinutes: [0, 10, 30, 60, 180].includes(Number(body.askMinutes)) && body.askMinutes !== undefined ? Number(body.askMinutes) : settings.askMinutes,
          suggestOnly: typeof body.suggestOnly === "boolean" ? body.suggestOnly : settings.suggestOnly,
        };
        return { settings };

      case "push-key": {
        // A made-up push service: any key file is accepted, except a project called "bad-…".
        if (!String(body.projectId ?? "") || !String(body.clientEmail ?? "") || !String(body.privateKey ?? "")) throw new BankJobError("FAILED", "That is not a push project's key.");
        if (String(body.projectId).startsWith("bad-")) throw new BankJobError("PUSH_REFUSED", "The push service did not accept that key.", "INVALID_GRANT");
        hasPushKey = true;
        return { ok: true };
      }

      case "push/test": {
        if (!hasPushKey) throw new BankJobError("NO_PUSH_KEY", "The job has no push key yet.");
        // Nothing is sent anywhere: it counts the phones a real job would have reached.
        const model = getStore().resolveResource("PushDevice");
        const devices = model ? await getStore().count(model) : 0;
        if (devices === 0) throw new BankJobError("NO_PHONE", "No phone has notifications switched on.");
        return { devices, sent: devices, gone: 0, failed: null };
      }

      case "connections/check":
        // Its made-up logins finish by themselves.
        return { open: 0, started: 0 };

      case "connections/start":
        await afterLogin(addConnection);
        // Nothing to open: there is no hosted page behind a made-up bank.
        return { url: null };

      case "connections/reconnect": {
        await findConnection(body.connectionId); // unknown → say so now, not later
        await afterLogin(() => patchConnection(body.connectionId, { needsReconnect: false, lastError: null, lastCheckedAt: new Date().toISOString() }));
        return { url: null };
      }

      case "connections/remove":
        // The job marks the row; imported transactions and rules stay.
        await patchConnection(body.connectionId, { removedAt: new Date().toISOString(), needsReconnect: false, lastError: null });
        return { ok: true };

      default:
        throw new BankJobError("FAILED", `The cloud job has no door "${String(door)}".`);
    }
  };
}

/** Tests: forget what the stand-in was told in this run. */
export function __resetStandInForTests(): void {
  hasConnectorKeys = false;
  hasPushKey = false;
  settings = { askMinutes: 30, suggestOnly: true };
  loginDelayMs = STANDIN_LOGIN_DELAY_MS;
}
