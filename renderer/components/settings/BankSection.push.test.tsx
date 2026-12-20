/**
 * Settings → Bank, the "Phone notifications" row (BankSection): the push
 * project's key file is PICKED and handed over, "Send a test" says what
 * happened, and a cloud job from before notifications is told to be deployed
 * again. main/bank.routes.test.ts pins what the routes do; this file pins the
 * row around them.
 *
 * The fetches of lib/bank-api are replaced; no file here is a real key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { api, statusHook } = vi.hoisted(() => ({
  api: { fetchBankJobFacts: vi.fn(), savePushKey: vi.fn(), sendTestPush: vi.fn() },
  statusHook: { status: null as any, apply: vi.fn() },
}));

vi.mock("../../lib/bank-api", async (original) => ({
  ...(await original<typeof import("../../lib/bank-api")>()),
  fetchBankJobFacts: api.fetchBankJobFacts,
  savePushKey: api.savePushKey,
  sendTestPush: api.sendTestPush,
}));
vi.mock("../../lib/use-bank-status", () => ({ useBankStatus: () => ({ status: statusHook.status, error: null, apply: statusHook.apply }) }));

import { BankSection } from "./BankSection";

const READY = { configured: true, jobUrl: "https://bank-job.example.com", connectorKeysSavedAt: "2026-12-16T18:00:00.000Z", syncConfigured: true, databaseHandedOver: true, ready: true, pushKeySavedAt: null as string | null, standIn: false };
const FACTS = { jobVersion: "2", schemaVersion: 5, connectorKeys: true, database: true, pushKey: false as boolean | null, settings: { askMinutes: 30, suggestOnly: true } };

const toast = vi.fn();
const show = () => render(<BankSection toast={toast} onOpenBankPage={() => undefined} />);
const fileInput = () => screen.getByTestId("bank-push-key-file") as HTMLInputElement;
/** What picking a file in the system's dialog does. */
const pick = (text: string, name = "made-up-key.json") => fireEvent.change(fileInput(), { target: { files: [new File([text], name, { type: "application/json" })] } });

beforeEach(() => {
  for (const mock of [api.fetchBankJobFacts, api.savePushKey, api.sendTestPush, statusHook.apply, toast]) mock.mockReset();
  statusHook.status = { ...READY };
  api.fetchBankJobFacts.mockResolvedValue({ ...FACTS });
});
afterEach(cleanup);

describe("Settings → Bank: phone notifications", () => {
  it("is not offered before a bank can be added", () => {
    statusHook.status = { ...READY, ready: false, connectorKeysSavedAt: null };
    show();
    expect(screen.queryByText("Phone notifications")).toBeNull();
  });

  it("the key is a file that is picked: its text goes to the job, and the toast says what is next", async () => {
    api.savePushKey.mockResolvedValue({ ...READY, pushKeySavedAt: "2026-12-19T18:00:00.000Z" });
    show();
    expect(await screen.findByRole("button", { name: "Choose the key file" })).toBeEnabled();
    // Nothing to send a test to yet.
    expect(screen.queryByRole("button", { name: "Send a test" })).toBeNull();
    // Hidden, and only JSON files are offered.
    expect(fileInput().hidden).toBe(true);
    expect(fileInput().accept).toContain(".json");

    pick('{"type":"service_account"}');
    await waitFor(() => expect(api.savePushKey).toHaveBeenCalledWith('{"type":"service_account"}'));
    await waitFor(() => expect(statusHook.apply).toHaveBeenCalledWith(expect.objectContaining({ pushKeySavedAt: "2026-12-19T18:00:00.000Z" })));
    expect(toast.mock.calls[0][0]).toContain("Settings → Notifications");
  });

  it("a refused file says why, and nothing is marked as saved", async () => {
    api.savePushKey.mockRejectedValue(new Error("That is the phone app's config file (google-services.json), not the key file."));
    show();
    await screen.findByRole("button", { name: "Choose the key file" });
    pick('{"project_info":{}}', "google-services.json");
    expect(await screen.findByText(/not the key file/)).toBeTruthy();
    expect(statusHook.apply).not.toHaveBeenCalled();
  });

  it("a file far too large to be a key file is not even sent", async () => {
    show();
    await screen.findByRole("button", { name: "Choose the key file" });
    pick("x".repeat(60_000));
    expect(await screen.findByText(/too large/)).toBeTruthy();
    expect(api.savePushKey).not.toHaveBeenCalled();
  });

  it("once handed over: the date, 'Send a test' and 'Replace the key file'", async () => {
    statusHook.status = { ...READY, pushKeySavedAt: "2026-12-19T18:00:00.000Z" };
    api.fetchBankJobFacts.mockResolvedValue({ ...FACTS, pushKey: true });
    api.sendTestPush.mockResolvedValue({ devices: 1, sent: 1, gone: 0, failed: null });
    show();
    expect(await screen.findByText(/handed to your cloud job on Dec 19, 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace the key file" })).toBeTruthy();
    const test = screen.getByRole("button", { name: "Send a test" });
    await waitFor(() => expect(test).toBeEnabled());
    fireEvent.click(test);
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Test sent to 1 phone. It should show within a few seconds."));
  });

  it("a test with no phone switched on says where to switch one on", async () => {
    statusHook.status = { ...READY, pushKeySavedAt: "2026-12-19T18:00:00.000Z" };
    api.fetchBankJobFacts.mockResolvedValue({ ...FACTS, pushKey: true });
    api.sendTestPush.mockRejectedValue(new Error("No phone has notifications switched on yet. Turn them on in the phone app: Settings → Notifications."));
    show();
    const test = await screen.findByRole("button", { name: "Send a test" });
    await waitFor(() => expect(test).toBeEnabled());
    fireEvent.click(test);
    expect(await screen.findByText(/Turn them on in the phone app/)).toBeTruthy();
  });

  it("the rows are named, not numbered", async () => {
    statusHook.status = { ...READY, pushKeySavedAt: "2026-12-19T18:00:00.000Z" };
    api.fetchBankJobFacts.mockResolvedValue({ ...FACTS, pushKey: true });
    show();
    await screen.findByRole("button", { name: "Send a test" });
    for (const title of ["Your cloud job", "Your bank connector's keys", "Rules assign by themselves", "Check the bank every", "Phone notifications"]) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    // "1 · Your cloud job" … "4 · Phone notifications" read as steps long after set-up was done.
    expect(screen.queryByText(/^\d+\s*·/)).toBeNull();
  });

  it("a cloud job from before notifications: the row is greyed and says to deploy it again", async () => {
    api.fetchBankJobFacts.mockResolvedValue({ ...FACTS, pushKey: null });
    show();
    expect(await screen.findByTestId("bank-job-too-old")).toHaveTextContent("npm run bank-job:deploy");
    expect(screen.getByRole("button", { name: "Choose the key file" })).toBeDisabled();
  });
});
