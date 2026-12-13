// @vitest-environment happy-dom
import { act } from "react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { appConfig } from "@/app.config";
import { Toaster } from "@/components/ui/sonner";
import { api } from "@/convex/_generated/api";
import { onCall, resetConvex, setQuery } from "@/tests/component/fake-convex";
import { click, getByRole, queryAllByRole, queryByRole, render, settle, waitFor } from "@/tests/component/render";
import BillingPage from "./page";

// These tests cover billing turned on, whatever app.config.ts sets.
vi.mock("@/app.config", async (importOriginal) => {
  const { appConfig } = await importOriginal<typeof import("@/app.config")>();
  return { appConfig: { ...appConfig, billing: true } };
});

vi.mock("convex/react", () => import("@/tests/component/fake-convex"));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true }), SignInButton: () => null }));
const url = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => url.params,
}));

type Status = FunctionReturnType<typeof api.billing.account.status>;
type Operation = FunctionArgs<typeof api.billing.polar.changeSubscription>["operation"];

const unpaid: Status = {
  readiness: "ready", state: "awaiting_payment", model: null, paidThrough: null, lifetimePurchasedAt: null,
  cancelAtPeriodEnd: false, hasCustomer: false, revision: 0, scheduledChange: null,
};
const monthly: Status = { ...unpaid, state: "active", model: "monthly", paidThrough: Date.now() + 20 * 86_400_000, hasCustomer: true, revision: 1 };
const yearly: Status = { ...monthly, model: "yearly", paidThrough: Date.now() + 300 * 86_400_000 };
const catalog = (["monthly", "yearly", "lifetime"] as const).map((model) => ({
  model, name: model, amount: 2000, currency: "USD", taxBehavior: "provider" as const,
}));

let navigate: ReturnType<typeof vi.fn<Location["assign"]>>;
let published: Status;

