/**
 * Enter in a field of the shared New / Edit dialogs saves like the button.
 * A form without a handler is sent by the browser itself: the page reloaded
 * and nothing was saved (seen in the one-field payee dialog).
 */
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ResourceCreateModal } from "./ResourceCreateModal";
import { ResourceEditModal } from "./ResourceEditModal";

const propsWith = (saveButtonProps: object) =>
  ({
    modal: { visible: true, close: vi.fn() },
    register: vi.fn(),
    reset: vi.fn(),
    refineCore: { query: { isLoading: false, data: undefined } },
    saveButtonProps,
  }) as any;

describe.each([
  ["New", ResourceCreateModal],
  ["Edit", ResourceEditModal],
])("%s dialog", (_name, Modal) => {
  const submit = (saveButtonProps: object) => {
    render(<Modal modalProps={propsWith(saveButtonProps)} title="Payee"><input aria-label="Name" /></Modal>);
    const form = screen.getByLabelText("Name").closest("form")!;
    const event = createEvent.submit(form);
    fireEvent(form, event);
    return event;
  };

  it("Enter saves and does not reload the page", () => {
    const onClick = vi.fn();
    expect(submit({ onClick, disabled: false }).defaultPrevented).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("Enter while a save is running does not save twice", () => {
    const onClick = vi.fn();
    expect(submit({ onClick, disabled: true }).defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });
});
