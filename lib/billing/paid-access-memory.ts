// Essential per-browser storage: the user who last had paid access in this browser, and
// until when. PaidBoundary shows the app from it on the next start instead of waiting for
// the account status. It changes only what the screen shows: every paid Convex function
// still checks the plan on the server.
export const PAID_ACCESS_STORAGE_KEY = "paid-access";

type PaidAccess = { userId: string; paidThrough: number | null };

function read(): PaidAccess | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PAID_ACCESS_STORAGE_KEY) ?? "null");
    if (typeof value !== "object" || value === null || !("userId" in value) || !("paidThrough" in value)) return null;
    const { userId, paidThrough } = value;
    if (typeof userId !== "string" || (paidThrough !== null && typeof paidThrough !== "number")) return null;
    return { userId, paidThrough };
  } catch {
    return null;
  }
}

// Whether `userId` had paid access when this browser last checked, and its paid time
// hasn't run out since. Access with no end date, such as lifetime, stays remembered.
export function rememberedPaidAccess(userId: string, now = Date.now()) {
  const access = read();
  return access?.userId === userId && (access.paidThrough === null || access.paidThrough > now);
}

export function rememberPaidAccess(userId: string, paidThrough: number | null) {
  const access = read();
  if (access?.userId === userId && access.paidThrough === paidThrough) return;
  try {
    localStorage.setItem(PAID_ACCESS_STORAGE_KEY, JSON.stringify({ userId, paidThrough }));
  } catch {}
}

export function forgetPaidAccess(userId: string) {
  if (read()?.userId !== userId) return;
  try {
    localStorage.removeItem(PAID_ACCESS_STORAGE_KEY);
  } catch {}
}
