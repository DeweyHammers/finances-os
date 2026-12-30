/**
 * useLastShown — what a dialog should keep SHOWING while it closes.
 *
 * A dialog is usually open while some state holds a value ("which row is
 * being deleted", "which kind of row was tapped") and closed when that state
 * is null. Its words are worked out from the same state — so the moment it is
 * set to null the words change to the "nothing" case, while the dialog is
 * still on screen for the 200 ms of its fade. The user sees the title and the
 * sentence jump to other text as the dialog goes (user report, Dec 23 2026:
 * "the text does this funny moving effect while the popup closes").
 *
 * This returns the value itself while there is one, and the last one there
 * was while it is null: draw the dialog's words from it, and keep deciding
 * `open` from the state.
 */
import { useRef } from "react";

export function useLastShown<T>(value: T | null | undefined): T | null {
  const last = useRef<T | null>(null);
  if (value !== null && value !== undefined) last.current = value;
  return last.current;
}
