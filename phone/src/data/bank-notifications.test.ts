/**
 * pairPhone — the phone's half of the bank import spike's check 3. The push
 * plugin and fetch are stand-ins; the cloud job's half is tested where it
 * lives (cloud/spike, against the fake push service).
 */
import { describe, expect, it, vi } from "vitest";
import { PAIR_WORDS, cleanCode, pairPhone, type PushPlugin } from "./bank-notifications";

const JOB = "https://job.example.workers.dev";

/** A push plugin that answers `register()` the way `behaviour` says. */
function fakePush(behaviour: { permission?: string; token?: string; error?: boolean; silent?: boolean; registerThrows?: boolean }) {
  const listeners: Record<string, (payload: never) => void> = {};
  const removed: string[] = [];
  const push: PushPlugin = {
    requestPermissions: vi.fn(async () => ({ receive: behaviour.permission ?? "granted" })),
    register: vi.fn(async () => {
      if (behaviour.registerThrows) throw new Error("Default FirebaseApp is not initialized");
      if (behaviour.silent) return;
      // The real plugin answers through an event, after `register()` returned.
      queueMicrotask(() => {
        if (behaviour.error) listeners.registrationError?.({ error: "SERVICE_NOT_AVAILABLE" } as never);
        else listeners.registration?.({ value: behaviour.token ?? "push-address-of-this-phone-1234" } as never);
      });
    }),
    addListener: vi.fn(async (event: string, listener: (payload: never) => void) => {
      listeners[event] = listener;
      return { remove: async () => void removed.push(event) };
    }) as PushPlugin["addListener"],
  };
  return { push, removed };
}

const answer = (status: number) => vi.fn(async () => new Response("{}", { status })) as unknown as typeof fetch;

describe("pairPhone", () => {
  it("sends the code and this phone's push address to the job, and reports paired", async () => {
    const { push, removed } = fakePush({ token: "push-address-of-this-phone-1234" });
    const fetch = answer(200);

    expect(await pairPhone({ push, fetch, url: `${JOB}/`, code: "123 456" })).toBe("paired");

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe(`${JOB}/pair`);
    expect(init?.method).toBe("POST");
    // The code goes as digits only, whatever the user typed between them.
    expect(JSON.parse(String(init?.body))).toEqual({ code: "123456", token: "push-address-of-this-phone-1234" });
    // Both listeners are taken down again.
    expect(removed.sort()).toEqual(["registration", "registrationError"]);
  });

  it("listens for the address BEFORE it registers (the answer is an event)", async () => {
    const { push } = fakePush({});
    await pairPhone({ push, fetch: answer(200), url: JOB, code: "123456" });
    const addOrder = vi.mocked(push.addListener).mock.invocationCallOrder;
    const registerOrder = vi.mocked(push.register).mock.invocationCallOrder[0];
    expect(Math.max(...addOrder)).toBeLessThan(registerOrder);
  });

  it("stops at a refused permission: nothing is registered, nothing is sent", async () => {
    const { push } = fakePush({ permission: "denied" });
    const fetch = answer(200);
    expect(await pairPhone({ push, fetch, url: JOB, code: "123456" })).toBe("denied");
    expect(push.register).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["the push service reports an error", { error: true }],
    ["the push service stays silent", { silent: true }],
    ["this build has no Firebase file (register throws)", { registerThrows: true }],
  ])("reports noAddress when %s, and sends nothing", async (_name, behaviour) => {
    const { push, removed } = fakePush(behaviour);
    const fetch = answer(200);
    expect(await pairPhone({ push, fetch, url: JOB, code: "123456", timeoutMs: 20 })).toBe("noAddress");
    expect(fetch).not.toHaveBeenCalled();
    expect(removed).toHaveLength(2);
  });

  it.each([
    [403, "wrongCode"],
    [410, "noCode"],
    [400, "failed"],
    [500, "failed"],
  ])("turns the job's HTTP %i into %s", async (status, outcome) => {
    const { push } = fakePush({});
    expect(await pairPhone({ push, fetch: answer(status), url: JOB, code: "123456" })).toBe(outcome);
  });

  it("reports unreachable when the request never gets there", async () => {
    const { push } = fakePush({});
    const fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof globalThis.fetch;
    expect(await pairPhone({ push, fetch, url: JOB, code: "123456" })).toBe("unreachable");
  });
});

describe("cleanCode", () => {
  it("keeps six digits at most, whatever is typed around them", () => {
    expect(cleanCode("123 456")).toBe("123456");
    expect(cleanCode("12-34-56-78")).toBe("123456");
    expect(cleanCode("code: 9")).toBe("9");
    expect(cleanCode("")).toBe("");
  });
});

describe("PAIR_WORDS", () => {
  it("has a sentence for every outcome", () => {
    for (const words of Object.values(PAIR_WORDS)) expect(words.length).toBeGreaterThan(20);
  });
});
