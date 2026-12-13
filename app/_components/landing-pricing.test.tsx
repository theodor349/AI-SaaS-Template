// @vitest-environment happy-dom
import type { FunctionReturnType } from "convex/server";
import { beforeEach, expect, test, vi } from "vitest";
import { api } from "@/convex/_generated/api";
import { resetConvex, setQuery } from "@/tests/component/fake-convex";
import { render } from "@/tests/component/render";
import { LandingPricing } from "./landing-pricing";

vi.mock("convex/react", () => import("@/tests/component/fake-convex"));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true }) }));

type Product = FunctionReturnType<typeof api.billing.catalog.products>[number];

// Different amounts, so a card showing another plan's price fails.
const products: Product[] = [
  { model: "monthly", name: "Monthly", amount: 900, currency: "USD", taxBehavior: "provider" },
  { model: "yearly", name: "Yearly", amount: 9000, currency: "USD", taxBehavior: "provider" },
  { model: "lifetime", name: "Lifetime", amount: 19900, currency: "USD", taxBehavior: "provider" },
];
const headings = { monthly: "Monthly", yearly: "Yearly", lifetime: "Lifetime" };

beforeEach(() => {
  resetConvex();
});

function planCard(model: Product["model"]) {
  const heading = [...document.querySelectorAll("h2")].find((element) => element.textContent === headings[model]);
  return heading?.closest<HTMLElement>('[data-slot="card"]');
}

test("lifetime users see every plan's price, with lifetime as their current plan and nothing to buy", () => {
  setQuery(api.billing.catalog.products, products);
  setQuery(api.billing.account.status, {
    readiness: "ready", state: "active", model: "lifetime", paidThrough: null, lifetimePurchasedAt: Date.now(),
    cancelAtPeriodEnd: false, hasCustomer: true, revision: 1, scheduledChange: null,
  });
  render(<LandingPricing />);

  for (const product of products) {
    const card = planCard(product.model);
    const price = new Intl.NumberFormat(undefined, { style: "currency", currency: product.currency }).format(product.amount / 100);
    expect(card?.textContent).toContain(price);
    const action = card?.querySelector("button");
    expect(action?.textContent).toBe(product.model === "lifetime" ? "Current" : "Included");
    expect(action?.disabled).toBe(true);
  }
  const purchaseLinks = [...document.querySelectorAll("a")].filter((link) => /^(Choose|Switch to|Get) /.test(link.textContent ?? ""));
  expect(purchaseLinks).toHaveLength(0);
});
