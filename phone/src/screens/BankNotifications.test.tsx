/**
 * The "Bank notifications" form in Settings, as it is drawn (a test feature —
 * spike check 3 of plans/bank-import.md).
 *
 * data/bank-notifications.test.ts pins the pairing steps; this file pins the
 * form around them: the code is shown as "123 456" and only digits count, the
 * button waits for six of them, the outcome's words appear, and in the
 * browser check (no push service) the form is switched off with a reason.
 *
 * The push plugin and the pairing call are mocked: nothing here touches a
 * phone, a network or a real code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { isNative, pairPhoneMock } = vi.hoisted(() => ({ isNative: vi.fn(), pairPhoneMock: vi.fn() }));

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: isNative } }));
vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: { name: "the push plugin" } }));
// The words and the digit rule stay real; only the call that pairs is replaced.
vi.mock("../data/bank-notifications", async (original) => ({
  ...(await original<typeof import("../data/bank-notifications")>()),
  pairPhone: pairPhoneMock,
}));
// The rest of the screen's imports reach into the connection; the form needs none of it.
vi.mock("../data/ConnectionProvider", () => ({ useConnection: vi.fn(), useConnectionStatus: vi.fn() }));
vi.mock("../use-android-back", () => ({ useBackHandler: vi.fn() }));

import { PAIR_WORDS } from "../data/bank-notifications";
import { BankNotifications } from "./SettingsScreen";

const URL = "https://job.example.workers.dev"; // made up

const field = () => screen.getByLabelText("Code from the PC") as HTMLInputElement;
const button = () => screen.getByRole("button", { name: /Turn on notifications|Pairing/ }) as HTMLButtonElement;

beforeEach(() => {
  isNative.mockReturnValue(true);
  pairPhoneMock.mockReset();
});
afterEach(cleanup);

describe("BankNotifications (phone Settings)", () => {
  it("shows the code as 123 456, keeps digits only, and waits for six of them", () => {
    render(<BankNotifications url={URL} />);
    expect(button().disabled).toBe(true);

    fireEvent.change(field(), { target: { value: "12a3" } });
    expect(field().value).toBe("123");
    expect(button().disabled).toBe(true);

    fireEvent.change(field(), { target: { value: "123 4567 89" } });
    expect(field().value).toBe("123 456"); // never more than six digits
    expect(button().disabled).toBe(false);
    expect(field().inputMode).toBe("numeric"); // the phone opens its number pad
  });

  it("pairs with the six digits and the built-in address, then says so and empties the field", async () => {
    pairPhoneMock.mockResolvedValue("paired");
    render(<BankNotifications url={URL} />);
    fireEvent.change(field(), { target: { value: "123 456" } });
    fireEvent.click(button());

    await waitFor(() => expect(screen.getByText(PAIR_WORDS.paired)).toBeTruthy());
    expect(pairPhoneMock).toHaveBeenCalledTimes(1);
    expect(pairPhoneMock.mock.calls[0][0]).toMatchObject({ url: URL, code: "123456", push: { name: "the push plugin" } });
    expect(field().value).toBe("");
  });

  it("keeps the code and shows the reason when the code is wrong", async () => {
    pairPhoneMock.mockResolvedValue("wrongCode");
    render(<BankNotifications url={URL} />);
    fireEvent.change(field(), { target: { value: "654321" } });
    fireEvent.click(button());

    await waitFor(() => expect(screen.getByText(PAIR_WORDS.wrongCode)).toBeTruthy());
    expect(field().value).toBe("654 321");
    expect(button().disabled).toBe(false); // ready for another try
  });

  it("shows the general failure when pairing throws", async () => {
    pairPhoneMock.mockRejectedValue(new Error("boom"));
    render(<BankNotifications url={URL} />);
    fireEvent.change(field(), { target: { value: "111222" } });
    fireEvent.click(button());

    await waitFor(() => expect(screen.getByText(PAIR_WORDS.failed)).toBeTruthy());
  });

  it("is switched off in the browser check, with the reason", () => {
    isNative.mockReturnValue(false);
    render(<BankNotifications url={URL} />);
    expect(field().disabled).toBe(true);
    expect(button().disabled).toBe(true);
    expect(screen.getByText(/only work in the installed app/)).toBeTruthy();
  });
});
