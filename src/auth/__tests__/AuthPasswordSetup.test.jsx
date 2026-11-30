import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { detectSupabaseSessionInUrl, readPasswordSetupCallback } from "../passwordSetupCallback.js";

const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUserContext: vi.fn(),
  onAuthStateChange: vi.fn(),
  setSessionFromRecoveryTokens: vi.fn(),
  updatePassword: vi.fn(),
  requiresEmployeePasswordSetup: vi.fn(),
  completeEmployeePasswordSetup: vi.fn(),
  isPasswordSetupRequiredError: () => false,
}));
vi.mock("../authService.js", () => ({ authService: auth }));
import { AuthProvider, useAuth } from "../AuthContext.jsx";

const session = { user: { id: "fixture-staff" }, access_token: "fixture-session" };
let notify;

function callback(type = "invite") {
  window.history.replaceState(
    null,
    "",
    `/setup-password#type=${type}&access_token=test&refresh_token=test-refresh`,
  );
}

function mount() {
  return renderHook(useAuth, { wrapper: AuthProvider }).result;
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.getSession.mockResolvedValue(session);
  auth.getUserContext.mockResolvedValue({
    profile: { id: "fixture-staff" },
    permissions: [],
    source: "employees",
  });
  auth.setSessionFromRecoveryTokens.mockResolvedValue(session);
  auth.onAuthStateChange.mockImplementation((fn) => {
    notify = fn;
    return { data: { subscription: { unsubscribe() {} } } };
  });
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

it.each([["invite", "password-invitation"], ["recovery", "password-recovery"]])(
  "owns the %s callback until its supplied session has been validated",
  async (type, source) => {
    callback(type);
    expect(detectSupabaseSessionInUrl(new URL(window.location.href), { access_token: "test" })).toBe(false);
    const result = mount();
    await waitFor(() => expect(result.current.source).toBe(source));
    expect(result.current.passwordRecovery).toBe(true);
    expect(window.location.hash).toBe("");
    expect(auth.setSessionFromRecoveryTokens).toHaveBeenCalledWith({
      accessToken: "test",
      refreshToken: "test-refresh",
    });
    expect(auth.getUserContext).not.toHaveBeenCalled();
  },
);

it("keeps native SDK handling for email confirmation, email change and other login callbacks", () => {
  for (const type of ["email", "email_change", "signup", "oauth"]) {
    const url = new URL(
      `https://staff.example.test/setup-password#type=${type}&access_token=test&refresh_token=test-refresh`,
    );
    expect(readPasswordSetupCallback(url)).toBeNull();
    expect(detectSupabaseSessionInUrl(url, { access_token: "test" })).toBe(true);
  }
  expect(detectSupabaseSessionInUrl(new URL("https://staff.example.test/#dashboard"), {})).toBe(false);
  expect(
    readPasswordSetupCallback(new URL("https://staff.example.test/setup-password?error_code=otp_expired")),
  ).toEqual({ type: "invalid" });
});

it("clears loading and rejects an earlier signed-in session when the callback fails", async () => {
  callback();
  let reject;
  auth.setSessionFromRecoveryTokens.mockImplementation(() =>
    new Promise((_, fail) => {
      reject = fail;
    })
  );
  const result = mount();
  await act(async () => notify("INITIAL_SESSION", session));
  await act(async () => reject(Error("Fixture callback rejected")));
  await act(async () => notify("SIGNED_IN", session));
  expect(result.current.source).toBe("password-link-error");
  expect(result.current.loading).toBe(false);
  expect(result.current.session).toBeNull();
  expect(window.location.hash).toBe("#dashboard");
  expect(auth.getUserContext).not.toHaveBeenCalled();
});

it("invalidates a pending callback on sign-out even when restoration resolves afterwards", async () => {
  callback();
  let finish;
  auth.setSessionFromRecoveryTokens.mockImplementation(() =>
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const result = mount();
  await act(async () => notify("SIGNED_OUT", null));
  await act(async () => finish(session));
  expect(result.current.session).toBeNull();
  expect(result.current.passwordRecovery).toBe(false);
});

it.each([
  ["an ordinary invitation", false],
  ["a pending employee", true],
])(
  "completes password setup for %s before loading workspace access",
  async (_scenario, pendingEmployee) => {
    callback();
    const result = mount();
    await waitFor(() => expect(result.current.passwordRecovery).toBe(true));
    auth.updatePassword.mockImplementation(async () => {
      notify("USER_UPDATED", session);
    });
    auth.requiresEmployeePasswordSetup.mockResolvedValue(pendingEmployee);
    auth.completeEmployeePasswordSetup.mockImplementation(async () => {
      expect(auth.getUserContext).not.toHaveBeenCalled();
    });
    await act(async () => result.current.completePasswordSetup("fixture-only"));
    expect(auth.updatePassword).toHaveBeenCalledTimes(1);
    expect(auth.completeEmployeePasswordSetup).toHaveBeenCalledTimes(pendingEmployee ? 1 : 0);
    expect(auth.getUserContext).toHaveBeenCalledWith(session.user);
    expect(result.current.passwordRecovery).toBe(false);
  },
);

it("requires the same live subject to change a password and reflects ended setup sessions", async () => {
  callback();
  const result = mount();
  await waitFor(() => expect(result.current.passwordRecovery).toBe(true));
  auth.getSession.mockResolvedValue({ user: { id: "another-ordinary-fixture" } });
  await act(async () => {
    await expect(result.current.completePasswordSetup("fixture-only")).rejects.toThrow(/session has ended/);
  });
  expect(auth.updatePassword).not.toHaveBeenCalled();
  await act(async () => notify("SIGNED_OUT", null));
  expect(result.current.passwordRecovery).toBe(false);
  expect(result.current.session).toBeNull();
});
