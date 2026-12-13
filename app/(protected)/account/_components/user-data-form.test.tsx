// @vitest-environment happy-dom
import { act } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { onCall, resetConvex, setQuery } from "@/tests/component/fake-convex";
import { click, getByRole, render, settle } from "@/tests/component/render";
import { UserDataForm } from "./user-data-form";

vi.mock("convex/react", () => import("@/tests/component/fake-convex"));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true }), SignInButton: () => null }));

function setProfile(displayName: string) {
  setQuery(api.account.users.current, {
    status: "ready", user: { id: "user" as Id<"users">, email: "profile@example.test", displayName },
  });
}

const displayName = () => document.querySelector<HTMLInputElement>("#display-name")!;

// Types into an input the way React's onChange sees it: through the native value setter.
function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  resetConvex();
  setProfile("Provider name");
});

test("saving the display name shows a disabled pending button until the mutation settles, then the trimmed name", async () => {
  const saved = Promise.withResolvers<null>();
  const calls: Array<{ displayName: string }> = [];
  onCall(api.account.profile.save, (args) => {
    calls.push(args);
    return saved.promise;
  });
  render(<UserDataForm />);

  type(displayName(), "  Local name  ");
  await click(getByRole("button", "Save profile"));
  expect(getByRole("button", "Saving...")).toHaveProperty("disabled", true);
  expect(calls).toMatchObject([{ displayName: "Local name" }]);

  await act(async () => saved.resolve(null));
  expect(getByRole("button", "Save profile")).toHaveProperty("disabled", false);
  expect(displayName().value).toBe("Local name");
});

test("a provider profile update leaves an unsaved draft alone", async () => {
  render(<UserDataForm />);
  expect(displayName().value).toBe("Provider name");

  type(displayName(), "Unsaved edit");
  act(() => setProfile("Updated by provider"));
  await settle();
  expect(displayName().value).toBe("Unsaved edit");
});
