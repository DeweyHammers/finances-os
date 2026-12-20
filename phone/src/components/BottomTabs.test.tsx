/**
 * The count on a tab (BottomTabs): the Cash tab carries how many bank
 * transactions wait for a Plan item, whichever tab is open — and nothing
 * when none does.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { waitingCountLabel } from "../../../renderer/lib/bank-inbox";
import { BottomTabs } from "./BottomTabs";

afterEach(cleanup);

describe("the tabs", () => {
  it("show a count on the tab it is for, with what it means for a screen reader", () => {
    render(<BottomTabs current="/" onChange={() => undefined} counts={{ "/cash": 3 }} countLabel={(_path, count) => waitingCountLabel(count)} />);
    const badge = screen.getByTestId("tab-count-Cash");
    expect(badge.textContent).toBe("3");
    expect(badge.getAttribute("aria-label")).toBe("3 transactions need a category");
    // The other tabs carry none.
    for (const label of ["Plan", "Overview", "Costs"]) expect(screen.queryByTestId(`tab-count-${label}`)).toBeNull();
  });

  it("show no count for zero, or when none is given", () => {
    const { unmount } = render(<BottomTabs current="/cash" onChange={() => undefined} counts={{ "/cash": 0 }} />);
    expect(screen.queryByTestId("tab-count-Cash")).toBeNull();
    unmount();
    render(<BottomTabs current="/cash" onChange={() => undefined} />);
    expect(screen.queryByTestId("tab-count-Cash")).toBeNull();
  });

  it("a tab with a count is still the same tab", () => {
    const onChange = vi.fn();
    render(<BottomTabs current="/" onChange={onChange} counts={{ "/cash": 12 }} />);
    fireEvent.click(screen.getByRole("button", { name: /Cash/ }));
    expect(onChange).toHaveBeenCalledWith("/cash");
  });
});
