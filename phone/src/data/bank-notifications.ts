/**
 * bank-notifications.ts — this phone's side of the bank import's
 * notifications (plans/bank-import.md → decided point 16, "On the phone: a
 * Notifications part in Settings").
 *
 * The cloud job sends the notifications; it reads WHERE to send from the
 * database. So "switching notifications on" is three things, in this order:
 *
 *   1. Android's permission to notify (it asks once);
 *   2. this install's push address, from the push service;
 *   3. a `PushDevice` row in the user's database with that address and what
 *      this phone wants to hear (renderer/lib/bank-notify.ts → PushSettings).
 *
 * That row is the second thing the phone writes, after transactions. No code
 * to type and no address of the job to know: the spike's six-digit pairing
 * existed only because its job could not be told by the database.
 *
 *   turnOn()              the three steps above
 *   turnOff()             remove the row; forget the address here
 *   keepAddressCurrent()  at every start: the push service may have given this
 *                         install a new address, and the job may have dropped
 *                         a row it could not reach — put either right
 *
 * WHAT THIS PHONE REMEMBERS is one thing: the address it last handed over
 * (app-private storage). "On" = an address is remembered. Which alerts are
 * wanted lives in the row, not here, so the choices survive a reinstall of
 * the row's address and are the same thing the job reads.
 *
 * No React and no plugin import in here: the plugin, the storage and the
 * database rows are passed in, so the tests run it with stand-ins (the same
 * shape as connection.ts).
 */
import { DEFAULT_PUSH_SETTINGS, PUSH_CHANNELS, pushSettingsJson } from "../../../renderer/lib/bank-notify";

/** The part of `@capacitor/push-notifications` this module uses. */
export interface PushPlugin {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  addListener(event: "registration", listener: (token: { value: string }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(event: "registrationError", listener: (error: { error: string }) => void): Promise<{ remove(): Promise<void> }>;
  /** The user tapped a notification; `data` is what the cloud job sent beside its text (notification-tap.ts). */
  addListener(event: "pushNotificationActionPerformed", listener: (action: { notification?: { data?: unknown } }) => void): Promise<{ remove(): Promise<void> }>;
  /** A notification arrived while the app is open. */
  addListener(event: "pushNotificationReceived", listener: (notification: { data?: unknown }) => void): Promise<{ remove(): Promise<void> }>;
  /** Android 8+: a notification channel. Missing in a stand-in; never required. */
  createChannel?(channel: { id: string; name: string; description?: string; importance?: 1 | 2 | 3 | 4 | 5 }): Promise<void>;
}

/** Where this phone keeps the address it last handed over (settings-storage.ts → pushStorage). */
export interface PushStorage {
  load(): Promise<string | null>;
  save(address: string): Promise<void>;
  clear(): Promise<void>;
}

/** A `PushDevice` row as the screens get it (dates as ISO strings). */
export interface PushDeviceRow {
  id: string;
  address: string;
  platform?: string | null;
  name?: string | null;
  settings?: string | null;
  updatedAt?: string | null;
}

/** The `PushDevice` rows of the user's database (use-push-device.ts builds this on the connection). */
export interface DeviceRows {
  list(): Promise<PushDeviceRow[]>;
  create(values: Record<string, unknown>): Promise<PushDeviceRow>;
  update(id: string, values: Record<string, unknown>): Promise<PushDeviceRow>;
  remove(id: string): Promise<void>;
}

export interface NotifyDeps {
  push: PushPlugin;
  storage: PushStorage;
  rows: DeviceRows;
  /** A label for this device in the row ("SM-S938U", "Android phone"). */
  name: string;
  now?: () => number;
  /** How long the push service gets to answer `register()`. */
  timeoutMs?: number;
}

export type TurnOnOutcome =
  /** The row is in the database: the job knows where to send. */
  | "on"
  /** The user said no to notifications (or Android never asked again). */
  | "denied"
  /** The push service gave no address: no connection, or the phone has no Google Play services. */
  | "noAddress"
  /** The database could not be written (offline, or it refused). */
  | "failed";

/** What Settings says when switching on did not work. */
export const TURN_ON_WORDS: Record<Exclude<TurnOnOutcome, "on">, string> = {
  denied: "Notifications are not allowed for this app. Allow them in Android's settings for Finances OS, then switch this on again.",
  noAddress: "Google's push service gave this phone no address. Check your connection and try again.",
  failed: "This phone could not be saved to your database. Check your connection and try again.",
};

/** How long Google's push service gets to answer `register()`. */
export const REGISTRATION_TIMEOUT_MS = 20_000;
/** A row that was not confirmed for this long is confirmed at the next start (one small write a week, not one per start). */
export const CONFIRM_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A label for this device, read from the browser's own description of
 * itself: Android's WebView names the model ("… Android 16; SM-S938U Build/…").
 */
export function deviceName(userAgent: string): string {
  const model = /Android [^;)]+;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/.exec(userAgent)?.[1]?.trim();
  // "wv" is the WebView's own marker, "K" what newer Chrome reports instead of a model.
  if (model && model.length <= 40 && !/^(wv|K)$/i.test(model)) return model;
  return /Android/i.test(userAgent) ? "Android phone" : "Browser check";
}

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
    return null;
  } finally {
    clearTimeout(timer);
    await onToken.remove().catch(() => undefined);
    await onError.remove().catch(() => undefined);
  }
}

