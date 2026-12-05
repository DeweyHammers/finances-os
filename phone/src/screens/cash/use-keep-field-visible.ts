/**
 * use-keep-field-visible — keeps the field being typed in ABOVE a bar that is
 * pinned to the bottom of the scrolling page (the transaction form's Save bar).
 *
 * Why it is needed: when a field gets the focus and the keyboard opens, the
 * WebView scrolls that field into view by itself — but "in view" means inside
 * the scrolling area, and a sticky bar lies ON TOP of that area's bottom
 * edge. So a field low on the form (the Memo) ended up exactly behind Save,
 * and the user had to scroll by hand to see what they were typing (reported
 * from the phone, 0.15.1).
 *
 * What it does: while a text field inside the form has the focus, it checks
 * the field against the bar's top edge — when the focus arrives, and again on
 * every change of the viewport's size, which is how the opening keyboard
 * shows up in the page — and scrolls the page just far enough for the whole
 * field (label included) to sit clear of the bar. A field that is already
 * clear is left alone: nothing jumps while moving between visible fields.
 */
import { useEffect, type RefObject } from "react";
// (The form is passed as an ELEMENT, from a callback ref kept in state: the
// transaction screen draws a skeleton first, so the form does not exist when
// the screen mounts, and an effect keyed on a ref object would never notice
// it arriving.)

/** Room left between the field and the bar (or the top edge), in px. */
export const FIELD_MARGIN = 12;

/**
 * How far the scrolling area has to move for a field to be fully visible, in
 * px: positive = scroll DOWN (the content moves up), negative = scroll up,
 * 0 = it is fine where it is. All three arguments are viewport coordinates.
 *
 * A field taller than the visible room is aligned at its top (its first line
 * is what is being typed into).
 */
export function scrollToReveal(
  field: { top: number; bottom: number },
  /** The top edge of the visible room: the scrolling area's own top. */
  visibleTop: number,
  /** The bottom edge of the visible room: the pinned bar's top. */
  visibleBottom: number,
  margin = FIELD_MARGIN,
): number {
  const top = visibleTop + margin;
  const bottom = visibleBottom - margin;
  // Hidden above (or too tall to fit): bring its top to the top edge.
  if (field.top < top || field.bottom - field.top > bottom - top) return Math.round(field.top - top);
  // Hidden behind the bar: lift it just clear of it.
  if (field.bottom > bottom) return Math.round(field.bottom - bottom);
  return 0;
}

/** The elements that bring the keyboard up. A date or a select opens its own picker instead. */
function isTypingField(el: Element | null): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && !["date", "checkbox", "radio", "button", "submit", "hidden"].includes(el.type);
}

/** The nearest ancestor that scrolls (the app's `main`). */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

/**
 * While a text field inside `form` is focused, keep it clear of `barRef`
 * (the bar pinned to the bottom of the same scrolling area). `form` is null
 * until the form is drawn.
 */
export function useKeepFieldVisible(form: HTMLElement | null, barRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!form) return;

    const reveal = () => {
      const focused = document.activeElement;
      const bar = barRef.current;
      if (!bar || !isTypingField(focused) || !form.contains(focused) || bar.contains(focused)) return;
      const scroller = scrollerOf(form);
      if (!scroller) return;
      // The whole field as it is drawn: MUI's box with its floating label, not only the <input> inside.
      const box = (focused.closest(".MuiFormControl-root") as HTMLElement | null) ?? focused;
      const by = scrollToReveal(box.getBoundingClientRect(), scroller.getBoundingClientRect().top, bar.getBoundingClientRect().top);
      if (by !== 0) scroller.scrollTop += by;
    };

    // After the browser's own scroll-into-view for the new focus has run.
    let frame = 0;
    const onFocus = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(reveal);
    };
    form.addEventListener("focusin", onFocus);
    // The keyboard opening (or closing, or the phone turning) resizes the
    // page; depending on the WebView one or both of these fire, repeatedly
    // while the keyboard slides in. Each time the field is checked again.
    window.addEventListener("resize", reveal);
    window.visualViewport?.addEventListener("resize", reveal);
    // And the scrolling area itself: the bar is pinned to ITS bottom edge, so
    // whichever way the keyboard makes room (a smaller window, or an inset the
    // app shell pads itself with), the area's height changes exactly when the
    // bar moves. (Not in jsdom, hence the check.)
    const scroller = scrollerOf(form);
    const watcher = typeof ResizeObserver === "undefined" || !scroller ? null : new ResizeObserver(reveal);
    if (scroller) watcher?.observe(scroller);
    return () => {
      cancelAnimationFrame(frame);
      form.removeEventListener("focusin", onFocus);
      window.removeEventListener("resize", reveal);
      window.visualViewport?.removeEventListener("resize", reveal);
      watcher?.disconnect();
    };
  }, [form, barRef]);
}
