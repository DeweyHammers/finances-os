/**
 * One click, one assignment. The popovers fade out for a moment after their
 * button was pressed and the button still takes clicks meanwhile, so a double
 * click used to add (or move) the money twice. Each opening acts once.
 *
 * Made-up data only.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AssignMoneyPopover } from "./AssignMoneyPopover";
import { MoveMoneyPopover } from "./MoveMoneyPopover";

const OPTIONS = [{ itemId: "i-fun", itemName: "Fun", availableCents: 0, groupId: "g", groupName: "Everyday" }];
const PERIODS = [{ key: "P1", label: "Pay Week 1", dateRange: "Dec 2 - Dec 8" }] as any;

function pick(name: string) {
  const input = screen.getByRole("combobox");
  fireEvent.mouseDown(input);
  fireEvent.click(screen.getByText(name));
}

describe("AssignMoneyPopover acts once per opening", () => {
  const show = (over: Record<string, unknown>) => (
    <AssignMoneyPopover open anchorEl={document.body} options={OPTIONS} periods={PERIODS} onClose={vi.fn()} onManualAssign={vi.fn()} onAutoAssign={vi.fn()} {...over} />
  );

  it("Auto: a double click assigns the pay week once, and the next opening can assign again", async () => {
    const onAutoAssign = vi.fn();
    const view = render(show({ onAutoAssign }));
    fireEvent.click(screen.getByText("Auto"));
    const button = screen.getByText("Pay Week 1").closest("button")!;
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onAutoAssign).toHaveBeenCalledTimes(1);

    view.rerender(show({ onAutoAssign, open: false }));
    view.rerender(show({ onAutoAssign, open: true }));
    fireEvent.click(await screen.findByText("Auto"));
    fireEvent.click(screen.getByText("Pay Week 1").closest("button")!);
    await waitFor(() => expect(onAutoAssign).toHaveBeenCalledTimes(2));
  });

  it("Manually: a double click on Assign adds the amount once", () => {
    const onManualAssign = vi.fn();
    render(show({ onManualAssign }));
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "25" } });
    pick("Fun");
    const button = screen.getByRole("button", { name: "Assign" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onManualAssign).toHaveBeenCalledTimes(1);
    expect(onManualAssign).toHaveBeenCalledWith({ itemId: "i-fun", amountCents: 2500 });
  });
});

describe("MoveMoneyPopover acts once per opening", () => {
  it("a double click on Move moves the amount once", () => {
    const onMove = vi.fn();
    render(<MoveMoneyPopover open anchorEl={document.body} sourceItemId="i-gas" sourceName="Gas" sourceAvailableCents={4000} options={OPTIONS} onClose={vi.fn()} onMove={onMove} />);
    pick("Fun");
    const button = screen.getByRole("button", { name: /^Move/ });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onMove).toHaveBeenCalledTimes(1);
  });
});
