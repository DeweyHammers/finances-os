/**
 * When the open app reloads what is on screen (ConnectionProvider): on the
 * way back to the front, and from the timer once the numbers are old — not
 * at every look at the connection. The connection itself is a stand-in.
 */
import { act, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionProvider, LIST_REFRESH_MS, STATUS_CHECK_INTERVAL_MS } from "./ConnectionProvider";

let state = "connected";
const connection = { start: async () => {}, check: vi.fn(async () => {}), getStatus: () => ({ state }), subscribe: () => () => {} };
const client = new QueryClient();
const reload = vi.spyOn(client, "invalidateQueries").mockResolvedValue();

const comeBack = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("ConnectionProvider — reloading the lists", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state = "connected";
    reload.mockClear();
    render(
      <QueryClientProvider client={client}>
        <ConnectionProvider connection={connection as any}>
          <p>app</p>
        </ConnectionProvider>
      </QueryClientProvider>,
    );
  });
  afterEach(() => vi.useRealTimers());

  it("reloads when the app comes back to the front", async () => {
    await comeBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("while it stays open: at most every two minutes, not at every check", async () => {
    await pass(LIST_REFRESH_MS - 1);
    expect(connection.check).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    await pass(STATUS_CHECK_INTERVAL_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("not while the database cannot be reached", async () => {
    state = "offline";
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
  });
});
