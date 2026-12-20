/**
 * index.ts — the cloud job as a Cloudflare Worker (free plan). Only wiring:
 * the real storage, `fetch`, clock and database are handed to job.ts, where
 * everything the job does is written (and tested, with stand-ins for these).
 *
 * Deployed as it is, with no secrets file: what the job needs is handed to it
 * through its doors by the desktop app (Settings → Bank). See README.md.
 */
import { connectorBaseUrl } from "./connector";
import { openTursoDatabase } from "./database";
import { handleRequest, tick, type JobDeps, type Kv } from "./job";
import { pushUrls } from "./push";

interface Env {
  /** The job's private storage (Workers KV, created by the first deploy). */
  STORE: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { metadata?: unknown; expirationTtl?: number }): Promise<void>;
    delete(key: string): Promise<void>;
    list(options: { prefix: string; cursor?: string }): Promise<{ keys: { name: string; metadata?: unknown }[]; list_complete: boolean; cursor?: string }>;
  };
  /** The connector's address; only its own two, or this machine in a local test. */
  PLAID_BASE_URL?: string;
  /** Local test only (this machine): stand-ins for the push service's two addresses. */
  GOOGLE_TOKEN_URL?: string;
  FCM_BASE_URL?: string;
}

interface Context {
  waitUntil(work: Promise<unknown>): void;
}

function depsOf(env: Env, context?: Context): JobDeps {
  const kv: Kv = env.STORE;
  return {
    kv,
    fetch: (input, init) => fetch(input as any, init as any),
    now: () => Date.now(),
    openDatabase: openTursoDatabase,
    connectorUrl: connectorBaseUrl(env.PLAID_BASE_URL),
    pushUrls: pushUrls({ token: env.GOOGLE_TOKEN_URL, send: env.FCM_BASE_URL }),
    defer: context ? (work) => context.waitUntil(work) : undefined,
  };
}

export default {
  fetch(request: Request, env: Env, context: Context): Promise<Response> {
    return handleRequest(depsOf(env, context), request);
  },
  /** Every ten minutes (wrangler's `triggers.crons`). */
  async scheduled(_controller: unknown, env: Env): Promise<void> {
    await tick(depsOf(env));
  },
};
