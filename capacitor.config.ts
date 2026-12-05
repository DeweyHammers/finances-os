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
  },
};

export default config;
