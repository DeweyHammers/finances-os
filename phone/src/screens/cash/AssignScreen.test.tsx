/**
 * The phone's Assign screen as it is drawn and used (AssignScreen).
 *
 * data/inbox.test.ts pins what an answer writes into a real database; this
 * file pins the screen: what it opens with, that the card's sentence follows
 * the choice (the desktop dialog's own sentences), that "Assign" hands the
 * shared plan to the writer as ONE batch — with and without "From now on" —
 * that money coming in can be Income, that a dropped row gets Keep / Delete
 * instead of the form, and that a failed save keeps the screen open.
 *
 * `useInbox` answers from data/inbox.fixture.ts; the writer records what it
 * is handed; the category picker is a stand-in with one button per choice
 * (the real one reads the Plan's lists, which data/cash has its own tests for).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { planAcceptSuggestion, planAssign } from "../../../../renderer/lib/bank-inbox";
import { ToastProvider } from "../../components/Toast";
import { INBOX_CONTEXT, INBOX_ITEMS, INBOX_TRANSACTIONS, inboxEntry, inboxView } from "../../data/inbox.fixture";
import type { InboxView } from "../../data/use-inbox";

const { useInboxMock, writer } = vi.hoisted(() => ({
  useInboxMock: vi.fn(),
  writer: { create: vi.fn(), update: vi.fn(), remove: vi.fn(), batch: vi.fn() },
}));
vi.mock("../../data/use-inbox", () => ({ useInbox: useInboxMock }));
vi.mock("../../data/queries", () => ({ useWriter: () => writer }));
// Scrolls the field above the keyboard on a phone; nothing to do in a test.
vi.mock("./use-keep-field-visible", () => ({ useKeepFieldVisible: () => undefined }));
// The connection gate is only drawn while the lists are loading.
vi.mock("../../components/ConnectionGate", () => ({
  ConnectionGate: ({ children }: { children: React.ReactNode }) => <div data-testid="gate">{children}</div>,
  SkeletonRows: () => <div data-testid="skeleton" />,
  ScreenMessage: ({ title, text }: { title: string; text: string }) => (
    <div data-testid="screen-message">
      {title} — {text}
    </div>
  ),
}));
vi.mock("./CategoryPicker", () => ({
  CategoryPicker: (props: { open: boolean; title?: string; onPick: (id: string) => void; income?: { selected: boolean; onPick: () => void } }) =>
    props.open ? (
      <div data-testid="picker" data-title={props.title}>
        {props.income && <button onClick={props.income.onPick}>pick Income</button>}
        {INBOX_ITEMS.map((item) => (
          <button key={item.id} onClick={() => props.onPick(item.id)}>
            pick {item.name}
          </button>
        ))}
      </div>
    ) : null,
}));

import { AssignScreen } from "./AssignScreen";

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

/** The screen opened from the Cash tab, like a tap on a row of the inbox block. */
function open(rowId: string) {
  return render(
    <MemoryRouter initialEntries={["/cash", `/assign/${rowId}`]} initialIndex={1}>
      <ToastProvider>
        <Routes>
          <Route path="/assign/:transactionId" element={<AssignScreen />} />
          <Route path="*" element={<div>the Cash tab</div>} />
        </Routes>
        <Where />
      </ToastProvider>
    </MemoryRouter>,
  );
}

function inbox(patch: Partial<InboxView> = {}, rows = INBOX_TRANSACTIONS) {
  useInboxMock.mockImplementation((accountId?: string | null) => inboxView(accountId, rows, patch));
}

const pick = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name: "Plan item" }));
  fireEvent.click(screen.getByRole("button", { name: `pick ${name}` }));
};
const assign = () => fireEvent.click(screen.getByRole("button", { name: "Assign" }));
const sentence = () => screen.getByTestId("assign-sentence").textContent;
const payee = () => screen.getByRole("textbox", { name: "Payee" }) as HTMLInputElement;
const toast = async () => (await screen.findByTestId("toast")).textContent;
/** What the shared code plans for a row and a choice — what the screen must hand to the writer. */
const planFor = (rowId: string, choice: Parameters<typeof planAssign>[0]["choice"]) =>
  planAssign({ row: inboxEntry(rowId).row, choice, rules: INBOX_CONTEXT.rules, transactions: INBOX_CONTEXT.transactions, itemName: INBOX_CONTEXT.itemName });

