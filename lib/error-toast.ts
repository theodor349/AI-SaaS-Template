import { toast, type ExternalToast } from "sonner";

// Error toasts that a later attempt at the same action replaces, keyed by that
// action. Sonner removes a dismissed toast two animation frames after
// toast.dismiss, and a toast created with the same id between those frames is
// removed with it. So each toast gets its own id, and the key remembers the id
// of the one on screen.
const shown = new Map<string, string | number>();

/** Dismisses the error toast showing under `key`, if any. Call it when the action starts. */
export function dismissErrorToast(key: string) {
  const id = shown.get(key);
  if (id === undefined) return;
  shown.delete(key);
  toast.dismiss(id);
}

/** Shows an error toast under `key`, replacing the one already showing under it. */
export function showErrorToast(key: string, title: string, options?: Omit<ExternalToast, "id">) {
  dismissErrorToast(key);
  shown.set(key, toast.error(title, options));
}
