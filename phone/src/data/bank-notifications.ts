/**
 * bank-notifications.ts — the phone's half of the bank import spike, check 3
 * (plans/bank-import.md): can the user's free cloud job make THIS phone show
 * a notification while the app is closed?
 *
 * It does one thing, `pairPhone`: ask Android for permission to notify, get
 * this install's push address from Google's push service (through Capacitor's
 * push plugin), and hand that address to the cloud job together with the
 * 6-digit code the user got on the PC (`bank-check.mjs worker-pair`). From
 * then on the job knows where to send.
 *
 * No React and no plugin import in here: the plugin and `fetch` are passed in,
 * so the tests run it with stand-ins (the same shape as connection.ts).
 *
 * A TEST, not the feature: the real import will keep the push address in the
 * database (plans/bank-import.md → `PushDevice`), not in a pairing with a
 * spike job, and Settings will not ask for a code.
 */

/** The part of `@capacitor/push-notifications` this module uses. */
export interface PushPlugin {
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  addListener(event: "registration", listener: (token: { value: string }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: "registrationError", listener: (error: { error: string }) => void): Promise<{ remove(): Promise<void> }>;
}

export type PairOutcome =
  /** The job has this phone's push address: notifications will arrive. */
  | "paired"
  /** The user said no to notifications (or Android never asked again). */
  | "denied"
  /** Google's push service gave no address: this build has no Firebase config, or the phone no Google Play services. */
  | "noAddress"
  | "wrongCode"
  /** No code is waiting on the job: expired, used, or too many wrong tries. */
  | "noCode"
  | "unreachable"
  | "failed";

/** What Settings says for each outcome. */
export const PAIR_WORDS: Record<PairOutcome, string> = {
  paired: "This phone is paired. Your cloud job can send it notifications now.",
  denied: "Notifications are not allowed for this app. Allow them in Android's settings for Finances OS, then try again.",
  noAddress: "Google's push service gave this phone no address. This build may be missing its Firebase file.",
  wrongCode: "That is not the code. Check it on the PC and type it again.",
  noCode: "No code is waiting. Make a new one on the PC and type it within ten minutes.",
  unreachable: "Can't reach your cloud job. Check your connection and try again.",
  failed: "The cloud job did not accept this phone. Try again with a new code.",
};

/** Only digits, six at most: what the code field holds while the user types "123 456". */
export function cleanCode(text: string): string {
  return text.replace(/\D/g, "").slice(0, 6);
}

/** How long Google's push service gets to answer `register()`. */
export const REGISTRATION_TIMEOUT_MS = 20_000;

/**
 * This install's push address, or null when the push service reports an error
 * or stays silent. The answer comes as an EVENT, not as `register()`'s
 * result, so both listeners are in place before `register()` is called.
 */
async function pushAddress(push: PushPlugin, timeoutMs: number): Promise<string | null> {
  let done: (value: string | null) => void = () => undefined;
  const answer = new Promise<string | null>((resolve) => {
    done = resolve;
  });
  const onToken = await push.addListener("registration", (token) => done(token.value || null));
  const onError = await push.addListener("registrationError", () => done(null));
  const timer = setTimeout(() => done(null), timeoutMs);
  try {
    await push.register();
    return await answer;
  } catch {
    // No Firebase configuration in this build: `register()` itself fails.
    return null;
  } finally {
    clearTimeout(timer);
    await onToken.remove().catch(() => undefined);
    await onError.remove().catch(() => undefined);
  }
}

export async function pairPhone(deps: {
  push: PushPlugin;
  fetch: typeof fetch;
  /** The cloud job's address (built into the app, see phone/vite.config.ts). */
  url: string;
  code: string;
  timeoutMs?: number;
}): Promise<PairOutcome> {
  // Android 13+ shows its "Allow notifications?" question here, once.
  const permission = await deps.push.requestPermissions().catch(() => ({ receive: "denied" }));
  if (permission.receive !== "granted") return "denied";

  const token = await pushAddress(deps.push, deps.timeoutMs ?? REGISTRATION_TIMEOUT_MS);
  if (!token) return "noAddress";

  let response: Response;
  try {
    response = await deps.fetch(`${deps.url.replace(/\/$/, "")}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: cleanCode(deps.code), token }),
    });
  } catch {
    return "unreachable";
  }
  if (response.ok) return "paired";
  if (response.status === 403) return "wrongCode";
  if (response.status === 410) return "noCode";
  return "failed";
}
