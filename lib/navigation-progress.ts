// Whether a link has started a client navigation to another page that hasn't rendered
// yet. Next.js keeps the old page on screen until the new one arrives, which on a slow
// network takes seconds. The app's Link starts it; NavigationProgress shows it and
// finishes it once the URL's path or query changes.
export function createNavigationProgress() {
  let pending = false;
  const listeners = new Set<() => void>();

  function set(next: boolean) {
    if (next === pending) return;
    pending = next;
    for (const listener of listeners) listener();
  }

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    pending: () => pending,
    // Ignores links that keep the path and query, such as a hash or the current page,
    // since the router renders no new page for them.
    start(href: string, currentHref: string) {
      const target = new URL(href, currentHref);
      const current = new URL(currentHref);
      if (target.origin !== current.origin) return;
      if (target.pathname === current.pathname && target.search === current.search) return;
      set(true);
    },
    finish: () => set(false),
  };
}

export const navigationProgress = createNavigationProgress();
