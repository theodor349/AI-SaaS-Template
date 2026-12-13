// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { appConfig } from "@/app.config";
import { legalSlugs } from "@/lib/legal/documents";
import { LegalDocument } from "./legal-document";

afterEach(() => {
  vi.unstubAllEnvs();
});

// The Danish E-Commerce Act requires the company's CVR number on each document.
test.each(legalSlugs)("the %s page shows the company's CVR number and no unfilled placeholders", (slug) => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.com");
  const html = renderToStaticMarkup(<LegalDocument slug={slug} />);
  expect(html).toContain(`CVR ${appConfig.companyCvr}`);
  expect(html).not.toMatch(/\{\{|\}\}/);
});
