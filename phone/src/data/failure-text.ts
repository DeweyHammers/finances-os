/**
 * failure-text.ts — one sentence for a write that did not go through, for the
 * screens that write (the transaction form, the bank inbox).
 *
 * Two kinds of failure reach a screen: the REQUEST failed (no connection, the
 * token) or the database answered "no" (a rule of the data layer). The first
 * gets the connection's own wording, the second the data layer's message.
 *
 * Moved here unchanged from TransactionScreen.tsx when the inbox needed it too.
 */
import { UNREACHABLE_TEXT, explainFailure, isConnectionFailure } from "./connection";

export function failureText(error: unknown): string {
  if (!isConnectionFailure(error)) return error instanceof Error ? error.message : String(error);
  const text = explainFailure(error);
  // A screen that writes only opens once the database has answered, so the
  // URL is known to be right: a write that got no answer is the phone's
  // connection.
  return text === UNREACHABLE_TEXT ? "Can't reach the database. Check your connection and try again." : text;
}
