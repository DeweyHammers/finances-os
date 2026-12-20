/**
 * The phone's inbox block as it is drawn (InboxBlock), and the answers given
 * straight from it.
 *
 * data/inbox.test.ts pins that an answer written by the phone is the
 * desktop's answer; this file pins the screen around it: nothing at all while
 * nothing waits, a row per waiting transaction with what the shared rule says
 * it offers, the account's name only where it is needed, the first rows and
 * "Show all", and that the one-tap suggestion / Keep / Delete send exactly
 * the shared plan as ONE batch and then say what happened.
 *
 * `useInbox` answers from the made-up household in data/inbox.fixture.ts;
 * the writer is a stand-in that records what it is handed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { deleteDroppedOperations, keepDroppedOperations, planAcceptSuggestion } from "../../../../renderer/lib/bank-inbox";
import { ToastProvider } from "../../components/Toast";
import { INBOX_CONTEXT, INBOX_TRANSACTIONS, inboxEntry, inboxView } from "../../data/inbox.fixture";
import type { InboxView } from "../../data/use-inbox";

const { useInboxMock, writer } = vi.hoisted(() => ({
  useInboxMock: vi.fn(),
  writer: { create: vi.fn(), update: vi.fn(), remove: vi.fn(), batch: vi.fn() },
}));
vi.mock("../../data/use-inbox", () => ({ useInbox: useInboxMock }));
vi.mock("../../data/queries", () => ({ useWriter: () => writer }));

import { InboxBlock } from "./InboxBlock";

/** Where the app is, so a tap that opens the Assign screen can be seen. */
function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function show(accountId?: string) {
  return render(
    <MemoryRouter initialEntries={["/cash"]}>
      <ToastProvider>
        <Routes>
          <Route path="*" element={<InboxBlock accountId={accountId} />} />
        </Routes>
        <Where />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/** What `useInbox` answers: the fixture's view for the account asked for, optionally changed. */
function inbox(patch: Partial<InboxView> = {}, rows = INBOX_TRANSACTIONS) {
  useInboxMock.mockImplementation((accountId?: string | null) => inboxView(accountId, rows, patch));
}

const rows = () => screen.queryAllByTestId("inbox-row");
const rowOf = (name: string) => rows().find((row) => row.textContent?.includes(name))!;
const toast = async () => (await screen.findByTestId("toast")).textContent;

beforeEach(() => {
  useInboxMock.mockReset();
  for (const mock of Object.values(writer)) mock.mockReset();
  writer.batch.mockResolvedValue([]);
  inbox();
});
afterEach(cleanup);

describe("the inbox block", () => {
  it("is not there at all while nothing waits, or while what waits cannot be described yet", () => {
    inbox({ entries: [] });
    const { container, unmount } = show();
    expect(container.querySelector('[data-testid="inbox-block"]')).toBeNull();
    unmount();
    inbox({ ready: false });
    expect(show().container.querySelector('[data-testid="inbox-block"]')).toBeNull();
  });

  it("on the Cash tab: every open account's waiting rows, newest first, the first four and 'Show all'", () => {
    show();
    // Asked for with no account: all of them.
    expect(useInboxMock).toHaveBeenCalledWith(undefined);
    expect(screen.getByTestId("inbox-count").textContent).toBe("7");
    expect(screen.getByTestId("inbox-count").getAttribute("aria-label")).toBe("7 transactions need a category");
    expect(rows().map((row) => within(row).getAllByRole("button")[0].getAttribute("aria-label"))).toEqual([
      "Assign Bright Pharmacy $8.15",
      "Assign Corner Market Fuel $41.80",
      "Assign Bright Pharmacy $12.49",
      "Assign Side Gig Co $120.00",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(rows()).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(rows()).toHaveLength(4);
  });

  it("a row says who, how much (money in with a plus), when, in which account, the bank's line — and carries the bank's marks", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    const pharmacy = rows()[0];
    expect(pharmacy.textContent).toContain("Bright Pharmacy");
    expect(pharmacy.textContent).toContain("-$8.15");
    expect(pharmacy.textContent).toContain("Dec 19 · Savings · BRIGHT PHARMACY #114");
    // Imported, and not posted yet.
    expect(within(pharmacy).getByTestId("mark-bank")).toBeTruthy();
    expect(within(pharmacy).getByTestId("mark-pending")).toBeTruthy();

    const gig = rowOf("Side Gig Co");
    expect(gig.textContent).toContain("+$120.00");
    expect(within(gig).queryByTestId("mark-pending")).toBeNull();
    // A name whose rule always asks says so; a line without a name shows the bank's line as its name.
    expect(rowOf("Station Kiosk").textContent).toContain("Station Kiosk always asks.");
    expect(rowOf("CHECK 1042").textContent).toContain("Dec 16 · Checking");
  });

  it("in an account's ledger: that account's rows only, and no account name on them", () => {
    show("acc-savings");
    expect(useInboxMock).toHaveBeenCalledWith("acc-savings");
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain("Dec 19 · BRIGHT PHARMACY #114");
    expect(rows()[0].textContent).not.toContain("Savings");
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("with one account only, no row names it", () => {
    inbox({ severalAccounts: false });
    show();
    expect(rows()[0].textContent).toContain("Dec 19 · BRIGHT PHARMACY #114");
  });

  it("a tap on a row opens its Assign screen", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Assign Side Gig Co $120.00" }));
    expect(screen.getByTestId("where").textContent).toBe("/assign/w-gig");
  });
});

describe("answers given from the block", () => {
  it("the one-tap suggestion sends the shared plan as ONE batch and says what it did", async () => {
    show();
    // Only the fuel row has one: the shop's rule is close to its name.
    expect(screen.getAllByTestId("inbox-suggestion")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Same as Corner Market → Groceries" }));

    const fuel = inboxEntry("w-fuel");
    const plan = planAcceptSuggestion({ row: fuel.row, suggestion: fuel.suggestion!, rules: INBOX_CONTEXT.rules, transactions: INBOX_CONTEXT.transactions, itemName: INBOX_CONTEXT.itemName });
    await waitFor(() => expect(writer.batch).toHaveBeenCalledTimes(1));
    expect(writer.batch).toHaveBeenCalledWith(plan.operations);
    // The row and a rule under the fuel's own name; nothing was written beside the batch.
    expect(plan.operations.map((op) => `${op.op} ${op.resource}`)).toEqual(["update AccountTransaction", "create BankRule"]);
    expect(writer.create).not.toHaveBeenCalled();
    expect(await toast()).toBe("From now on: Corner Market Fuel → Groceries");
  });

  it("a row the bank dropped: the reason, Keep in one tap, Delete behind a confirm", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Show all 7" }));
    const hotel = rowOf("Night Owl Hotel");
    expect(hotel.textContent).toContain("Your bank dropped this purchase");
    // Nothing to assign: its row opens the decision, and it offers no suggestion.
    expect(within(hotel).getByRole("button", { name: "Decide about Night Owl Hotel $90.00" })).toBeTruthy();
    expect(hotel.textContent).not.toContain("Assign");

    fireEvent.click(within(hotel).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(writer.batch).toHaveBeenCalledWith(keepDroppedOperations(inboxEntry("w-hotel").row)));
    expect(await toast()).toBe("Night Owl Hotel was kept.");

    writer.batch.mockClear();
    fireEvent.click(within(rowOf("Night Owl Hotel")).getByRole("button", { name: "Delete" }));
    // Not yet: the confirm says what deleting means.
    expect(writer.batch).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Delete Night Owl Hotel?");
    expect(dialog.textContent).toContain("Deleting it cannot be undone.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(writer.batch).toHaveBeenCalledWith(deleteDroppedOperations(inboxEntry("w-hotel").row)));
    await waitFor(async () => expect(await toast()).toBe("Night Owl Hotel was deleted."));
  });

  it("an answer that does not go through says so and changes nothing on screen", async () => {
    writer.batch.mockRejectedValue(new Error("The row is gone."));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Same as Corner Market → Groceries" }));
    expect(await toast()).toBe("Could not assign Corner Market Fuel. The row is gone.");
    // The row is still there and its button works again.
    expect((screen.getByRole("button", { name: "Same as Corner Market → Groceries" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
