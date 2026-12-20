/**
 * The phone's side of the bank import's notifications
 * (data/bank-notifications.ts): switching on, switching off, and the check at
 * every start. The push plugin, the phone's own storage and the database's
 * `PushDevice` rows are stand-ins; the cloud job's half is tested where it
 * lives (cloud/job/src/job.test.ts, against a made-up push service).
 *
 * Every address here is made up.
 */
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PUSH_SETTINGS, PUSH_CHANNELS, parsePushSettings, pushSettingsJson } from "../../../renderer/lib/bank-notify";
import { CONFIRM_AFTER_MS, deviceName, keepAddressCurrent, turnOff, turnOn, type DeviceRows, type PushDeviceRow, type PushPlugin, type PushStorage } from "./bank-notifications";

const ADDRESS = "push-address-of-this-phone-1234";
const NEW_ADDRESS = "push-address-of-this-phone-5678";
const NOW = Date.parse("2026-12-19T18:00:00.000Z");

/** A push plugin that answers `register()` the way `behaviour` says. */
function fakePush(behaviour: { permission?: string; token?: string; error?: boolean; silent?: boolean; registerThrows?: boolean } = {}) {
  const listeners: Record<string, (payload: never) => void> = {};
  const removed: string[] = [];
  const push = {
    checkPermissions: vi.fn(async () => ({ receive: behaviour.permission ?? "granted" })),
    requestPermissions: vi.fn(async () => ({ receive: behaviour.permission ?? "granted" })),
    register: vi.fn(async () => {
      if (behaviour.registerThrows) throw new Error("Default FirebaseApp is not initialized");
      if (behaviour.silent) return;
      // The real plugin answers through an event, after `register()` returned.
      queueMicrotask(() => {
        if (behaviour.error) listeners.registrationError?.({ error: "SERVICE_NOT_AVAILABLE" } as never);
        else listeners.registration?.({ value: behaviour.token ?? ADDRESS } as never);
      });
    }),
    addListener: vi.fn(async (event: string, listener: (payload: never) => void) => {
      listeners[event] = listener;
      return { remove: async () => void removed.push(event) };
    }) as PushPlugin["addListener"],
    createChannel: vi.fn(async () => undefined),
  };
  return { push: push as PushPlugin & typeof push, removed };
}

function fakeStorage(initial: string | null = null) {
  const state = { address: initial };
  const storage: PushStorage = {
    load: async () => state.address,
    save: async (address) => void (state.address = address),
    clear: async () => void (state.address = null),
  };
  return { storage, state };
}

/** The database's `PushDevice` table. `down` makes every call fail, as an unreachable database would. */
function fakeRows(initial: PushDeviceRow[] = []) {
  const table = { rows: initial.map((row) => ({ ...row })), down: false, writes: 0 };
  let n = 0;
  const guard = () => {
    if (table.down) throw new Error("fetch failed");
  };
  const rows: DeviceRows = {
    async list() {
      guard();
      return table.rows.map((row) => ({ ...row }));
    },
    async create(values) {
      guard();
      table.writes += 1;
      const row = { id: `row-${++n}`, ...(values as object) } as PushDeviceRow;
      table.rows.push(row);
      return row;
    },
    async update(id, values) {
      guard();
      table.writes += 1;
      const row = table.rows.find((r) => r.id === id);
      if (!row) throw new Error("NOT_FOUND");
      Object.assign(row, values);
      return row;
    },
    async remove(id) {
      guard();
      table.writes += 1;
      table.rows = table.rows.filter((r) => r.id !== id);
    },
  };
  return { rows, table };
}

const deps = (push: PushPlugin, storage: PushStorage, rows: DeviceRows) => ({ push, storage, rows, name: "Made-up phone", now: () => NOW, timeoutMs: 20 });

