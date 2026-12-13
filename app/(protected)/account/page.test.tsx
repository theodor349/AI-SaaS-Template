// @vitest-environment happy-dom
import { act } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { resetConvex, setQuery } from "@/tests/component/fake-convex";
import { getByRole, queryAllByRole, render } from "@/tests/component/render";
import AccountPage from "./page";

vi.mock("convex/react", () => import("@/tests/component/fake-convex"));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true }), SignInButton: () => null }));

const cards = ["Profile", "Export your data", "Account deletion"];

const busyCards = () =>
  cards.filter((name) => document.querySelector(`[data-slot="card"][aria-label="${name}"]`)?.getAttribute("aria-busy") === "true");

const recoveryAlerts = () => queryAllByRole("alert", /We couldn’t load your account/);

beforeEach(() => {
  resetConvex();
});

test("stalled account cards offer recovery after 15 seconds and render once their data arrives", () => {
  vi.useFakeTimers();
  render(<AccountPage />);

  expect(busyCards()).toEqual(cards);

  act(() => {
    vi.advanceTimersByTime(14_999);
  });
  expect(recoveryAlerts()).toHaveLength(0);

  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(recoveryAlerts()).toHaveLength(3);
  expect(queryAllByRole("button", "Try again")).toHaveLength(3);
  expect(busyCards()).toEqual([]);

  act(() => {
    setQuery(api.account.users.current, {
      status: "ready", user: { id: "user" as Id<"users">, email: "stalled@example.test", displayName: "Stalled" },
    });
    setQuery(api.account.lifecycle.current, null);
  });

  expect(recoveryAlerts()).toHaveLength(0);
  expect(busyCards()).toEqual([]);
  expect(document.querySelector<HTMLInputElement>("#display-name")?.value).toBe("Stalled");
  expect(getByRole("button", "Export data")).toHaveProperty("disabled", false);
  expect(getByRole("button", "Delete account")).toHaveProperty("disabled", false);
});
