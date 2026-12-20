/**
 * use-notification-taps.ts — the React side of notification-tap.ts: listen
 * for a tap on a bank notification and go where it points.
 *
 * Mounted once, in App.tsx. Two things arrive from the push plugin:
 *
 *   a TAP        ("pushNotificationActionPerformed") — the user tapped a
 *                notification. The plugin keeps the event until a listener
 *                exists, so a tap that STARTED the app is delivered here as
 *                soon as this hook is mounted. The app's lists are asked for
 *                again (the notification is news the cache does not have
 *                yet), and the app goes to the Cash tab or the account the
 *                notification is about — where the inbox is on top.
 *   an ARRIVAL   ("pushNotificationReceived") — a notification came in while
 *                the app is open. Only the lists are refreshed, so the new
 *                row and the count on the Cash tab show without a tap. The
 *                screen is left alone.
 *
 * Nothing is listened for in a build or a browser that cannot receive
 * notifications (push-plugin.ts → pushAvailability); the browser check's
 * made-up plugin can fake both events (see there).
 */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import { tapNavigation } from "./notification-tap";
import { pushAvailability } from "./push-plugin";

export function useNotificationTaps(): void {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  // The listeners are registered once; they read the current place from a ref.
  const current = useRef(location.pathname);
  current.current = location.pathname;

  useEffect(() => {
    const availability = pushAvailability();
    if (availability.kind !== "ready") return;
    const push = availability.plugin;
    /** Every list a screen reads is fetched again (the ones on screen now, the others when next shown). */
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ["list"] });

    const handles = [
      push.addListener("pushNotificationActionPerformed", (action) => {
        refresh();
        const go = tapNavigation(action?.notification?.data, current.current);
        if (go) navigate(go.path, { replace: go.replace });
      }),
      push.addListener("pushNotificationReceived", refresh),
    ];
    return () => {
      for (const handle of handles) void handle.then((registration) => registration.remove()).catch(() => undefined);
    };
  }, [navigate, queryClient]);
}
