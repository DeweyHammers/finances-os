/**
 * Toast — one short line that says what just happened ("From now on: Corner
 * Market → Groceries"), shown for a few seconds over whatever screen is open.
 *
 * It belongs to the app's frame and not to a screen, because the thing it
 * reports usually ends the screen that did it: the Assign screen saves and
 * goes back to the ledger, and the sentence has to be there when the ledger
 * appears. Any screen calls `useToast().show("…")`.
 *
 * It is a flat tinted card, mint for "done" and rose for "failed" (the
 * desktop's toasts), not a filled bar.
 *
 * It sits at the TOP, under the title bar: the bottom of the screen holds the
 * tabs, the status line and the "+" button, and a line over those would cover
 * the one button the user is most likely to reach for next.
 *
 * The message and the "open" flag are kept apart (the desktop's toast pattern,
 * CLAUDE.md → "Toast pattern"): emptying the text only after the exit
 * animation keeps the pill from collapsing while it fades.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Alert, Snackbar } from "@mui/material";
import { UI } from "../../../renderer/lib/ui";

export type ToastKind = "done" | "failed";

interface ToastApi {
  /** Show a line. A new one replaces the one on screen. */
  show(message: string, kind?: ToastKind): void;
}

/** Outside the provider (a screen rendered alone in a test) a toast is simply not shown. */
const ToastContext = createContext<ToastApi>({ show: () => undefined });

export const useToast = (): ToastApi => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [kind, setKind] = useState<ToastKind>("done");

  const show = useCallback((text: string, as: ToastKind = "done") => {
    setMessage(text);
    setKind(as);
    setOpen(true);
  }, []);
  const api = useMemo<ToastApi>(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <Snackbar
        open={open}
        // A failure stays longer: it has to be read, and it names what to do.
        autoHideDuration={kind === "failed" ? 7000 : 3500}
        onClose={(_event, reason) => reason !== "clickaway" && setOpen(false)}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        slotProps={{ transition: { onExited: () => setMessage("") } }}
        // Under the title bar (64px) and the phone's own status bar.
        sx={{ top: "calc(68px + env(safe-area-inset-top)) !important" }}
      >
        <Alert
          data-testid="toast"
          severity={kind === "failed" ? "error" : "success"}
          onClose={() => setOpen(false)}
          sx={{
            width: "100%",
            fontWeight: 500,
            // Opaque tints: the toast lies over rows it must not let through.
            ...(kind === "failed"
              ? { bgcolor: UI.negativeSoft, borderColor: UI.negativeBorder, color: UI.negativeTextSoft }
              : { bgcolor: UI.accentSoft, borderColor: UI.accentBorder, color: UI.accentTextSoft }),
            "& .MuiAlert-action": { pt: 0, alignItems: "center" },
          }}
        >
          {message}
        </Alert>
      </Snackbar>
    </ToastContext.Provider>
  );
}
