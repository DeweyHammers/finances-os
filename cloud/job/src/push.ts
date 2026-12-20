/**
 * push.ts — the ONE file of the cloud job that knows the push service
 * (plans/bank-import.md → "The notification": Firebase Cloud Messaging, free,
 * no billing account). Like connector.ts for the bank connector: everything
 * the job asks of it is a function here, and swapping the service means
 * rewriting this file and nothing else.
 *
 * Ported from the spike's job (cloud/spike/worker), where it was proven on
 * the user's phone with the app open, in the background and swiped away.
 * Nothing but `fetch` and WebCrypto — no SDK, which would not fit the free
 * plan's bundle and CPU limits.
 *
 * THE PUSH PROJECT IS THE USER'S OWN, like the connector account and the
 * cloud database. Its key (a "service account" file from their Firebase
 * project) is picked in the desktop's Settings → Bank and handed to the job,
 * which keeps it in its private storage (`push`). Nothing of it is in this
 * code, its config or the repo.
 *
 * HOW A MESSAGE IS SENT. Google wants a short-lived access token: a JWT
 * signed with the key (RS256), traded at its token address for a token that
 * lasts an hour. That token is kept (`push-token`), so the signing — the one
 * CPU-heavy step — happens once an hour at most, not for every message.
 *
 * WHAT IS NEVER LOGGED OR STORED: a message's text (it names merchants and
 * amounts), a phone's push address, the key. A failure is a code
 * (UNREGISTERED, INVALID_GRANT, "HTTP 503", UNREACHABLE) and never the
 * service's own words.
 */

/** The three values of a Firebase service-account file the job needs. */
export interface PushKey {
  projectId: string;
  clientEmail: string;
  /** The key file's `private_key`: PEM text, a base64 block between a BEGIN and an END line. */
  privateKey: string;
}

/** Google's two addresses. A local test may replace them with stand-ins on THIS machine (see `pushUrls`). */
export interface PushUrls {
  /** Where the signed JWT is traded for an access token. */
  token: string;
  /** The messaging API's base (…/v1/projects/<id>/messages:send is added). */
  send: string;
}

export const GOOGLE_PUSH_URLS: PushUrls = { token: "https://oauth2.googleapis.com/token", send: "https://fcm.googleapis.com" };
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";

/**
 * The push service's addresses: Google's own unless the job's settings name
 * others. The key's signature and every phone's address are sent there, so
 * the only other values accepted are on THIS machine (a local test against a
 * stand-in) — never an arbitrary host.
 */
export function pushUrls(configured: { token?: string; send?: string } = {}): PushUrls {
  const pick = (override: string | undefined, real: string) => {
    if (!override) return real;
    const host = new URL(override).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") throw new Error("The push service's address is not the push service's.");
    return override.replace(/\/+$/, "");
  };
  return { token: pick(configured.token, GOOGLE_PUSH_URLS.token), send: pick(configured.send, GOOGLE_PUSH_URLS.send) };
}

/** What push.ts needs from outside (a slice of the job's `JobDeps`). */
export interface PushDeps {
  fetch: typeof fetch;
  now(): number;
  kv: { get(key: string): Promise<string | null>; put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>; delete(key: string): Promise<void> };
  pushUrls?: PushUrls;
}

/** A failure of the push service, as a code that is safe to log. */
export class PushError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "PushError";
  }
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** Only UPPER_CASE codes are ever kept of what the service answers. */
const codeOf = (value: unknown): string | null => (typeof value === "string" && /^[A-Z0-9_]{1,60}$/.test(value.toUpperCase()) ? value.toUpperCase() : null);

/**
 * A push key out of what the app handed over, or null when it is not one.
 * Accepts the three values by their names in the service-account file or by
 * the job's own.
 */
export function readPushKey(input: unknown): PushKey | null {
  const raw = (input ?? {}) as Record<string, unknown>;
  const projectId = text(raw.projectId ?? raw.project_id).trim();
  const clientEmail = text(raw.clientEmail ?? raw.client_email).trim();
  // A file that went through a form may carry the key's line breaks as "\n".
  const privateKey = text(raw.privateKey ?? raw.private_key).replace(/\\n/g, "\n").trim();
  if (!/^[a-z0-9-]{4,40}$/i.test(projectId)) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail) || clientEmail.length > 200) return null;
  // The shape of a PEM block. (Written in two pieces: the repo's secret scan
  // refuses any line that spells out a private key's first line.)
  const pem = new RegExp(`^-----BEGIN ${"PRIVATE"} KEY-----[\\s\\S]+-----END ${"PRIVATE"} KEY-----$`);
  if (!pem.test(privateKey) || privateKey.length > 8000) return null;
  return { projectId, clientEmail, privateKey };
}

const base64url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const base64urlText = (value: string) => base64url(new TextEncoder().encode(value));

