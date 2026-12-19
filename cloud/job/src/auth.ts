/**
 * auth.ts — who is knocking at the cloud job's doors. WebCrypto only (it runs
 * in a Cloudflare Worker and, for the tests, in Node).
 *
 * THE APP (the desktop, main/bank-job-transport.ts) and the job share one
 * key, typed once into Settings. That key is NEVER SENT:
 *
 *   - `GET /whoami?nonce=…` — the app sends a random number, the job answers
 *     with HMAC(key, "whoami:" + nonce). The app compares with its own copy,
 *     so it knows the address is its job BEFORE it sends anything there. (In
 *     the spike a placeholder address was used by mistake and two keys went
 *     to a stranger's host — plans/bank-import.md.) Signing a caller's nonce
 *     gives nothing away: the doors check a signature over a request, never
 *     this value.
 *   - every request to a door carries the time and HMAC(key, time + door +
 *     body). The job recomputes it; a request older or newer than five
 *     minutes is refused, so a recorded one cannot be sent again later.
 *
 * THE CONNECTOR signs its webhooks: a JWT (ES256) in the `Plaid-Verification`
 * header whose payload holds the SHA-256 of the body and the time it was
 * made. The public key is fetched from the connector by the key id in the
 * JWT's header. The spike kept strangers out with a secret in the webhook's
 * address instead, which shows in request logs; the plan asked for this.
 */

const encoder = new TextEncoder();

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** HMAC-SHA256 as lower-case hex. */
export async function hmacHex(key: string, message: string): Promise<string> {
  const hmacKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", hmacKey, encoder.encode(message)));
}

export async function sha256Hex(message: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(message)));
}

/** Compare two secrets without stopping at the first different character. */
export function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** What the job answers to `whoami`, and what the app expects. */
export const whoamiProof = (key: string, nonce: string): Promise<string> => hmacHex(key, `whoami:${nonce}`);

/** The signature of one request to a door. */
export const requestSignature = (key: string, time: string, door: string, body: string): Promise<string> => hmacHex(key, `${time}\n${door}\n${body}`);

/** How far a request's time may be from the job's clock. */
export const REQUEST_MAX_AGE_MS = 5 * 60 * 1000;

/** A fresh key for the job: 32 random bytes, in letters and digits that survive copy and paste. */
export function newJobKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ── The connector's webhook signature ───────────────────────────────────────

function base64urlBytes(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function base64urlJson(value: string): any {
  try {
    return JSON.parse(new TextDecoder().decode(base64urlBytes(value)));
  } catch {
    return null;
  }
}

/** The key id a webhook's signature names, or null when the header is not a signature this job accepts. */
export function webhookKeyId(jwt: string): string | null {
  const [head] = jwt.split(".");
  const header = base64urlJson(head ?? "");
  // The connector's rule: anything but ES256 is rejected outright.
  if (!header || header.alg !== "ES256" || typeof header.kid !== "string" || !header.kid) return null;
  return header.kid;
}

/**
 * Is this webhook the connector's? `jwk` is the public key its header named.
 * Checks, in the connector's own order: the signature, the age (five
 * minutes), and that the body is the one that was signed.
 */
export async function verifyWebhook(jwt: string, rawBody: string, jwk: Record<string, unknown>, nowMs: number): Promise<boolean> {
  const parts = jwt.split(".");
  if (parts.length !== 3 || !webhookKeyId(jwt)) return false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: String(jwk.x ?? ""), y: String(jwk.y ?? "") },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    // A JWT's ES256 signature is r and s side by side: WebCrypto's own form.
    const signed = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, base64urlBytes(parts[2]) as BufferSource, encoder.encode(`${parts[0]}.${parts[1]}`));
    if (!signed) return false;
  } catch {
    return false;
  }
  const claims = base64urlJson(parts[1]);
  if (!claims || typeof claims.iat !== "number") return false;
  if (Math.abs(nowMs - claims.iat * 1000) > REQUEST_MAX_AGE_MS) return false;
  return sameSecret(await sha256Hex(rawBody), String(claims.request_body_sha256 ?? ""));
}
