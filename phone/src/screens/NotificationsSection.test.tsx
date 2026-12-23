/**
 * The Notifications part of the phone's Settings, as it is drawn
 * (NotificationsSection).
 *
 * data/bank-notifications.test.ts pins what switching on and off DO; this
 * file pins the screen around them: the one switch and when it can be used,
 * the switch per alert and the limit while it is on (stored in this phone's
 * own row), the banks as read-only lines, and the words where notifications
 * cannot work.
 *
 * The database's lists, the writer and the push plugin are stand-ins; nothing
 * here touches a phone, a network or a push service. All data is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DEFAULT_PUSH_SETTINGS, PUSH_SWITCHES, parsePushSettings, pushSettingsJson } from "../../../renderer/lib/bank-notify";
import type { PushStorage } from "../data/bank-notifications";

const { useListMock, writer, deviceRows, status, turnOnMock, turnOffMock } = vi.hoisted(() => ({
  useListMock: vi.fn(),
  writer: { create: vi.fn(), update: vi.fn(), remove: vi.fn() },
  deviceRows: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() },
  status: { state: "connected" as string },
  turnOnMock: vi.fn(),
  turnOffMock: vi.fn(),
}));

vi.mock("../data/queries", () => ({ useList: useListMock, useWriter: () => writer }));
vi.mock("../data/ConnectionProvider", () => ({ useConnectionStatus: () => status }));
vi.mock("../data/use-push-device", () => ({ useDeviceRows: () => deviceRows }));
// The plugin module imports Capacitor; the section gets its availability as a prop here.
vi.mock("../data/push-plugin", () => ({
  pushAvailability: () => ({ kind: "unavailable", reason: "browser" }),
  UNAVAILABLE_WORDS: { browser: "Notifications only work in the installed app, not in this browser check.", noProject: "This build of the app has no push project, so it cannot receive notifications." },
}));
vi.mock("../data/settings-storage", () => ({ pushStorage: {} }));
// The words and the device's name stay real; only the two calls that switch are replaced.
vi.mock("../data/bank-notifications", async (original) => ({
  ...(await original<typeof import("../data/bank-notifications")>()),
  turnOn: turnOnMock,
  turnOff: turnOffMock,
}));

import { TURN_ON_WORDS } from "../data/bank-notifications";
import { NotificationsSection } from "./NotificationsSection";

const ADDRESS = "push-address-of-this-phone-1234";
const READY = { kind: "ready" as const, plugin: { name: "the push plugin" } as never };
const NOW = new Date(2026, 11, 19, 14, 30);

const BANK = { id: "bank-1", connectionId: "conn-1", bankName: "Example Bank", lastCheckedAt: new Date(2026, 11, 19, 14, 10).toISOString(), lastTransactionAt: new Date(2026, 11, 19, 13, 52).toISOString(), needsReconnect: false, removedAt: null };

function storageWith(address: string | null) {
  const state = { address };
  const storage: PushStorage = { load: vi.fn(async () => state.address), save: vi.fn(async (a: string) => void (state.address = a)), clear: vi.fn(async () => void (state.address = null)) };
  return { storage, state };
}

/** What the database's two lists answer (`undefined` = still loading). */
function lists(data: { PushDevice?: unknown[]; BankSync?: unknown[] }) {
  useListMock.mockImplementation((resource: string) => ({ data: resource in data ? (data as Record<string, unknown[]>)[resource] : [], isError: false }));
}