/**
 * The two channels the job's messages name. Android keeps a channel's
 * settings once it exists (the user may have silenced one), so creating them
 * again changes nothing. Best effort: without them Android's default channel
 * shows the notification.
 */
async function createChannels(push: PushPlugin): Promise<void> {
  if (!push.createChannel) return;
  // 4 = shown on screen with a sound; 2 = in the list, silent.
  await push.createChannel({ ...PUSH_CHANNELS.alerts, importance: 4 }).catch(() => undefined);
  await push.createChannel({ ...PUSH_CHANNELS.quiet, importance: 2 }).catch(() => undefined);
}

const stamp = (deps: NotifyDeps) => new Date((deps.now ?? Date.now)()).toISOString();
const newRow = (deps: NotifyDeps, address: string) => ({ address, platform: "android", name: deps.name, settings: pushSettingsJson(DEFAULT_PUSH_SETTINGS), updatedAt: stamp(deps) });

/** Switch notifications on for this phone. */
export async function turnOn(deps: NotifyDeps): Promise<TurnOnOutcome> {
  // Android 13+ shows its "Allow notifications?" question here, once.
  const permission = await deps.push.requestPermissions().catch(() => ({ receive: "denied" }));
  if (permission.receive !== "granted") return "denied";
  await createChannels(deps.push);

  const address = await pushAddress(deps.push, deps.timeoutMs ?? REGISTRATION_TIMEOUT_MS);
  if (!address) return "noAddress";

  try {
    const rows = await deps.rows.list();
    const before = await deps.storage.load().catch(() => null);
    // The row this phone already has — under this address, or under the one
    // it handed over before — keeps its choices; only a phone that is new to
    // the database starts with the defaults.
    const own = rows.find((row) => row.address === address) ?? (before ? rows.find((row) => row.address === before) : undefined);
    if (own) await deps.rows.update(own.id, { address, name: deps.name, updatedAt: stamp(deps) });
    else await deps.rows.create(newRow(deps, address));
  } catch {
    return "failed";
  }
  await deps.storage.save(address);
  return "on";
}

/**
 * Switch notifications off: the row goes, so the job has nowhere to send.
 * Throws when the database could not be reached — the switch then stays on,
 * because the phone would still be notified.
 */
export async function turnOff(deps: Pick<NotifyDeps, "storage" | "rows">): Promise<void> {
  const address = await deps.storage.load();
  if (address) {
    const own = (await deps.rows.list()).find((row) => row.address === address);
    if (own) await deps.rows.remove(own.id);
  }
  await deps.storage.clear();
}

export type KeepOutcome =
  /** Notifications are off on this phone: nothing to do. */
  | "off"
  /** Android no longer allows them: left alone (the user's choice in Android's settings). */
  | "denied"
  | "noAddress"
  /** The row is there under the right address. */
  | "current"
  /** The push service gave a new address: the row carries it now. */
  | "moved"
  /** The row was gone (the job dropped an address it could not reach, or older data was restored): it is back. */
  | "restored";

/**
 * At every start, while notifications are on: make sure the database holds
 * this install's CURRENT push address. Never asks for permission and never
 * switches anything on by itself. May throw when the database cannot be
 * reached — the caller tries again at the next start.
 */
export async function keepAddressCurrent(deps: NotifyDeps): Promise<KeepOutcome> {
  const before = await deps.storage.load();
  if (!before) return "off";
  const permission = await deps.push.checkPermissions().catch(() => ({ receive: "denied" }));
  if (permission.receive !== "granted") return "denied";
  await createChannels(deps.push);

  const address = await pushAddress(deps.push, deps.timeoutMs ?? REGISTRATION_TIMEOUT_MS);
  if (!address) return "noAddress";

  const rows = await deps.rows.list();
  const own = rows.find((row) => row.address === address) ?? rows.find((row) => row.address === before);
  if (!own) {
    await deps.rows.create(newRow(deps, address));
    await deps.storage.save(address);
    return "restored";
  }
  if (own.address !== address) {
    await deps.rows.update(own.id, { address, updatedAt: stamp(deps) });
    await deps.storage.save(address);
    return "moved";
  }
  if (address !== before) await deps.storage.save(address);
  // "The last time the phone confirmed the address": refreshed now and then,
  // not at every start — each write is a change the desktop then pulls.
  const confirmedAt = own.updatedAt ? Date.parse(own.updatedAt) : NaN;
  if (!Number.isFinite(confirmedAt) || (deps.now ?? Date.now)() - confirmedAt > CONFIRM_AFTER_MS) {
    await deps.rows.update(own.id, { updatedAt: stamp(deps) });
  }
  return "current";
}