describe("turnOn", () => {
  it("asks Android, gets this install's address and writes the row the job reads — with every alert on", async () => {
    const { push, removed } = fakePush();
    const { storage, state } = fakeStorage();
    const { rows, table } = fakeRows();

    expect(await turnOn(deps(push, storage, rows))).toBe("on");

    expect(table.rows).toEqual([{ id: "row-1", address: ADDRESS, platform: "android", name: "Made-up phone", settings: pushSettingsJson(DEFAULT_PUSH_SETTINGS), updatedAt: "2026-12-19T18:00:00.000Z" }]);
    // The phone remembers what it handed over: that is how it knows it is on.
    expect(state.address).toBe(ADDRESS);
    // Both listeners are taken down again, and the two channels exist.
    expect(removed.sort()).toEqual(["registration", "registrationError"]);
    expect(push.createChannel.mock.calls.map(([channel]: any[]) => channel.id)).toEqual([PUSH_CHANNELS.alerts.id, PUSH_CHANNELS.quiet.id]);
  });

  it("listens for the address BEFORE it registers (the answer is an event)", async () => {
    const { push } = fakePush();
    await turnOn(deps(push, fakeStorage().storage, fakeRows().rows));
    const addOrder = vi.mocked(push.addListener).mock.invocationCallOrder;
    expect(Math.max(...addOrder)).toBeLessThan(vi.mocked(push.register).mock.invocationCallOrder[0]);
  });

  it("stops at a refused permission: nothing is registered, nothing is written", async () => {
    const { push } = fakePush({ permission: "denied" });
    const { storage, state } = fakeStorage();
    const { rows, table } = fakeRows();
    expect(await turnOn(deps(push, storage, rows))).toBe("denied");
    expect(push.register).not.toHaveBeenCalled();
    expect(table.rows).toEqual([]);
    expect(state.address).toBeNull();
  });

  it.each([
    ["the push service reports an error", { error: true }],
    ["the push service never answers", { silent: true }],
    ["the build has no push project and register() throws", { registerThrows: true }],
  ])("writes nothing when %s", async (_name, behaviour) => {
    const { push, removed } = fakePush(behaviour);
    const { rows, table } = fakeRows();
    expect(await turnOn(deps(push, fakeStorage().storage, rows))).toBe("noAddress");
    expect(table.rows).toEqual([]);
    expect(removed.sort()).toEqual(["registration", "registrationError"]);
  });

  it("when the database cannot be written the phone does not think it is on", async () => {
    const { push } = fakePush();
    const { storage, state } = fakeStorage();
    const { rows, table } = fakeRows();
    table.down = true;
    expect(await turnOn(deps(push, storage, rows))).toBe("failed");
    expect(state.address).toBeNull();
  });

  it("a row this phone already has keeps the user's choices — also when the address is new", async () => {
    const chosen = pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, deposits: false, lowBalanceCents: 250_00 });
    // Switched on again under the same address (the phone had forgotten it was on).
    const same = fakeRows([{ id: "mine", address: ADDRESS, settings: chosen }]);
    expect(await turnOn(deps(fakePush().push, fakeStorage().storage, same.rows))).toBe("on");
    expect(same.table.rows).toHaveLength(1);
    expect(same.table.rows[0].settings).toBe(chosen);

    // The push service gave a new address since: the same row carries it.
    const moved = fakeRows([{ id: "mine", address: ADDRESS, settings: chosen }]);
    expect(await turnOn(deps(fakePush({ token: NEW_ADDRESS }).push, fakeStorage(ADDRESS).storage, moved.rows))).toBe("on");
    expect(moved.table.rows).toMatchObject([{ id: "mine", address: NEW_ADDRESS, settings: chosen }]);
  });

  it("another phone's row is never touched", async () => {
    const other = { id: "theirs", address: "push-address-of-another-phone", settings: pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, purchases: false }) };
    const { rows, table } = fakeRows([other]);
    await turnOn(deps(fakePush().push, fakeStorage().storage, rows));
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0]).toEqual(other);
  });
});

describe("turnOff", () => {
  it("removes this phone's row — the job then has nowhere to send — and forgets the address", async () => {
    const { storage, state } = fakeStorage(ADDRESS);
    const { rows, table } = fakeRows([
      { id: "mine", address: ADDRESS },
      { id: "theirs", address: "push-address-of-another-phone" },
    ]);
    await turnOff({ storage, rows });
    expect(table.rows.map((row) => row.id)).toEqual(["theirs"]);
    expect(state.address).toBeNull();
  });

  it("stays on when the database cannot be reached: the phone would still be notified", async () => {
    const { storage, state } = fakeStorage(ADDRESS);
    const { rows, table } = fakeRows([{ id: "mine", address: ADDRESS }]);
    table.down = true;
    await expect(turnOff({ storage, rows })).rejects.toThrow();
    expect(state.address).toBe(ADDRESS);
  });

  it("a row that is already gone is fine", async () => {
    const { storage, state } = fakeStorage(ADDRESS);
    await turnOff({ storage, rows: fakeRows().rows });
    expect(state.address).toBeNull();
  });
});

