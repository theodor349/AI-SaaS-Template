// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";
import { AUTHENTICATED_DESTINATION } from "@/lib/auth";
import { render } from "@/tests/component/render";
import NotFound from "./not-found";

vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true }) }));

test("the 404 page sends a signed-in visitor to the authenticated destination", () => {
  render(<NotFound />);
  const dashboard = [...document.querySelectorAll("a")].find((link) => link.textContent?.trim() === "Go to dashboard");
  expect(dashboard?.getAttribute("href")).toBe(AUTHENTICATED_DESTINATION);
});
