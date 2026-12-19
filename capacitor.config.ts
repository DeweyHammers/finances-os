/**
 * capacitor.config.ts — the PHONE app's wrapper (plans/phone-app.md, piece 2).
 *
 * Capacitor puts the built phone page (`phone/dist`, made by Vite from
 * `phone/`) inside an Android app (`phone/android`). The desktop app does not
 * read this file.
 *
 * Why it sits in the repo root and not in `phone/`: the Capacitor CLI finds
 * its plugins by reading the `package.json` beside this file, and the phone
 * shares the root `package.json` / `node_modules` with the desktop (same
 * React, same MUI, same shared maths — nothing is installed twice). Every
 * Capacitor package is a devDependency there on purpose: Vite bundles what the
 * phone page needs into `phone/dist`, and devDependencies are never packed
 * into the desktop's `app.asar`.
 *
 * Run every `npx cap …` command from the repo root.
 */
import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  // The app's permanent identity on the phone. NEVER change it: Android would
  // treat the next APK as a different app instead of an update.
  appId: "app.financesos.phone",
  appName: "Finances OS",
  webDir: "phone/dist",
  android: {
    path: "phone/android",
    // The WebView's own colour until the page has painted: the app's canvas
    // (`background.default` of the theme, `@color/canvas` in the Android
    // project's colors.xml). Without it a start flashes white.
    backgroundColor: "#0f172a",
  },
  plugins: {
    // Capacitor's built-in handling of the status bar and the navigation bar.
    SystemBars: {
      // "DARK" = the bars sit on a dark ground, so their clock and icons are
      // drawn LIGHT. The default follows the phone's light / dark mode, and a
      // phone in light mode then gets a dark clock on the app's dark top bar.
      // The app has one look, so it is fixed. (The bar's COLOUR is the page's
      // own: the app draws edge to edge and the top bar reaches under it.)
      style: "DARK",
      // phone/index.html says viewport-fit=cover. Telling the plugin up
      // front spares the first frames a padded, then un-padded page.
      initialViewportFitValueHint: "cover",
    },
    // Bank import spike, check 3 (plans/bank-import.md). Android shows a push
    // by itself while the app is closed; with the app OPEN the plugin decides,
    // and without this a notification would arrive silently and unseen.
    PushNotifications: {
      presentationOptions: ["alert", "sound"],
    },
  },
};

export default config;
