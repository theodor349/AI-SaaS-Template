// @vitest-environment happy-dom
import { act } from "react";
import { toast } from "sonner";
import { afterEach, expect, test, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { holdAnimationFrames } from "@/tests/component/frames";
import { render, waitFor } from "@/tests/component/render";
import { dismissErrorToast, showErrorToast } from "./error-toast";

afterEach(() => {
  // Sonner keeps its toasts in module state that outlives each test.
  act(() => {
    toast.dismiss();
  });
});

function toastTitles() {
  return [...document.querySelectorAll("[data-sonner-toast] [data-title]")].map((title) => title.textContent);
}

// Runs sonner's timers, including the 200 ms it takes to remove a dismissed toast.
async function settleToasts() {
  await act(() => vi.advanceTimersByTimeAsync(500));
}

test("a toast shown between the frames of its key's dismissal stays", async () => {
  const nextFrame = holdAnimationFrames();
  render(<Toaster />);
  act(() => showErrorToast("save", "First failure"));
  await waitFor(() => expect(toastTitles()).toEqual(["First failure"]));

  act(() => dismissErrorToast("save"));
  nextFrame();
  act(() => showErrorToast("save", "Second failure"));
  await waitFor(() => expect(toastTitles()).toContain("Second failure"));
  nextFrame();
  await settleToasts();

  expect(toastTitles()).toEqual(["Second failure"]);
});

test("a toast replaces the one showing under its key and leaves other keys' toasts", async () => {
  const nextFrame = holdAnimationFrames();
  render(<Toaster />);
  act(() => {
    showErrorToast("save", "Save failed");
    showErrorToast("delete", "Delete failed");
  });
  await waitFor(() => expect(toastTitles()).toHaveLength(2));

  act(() => showErrorToast("save", "Save failed again"));
  nextFrame();
  nextFrame();
  await settleToasts();

  expect(toastTitles().toSorted()).toEqual(["Delete failed", "Save failed again"]);
});
