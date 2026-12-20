/**
 * settings-storage.ts — where the phone keeps the database URL and token.
 *
 * `@capacitor/preferences` is Android's app-private key/value store
 * (SharedPreferences): only this app can read it, and uninstalling the app
 * removes it. In the browser check (`npm run phone:dev`) the same plugin falls
 * back to the page's localStorage — which is why the browser check is only
 * ever pointed at the local mock, never at the real database.
 *
 * The token is never logged and never shown again after it was typed.
 */
import { Preferences } from "@capacitor/preferences";
import type { PushStorage } from "./bank-notifications";
import type { SavedSettings, SettingsStorage } from "./connection";

const URL_KEY = "database.url";
const TOKEN_KEY = "database.token";

export const preferencesStorage: SettingsStorage = {
  async load(): Promise<SavedSettings | null> {
    const [url, token] = await Promise.all([Preferences.get({ key: URL_KEY }), Preferences.get({ key: TOKEN_KEY })]);
    if (!url.value || !token.value) return null;
    return { url: url.value, token: token.value };
  },

  async save(settings: SavedSettings): Promise<void> {
    await Preferences.set({ key: URL_KEY, value: settings.url });
    await Preferences.set({ key: TOKEN_KEY, value: settings.token });
  },

  async clear(): Promise<void> {
    await Preferences.remove({ key: URL_KEY });
    await Preferences.remove({ key: TOKEN_KEY });
  },
};

// ── Notifications ───────────────────────────────────────────────────────────

const PUSH_ADDRESS_KEY = "push.address";

/**
 * The push address this phone last handed to the database — which is also
 * how it remembers that notifications are ON (bank-notifications.ts). Not a
 * secret: it only says where the push service delivers for this install.
 */
export const pushStorage: PushStorage = {
  async load(): Promise<string | null> {
    return (await Preferences.get({ key: PUSH_ADDRESS_KEY })).value || null;
  },
  async save(address: string): Promise<void> {
    await Preferences.set({ key: PUSH_ADDRESS_KEY, value: address });
  },
  async clear(): Promise<void> {
    await Preferences.remove({ key: PUSH_ADDRESS_KEY });
  },
};
