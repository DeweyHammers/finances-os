/**
 * A tap on a bank notification (notification-tap.ts, use-notification-taps.ts).
 *
 * The cloud job says beside a notification's text where a tap should land
 * (renderer/lib/bank-notify.ts pins what it sends, cloud/job's tests that it
 * is sent). Here: what the phone makes of it — the route, when it stays where
 * it is, and that the hook listens to the push plugin, refreshes what the
 * screens read, and goes there.
 *
 * The push plugin is a stand-in whose events the test fires by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router";
import { isFormPath, tapNavigation, tapPath } from "./notification-tap";

type Listener = (payload: unknown) => void;
const { plugin, availability } = vi.hoisted(() => {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    plugin: {
      listeners,
      addListener: vi.fn(async (event: string, listener: (payload: unknown) => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(listener);
        return { remove: async () => void listeners.get(event)!.delete(listener) };
      }),
    },
    availability: { current: { kind: "ready" } as { kind: string; plugin?: unknown; reason?: string } },
  };
});
vi.mock("./push-plugin", () => ({ pushAvailability: () => availability.current }));

import { useNotificationTaps } from "./use-notification-taps";

describe("where a tap lands", () => {
  it("the Cash tab, or the one account the notification is about", () => {
    expect(tapPath({ open: "cash" })).toBe("/cash");
    expect(tapPath({ open: "cash", account: "cmx1abc" })).toBe("/cash/cmx1abc");
    // What Android adds beside the app's own note does not matter.
    expect(tapPath({ open: "cash", account: "cmx1abc", "google.sent_time": 1766167500000 })).toBe("/cash/cmx1abc");
  });

  it("the Plan for a transfer: the start tab, which replaces the page like any tab", () => {
    expect(tapPath({ open: "plan" })).toBe("/");
    expect(tapNavigation({ open: "plan" }, "/cash")).toEqual({ path: "/", replace: true });
    expect(tapNavigation({ open: "plan" }, "/")).toBeNull();
    expect(tapNavigation({ open: "plan" }, "/transaction/new")).toBeNull();
  });

  it("nowhere for a notification that carries no note of this app's (a test message, an older job)", () => {
    for (const other of [undefined, null, {}, { open: "something-else" }, "cash"]) expect(tapPath(other)).toBeNull();
  });

  it("never builds a path from an account that does not look like an id", () => {
    for (const bad of ["../settings", "a/b", "#/settings", "", 7]) expect(tapPath({ open: "cash", account: bad })).toBe("/cash");
  });

  it("a tab replaces the page, a ledger is stacked on it — and nothing moves when already there", () => {
    expect(tapNavigation({ open: "cash" }, "/")).toEqual({ path: "/cash", replace: true });
    expect(tapNavigation({ open: "cash", account: "acc1" }, "/overview")).toEqual({ path: "/cash/acc1", replace: false });
    expect(tapNavigation({ open: "cash" }, "/cash")).toBeNull();
    expect(tapNavigation({ open: "cash", account: "acc1" }, "/cash/acc1")).toBeNull();
    expect(tapNavigation({}, "/")).toBeNull();
  });

  it("a form that is open is never left: what is typed or chosen there is not thrown away", () => {
    expect(isFormPath("/transaction/new")).toBe(true);
    expect(isFormPath("/transaction/abc")).toBe(true);
    expect(isFormPath("/assign/abc")).toBe(true);
    for (const path of ["/", "/cash", "/cash/acc1", "/settings", "/overview"]) expect(isFormPath(path)).toBe(false);
    expect(tapNavigation({ open: "cash" }, "/transaction/new")).toBeNull();
    expect(tapNavigation({ open: "cash", account: "acc1" }, "/assign/abc")).toBeNull();
  });
});

describe("the app listening for taps", () => {
  let client: QueryClient;
  let invalidate: ReturnType<typeof vi.spyOn>;
  let go: (path: string) => void = () => undefined;

  function Probe() {
    useNotificationTaps();
    const location = useLocation();
    go = useNavigate();
    return <div data-testid="where">{location.pathname}</div>;
  }
  const start = (path = "/") =>
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <Probe />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  /** Fire one of the plugin's events, as Android would. */
  const fire = async (event: string, payload: unknown) => {
    await act(async () => {
      for (const listener of plugin.listeners.get(event) ?? new Set<Listener>()) listener(payload);
    });
  };
  const tap = (data: unknown) => fire("pushNotificationActionPerformed", { actionId: "tap", notification: { id: "m1", data } });
  const where = () => screen.getByTestId("where").textContent;
  /** The listeners are registered asynchronously (the plugin answers with a promise). */
  const settled = () => act(async () => void (await Promise.resolve()));

  beforeEach(() => {
    plugin.listeners.clear();
    plugin.addListener.mockClear();
    availability.current = { kind: "ready", plugin };
    client = new QueryClient();
    invalidate = vi.spyOn(client, "invalidateQueries");
  });
  afterEach(cleanup);

  it("a tap goes to the account it is about and asks for the lists again", async () => {
    start("/");
    await settled();
    await tap({ open: "cash", account: "acc1" });
    expect(where()).toBe("/cash/acc1");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["list"] });
  });

  it("a tap about several accounts goes to the Cash tab; one with no note of ours goes nowhere", async () => {
    start("/overview");
    await settled();
    await tap({});
    expect(where()).toBe("/overview");
    await tap({ open: "cash" });
    expect(where()).toBe("/cash");
  });

  it("uses where the app is NOW, not where it was when the listeners were set", async () => {
    start("/");
    await settled();
    await act(async () => go("/transaction/new"));
    await tap({ open: "cash" });
    // A half-typed transaction stays; the lists were still refreshed.
    expect(where()).toBe("/transaction/new");
    expect(invalidate).toHaveBeenCalled();
    await act(async () => go("/costs"));
    await tap({ open: "cash" });
    expect(where()).toBe("/cash");
  });

  it("a notification arriving while the app is open only refreshes the lists", async () => {
    start("/overview");
    await settled();
    await fire("pushNotificationReceived", { id: "m2", data: { open: "cash" } });
    expect(where()).toBe("/overview");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["list"] });
  });

  it("listens for nothing where notifications cannot work, and stops listening when the app goes", async () => {
    availability.current = { kind: "unavailable", reason: "browser" };
    const first = start("/");
    await settled();
    expect(plugin.addListener).not.toHaveBeenCalled();
    first.unmount();

    availability.current = { kind: "ready", plugin };
    const second = start("/");
    await settled();
    expect([...plugin.listeners.keys()].sort()).toEqual(["pushNotificationActionPerformed", "pushNotificationReceived"]);
    second.unmount();
    await settled();
    expect([...plugin.listeners.values()].every((set) => set.size === 0)).toBe(true);
  });
});
