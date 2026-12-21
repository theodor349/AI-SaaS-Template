// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PAID_ACCESS_STORAGE_KEY, rememberPaidAccess } from "@/lib/billing/paid-access-memory";
import { PaidBoundary } from "./paid-boundary";

// An app that sells plans, so the test still holds after an app sets `billing: false`.
vi.mock("@/app.config", async (importOriginal) => {
  const { appConfig } = await importOriginal<typeof import("@/app.config")>();
  return { appConfig: { ...appConfig, billing: true } };
});
const backend = vi.hoisted(() => ({
  auth: { isLoading: true, isAuthenticated: false },
  status: undefined as { readiness: string; state: string; paidThrough: number | null } | undefined,
  queried: [] as unknown[],
}));
vi.mock("convex/react", () => ({
  useConvexAuth: () => backend.auth,
  useQuery: (_query: unknown, args: unknown) => {
    backend.queried.push(args);
    return args === "skip" ? undefined : backend.status;
  },
}));
const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => clerk }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/convex", () => ({ useAction: () => vi.fn() }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  backend.auth = { isLoading: true, isAuthenticated: false };
  backend.status = undefined;
  backend.queried = [];
  clerk.userId = null;
  localStorage.clear();
  router.replace.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(state: Partial<typeof backend>, userId = clerk.userId) {
  Object.assign(backend, state);
  clerk.userId = userId;
  act(() => root.render(<PaidBoundary><p>Notes</p></PaidBoundary>));
}

const status = () => container.querySelector("[role=status]:not([aria-hidden=true])")?.textContent;
const spinner = () => container.querySelector("[data-slot=spinner]");

test("keeps one spinner in place from connecting the account to loading it, without billing wording", () => {
  render({});
  expect(status()).toBe("Connecting your account…");
  expect(backend.queried).toEqual(["skip"]);
  const first = spinner();
  expect(first).not.toBeNull();

  render({ auth: { isLoading: false, isAuthenticated: true } }, "user_1");
  expect(status()).toBe("Loading your account…");
  expect(spinner()).toBe(first);
  expect(container.textContent).not.toMatch(/paid|plan|billing|payment/i);

  render({ status: { readiness: "ready", state: "active", paidThrough: null } });
  expect(container.textContent).toBe("Notes");
});

test("sends a deleting account to the account page and an unpaid one to billing", () => {
  render({ auth: { isLoading: false, isAuthenticated: true }, status: { readiness: "deleting", state: "active", paidThrough: null } });
  expect(router.replace).toHaveBeenLastCalledWith("/account");

  render({ status: { readiness: "ready", state: "ended", paidThrough: null } });
  expect(status()).toBe("Loading your account…");
  expect(router.replace).toHaveBeenLastCalledWith("/billing");
  expect(router.replace).toHaveBeenCalledTimes(2);
});

const paid = { readiness: "ready", state: "active", paidThrough: null };
const connecting = { auth: { isLoading: true, isAuthenticated: false }, status: undefined };

test("a user this browser remembers with paid access sees the app before the check, and it remembers the new paid time", () => {
  const paidThrough = Date.now() + 60_000;
  rememberPaidAccess("user_1", null);
  render(connecting, null);
  expect(container.textContent).not.toContain("Notes");

  // Clerk has loaded, and Convex is still confirming the sign-in.
  render(connecting, "user_1");
  expect(container.textContent).toBe("Notes");

  render({ auth: { isLoading: false, isAuthenticated: true }, status: { ...paid, paidThrough } });
  expect(container.textContent).toBe("Notes");
  expect(JSON.parse(localStorage.getItem(PAID_ACCESS_STORAGE_KEY)!)).toEqual({ userId: "user_1", paidThrough });
});

test("remembered access for another user, or paid time that has run out, waits for the check", () => {
  rememberPaidAccess("user_2", null);
  render(connecting, "user_1");
  expect(status()).toBe("Connecting your account…");

  rememberPaidAccess("user_1", Date.now() - 1);
  render(connecting, "user_1");
  expect(status()).toBe("Connecting your account…");

  localStorage.setItem(PAID_ACCESS_STORAGE_KEY, "not json");
  render(connecting, "user_1");
  expect(status()).toBe("Connecting your account…");
});

test("a remembered user whose plan ended is sent to billing and forgotten", () => {
  rememberPaidAccess("user_1", null);
  render(connecting, "user_1");
  expect(container.textContent).toBe("Notes");

  render({ auth: { isLoading: false, isAuthenticated: true }, status: { ...paid, state: "ended" } });
  expect(container.textContent).not.toContain("Notes");
  expect(router.replace).toHaveBeenLastCalledWith("/billing");
  expect(localStorage.getItem(PAID_ACCESS_STORAGE_KEY)).toBeNull();

  render(connecting);
  expect(container.textContent).not.toContain("Notes");
});

test("what an app renders for every paid page outside the page's error boundary waits for the check", () => {
  rememberPaidAccess("user_1", null);
  const renderWithSibling = (state: Partial<typeof backend>) => {
    Object.assign(backend, state);
    clerk.userId = "user_1";
    act(() => root.render(<PaidBoundary whenConfirmed={<p>Saved setting</p>}><p>Notes</p></PaidBoundary>));
  };
  renderWithSibling(connecting);
  expect(container.textContent).toBe("Notes");

  renderWithSibling({ auth: { isLoading: false, isAuthenticated: true }, status: paid });
  expect(container.textContent).toBe("NotesSaved setting");

  renderWithSibling({ status: { ...paid, state: "ended" } });
  expect(container.textContent).not.toContain("Saved setting");
});
