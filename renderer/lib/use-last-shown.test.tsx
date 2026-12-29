/**
 * useLastShown — a closing dialog keeps the words it was opened with.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { useLastShown } from "./use-last-shown";

afterEach(cleanup);

/** A dialog's title the way the screens write it: one of two texts, from state that goes back to null. */
function Title({ kind }: { kind: "transfer" | "adjustment" | null }) {
  const shown = useLastShown(kind);
  return <p>{shown === "transfer" ? "A transfer" : "A balance adjustment"}</p>;
}

describe("useLastShown", () => {
  it("gives the value while there is one, and the last one once it is gone", () => {
    const { rerender } = render(<Title kind="transfer" />);
    expect(screen.getByText("A transfer")).toBeTruthy();

    // The dialog was closed: the state is null, the words stay.
    rerender(<Title kind={null} />);
    expect(screen.getByText("A transfer")).toBeTruthy();

    // Opened for the other kind: the new words at once.
    rerender(<Title kind="adjustment" />);
    expect(screen.getByText("A balance adjustment")).toBeTruthy();
    rerender(<Title kind={null} />);
    expect(screen.getByText("A balance adjustment")).toBeTruthy();
  });
});
