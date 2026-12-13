"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";
import { navigationProgress } from "@/lib/navigation-progress";

type LinkProps = Omit<ComponentProps<typeof NextLink>, "href"> & { href: string };

// next/link that shows the navigation bar's progress line while the next page loads.
// Use it for every in-app link; lint rejects direct imports of next/link.
export function Link({ href, onNavigate, ...props }: LinkProps) {
  return (
    <NextLink
      href={href}
      onNavigate={(event) => {
        let prevented = false;
        onNavigate?.({ preventDefault: () => { prevented = true; event.preventDefault(); } });
        if (!prevented) navigationProgress.start(href, window.location.href);
      }}
      {...props}
    />
  );
}
