/**
 * A dialog that closes keeps its words until it has faded out.
 *
 * The parents close these two by forgetting what they were about (the group a
 * subsection goes into, the thing to delete). Both used to draw that "nothing"
 * for the length of the fade: "New subsection" lost its second line and got
 * shorter on screen (user report, Dec 29 2026), the confirm read "undefined".
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AddSubsectionModal } from "../budget/AddSubsectionModal";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";

vi.mock("@refinedev/core", () => ({ useCreate: () => ({ mutate: vi.fn() }) }));

describe("a dialog that is closing", () => {
  it("New subsection keeps the line that names its group", () => {
    const dialog = (group: { id: string; name: string } | null) => (
      <AddSubsectionModal open={!!group} groupId={group?.id ?? null} groupName={group?.name} nextSortOrder={0} onClose={vi.fn()} />
    );
    const { rerender } = render(dialog({ id: "g1", name: "Everyday" }));
    expect(screen.getByText(/In the group Everyday\./)).toBeInTheDocument();

    rerender(dialog(null));
    expect(screen.getByText(/In the group Everyday\./)).toBeInTheDocument();

    // Opened for another group: that one's name at once.
    rerender(dialog({ id: "g2", name: "Savings" }));
    expect(screen.getByText(/In the group Savings\./)).toBeInTheDocument();
  });

  it("the delete question keeps naming what it was about", () => {
    const dialog = (item: { name: string } | null) => (
      <ConfirmDeleteDialog open={!!item} title="Remove item?" description={`Remove "${item?.name}" from the budget?`} onConfirm={vi.fn()} onClose={vi.fn()} />
    );
    const { rerender } = render(dialog({ name: "Streaming" }));
    rerender(dialog(null));
    expect(screen.getByText('Remove "Streaming" from the budget?')).toBeInTheDocument();
    expect(screen.queryByText(/undefined/)).toBeNull();

    // While it is open its words follow the caller.
    rerender(dialog({ name: "Gym" }));
    expect(screen.getByText('Remove "Gym" from the budget?')).toBeInTheDocument();
  });
});