const mainSwitch = () => screen.getByRole("switch", { name: "Notify me about new bank transactions" }) as HTMLInputElement;
const switchOf = (label: string) => screen.queryByRole("switch", { name: label }) as HTMLInputElement | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  status.state = "connected";
  for (const mock of [useListMock, turnOnMock, turnOffMock, writer.update, writer.create, writer.remove]) mock.mockReset();
  lists({ BankSync: [BANK] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the switch", () => {
  it("is off until this phone has handed an address over, and shows no alert switches then", async () => {
    render(<NotificationsSection availability={READY} storage={storageWith(null).storage} />);
    await waitFor(() => expect(mainSwitch().disabled).toBe(false));
    expect(mainSwitch().checked).toBe(false);
    for (const item of PUSH_SWITCHES) expect(switchOf(item.label)).toBeNull();
  });

  it("switching on asks the phone and the database; once on, the alert switches appear", async () => {
    const { storage, state } = storageWith(null);
    turnOnMock.mockImplementation(async () => {
      state.address = ADDRESS;
      lists({ BankSync: [BANK], PushDevice: [{ id: "row-1", address: ADDRESS, settings: pushSettingsJson(DEFAULT_PUSH_SETTINGS) }] });
      return "on";
    });
    render(<NotificationsSection availability={READY} storage={storage} />);
    await waitFor(() => expect(mainSwitch().disabled).toBe(false));
    fireEvent.click(mainSwitch());
    await waitFor(() => expect(mainSwitch().checked).toBe(true));
    expect(turnOnMock).toHaveBeenCalledTimes(1);
    expect(turnOnMock.mock.calls[0][0]).toMatchObject({ push: READY.plugin, storage, rows: deviceRows });
    for (const item of PUSH_SWITCHES) expect(switchOf(item.label)?.checked).toBe(true);
    expect(screen.getByLabelText("Low balance limit")).toHaveValue("100");
  });

  it.each(["denied", "noAddress", "failed"] as const)("says why when switching on did not work (%s), and stays off", async (outcome) => {
    turnOnMock.mockResolvedValue(outcome);
    render(<NotificationsSection availability={READY} storage={storageWith(null).storage} />);
    await waitFor(() => expect(mainSwitch().disabled).toBe(false));
    fireEvent.click(mainSwitch());
    expect(await screen.findByText(TURN_ON_WORDS[outcome])).toBeTruthy();
    expect(mainSwitch().checked).toBe(false);
  });

  it("switching off removes this phone from the database", async () => {
    const { storage } = storageWith(ADDRESS);
    lists({ BankSync: [BANK], PushDevice: [{ id: "row-1", address: ADDRESS, settings: null }] });
    turnOffMock.mockResolvedValue(undefined);
    render(<NotificationsSection availability={READY} storage={storage} />);
    await waitFor(() => expect(mainSwitch().checked).toBe(true));
    fireEvent.click(mainSwitch());
    await waitFor(() => expect(mainSwitch().checked).toBe(false));
    expect(turnOffMock).toHaveBeenCalledWith({ storage, rows: deviceRows });
  });

  it("stays on, with the reason, when switching off could not reach the database", async () => {
    lists({ BankSync: [BANK], PushDevice: [{ id: "row-1", address: ADDRESS, settings: null }] });
    turnOffMock.mockRejectedValue(new Error("fetch failed"));
    render(<NotificationsSection availability={READY} storage={storageWith(ADDRESS).storage} />);
    await waitFor(() => expect(mainSwitch().checked).toBe(true));
    fireEvent.click(mainSwitch());
    expect(await screen.findByText(/could not be saved to your database/)).toBeTruthy();
    expect(mainSwitch().checked).toBe(true);
  });
});

describe("where it cannot be switched on", () => {
  it("with no bank connected: off, disabled, and the way there is said", async () => {
    lists({ BankSync: [] });
    render(<NotificationsSection availability={READY} storage={storageWith(null).storage} />);
    expect(await screen.findByText(/Connect your bank in the desktop app/)).toBeTruthy();
    expect(mainSwitch().disabled).toBe(true);
    expect(mainSwitch().checked).toBe(false);
  });

  it("a removed bank does not count as one", async () => {
    lists({ BankSync: [{ ...BANK, removedAt: "2026-12-18T10:00:00.000Z" }] });
    render(<NotificationsSection availability={READY} storage={storageWith(null).storage} />);
    expect(await screen.findByText(/Connect your bank in the desktop app/)).toBeTruthy();
    expect(screen.queryByText("Example Bank")).toBeNull();
  });

  it("…but one that is already on can always be switched off", async () => {
    lists({ BankSync: [], PushDevice: [{ id: "row-1", address: ADDRESS, settings: null }] });
    render(<NotificationsSection availability={READY} storage={storageWith(ADDRESS).storage} />);
    await waitFor(() => expect(mainSwitch().checked).toBe(true));
    expect(mainSwitch().disabled).toBe(false);
  });

  it.each([
    ["browser", "Notifications only work in the installed app, not in this browser check."],
    ["noProject", "This build of the app has no push project, so it cannot receive notifications."],
  ] as const)("in a build or browser that cannot receive them (%s): disabled, with the reason", async (reason, words) => {
    render(<NotificationsSection availability={{ kind: "unavailable", reason }} storage={storageWith(null).storage} />);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(mainSwitch().disabled).toBe(true);
    fireEvent.click(mainSwitch());
    expect(turnOnMock).not.toHaveBeenCalled();
  });

  it("while the database does not answer, nothing can be changed", async () => {
    status.state = "offline";
    lists({ BankSync: [BANK], PushDevice: [{ id: "row-1", address: ADDRESS, settings: null }] });
    render(<NotificationsSection availability={READY} storage={storageWith(ADDRESS).storage} />);
    await waitFor(() => expect(mainSwitch().checked).toBe(true));
    expect(mainSwitch().disabled).toBe(true);
    for (const item of PUSH_SWITCHES) expect(switchOf(item.label)?.disabled).toBe(true);
  });
});