beforeEach(() => {
  resetConvex();
  url.params = new URLSearchParams();
  setQuery(api.account.lifecycle.current, null);
  setQuery(api.billing.account.syncStatus, { failure: null, retrying: false });
  setQuery(api.billing.withdrawals.purchases, []);
  setQuery(api.billing.catalog.products, catalog);
  navigate = vi.fn();
  vi.spyOn(window.location, "assign").mockImplementation(navigate);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderBilling(status: Status) {
  published = status;
  setQuery(api.billing.account.status, status);
  render(<><BillingPage /><Toaster /></>);
}

// Sends a newer billing status, as the trusted billing publication does.
function publish(changes: Partial<Status>) {
  published = { ...published, ...changes, revision: published.revision + 1 };
  act(() => setQuery(api.billing.account.status, published));
}

// Records each subscription change the page requests and answers it at once.
function answerChanges() {
  const operations: Operation[] = [];
  onCall(api.billing.polar.changeSubscription, ({ operation }) => {
    operations.push(operation);
    return null;
  });
  return operations;
}

async function confirmSwitch(plan: "monthly" | "yearly") {
  await click(getByRole("button", `Switch to ${plan}`));
  await click(getByRole("button", "Confirm switch"));
}

function confirmation() {
  return document.querySelector('[role="alertdialog"]');
}

function field(id: "billing-plan" | "billing-next-plan" | "billing-paid-through") {
  return document.querySelector<HTMLInputElement>(`#${id}`)?.value;
}

function unconfirmedWarning() {
  return queryByRole("alert", /^The change is still unconfirmed/);
}

// Answers each call to `fn` only when the test settles it, in order.
function holdCalls(fn: typeof api.billing.polar.checkout | typeof api.billing.polar.portal) {
  const calls: Array<PromiseWithResolvers<string>> = [];
  onCall(fn, () => {
    const call = Promise.withResolvers<string>();
    calls.push(call);
    return call.promise;
  });
  return calls;
}

// happy-dom's PageTransitionEvent is a plain Event that drops `persisted`.
function pageshow(persisted: boolean) {
  act(() => {
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
  });
}

test("subscription controls remain usable while plan prices load independently", () => {
  setQuery(api.billing.catalog.products, undefined);
  renderBilling(monthly);

  expect(getByRole("button", "Customer portal")).toHaveProperty("disabled", false);
  expect(getByRole("button", "Cancel subscription")).toHaveProperty("disabled", false);
  expect(document.querySelector('[aria-label="Plan prices"]')?.getAttribute("aria-busy")).toBe("true");
  expect(queryByRole("button", "Switch to yearly")).toBeNull();

  act(() => setQuery(api.billing.catalog.products, catalog));
  expect(getByRole("button", "Switch to yearly")).toHaveProperty("disabled", false);
});

test("checkout disables duplicate attempts until the request fails, then permits retry", async () => {
  const calls = holdCalls(api.billing.polar.checkout);
  renderBilling(unpaid);

  await click(getByRole("button", "Choose monthly"));
  const pending = getByRole("button", "Opening checkout…");
  expect(pending).toHaveProperty("disabled", true);
  expect(pending.getAttribute("aria-busy")).toBe("true");
  // Reaches the handler even though the button is disabled.
  await act(async () => {
    pending.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(calls).toHaveLength(1);

  await act(async () => calls[0].reject(new Error("Fixture checkout failure")));
  await waitFor(() => expect(document.querySelector("[data-sonner-toast]")?.textContent).toContain("We couldn’t open checkout"));
  expect(getByRole("button", "Choose monthly")).toHaveProperty("disabled", false);

  await click(getByRole("button", "Choose monthly"));
  expect(getByRole("button", "Opening checkout…")).toHaveProperty("disabled", true);
  expect(calls).toHaveLength(2);
  await act(async () => calls[1].reject(new Error("Fixture checkout failure")));
  expect(getByRole("button", "Choose monthly")).toHaveProperty("disabled", false);
  expect(navigate).not.toHaveBeenCalled();
});

test("lifetime access shows the purchase date and opens the customer portal", async () => {
  const purchasedAt = Date.UTC(2026, 9, 3, 12);
  const portalUrl = "https://sandbox.polar.sh/fixture-lifetime-portal";
  const calls = holdCalls(api.billing.polar.portal);
  renderBilling({ ...unpaid, state: "active", model: "lifetime", lifetimePurchasedAt: purchasedAt, hasCustomer: true, revision: 1 });

  const purchased = document.querySelector<HTMLInputElement>("#billing-paid-through")!;
  expect(document.querySelector('label[for="billing-paid-through"]')?.textContent).toBe("Purchased on");
  expect(purchased.value).toBe(new Date(purchasedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }));
  expect(purchased.disabled).toBe(true);
  expect(document.querySelector<HTMLInputElement>("#billing-plan")?.value).toBe("Lifetime Pro");
  // Lifetime leaves nothing to buy or cancel.
  expect(document.querySelector('[aria-label="Paid plans"]')).toBeNull();
  expect(queryByRole("button", "Cancel subscription")).toBeNull();

  await click(getByRole("button", "Customer portal"));
  expect(getByRole("button", "Opening portal…")).toHaveProperty("disabled", true);
  expect(calls).toHaveLength(1);
  await act(async () => calls[0].resolve(portalUrl));
  expect(navigate).toHaveBeenCalledExactlyOnceWith(portalUrl);
});

for (const action of ["checkout", "portal"] as const) {
  test(`${action} permits another request after a cached page is restored`, async () => {
    const fn = action === "checkout" ? api.billing.polar.checkout : api.billing.polar.portal;
    let requests = 0;
    onCall(fn, () => `https://polar.test/navigation-${++requests}`);
    renderBilling(action === "checkout" ? unpaid : monthly);
    const label = action === "checkout" ? "Choose monthly" : "Customer portal";
    const progress = action === "checkout" ? "Opening checkout…" : "Opening portal…";

    await click(getByRole("button", label));
    expect(navigate).toHaveBeenLastCalledWith("https://polar.test/navigation-1");
    // The browser is leaving, so the control stays pending, unless Back restores
    // this page from the cache.
    pageshow(false);
    expect(getByRole("button", progress)).toHaveProperty("disabled", true);
    pageshow(true);
    expect(getByRole("button", label)).toHaveProperty("disabled", false);

    await click(getByRole("button", label));
    await settle();
    expect(navigate).toHaveBeenLastCalledWith("https://polar.test/navigation-2");
    expect(requests).toBe(2);
  });
}

test("yearly to monthly asks first, then shows the scheduled plan once billing confirms it, keeping paid access", async () => {
  const operations = answerChanges();
  renderBilling(yearly);

  await click(getByRole("button", "Switch to monthly"));
  expect(confirmation()?.textContent).toContain("You will not be charged again until the end of your current one-year period.");
  await click(getByRole("button", "Keep current plan"));
  expect(confirmation()).toBeNull();
  expect(operations).toEqual([]);

  await confirmSwitch("monthly");
  expect(operations).toEqual(["monthly"]);
  expect(getByRole("button", "Confirming plan…")).toHaveProperty("disabled", true);

  publish({ scheduledChange: { model: "monthly", at: yearly.paidThrough! } });
  expect(field("billing-plan")).toBe("Yearly Pro");
  expect(field("billing-next-plan")).toMatch(/^Monthly Pro from /);
  expect(getByRole("button", "Scheduled")).toHaveProperty("disabled", true);
  expect(queryByRole("button", "Confirming plan…")).toBeNull();
  expect(getByRole("button", "Cancel subscription")).toHaveProperty("disabled", false);
  expect(operations).toEqual(["monthly"]);
});

// Monthly and yearly subscriptions share this path, so monthly covers both.
test("a canceled subscription explains that switching plans needs a renewal, and switches nothing until then", async () => {
  url.params = new URLSearchParams("plan=yearly");
  const operations = answerChanges();
  renderBilling({ ...monthly, cancelAtPeriodEnd: true });

  expect(getByRole("button", "Renew subscription")).toHaveProperty("disabled", false);
  expect(getByRole("button", "Renew")).toHaveProperty("disabled", false);
  expect(getByRole("button", "Get lifetime")).toHaveProperty("disabled", false);
  const trigger = getByRole("button", "Switch to yearly");
  expect(trigger.getAttribute("aria-disabled")).toBe("true");
  const explanation = document.getElementById(trigger.getAttribute("aria-describedby") ?? "");
  expect(explanation?.textContent).toBe("Renew your subscription to switch to yearly");
  // The plan in the URL waits for the renewal too.
  expect(confirmation()).toBeNull();

  await click(trigger);
  expect(confirmation()).toBeNull();
  expect(operations).toEqual([]);

  publish({ cancelAtPeriodEnd: false });
  expect(getByRole("button", "Switch to yearly").hasAttribute("aria-disabled")).toBe(false);
  expect(confirmation()?.textContent).toContain("Switch to yearly?");
});

test("a billing retry shows progress rather than an error until the new plan is confirmed", () => {
  renderBilling(monthly);

  act(() => setQuery(api.billing.account.syncStatus, { failure: "RECONCILIATION_FAILED", retrying: true }));
  expect(document.body.textContent).toContain("Confirming your billing details");
  expect(document.body.textContent).not.toContain("We couldn’t update your billing details");
  expect(field("billing-plan")).toBe("Monthly Pro");

  act(() => setQuery(api.billing.account.syncStatus, { failure: null, retrying: false }));
  publish({ model: "yearly" });
  expect(field("billing-plan")).toBe("Yearly Pro");
  expect(document.body.textContent).not.toContain("Confirming your billing details");
  expect(document.body.textContent).not.toContain("We couldn’t update your billing details");
});

test("plan and renewal changes stay pending until billing confirms them, and a failure clears the pending change", async () => {
  // The subscription as the answered requests leave it. The page sees it only
  // once the test publishes it, so an answered request alone never confirms a change.
  let subscription: Pick<Status, "model" | "cancelAtPeriodEnd"> = { model: "monthly", cancelAtPeriodEnd: false };
  let failNext = false;
  const operations: Operation[] = [];
  onCall(api.billing.polar.changeSubscription, ({ operation }) => {
    if (failNext) {
      failNext = false;
      throw new Error("Fixture provider failure");
    }
    operations.push(operation);
    if (operation === "monthly" || operation === "yearly") subscription = { ...subscription, model: operation };
    else subscription = { ...subscription, cancelAtPeriodEnd: operation === "cancel" };
    return null;
  });
  renderBilling(monthly);

  // Leaving the confirmation sends nothing.
  await click(getByRole("button", "Switch to yearly"));
  expect(confirmation()?.textContent).toContain("charged immediately");
  await click(getByRole("button", "Keep current plan"));
  expect(operations).toEqual([]);

  for (const plan of ["yearly", "monthly", "yearly"] as const) {
    const other = plan === "monthly" ? "yearly" : "monthly";
    const label = plan === "monthly" ? "Monthly Pro" : "Yearly Pro";
    await click(getByRole("button", `Switch to ${plan}`));
    expect(confirmation()?.textContent).toContain(plan === "yearly" ? "charged immediately" : "end of your current one-year period");
    await click(getByRole("button", "Confirm switch"));
    expect(operations.at(-1)).toBe(plan);
    expect(getByRole("button", "Confirming plan…")).toHaveProperty("disabled", true);
    expect(getByRole("button", "Get lifetime")).toHaveProperty("disabled", true);
    expect(getByRole("button", "Cancel subscription")).toHaveProperty("disabled", true);
    expect(field("billing-plan")).not.toBe(label);

    publish(subscription);
    expect(field("billing-plan")).toBe(label);
    expect(queryByRole("button", "Confirming plan…")).toBeNull();
    expect(getByRole("button", `Switch to ${other}`)).toHaveProperty("disabled", false);
  }

  for (const action of ["Cancel subscription", "Renew", "Cancel subscription", "Renew subscription"]) {
    const canceling = action === "Cancel subscription";
    await click(getByRole("button", action));
    // Renewing from the plan card or the status card shows progress in both.
    const pending = queryAllByRole("button", "Confirming renewal…");
    expect(pending).toHaveLength(canceling ? 1 : 2);
    for (const button of pending) expect(button).toHaveProperty("disabled", true);
    expect(getByRole("button", "Get lifetime")).toHaveProperty("disabled", true);

    publish(subscription);
    expect(queryAllByRole("button", "Confirming renewal…")).toHaveLength(0);
    expect(getByRole("button", canceling ? "Renew subscription" : "Cancel subscription")).toHaveProperty("disabled", false);
    expect(document.querySelector('label[for="billing-paid-through"]')?.textContent).toBe(canceling ? "Access ends" : "Paid through");
  }

  // A failed request clears its pending state, so the switch can be retried.
  failNext = true;
  await confirmSwitch("monthly");
  await waitFor(() => expect(document.querySelector("[data-sonner-toast]")?.textContent).toContain("We couldn’t complete the billing request"));
  expect(queryByRole("button", "Confirming plan…")).toBeNull();
  await confirmSwitch("monthly");
  expect(getByRole("button", "Confirming plan…")).toHaveProperty("disabled", true);
  publish(subscription);
  expect(field("billing-plan")).toBe("Monthly Pro");
  expect(getByRole("button", "Switch to yearly")).toHaveProperty("disabled", false);

  // An answered request neither confirms the change nor hides the warning that
  // it is still unconfirmed after 15 seconds. From here only the test moves the clock.
  vi.useFakeTimers();
  const answer = Promise.withResolvers<null>();
  onCall(api.billing.polar.changeSubscription, () => answer.promise);
  await confirmSwitch("yearly");
  act(() => {
    vi.advanceTimersByTime(14_999);
  });
  expect(unconfirmedWarning()).toBeNull();
  expect(getByRole("button", "Confirming plan…")).toHaveProperty("disabled", true);
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(unconfirmedWarning()).not.toBeNull();
  await act(async () => answer.resolve(null));
  expect(unconfirmedWarning()).not.toBeNull();
  expect(field("billing-plan")).toBe("Monthly Pro");

  publish({ model: "yearly" });
  expect(field("billing-plan")).toBe("Yearly Pro");
  expect(unconfirmedWarning()).toBeNull();
  expect(getByRole("button", "Switch to monthly")).toHaveProperty("disabled", false);
});

test("a confirmed switch stays settled when Pro later ends", async () => {
  // Only the test moves the clock, so the 15-second unconfirmed timer can't
  // re-enable the plans on its own and hide a change still counted as pending.
  vi.useFakeTimers();
  const operations = answerChanges();
  renderBilling(monthly);

  await confirmSwitch("yearly");
  expect(getByRole("button", "Confirming plan…")).toHaveProperty("disabled", true);
  publish({ model: "yearly" });
  expect(field("billing-plan")).toBe("Yearly Pro");
  expect(queryByRole("button", "Confirming plan…")).toBeNull();

  // Pro ends without a reload, as after a withdrawal. The confirmed switch no
  // longer matches this state and must not count as pending again.
  publish({ state: "ended", paidThrough: Date.now() - 1 });
  const plans = ["Choose monthly", "Choose yearly", "Get lifetime"];
  for (const name of plans) expect(getByRole("button", name)).toHaveProperty("disabled", false);
  expect(queryByRole("button", "Opening checkout…")).toBeNull();

  act(() => {
    vi.advanceTimersByTime(16_000);
  });
  expect(unconfirmedWarning()).toBeNull();
  for (const name of plans) expect(getByRole("button", name)).toHaveProperty("disabled", false);
  expect(operations).toEqual(["yearly"]);
});

test("a buyer back from checkout sees the payment being confirmed, then Polar asked directly, then support's address", async () => {
  vi.useFakeTimers();
  let checks = 0;
  onCall(api.billing.polar.recover, () => {
    checks++;
    return null;
  });
  url.params = new URLSearchParams("confirmation=yearly");
  renderBilling(unpaid);

  expect(document.querySelector("h2")?.textContent).toBe("Confirming your payment");
  expect(queryByRole("status", /^Waiting for confirmation/)).not.toBeNull();
  // Nothing invites a second purchase while this one is confirmed.
  expect(document.querySelector('[aria-label="Paid plans"]')).toBeNull();
  expect(queryAllByRole("button", /^(Choose|Get) /)).toHaveLength(0);

  // The webhook gets a head start before billing asks Polar itself.
  await act(async () => vi.advanceTimersByTime(9_999));
  expect(checks).toBe(0);
  await act(async () => vi.advanceTimersByTime(1));
  expect(checks).toBe(1);
  await act(async () => vi.advanceTimersByTime(20_000));
  expect(checks).toBe(2);
  expect(queryByRole("alert", /^Your payment went through/)).toBeNull();

  await act(async () => vi.advanceTimersByTime(30_000));
  const delayed = queryByRole("alert", /^Your payment went through/);
  expect(delayed?.querySelector("a")?.getAttribute("href")).toBe(`mailto:${appConfig.supportEmail}`);
  expect(queryByRole("status", /^Waiting for confirmation/)).toBeNull();

  await act(async () => vi.advanceTimersByTime(600_000));
  expect(checks).toBe(2);
});

test("a payment confirmed by the webhook stops billing from asking Polar", async () => {
  vi.useFakeTimers();
  let checks = 0;
  onCall(api.billing.polar.recover, () => {
    checks++;
    return null;
  });
  url.params = new URLSearchParams("confirmation=lifetime");
  renderBilling(unpaid);

  publish({ state: "active", model: "lifetime", lifetimePurchasedAt: Date.now(), hasCustomer: true });
  expect(queryByRole("status", `Payment confirmed. Opening ${appConfig.appName}…`)).not.toBeNull();
  await act(async () => vi.advanceTimersByTime(120_000));
  expect(checks).toBe(0);
  expect(queryByRole("alert", /^Your payment went through/)).toBeNull();
});

test("a failed check with Polar leaves the buyer waiting for the webhook", async () => {
  vi.useFakeTimers();
  onCall(api.billing.polar.recover, () => {
    throw new Error("Fixture recovery failure");
  });
  url.params = new URLSearchParams("confirmation=monthly");
  renderBilling(unpaid);

  await act(async () => vi.advanceTimersByTime(30_000));
  expect(queryByRole("status", /^Waiting for confirmation/)).not.toBeNull();
  expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  publish({ state: "active", model: "monthly", paidThrough: Date.now() + 20 * 86_400_000, hasCustomer: true });
  expect(queryByRole("status", `Payment confirmed. Opening ${appConfig.appName}…`)).not.toBeNull();
});
