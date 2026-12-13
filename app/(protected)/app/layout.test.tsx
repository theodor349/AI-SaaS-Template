// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { SiteNavigation } from "@/components/layout/site-navigation";
import { auth } from "@/tests/component/fake-convex";
import { click, getByRole, queryByRole, render } from "@/tests/component/render";
import ProtectedLayout from "../layout";
import ApplicationLayout from "./layout";

vi.mock("convex/react", () => import("@/tests/component/fake-convex"));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true }),
  useUser: () => ({ user: { createdAt: new Date(0), imageUrl: "", primaryEmailAddress: null } }),
  useSession: () => ({ session: { createdAt: new Date() } }),
  useClerk: () => ({ signOut: async () => {} }),
  SignInButton: () => null,
  SignUpButton: () => null,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: () => {}, push: () => {}, prefetch: () => {} }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

test("stalled Convex authentication offers recovery after 15 seconds and keeps the profile menu", async () => {
  vi.useFakeTimers();
  // Clerk has a session, but Convex never confirms it.
  Object.assign(auth, { isLoading: true, isAuthenticated: false });
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  render(
    <>
      <SiteNavigation />
      <ProtectedLayout>
        <ApplicationLayout>
          <p>Notes</p>
        </ApplicationLayout>
      </ProtectedLayout>
    </>,
  );

  act(() => {
    vi.advanceTimersByTime(14_999);
  });
  expect(queryByRole("alert", /We couldn’t load your account/)).toBeNull();

  act(() => {
    vi.advanceTimersByTime(1);
  });
  getByRole("alert", /We couldn’t load your account/);
  expect(document.body.textContent).not.toContain("Notes");
  getByRole("button", "Open profile menu");

  await click(getByRole("button", "Try again"));
  expect(reload).toHaveBeenCalledOnce();
});