describe("what this phone is told", () => {
  const row = { id: "row-1", address: ADDRESS, settings: pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, deposits: false, lowBalanceCents: 250_00 }) };
  const other = { id: "row-2", address: "push-address-of-another-phone", settings: pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, purchases: false }) };

  async function open() {
    lists({ BankSync: [BANK], PushDevice: [other, row] });
    writer.update.mockResolvedValue({});
    render(<NotificationsSection availability={READY} storage={storageWith(ADDRESS).storage} />);
    await waitFor(() => expect(mainSwitch().checked).toBe(true));
  }

  it("shows THIS phone's choices, not another phone's", async () => {
    await open();
    expect(switchOf("Purchases and payments")?.checked).toBe(true);
    expect(switchOf("Deposits")?.checked).toBe(false);
    expect(screen.getByLabelText("Low balance limit")).toHaveValue("250");
  });

  it("a switch saves the whole set of choices into this phone's own row", async () => {
    await open();
    fireEvent.click(switchOf("Bank fees")!);
    await waitFor(() => expect(writer.update).toHaveBeenCalledTimes(1));
    const [resource, id, values] = writer.update.mock.calls[0];
    expect([resource, id]).toEqual(["PushDevice", "row-1"]);
    expect(parsePushSettings(values.settings)).toEqual({ ...DEFAULT_PUSH_SETTINGS, deposits: false, fees: false, lowBalanceCents: 250_00 });
  });

  it("the limit is saved when the field is left — as cents — and only when it is an amount", async () => {
    await open();
    const field = screen.getByLabelText("Low balance limit");
    expect((field as HTMLInputElement).inputMode).toBe("decimal"); // the phone opens its number pad
    fireEvent.change(field, { target: { value: "42.50" } });
    expect(writer.update).not.toHaveBeenCalled();
    fireEvent.blur(field);
    await waitFor(() => expect(writer.update).toHaveBeenCalledTimes(1));
    expect(parsePushSettings(writer.update.mock.calls[0][2].settings).lowBalanceCents).toBe(42_50);

    // Not an amount: nothing is saved and the field goes back.
    fireEvent.change(field, { target: { value: "lots" } });
    fireEvent.blur(field);
    expect(writer.update).toHaveBeenCalledTimes(1);
    expect(field).toHaveValue("250");
  });

  it("the limit is only asked for while the balance alert is on", async () => {
    lists({ BankSync: [BANK], PushDevice: [{ ...row, settings: pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, balance: false }) }] });
    render(<NotificationsSection availability={READY} storage={storageWith(ADDRESS).storage} />);
    await waitFor(() => expect(mainSwitch().checked).toBe(true));
    expect(screen.queryByLabelText("Low balance limit")).toBeNull();
  });

  it("a save that fails says so", async () => {
    await open();
    writer.update.mockRejectedValue(new Error("fetch failed"));
    fireEvent.click(switchOf("Deposits")!);
    expect(await screen.findByText(/could not be saved to your database/)).toBeTruthy();
  });

  it("on, but this phone's row is missing: says it will be put back", async () => {
    lists({ BankSync: [BANK], PushDevice: [other] });
    render(<NotificationsSection availability={READY} storage={storageWith(ADDRESS).storage} />);
    expect(await screen.findByText(/not in your database right now/)).toBeTruthy();
    for (const item of PUSH_SWITCHES) expect(switchOf(item.label)).toBeNull();
  });
});

describe("the banks, read only", () => {
  it("one line per connection: its name, that it works, and when it was last checked", async () => {
    render(<NotificationsSection availability={READY} storage={storageWith(null).storage} />);
    const line = (await screen.findByText("Example Bank")).closest("div")!.parentElement!;
    expect(within(line).getByText("WORKING")).toBeTruthy();
    // The desktop's one line as two, one under the other: beside the state's chip there is no room for it whole.
    expect(within(line).getByText("Last checked 2:10 pm")).toBeTruthy();
    expect(within(line).getByText("Last new transaction 1:52 pm")).toBeTruthy();
    // Nothing to tap on a connection.
    expect(within(line).queryByRole("button")).toBeNull();
  });

  it("a bank that wants a new login says where that is done", async () => {
    lists({ BankSync: [{ ...BANK, needsReconnect: true, lastError: "ITEM_LOGIN_REQUIRED" }] });
    render(<NotificationsSection availability={READY} storage={storageWith(null).storage} />);
    expect(await screen.findByText("LOG IN AGAIN")).toBeTruthy();
    expect(screen.getByText(/Log in again in the desktop app/)).toBeTruthy();
    // The connector's code is never shown.
    expect(screen.queryByText(/ITEM_LOGIN_REQUIRED/)).toBeNull();
  });

  it("a bank where nothing was checked for a day says so, and still says when it last was", async () => {
    // BANK's last check is long before the day the test runs on.
    lists({ BankSync: [{ ...BANK, lastCheckedAt: "2026-01-05T22:10:00.000Z" }] });
    render(<NotificationsSection availability={READY} storage={storageWith(null).storage} />);
    expect(await screen.findByText("NOT CHECKED")).toBeTruthy();
    expect(screen.getByText("Nothing has been checked for over a day. Look at the Bank page of the desktop app.")).toBeTruthy();
    expect(screen.getByText(/^Last checked /)).toBeTruthy();
    expect(screen.queryByText("WORKING")).toBeNull();
  });
});
