import { describe, expect, it, vi } from "vitest";
import { createNavigationProgress } from "./navigation-progress";

const here = "https://app.test/billing?plan=pro#plans";

describe("navigation progress", () => {
  it("is pending from a link to another page until the page changes", () => {
    const progress = createNavigationProgress();
    const listener = vi.fn();
    progress.subscribe(listener);

    progress.start("/account", here);
    expect(progress.pending()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    progress.finish();
    expect(progress.pending()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("is pending for a change of query on the same path", () => {
    const progress = createNavigationProgress();
    progress.start("/billing?plan=team", here);
    expect(progress.pending()).toBe(true);
  });

  // The router renders no new page for these, so nothing would ever clear the bar.
  it.each([
    ["the current page", "/billing?plan=pro"],
    ["a section of the current page", "#pricing"],
    ["the current page with another hash", "/billing?plan=pro#top"],
    ["another site", "https://example.com/billing"],
    ["an email address", "mailto:support@app.test"],
  ])("stays idle for a link to %s", (_name, href) => {
    const progress = createNavigationProgress();
    progress.start(href, here);
    expect(progress.pending()).toBe(false);
  });

  it("stops notifying a listener after it unsubscribes", () => {
    const progress = createNavigationProgress();
    const listener = vi.fn();
    const unsubscribe = progress.subscribe(listener);
    unsubscribe();
    progress.start("/account", here);
    expect(listener).not.toHaveBeenCalled();
  });
});
