/**
 * push-plugin.ts — can THIS build, on THIS device, receive notifications, and
 * through what? (The one place that imports the push plugin, so that
 * bank-notifications.ts stays free of it and testable.)
 *
 *   ready        the installed app, built with a push project's config file
 *                (phone/android/app/google-services.json): the real plugin.
 *   unavailable  "browser"   — the browser check: there is no push service.
 *                "noProject" — the installed app, built WITHOUT that file.
 *                              Asking the push service for an address would
 *                              take the whole app down then (the plugin's
 *                              `register()` does), so it is never asked.
 *
 * A third case exists only on the dev PC: `PHONE_PUSH_STANDIN=1` at the dev
 * server (phone/vite.config.ts) puts a made-up plugin in the browser check,
 * so the switch and what it writes can be looked at against the local mock.
 * It grants the permission and hands out one made-up address per browser
 * profile; nothing is ever delivered to it. Never part of a built app.
 *
 * The made-up plugin can also FAKE the two things a real notification does,
 * from the browser's console, so that "a tap opens the inbox" can be walked
 * without a phone (use-notification-taps.ts listens for both):
 *
 *   __pushStandIn.tap({ open: "cash" })                    a tap on a notification
 *   __pushStandIn.tap({ open: "cash", account: "<id>" })   … that is about one account
 *   __pushStandIn.arrive()                                 one arriving while the app is open
 */
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import type { PushPlugin } from "./bank-notifications";

export type PushAvailability = { kind: "ready"; plugin: PushPlugin } | { kind: "unavailable"; reason: "browser" | "noProject" };

/** Put in by phone/vite.config.ts; not defined at all under Vitest. */
const BUILT_WITH_PROJECT = typeof __PUSH_PROJECT__ !== "undefined" && __PUSH_PROJECT__ === true;
const STAND_IN = typeof __PUSH_STANDIN__ !== "undefined" && __PUSH_STANDIN__ === true;

/** What Settings says when notifications cannot work here. */
export const UNAVAILABLE_WORDS: Record<"browser" | "noProject", string> = {
  browser: "Notifications only work in the installed app, not in this browser check.",
  noProject: "This build of the app has no push project, so it cannot receive notifications.",
};

/** The dev PC's made-up plugin (see the file comment). */
function standInPlugin(): PushPlugin {
  const KEY = "push.standin.address";
  const listeners = new Set<(token: { value: string }) => void>();
  const tapListeners = new Set<(action: { notification?: { data?: unknown } }) => void>();
  const arrivalListeners = new Set<(notification: { data?: unknown }) => void>();
  // The console's handle on the two fake events (see the file comment).
  (window as unknown as { __pushStandIn?: unknown }).__pushStandIn = {
    tap: (data: unknown) => tapListeners.forEach((listener) => listener({ notification: { data } })),
    arrive: (data: unknown = {}) => arrivalListeners.forEach((listener) => listener({ data })),
  };
  return {
    checkPermissions: async () => ({ receive: "granted" }),
    requestPermissions: async () => ({ receive: "granted" }),
    async register() {
      let address = window.localStorage.getItem(KEY);
      if (!address) {
        address = `browser-check-push-address-${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
        window.localStorage.setItem(KEY, address);
      }
      for (const listener of listeners) listener({ value: address });
    },
    async addListener(event: string, listener: any) {
      const set = event === "registration" ? listeners : event === "pushNotificationActionPerformed" ? tapListeners : event === "pushNotificationReceived" ? arrivalListeners : null;
      set?.add(listener);
      return { remove: async () => void set?.delete(listener) };
    },
  } as PushPlugin;
}

let standIn: PushPlugin | null = null;

export function pushAvailability(): PushAvailability {
  if (Capacitor.isNativePlatform()) {
    return BUILT_WITH_PROJECT ? { kind: "ready", plugin: PushNotifications as unknown as PushPlugin } : { kind: "unavailable", reason: "noProject" };
  }
  if (STAND_IN) return { kind: "ready", plugin: (standIn ??= standInPlugin()) };
  return { kind: "unavailable", reason: "browser" };
}