beforeEach(() => {
  useInboxMock.mockReset();
  for (const mock of Object.values(writer)) mock.mockReset();
  writer.batch.mockResolvedValue([]);
  writer.create.mockImplementation(async (_resource: string, values: { name: string }) => ({ id: `new-payee:${values.name}`, ...values }));
  inbox();
});
afterEach(cleanup);

describe("the Assign screen", () => {
  it("opens on the row: who, how much, when and where, the bank's line — nothing picked, 'From now on' on", () => {
    open("w-pharmacy-1");
    const summary = screen.getByTestId("assign-summary");
    expect(summary.textContent).toContain("Bright Pharmacy");
    expect(summary.textContent).toContain("-$12.49");
    expect(summary.textContent).toContain("Checking");
    expect(summary.textContent).toContain("BRIGHT PHARMACY #114");
    expect(screen.getByRole("button", { name: "Plan item" }).textContent).toContain("Pick where it goes");
    // The merchant is the payee to add (the desktop's rule), and the screen says so.
    expect(payee().value).toBe("Bright Pharmacy");
    expect(screen.getByText("New payee: “Bright Pharmacy” is added when you assign.")).toBeTruthy();
    const fromNowOn = screen.getByRole("switch", { name: "From now on: Bright Pharmacy → …" }) as HTMLInputElement;
    expect(fromNowOn.checked).toBe(true);
    expect(sentence()).toBe("Pick a Plan item above.");
    // Every waiting row of every account can be opened: the inbox is asked for without an account.
    expect(useInboxMock).toHaveBeenCalledWith();
  });

  it("the card's sentence follows the choice — the desktop dialog's own words", () => {
    open("w-pharmacy-1");
    pick("Health");
    expect(screen.getByRole("button", { name: "Plan item" }).textContent).toContain("Health");
    expect(screen.getByTestId("from-now-on").textContent).toContain("Bright Pharmacy → Health");
    expect(sentence()).toBe("Every payment to Bright Pharmacy goes to Health by itself. You are not asked again.");

    fireEvent.click(screen.getByRole("switch", { name: "From now on: Bright Pharmacy → Health" }));
    expect(sentence()).toBe("Only this one. The next time Bright Pharmacy shows up, it waits here again.");
    // Only now is the third kind of rule offered.
    fireEvent.click(screen.getByRole("checkbox", { name: /Always ask about Bright Pharmacy/ }));
    expect(sentence()).toBe("Bright Pharmacy is never assigned by itself. It waits here for you every time.");
  });

  it("Assign with 'From now on': the new payee first, then the shared plan as ONE batch, the toast, and back", async () => {
    open("w-pharmacy-1");
    pick("Health");
    assign();

    await waitFor(() => expect(writer.batch).toHaveBeenCalledTimes(1));
    expect(writer.create).toHaveBeenCalledWith("Payee", { name: "Bright Pharmacy" });
    const plan = planFor("w-pharmacy-1", { answer: { kind: "CATEGORY", categoryItemId: "item-health" }, payeeId: "new-payee:Bright Pharmacy", remember: "rule" });
    expect(writer.batch).toHaveBeenCalledWith(plan.operations);
    // The row, the rule, and the other untouched pharmacy row (in the other account).
    expect(plan.operations.map((op) => `${op.op} ${op.resource}`)).toEqual(["update AccountTransaction", "create BankRule", "update AccountTransaction"]);
    expect(await toast()).toBe("From now on: Bright Pharmacy → Health · 1 more waiting transaction assigned");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/cash"));
  });

  it("Assign with the switch off: just this once — one write, no rule", async () => {
    open("w-pharmacy-1");
    pick("Health");
    fireEvent.click(screen.getByRole("switch", { name: "From now on: Bright Pharmacy → Health" }));
    assign();

    await waitFor(() => expect(writer.batch).toHaveBeenCalledTimes(1));
    const plan = planFor("w-pharmacy-1", { answer: { kind: "CATEGORY", categoryItemId: "item-health" }, payeeId: "new-payee:Bright Pharmacy", remember: "once" });
    expect(writer.batch).toHaveBeenCalledWith(plan.operations);
    expect(plan.operations).toHaveLength(1);
    expect(await toast()).toBe("Assigned to Health, just this once");
  });

  it("money coming in can be Income: no Plan item, and an Income rule", async () => {
    open("w-gig");
    expect(screen.getByTestId("assign-summary").textContent).toContain("+$120.00");
    pick("Income");
    expect(screen.getByRole("button", { name: "Plan item" }).textContent).toContain("Income (a paycheck)");
    expect(sentence()).toBe("Money from Side Gig Co counts as a paycheck by itself: no Plan item, and the Plan sees that payday has come.");
    assign();

    await waitFor(() => expect(writer.batch).toHaveBeenCalledTimes(1));
    const plan = planFor("w-gig", { answer: { kind: "INCOME" }, payeeId: "new-payee:Side Gig Co", remember: "rule" });
    expect(writer.batch).toHaveBeenCalledWith(plan.operations);
    expect(plan.operations[0]).toMatchObject({ values: { categoryItemId: null, memo: "Income", needsReview: false } });
    expect(await toast()).toBe("From now on: Side Gig Co → Income");
  });

  it("…and money going out is not offered Income", () => {
    open("w-pharmacy-1");
    fireEvent.click(screen.getByRole("button", { name: "Plan item" }));
    expect(screen.getByTestId("picker").dataset.title).toBe("Plan item");
    expect(screen.queryByRole("button", { name: "pick Income" })).toBeNull();
  });

  it("the payee can be another one: a name the user has is used, nothing is created", async () => {
    open("w-pharmacy-1");
    pick("Health");
    fireEvent.change(payee(), { target: { value: "corner market" } });
    // An existing payee: no "new payee" line.
    expect(screen.queryByText(/New payee/)).toBeNull();
    assign();
    await waitFor(() => expect(writer.batch).toHaveBeenCalledTimes(1));
    expect(writer.create).not.toHaveBeenCalled();
    expect(writer.batch).toHaveBeenCalledWith(planFor("w-pharmacy-1", { answer: { kind: "CATEGORY", categoryItemId: "item-health" }, payeeId: "payee-market", remember: "rule" }).operations);
  });

  it("a name that always asks opens with the switch off and the box ticked, and keeps its payee", () => {
    open("w-kiosk");
    expect((screen.getByRole("switch", { name: "From now on: Station Kiosk → …" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: /Always ask about Station Kiosk/ }) as HTMLInputElement).checked).toBe(true);
    expect(payee().value).toBe("Station Kiosk");
    expect(sentence()).toBe("Station Kiosk is never assigned by itself. It waits here for you every time.");
  });

  it("a line the bank gave no name: no 'From now on' card, and the reason", () => {
    open("w-noname");
    expect(screen.queryByTestId("from-now-on")).toBeNull();
    expect(screen.getByText(/cannot teach a rule\. It is assigned just this once\./)).toBeTruthy();
    expect(payee().value).toBe("");
  });

  it("the one-tap suggestion is offered on the screen too, and answers at once", async () => {
    open("w-fuel");
    fireEvent.click(screen.getByRole("button", { name: "Same as Corner Market → Groceries" }));
    const fuel = inboxEntry("w-fuel");
    await waitFor(() => expect(writer.batch).toHaveBeenCalledTimes(1));
    expect(writer.batch).toHaveBeenCalledWith(planAcceptSuggestion({ row: fuel.row, suggestion: fuel.suggestion!, rules: INBOX_CONTEXT.rules, transactions: INBOX_CONTEXT.transactions, itemName: INBOX_CONTEXT.itemName }).operations);
    expect(await toast()).toBe("From now on: Corner Market Fuel → Groceries");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/cash"));
  });

  it("Assign with nothing picked names what is missing and writes nothing", () => {
    open("w-pharmacy-1");
    assign();
    expect(screen.getByTestId("assign-problem").textContent).toBe("Pick a Plan item.");
    expect(writer.batch).not.toHaveBeenCalled();
    expect(writer.create).not.toHaveBeenCalled();
    expect(screen.getByTestId("where").textContent).toBe("/assign/w-pharmacy-1");
  });

  it("a save that does not go through keeps the screen open with the reason", async () => {
    writer.batch.mockRejectedValue(new Error("The row is gone."));
    open("w-pharmacy-1");
    pick("Health");
    assign();
    expect((await screen.findByTestId("assign-error")).textContent).toBe("Not assigned. The row is gone.");
    expect(screen.getByTestId("where").textContent).toBe("/assign/w-pharmacy-1");
    // What was chosen is still there, and Assign works again.
    expect(screen.getByRole("button", { name: "Plan item" }).textContent).toContain("Health");
    expect((screen.getByRole("button", { name: "Assign" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("stays on the row it was opened for while its own answer takes it out of the inbox", async () => {
    // The batch resolves only after the lists were refetched without the row — what the real writer does.
    let finish: () => void = () => undefined;
    writer.batch.mockImplementation(() => new Promise<unknown[]>((resolve) => (finish = () => resolve([]))));
    open("w-pharmacy-1");
    pick("Health");
    assign();
    await waitFor(() => expect(writer.batch).toHaveBeenCalledTimes(1));
    inbox({}, INBOX_TRANSACTIONS.filter((row) => row.id !== "w-pharmacy-1"));
    // A refetch arrives while the save is on its way: no "nothing to assign" flashes up.
    fireEvent.change(payee(), { target: { value: "Bright Pharmacy " } });
    expect(screen.queryByTestId("screen-message")).toBeNull();
    expect(screen.getByTestId("assign-summary").textContent).toContain("Bright Pharmacy");
    finish();
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/cash"));
  });
});

describe("a row the bank dropped", () => {
  it("gets the reason and Keep / Delete instead of the form", async () => {
    open("w-hotel");
    expect(screen.getByText(/Your bank dropped this purchase/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Plan item" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(writer.batch).toHaveBeenCalledWith([{ op: "update", resource: "AccountTransaction", id: "w-hotel", values: { needsReview: false, cleared: true } }]));
    expect(await toast()).toBe("Night Owl Hotel was kept.");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/cash"));
  });

  it("Delete asks first", async () => {
    open("w-hotel");
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(writer.batch).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("Delete Night Owl Hotel?");
    fireEvent.click(Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === "Delete")!);
    await waitFor(() => expect(writer.batch).toHaveBeenCalledWith([{ op: "delete", resource: "AccountTransaction", id: "w-hotel" }]));
    await waitFor(async () => expect(await toast()).toBe("Night Owl Hotel was deleted."));
  });
});

describe("when there is nothing to show", () => {
  it("a transaction that does not wait (any more) says so", () => {
    open("t-market");
    expect(screen.getByTestId("screen-message").textContent).toContain("Nothing to assign here");
  });

  it("while the lists are on their way: the gate with rows drawn in; when they cannot be read: that", () => {
    inbox({ ready: false, entries: [] });
    const first = open("w-pharmacy-1");
    expect(screen.getByTestId("gate")).toBeTruthy();
    expect(screen.getByTestId("skeleton")).toBeTruthy();
    first.unmount();
    inbox({ failed: true, entries: [] });
    open("w-pharmacy-1");
    expect(screen.getByTestId("screen-message").textContent).toContain("Could not open this transaction");
  });
});
