"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useSyncExternalStore } from "react";
import { navigationProgress } from "@/lib/navigation-progress";
import styles from "./navigation-progress.module.css";

// A line along the navigation bar's page side while a link's page loads, so a tap shows
// a response at once on a slow network. Render once, inside the site navigation bar.
export function NavigationProgress() {
  // useSearchParams opts out of prerendering up to the nearest Suspense boundary.
  return (
    <Suspense fallback={null}>
      <ProgressLine />
    </Suspense>
  );
}

function ProgressLine() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const pending = useSyncExternalStore(navigationProgress.subscribe, navigationProgress.pending, () => false);

  // The new page has rendered, or a redirect or another navigation replaced it.
  useEffect(() => navigationProgress.finish(), [pathname, search]);

  useEffect(() => {
    // Back and forward cancel a pending navigation. Overlay history hides its own steps
    // back from listeners after its own. A page restored from the back-forward cache
    // after a full-page fallback navigation keeps the state it had when it left.
    const finish = () => navigationProgress.finish();
    window.addEventListener("popstate", finish);
    window.addEventListener("pageshow", finish);
    return () => {
      window.removeEventListener("popstate", finish);
      window.removeEventListener("pageshow", finish);
    };
  }, []);

  if (!pending) return null;
  return <div role="progressbar" aria-label="Loading page" className={styles.line} />;
}
