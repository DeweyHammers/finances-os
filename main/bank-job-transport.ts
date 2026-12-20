/**
 * bank-job-transport.ts — how the desktop really reaches the bank import's
 * cloud job (cloud/job, plans/bank-import.md step 4): HTTPS, and the job's
 * key is NEVER SENT.
 *
 * Every call is two requests:
 *
 *   1. PROOF.   GET <address>/whoami?nonce=<random>. The job answers with
 *               HMAC(key, "whoami:" + nonce); this file computes the same
 *               from its own copy of the key. Only an address that holds the
 *               key can answer right — so the address is known to be the
 *               user's job BEFORE anything else goes there. (The spike's
 *               lesson: a placeholder address was once used as it stood, and
 *               two keys went to a stranger's host.) The doors carry secrets
 *               in their bodies — the connector's keys, the cloud database's
 *               token — which is why the proof comes first every time.
 *   2. REQUEST. POST <address>/app/<door>, with the time and
 *               HMAC(key, time + door + body) in two headers. The job checks
 *               the signature and that the time is within five minutes of
 *               its own clock.
 *
 * What can go wrong is told apart for the user (main/bank.ts words it):
 *   nothing answers                    UNREACHABLE
 *   something answers, not as the job  NOT_THE_JOB   (nothing was sent to it)
 *   the job has no key yet             NOT_CLAIMED   (its own page makes one)
 *   it is the job, the proof is wrong  WRONG_KEY
 *   the job says no                    its own code (CONNECTOR_REFUSED, …)
 *
 * No Electron imports; Node's own `fetch` and `crypto`.
 */
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { BankJobError, type BankJobDoor, type BankJobErrorCode, type BankJobTransport } from "./bank-job";

/** How the job names itself in `whoami` (cloud/job/src/job.ts → JOB_NAME). */
export const BANK_JOB_NAME = "finances-os-bank";
/** A door may take a while: "connector-keys" asks the connector, "connections/check" may run a first import. */
const TIMEOUT_MS = 30_000;

const hmacHex = (key: string, message: string) => createHmac("sha256", key).update(message).digest("hex");

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The job's error codes this app knows; anything else is FAILED. */
const KNOWN_CODES: readonly BankJobErrorCode[] = ["WRONG_KEY", "NOT_CLAIMED", "NO_CONNECTOR_KEYS", "NO_DATABASE", "DATABASE_REFUSED", "CONNECTOR_REFUSED", "UNKNOWN_CONNECTION", "PUSH_REFUSED", "NO_PUSH_KEY", "NO_PHONE", "STALE", "FAILED"];

export function httpsTransport(address: string, key: string, fetcher: typeof fetch = fetch): BankJobTransport {
  const base = address.replace(/\/+$/, "");

  async function send(url: string, init: RequestInit): Promise<Response> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      // Never follow a redirect: the proof was given by THIS address.
      return await fetcher(url, { ...init, signal: abort.signal, redirect: "error" });
    } catch {
      throw new BankJobError("UNREACHABLE", "Nothing answered at the cloud job's address.");
    } finally {
      clearTimeout(timer);
    }
  }

  return async (door: BankJobDoor, body: Record<string, unknown>) => {
    // 1. The address proves it is the job. Nothing secret has been sent yet.
    const nonce = randomBytes(16).toString("hex");
    const who = await send(`${base}/whoami?nonce=${nonce}`, { method: "GET" });
    const identity = (await who.json().catch(() => null)) as { job?: unknown; proof?: unknown } | null;
    if (!who.ok || identity?.job !== BANK_JOB_NAME) throw new BankJobError("NOT_THE_JOB", "That address did not answer like the cloud job.");
    if (identity.proof === null) throw new BankJobError("NOT_CLAIMED", "The cloud job has no key yet.");
    if (typeof identity.proof !== "string" || !sameText(identity.proof, hmacHex(key, `whoami:${nonce}`))) {
      throw new BankJobError("WRONG_KEY", "The cloud job did not accept that key.");
    }

    // 2. The request, signed. The key itself is in no header, address or body.
    const raw = JSON.stringify(body ?? {});
    const time = String(Date.now());
    const response = await send(`${base}/app/${door}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Fos-Time": time, "X-Fos-Signature": hmacHex(key, `${time}\n${door}\n${raw}`) },
      body: raw,
    });
    const answer = (await response.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown; detail?: unknown } } | null;
    if (!response.ok) {
      const code = KNOWN_CODES.find((known) => known === answer?.error?.code) ?? "FAILED";
      const message = typeof answer?.error?.message === "string" ? answer.error.message : `The cloud job answered ${response.status}.`;
      throw new BankJobError(code, message, typeof answer?.error?.detail === "string" ? answer.error.detail : undefined);
    }
    return answer;
  };
}
