/**
 * The desktop's reads and saves must not wait for the INTERNET: its API runs
 * on this PC. TanStack Query's default ("online") holds every query and
 * mutation back while the browser says it is offline, so a save was never
 * sent and the dialog could not even be closed.
 *
 * Runs the real TanStack client the way Refine builds it from the config.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MutationObserver, QueryClient, onlineManager } from "@tanstack/react-query";
import { LOCAL_API_QUERY_CONFIG } from "./query-client-config";

afterEach(() => onlineManager.setOnline(true));

describe("saves and reads while Windows reports no internet", () => {
  it("a save runs at once instead of being paused", async () => {
    onlineManager.setOnline(false);
    const save = vi.fn(async () => "saved");
    const client = new QueryClient(LOCAL_API_QUERY_CONFIG);
    const mutation = new MutationObserver(client, { mutationFn: save });
    void mutation.mutate();
    await vi.waitFor(() => expect(mutation.getCurrentResult().status).toBe("success"));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("a page's data is read at once", async () => {
    onlineManager.setOnline(false);
    const client = new QueryClient(LOCAL_API_QUERY_CONFIG);
    const read = vi.fn(async () => ["row"]);
    void client.fetchQuery({ queryKey: ["Bill"], queryFn: read });
    await vi.waitFor(() => expect(client.getQueryData(["Bill"])).toEqual(["row"]));
  });
});