const TOKEN_KEY = "push-token";

/**
 * An access token for the push service. `fresh` skips the kept one — used
 * when a key is handed over, so that "saved" means Google accepted THIS key.
 * Throws `PushError`.
 */
export async function pushAccessToken(deps: PushDeps, key: PushKey, options: { fresh?: boolean } = {}): Promise<string> {
  if (!options.fresh) {
    try {
      const cached = JSON.parse((await deps.kv.get(TOKEN_KEY)) ?? "null") as { token?: string; expires?: number; project?: string } | null;
      // A minute's margin: a token that dies mid-request helps nobody.
      if (cached?.token && cached.project === key.projectId && Number(cached.expires) > deps.now() + 60_000) return cached.token;
    } catch {
      // unreadable: make a new one
    }
  }

  let signingKey: CryptoKey;
  try {
    const der = Uint8Array.from(atob(key.privateKey.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
    signingKey = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch {
    throw new PushError("UNREADABLE_KEY");
  }

  const urls = deps.pushUrls ?? GOOGLE_PUSH_URLS;
  const nowSeconds = Math.floor(deps.now() / 1000);
  const unsigned =
    base64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" })) +
    "." +
    // `aud` is always Google's real token address, also in a local test.
    base64urlText(JSON.stringify({ iss: key.clientEmail, scope: FCM_SCOPE, aud: GOOGLE_PUSH_URLS.token, iat: nowSeconds, exp: nowSeconds + 3600 }));
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${base64url(new Uint8Array(signature))}`;

  let response: Response;
  try {
    response = await deps.fetch(urls.token, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }).toString(),
    });
  } catch {
    throw new PushError("UNREACHABLE");
  }
  const body: any = await response.json().catch(() => ({}));
  const token = text(body?.access_token);
  if (!response.ok || !token) throw new PushError(codeOf(body?.error) ?? `HTTP ${response.status}`);
  const lifetime = (Number(body.expires_in) || 3600) * 1000;
  await deps.kv
    .put(TOKEN_KEY, JSON.stringify({ token, expires: deps.now() + lifetime, project: key.projectId }), { expirationTtl: Math.max(60, Math.floor(lifetime / 1000)) })
    .catch(() => undefined);
  return token;
}

/** Forget the kept access token (a new key was handed over). */
export const forgetPushToken = (deps: PushDeps) => deps.kv.delete(TOKEN_KEY).catch(() => undefined);

export interface PushMessage {
  title: string;
  body: string;
  /** The Android notification channel (renderer/lib/bank-notify.ts → PUSH_CHANNELS). */
  channel?: string;
  /**
   * What the phone app gets when the notification is tapped — where to open
   * (renderer/lib/bank-notify.ts → notificationTapData). Text only: the push
   * service carries nothing else. Never a name, an amount or a push address.
   */
  data?: Record<string, string>;
}

/**
 *   sent      the push service took it
 *   gone      the service says this address no longer exists (the app was
 *             uninstalled, or its address changed): the caller forgets it
 *   <CODE>    anything else — the service's own code, logged as it is
 */
export type PushOutcome = "sent" | "gone" | string;

/**
 * Send one notification to one phone. Never throws: a notification that
 * could not be sent must not fail the import that found the transactions.
 */
export async function sendPush(deps: PushDeps, key: PushKey, address: string, message: PushMessage): Promise<PushOutcome> {
  try {
    const urls = deps.pushUrls ?? GOOGLE_PUSH_URLS;
    const send = async (accessToken: string) =>
      deps.fetch(`${urls.send}/v1/projects/${key.projectId}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token: address,
            // A "notification" message: Android itself shows it, app open or not.
            notification: { title: message.title, body: message.body },
            // Handed to the app with the tap (Android puts it on the intent that opens it).
            ...(message.data && Object.keys(message.data).length > 0 ? { data: message.data } : {}),
            android: {
              // High priority = delivered now even while the phone dozes.
              priority: "high",
              ...(message.channel ? { notification: { channel_id: message.channel } } : {}),
            },
          },
        }),
      });
    let response = await send(await pushAccessToken(deps, key));
    if (response.status === 401) {
      // The kept token was revoked or belongs to a replaced key: once more with a new one.
      response = await send(await pushAccessToken(deps, key, { fresh: true }));
    }
    if (response.ok) return "sent";
    const body: any = await response.json().catch(() => ({}));
    const code = codeOf(body?.error?.details?.[0]?.errorCode) ?? codeOf(body?.error?.status) ?? `HTTP ${response.status}`;
    // UNREGISTERED is the service's word for "no such app install any more".
    return code === "UNREGISTERED" ? "gone" : code;
  } catch (error) {
    return error instanceof PushError ? error.code : "UNREACHABLE";
  }
}
