// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { appError } from "@/convex/lib/errors";
import { PAID_ACCESS_STORAGE_KEY, rememberPaidAccess } from "@/lib/billing/paid-access-memory";
import ApplicationError from "./error";

vi.mock("convex/react", () => ({ useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ userId: "user_1" }) }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const reportError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-error", () => ({ reportError }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function render(error: Error) {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<ApplicationError error={error} />));
  return { container, unmount: () => act(() => root.unmount()) };
}

test("a paid function the server refuses opens billing and forgets the remembered access, without an error report", () => {
  rememberPaidAccess("user_1", null);
  const page = render(appError("PAID_ACCESS_REQUIRED"));
  expect(router.replace).toHaveBeenCalledWith("/billing");
  expect(localStorage.getItem(PAID_ACCESS_STORAGE_KEY)).toBeNull();
  expect(reportError).not.toHaveBeenCalled();
  expect(page.container.textContent).not.toContain("We couldn’t load your account");
  page.unmount();
});

test("any other error is reported and offers recovery", () => {
  const error = new Error("boom");
  const page = render(error);
  expect(reportError).toHaveBeenCalledWith(error);
  expect(page.container.textContent).toContain("We couldn’t load your account");
  page.unmount();
});
