/**
 * notification-tap.ts — where a tap on a bank notification lands in the app
 * (plans/bank-import.md → step 5 part 2). No React and no plugin import, so
 * it is tested without a phone.
 *
 * The cloud job puts a small note beside a notification's text
 * (renderer/lib/bank-notify.ts → `NotificationTap`): open the Cash tab — or,
 * when everything the notification says is about ONE account, that account.
 * Android hands the note to the app when the notification is tapped, whether
 * the app was open, in the background or closed.
 *
 *   { open: "cash" }                  → /cash            the inbox of every account, then the accounts
 *   { open: "cash", account: "…" }    → /cash/<account>  that account's inbox, then its ledger
 *   { open: "plan" }                  → /                the Plan (the start page): it was about a transfer,
 *                                                        which changes no envelope by itself
 *   anything else                     → null             not ours (a test message, an older job): the
 *                                                        app simply opens where it was
 *
 * The note comes from outside the app, so `readNotificationTap` trusts none
 * of it: an account that does not look like one of the data layer's ids is
 * dropped, and an account the database does not have ends on the ledger's own
 * "Account not found" — nothing is ever built into a path unchecked.
 */
import { readNotificationTap } from "../../../renderer/lib/bank-notify";

export const CASH_PATH = "/cash";
/** The Plan is the start page (components/BottomTabs.tsx → TABS). */
export const PLAN_PATH = "/";

/** The route a tapped notification asks for, or null when it asks for nothing. */
export function tapPath(data: unknown): string | null {
  const tap = readNotificationTap(data);
  if (!tap) return null;
  if (tap.open === "plan") return PLAN_PATH;
  return tap.account ? `${CASH_PATH}/${tap.account}` : CASH_PATH;
}

/**
 * Is the user in the middle of typing or choosing something that leaving
 * would throw away — the transaction form, or the Assign screen? A tap on a
 * notification then only brings the app to the front; the count on the Cash
 * tab still says that something waits.
 */
export function isFormPath(pathname: string): boolean {
  return pathname.startsWith("/transaction/") || pathname.startsWith("/assign/");
}

/**
 * What to do with a tap, given where the app is.
 *
 *   null                       stay (nothing asked for, a form is open, or already there)
 *   { path, replace: true }    a TAB: tabs replace each other, so the back button never
 *                              walks through every tab that was visited (App.tsx)
 *   { path, replace: false }   a ledger: stacked on top, back returns to where the app was
 */
export function tapNavigation(data: unknown, currentPath: string): { path: string; replace: boolean } | null {
  const path = tapPath(data);
  if (!path || isFormPath(currentPath) || path === currentPath) return null;
  return { path, replace: path === CASH_PATH || path === PLAN_PATH };
}