describe("keepAddressCurrent (every start)", () => {
  it("does nothing while notifications are off — it never asks for permission by itself", async () => {
    const { push } = fakePush();
    const { rows, table } = fakeRows();
    expect(await keepAddressCurrent(deps(push, fakeStorage().storage, rows))).toBe("off");
    expect(push.requestPermissions).not.toHaveBeenCalled();
    expect(push.checkPermissions).not.toHaveBeenCalled();
    expect(push.register).not.toHaveBeenCalled();
    expect(table.writes).toBe(0);
  });

  it("writes nothing when the row is there and was confirmed lately", async () => {
    const { rows, table } = fakeRows([{ id: "mine", address: ADDRESS, updatedAt: new Date(NOW - 86_400_000).toISOString() }]);
    expect(await keepAddressCurrent(deps(fakePush().push, fakeStorage(ADDRESS).storage, rows))).toBe("current");
    expect(table.writes).toBe(0);
  });

  it("confirms a row that was not confirmed for a week (one small write, not one per start)", async () => {
    const { rows, table } = fakeRows([{ id: "mine", address: ADDRESS, updatedAt: new Date(NOW - CONFIRM_AFTER_MS - 1000).toISOString() }]);
    expect(await keepAddressCurrent(deps(fakePush().push, fakeStorage(ADDRESS).storage, rows))).toBe("current");
    expect(table.writes).toBe(1);
    expect(table.rows[0].updatedAt).toBe("2026-12-19T18:00:00.000Z");
  });

  it("a new address from the push service moves the row, choices and all", async () => {
    const chosen = pushSettingsJson({ ...DEFAULT_PUSH_SETTINGS, fees: false });
    const { storage, state } = fakeStorage(ADDRESS);
    const { rows, table } = fakeRows([{ id: "mine", address: ADDRESS, settings: chosen, updatedAt: new Date(NOW).toISOString() }]);
    expect(await keepAddressCurrent(deps(fakePush({ token: NEW_ADDRESS }).push, storage, rows))).toBe("moved");
    expect(table.rows).toMatchObject([{ id: "mine", address: NEW_ADDRESS, settings: chosen }]);
    expect(state.address).toBe(NEW_ADDRESS);
  });

  it("a row the job dropped (or older data restored) is put back, with every alert on", async () => {
    const { rows, table } = fakeRows();
    expect(await keepAddressCurrent(deps(fakePush().push, fakeStorage(ADDRESS).storage, rows))).toBe("restored");
    expect(table.rows).toMatchObject([{ address: ADDRESS, platform: "android" }]);
    expect(parsePushSettings(table.rows[0].settings)).toEqual(DEFAULT_PUSH_SETTINGS);
  });

  it("leaves everything alone when Android no longer allows notifications, or the push service is silent", async () => {
    const denied = fakeRows([{ id: "mine", address: ADDRESS }]);
    expect(await keepAddressCurrent(deps(fakePush({ permission: "denied" }).push, fakeStorage(ADDRESS).storage, denied.rows))).toBe("denied");
    const silent = fakeRows([{ id: "mine", address: ADDRESS }]);
    expect(await keepAddressCurrent(deps(fakePush({ silent: true }).push, fakeStorage(ADDRESS).storage, silent.rows))).toBe("noAddress");
    expect(denied.table.writes + silent.table.writes).toBe(0);
  });
});

describe("deviceName", () => {
  it("reads the model out of the WebView's description of itself", () => {
    expect(deviceName("Mozilla/5.0 (Linux; Android 16; SM-S938U Build/BP2A.250605.031; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.0.0 Mobile Safari/537.36")).toBe("SM-S938U");
    expect(deviceName("Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36")).toBe("Pixel 9");
  });

  it("falls back to plain words", () => {
    expect(deviceName("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36")).toBe("Android phone");
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36")).toBe("Browser check");
  });
});
