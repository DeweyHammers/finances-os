/**
 * use-android-back — what Android's back button (or the back swipe) does.
 *
 * Capacitor leaves the back button to the app: without a listener nothing
 * happens at all. The rule here is the usual one for a tabbed app:
 *   - on Settings (or any screen opened on top of a tab) → go back to where
 *     it was opened from;
 *   - on a tab that is not the start page → go to the start page (Overview);
 *   - on the start page → send the app to the background (not "exit": coming
 *     back is instant and the connection status is still there).
 *
 * Before any of that: an open LAYER (the category screen, a confirm dialog)
 * closes first. A layer is not a route, so the screen that opens one says so
 * with `useBackHandler(open, close)`; the newest open layer gets the press.
 *
 * In the browser check the listener never fires; the browser's own back
 * button works through the hash history as usual.
 */
import { useEffect, useRef } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { useLocation, useNavigate } from "react-router";
import { TABS } from "./components/BottomTabs";

const START_PATH = "/";

/** The open layers' close functions, oldest first. Module-level: there is one back button. */
const layers: { close: () => void }[] = [];

/** Close the newest open layer, if any. Exported for the test. */
export function closeTopLayer(): boolean {
  const top = layers[layers.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

/**
 * While `open` is true, Android's back button calls `close` instead of
 * leaving the screen. For dialogs and full-screen pickers.
 */
export function useBackHandler(open: boolean, close: () => void): void {
  // The newest `close` without re-registering on every render.
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const layer = { close: () => latest.current() };
    layers.push(layer);
    return () => {
      const at = layers.indexOf(layer);
      if (at >= 0) layers.splice(at, 1);
    };
  }, [open]);
}

export function useAndroidBack(): void {
  const navigate = useNavigate();
  const location = useLocation();
  // The listener is registered once; it reads the current place from a ref.
  const current = useRef(location);
  current.current = location;

  useEffect(() => {
    const registration = CapacitorApp.addListener("backButton", () => {
      if (closeTopLayer()) return;
      const { pathname, key } = current.current;
      const onTab = TABS.some((tab) => tab.path === pathname);
      if (!onTab) {
        // `key` is "default" for the entry the app started on: nothing to go
        // back to (the page was opened directly), so go to the start page.
        if (key === "default") navigate(START_PATH, { replace: true });
        else navigate(-1);
      } else if (pathname !== START_PATH) {
        navigate(START_PATH, { replace: true });
      } else {
        void CapacitorApp.minimizeApp();
      }
    });
    return () => {
      void registration.then((handle) => handle.remove());
    };
  }, [navigate]);
}
