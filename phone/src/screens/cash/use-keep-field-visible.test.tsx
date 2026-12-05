/**
 * The field being typed in stays above the bar pinned to the bottom of the
 * page (the transaction form's Save bar) — use-keep-field-visible.ts.
 *
 * jsdom lays nothing out, so the positions are given by hand: a 600px-tall
 * scrolling area starting at y = 100, and a Save bar whose top edge is at
 * y = 400 once the keyboard is open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { FIELD_MARGIN, scrollToReveal, useKeepFieldVisible } from "./use-keep-field-visible";

describe("scrollToReveal", () => {
  const TOP = 100;
  const BAR = 400;

  it("leaves a field alone that is fully visible", () => {
    expect(scrollToReveal({ top: 150, bottom: 210 }, TOP, BAR)).toBe(0);
    // Exactly at the two edges, margins included.
    expect(scrollToReveal({ top: TOP + FIELD_MARGIN, bottom: BAR - FIELD_MARGIN }, TOP, BAR)).toBe(0);
  });

  it("lifts a field that is behind the bar just clear of it", () => {
    // Its bottom is 30px below the bar's top: 30 + the margin.
    expect(scrollToReveal({ top: 370, bottom: 430 }, TOP, BAR)).toBe(30 + FIELD_MARGIN);
    // Only its last pixels are covered.
    expect(scrollToReveal({ top: 335, bottom: 395 }, TOP, BAR)).toBe(395 - (BAR - FIELD_MARGIN));
  });

  it("brings down a field that is above the visible room", () => {
    expect(scrollToReveal({ top: 60, bottom: 120 }, TOP, BAR)).toBe(60 - (TOP + FIELD_MARGIN));
  });

  it("aligns a field taller than the room at its top", () => {
    expect(scrollToReveal({ top: 300, bottom: 700 }, TOP, BAR)).toBe(300 - (TOP + FIELD_MARGIN));
  });
});

// ── The hook, on a made-up form ──────────────────────────────────────────────

/** Viewport positions by test id; a test changes them to "open the keyboard". */
let rects: Record<string, { top: number; bottom: number }> = {};
const rectOf = (el: Element) => {
  const id = (el as HTMLElement).dataset.testid ?? "";
  const { top, bottom } = rects[id] ?? { top: 0, bottom: 0 };
  return { top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
};

function Form({ withForm = true }: { withForm?: boolean }) {
  const [form, setForm] = useState<HTMLElement | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  useKeepFieldVisible(form, bar);
  return (
    <main data-testid="scroller" style={{ overflowY: "auto" }}>
      {withForm && (
        <form ref={setForm}>
          {/* MUI's TextField root carries this class; the box, not the <input>, is what must be visible. */}
          <div className="MuiFormControl-root" data-testid="memo-box">
            <input aria-label="Memo" data-testid="memo" />
          </div>
          <input aria-label="Date" type="date" data-testid="date" />
          <div ref={bar} data-testid="bar">
            <button type="submit">Save</button>
          </div>
        </form>
      )}
    </main>
  );
}

beforeEach(() => {
  rects = { scroller: { top: 100, bottom: 700 }, "memo-box": { top: 480, bottom: 540 }, bar: { top: 620, bottom: 700 } };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return rectOf(this);
  });
  // The hook waits one frame after a focus (the browser's own scroll runs first).
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callback(0);
    return 1;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const scroller = () => screen.getByTestId("scroller");

describe("useKeepFieldVisible", () => {
  it("does nothing when the focused field is clear of the bar", () => {
    render(<Form />);
    act(() => screen.getByLabelText("Memo").focus());
    expect(scroller().scrollTop).toBe(0);
  });

  it("scrolls the field above the bar when the focus lands on one behind it", () => {
    rects["memo-box"] = { top: 590, bottom: 650 };
    render(<Form />);
    act(() => screen.getByLabelText("Memo").focus());
    // 650 has to come up to 620 − margin.
    expect(scroller().scrollTop).toBe(650 - (620 - FIELD_MARGIN));
  });

  it("scrolls again when the keyboard opens and the bar moves up over the field", () => {
    render(<Form />);
    act(() => screen.getByLabelText("Memo").focus());
    expect(scroller().scrollTop).toBe(0);

    // The keyboard: the page gets shorter, the bar's top is now at 400.
    rects.bar = { top: 400, bottom: 480 };
    act(() => {
      fireEvent(window, new Event("resize"));
    });
    expect(scroller().scrollTop).toBe(540 - (400 - FIELD_MARGIN));
  });

  it("leaves the page alone on a resize while nothing is being typed in", () => {
    rects.bar = { top: 400, bottom: 480 };
    render(<Form />);
    act(() => {
      fireEvent(window, new Event("resize"));
    });
    expect(scroller().scrollTop).toBe(0);
  });

  it("ignores fields that open their own picker instead of the keyboard, and the bar's own button", () => {
    rects.date = { top: 590, bottom: 650 };
    render(<Form />);
    act(() => screen.getByLabelText("Date").focus());
    expect(scroller().scrollTop).toBe(0);
    act(() => screen.getByRole("button", { name: "Save" }).focus());
    expect(scroller().scrollTop).toBe(0);
  });

  it("starts working when the form appears after the screen (a skeleton came first)", () => {
    rects["memo-box"] = { top: 590, bottom: 650 };
    const { rerender } = render(<Form withForm={false} />);
    rerender(<Form />);
    act(() => screen.getByLabelText("Memo").focus());
    expect(scroller().scrollTop).toBe(650 - (620 - FIELD_MARGIN));
  });

  it("stops listening when the form goes away", () => {
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<Form />);
    unmount();
    expect(remove.mock.calls.some(([type]) => type === "resize")).toBe(true);
  });
});
