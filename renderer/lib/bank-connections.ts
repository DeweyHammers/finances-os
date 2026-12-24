/**
 * bank-connections — what the Bank page shows and saves, as pure functions
 * (plans/bank-import.md → "The Bank page"). No React, no Refine, no fetch:
 * the page (components/bank/BankPage.tsx) reads rows, calls these, and draws.
 *
 * The rows behind the page:
 *
 *   BankSync               one per connected bank, WRITTEN BY THE CLOUD JOB:
 *                          its name, when it was last checked, whether the
 *                          bank wants a new login, and its accounts as JSON
 *   Account.bankAccountId  which app account a bank account FEEDS. Unique in
 *                          the database: one bank account, one app account
 *   BankRule               the learned rules ("Corner Market → Groceries")
 *
 * WHO WRITES WHAT. The job writes `BankSync`. The desktop writes the mapping
 * (`Account.bankAccountId`) and the rules. One thing in a `BankSync` row is
 * the user's and is written by the desktop: an account's `skip` flag — "don't
 * import this one" — inside the `accounts` JSON. (For part 4: when the job
 * rewrites `accounts`, it must keep the `skip` flags it finds.)
 *
 * Since 0.25.0 the job also notes the BANK'S BALANCE on each account of that
 * list (`availableCents`, `currentCents`, `balanceAt`), for the balance check
 * (lib/bank-balance.ts). The desktop only reads those — and keeps them when
 * it writes a `skip` flag.
 */
import type { BatchOperation } from "./batch-api";
import { isPendingRow, type LedgerRow } from "./bank-matching";
import { NOTHING_CHECKED_AFTER_MS } from "./bank-notify";

// ── Connections ─────────────────────────────────────────────────────────────

/** A BankSync row as the API sends it (dates are ISO strings). */
export interface BankConnectionRow {
  id: string;
  connectionId: string;
  bankName: string;
  accounts?: string | null;
  lastCheckedAt?: string | null;
  lastTransactionAt?: string | null;
  lastError?: string | null;
  needsReconnect?: boolean | null;
  removedAt?: string | null;
  createdAt?: string | null;
}

/** One bank account of a connection, as the job lists it in `BankSync.accounts`. */
export interface BankAccountInfo {
  /** The connector's id of the account — what `Account.bankAccountId` holds. */
  id: string;
  name: string;
  /** The last four digits ("4821"), or "" when the bank gave none. */
  mask: string;
  /** "checking", "savings", "credit card" …, or "". */
  subtype: string;
  /** The user chose "don't import" for this one. */
  skip: boolean;
  /**
   * The bank's own balance of the account, as the last import that touched it
   * found it — in cents, null when the bank gave none (or no import has noted
   * one yet). "Available" counts purchases still pending, "current" is what
   * has posted. See lib/bank-balance.ts.
   */
  availableCents: number | null;
  currentCents: number | null;
  /** When those were noted (ISO), or null. */
  balanceAt: string | null;
}

/** An Account row, as far as this file reads it. */
export interface AppAccountRow {
  id: string;
  name: string;
  closed?: boolean | null;
  sortOrder?: number | null;
  bankAccountId?: string | null;
}

/**
 * The accounts of a connection. The column is JSON text written by another
 * program, so nothing about it is trusted: anything that is not a list of
 * objects with an id gives an empty list instead of a crash.
 */
export function parseBankAccounts(json: string | null | undefined): BankAccountInfo[] {
  if (!json) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const accounts: BankAccountInfo[] = [];
  // Whole cents only: anything else in that place is not a balance.
  const cents = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (typeof raw.id !== "string" || !raw.id) continue;
    accounts.push({
      id: raw.id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Account",
      // Digits only, at most the last four: this is shown, never anything longer.
      mask: typeof raw.mask === "string" ? raw.mask.replace(/\D/g, "").slice(-4) : "",
      subtype: typeof raw.subtype === "string" ? raw.subtype : "",
      skip: raw.skip === true,
      availableCents: cents(raw.availableCents),
      currentCents: cents(raw.currentCents),
      balanceAt: typeof raw.balanceAt === "string" && !Number.isNaN(new Date(raw.balanceAt).getTime()) ? raw.balanceAt : null,
    });
  }
  return accounts;
}

/** The connections the page lists: not removed, oldest first (a new bank appears at the bottom). */
export function visibleConnections<T extends BankConnectionRow>(rows: readonly T[]): T[] {
  return rows
    .filter((r) => !r.removedAt)
    .slice()
    .sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")) || a.id.localeCompare(b.id));
}

/**
 * The chip on a bank's card (and the word beside a bank in the phone's
 * Settings):
 *
 *   login    the bank wants a new login — nothing is imported until then
 *   stale    nothing was checked for a day. The job refreshes "last checked"
 *            every hour, so this is not a quiet evening: the job has stopped,
 *            or cannot reach the bank or the database. Worked out HERE, from
 *            the time alone, so it shows even when the job is not running at
 *            all and can send no notification about itself.
 *   working  neither
 *
 * A login the bank asks for comes first: it is the cause, and it has its own
 * button.
 */
export type ConnectionState = "working" | "login" | "stale";
export function connectionState(row: BankConnectionRow, now: Date = new Date()): ConnectionState {
  if (row.needsReconnect === true) return "login";
  const checked = row.lastCheckedAt ? new Date(row.lastCheckedAt).getTime() : NaN;
  if (Number.isFinite(checked) && now.getTime() - checked > NOTHING_CHECKED_AFTER_MS) return "stale";
  return "working";
}

export const CONNECTION_STATE_LABEL: Record<ConnectionState, string> = {
  working: "WORKING",
  login: "LOG IN AGAIN",
  stale: "NOT CHECKED",
};

/**
 * The sentence under a bank that is not working, in the desktop's words
 * (where the fix is one click away) and the phone's (which only shows the
 * connection: the fix is on the desktop). Null for a working bank.
 */
export function connectionTroubleNote(state: ConnectionState, where: "desktop" | "phone"): string | null {
  if (state === "login") {
    return where === "desktop"
      ? "Your bank wants you to log in again. Nothing is imported from it until you do."
      : "Your bank wants a new login. Log in again in the desktop app (Bank page).";
  }
  if (state === "stale") {
    return where === "desktop"
      ? "Nothing has been checked for over a day. Your cloud job may have stopped, or it cannot reach your bank or your database: see Settings → Bank."
      : "Nothing has been checked for over a day. Look at the Bank page of the desktop app.";
  }
  return null;
}

/**
 * A moment as the card says it: "2:10 pm" today, "yesterday 2:10 pm", "Dec 12"
 * earlier this year, "Dec 12, 2025" before that. Null for no / an unreadable date.
 */
export function describeMoment(iso: string | null | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const time = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const daysAgo = Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
  if (daysAgo === 0) return time;
  if (daysAgo === 1) return `yesterday ${time}`;
  const day = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return date.getFullYear() === now.getFullYear() ? day : `${day}, ${date.getFullYear()}`;
}

/**
 * The two halves of the line under a bank's name, each on its own: "Last
 * checked 2:10 pm" and "last new transaction 1:52 pm" (one entry only while
 * nothing was checked yet). The desktop joins them into one line
 * (`connectionLine`); the phone's Settings is too narrow for that beside the
 * bank's state and draws one under the other.
 */
export function connectionLineParts(row: BankConnectionRow, now: Date = new Date()): string[] {
  const checked = describeMoment(row.lastCheckedAt, now);
  if (!checked) return ["Not checked yet"];
  const latest = describeMoment(row.lastTransactionAt, now);
  return [`Last checked ${checked}`, latest ? `last new transaction ${latest}` : "no new transactions yet"];
}

/** The line under a bank's name: "Last checked 2:10 pm · last new transaction 1:52 pm". */
export function connectionLine(row: BankConnectionRow, now: Date = new Date()): string {
  return connectionLineParts(row, now).join(" · ");
}

// ── Account tiles ───────────────────────────────────────────────────────────

/** "Everyday Checking ••4821" — the name with the last four digits. */
export function bankAccountLabel(account: Pick<BankAccountInfo, "name" | "mask">): string {
  return account.mask ? `${account.name} ••${account.mask}` : account.name;
}

export interface BankAccountTile {
  account: BankAccountInfo;
  /** The app account it feeds, or null. */
  feeds: AppAccountRow | null;
  /**
   *   feeds      it feeds an app account
   *   skipped    the user chose "don't import"
   *   undecided  nothing chosen yet (a bank that was just added)
   */
  state: "feeds" | "skipped" | "undecided";
  /** The tile's second line. */
  label: string;
}

/** One tile per bank account of a connection, with what it feeds. */
export function bankAccountTiles(connection: BankConnectionRow, appAccounts: readonly AppAccountRow[]): BankAccountTile[] {
  return parseBankAccounts(connection.accounts).map((account) => {
    const feeds = appAccounts.find((a) => a.bankAccountId === account.id) ?? null;
    if (feeds) return { account, feeds, state: "feeds" as const, label: `Feeds ${feeds.name}` };
    if (account.skip) return { account, feeds: null, state: "skipped" as const, label: "Not imported" };
    return { account, feeds: null, state: "undecided" as const, label: "Choose where it goes" };
  });
}

/** What the user picks for a bank account in its dialog. */
export type BankAccountChoice =
  | { kind: "account"; accountId: string } // feeds an app account that exists
  | { kind: "new"; name: string } // feeds a new app account with this name
  | { kind: "skip" }; // don't import

/** The `accounts` JSON of a connection with one account's skip flag set. Unknown keys of every entry are kept. */
function accountsJsonWithSkip(connection: BankConnectionRow, bankAccountId: string, skip: boolean): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(connection.accounts ?? "");
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  let changed = false;
  const next = parsed.map((entry) => {
    if (!entry || typeof entry !== "object" || (entry as any).id !== bankAccountId) return entry;
    if (((entry as any).skip === true) === skip) return entry;
    changed = true;
    return { ...(entry as object), skip };
  });
  return changed ? JSON.stringify(next) : null;
}

/**
 * The writes that carry out a choice for ONE bank account, as one
 * `POST /api/batch` (all or nothing).
 *
 * ORDER MATTERS: `Account.bankAccountId` is unique in the database, so the
 * app account that is fed NOW is cleared BEFORE another one takes the id —
 * the other way round the batch is refused. The same for an app account that
 * is switched from one bank account to another: it simply takes the new id.
 *
 * An empty list = nothing to change.
 */
export function mappingOperations(input: {
  connection: BankConnectionRow;
  bankAccountId: string;
  choice: BankAccountChoice;
  appAccounts: readonly AppAccountRow[];
}): BatchOperation[] {
  const { connection, bankAccountId, choice, appAccounts } = input;
  const operations: BatchOperation[] = [];
  const current = appAccounts.find((a) => a.bankAccountId === bankAccountId) ?? null;
  const target = choice.kind === "account" ? choice.accountId : null;

  // 1. Whoever is fed by this bank account now lets go of it — unless it is
  //    the very account that was chosen.
  if (current && current.id !== target) {
    operations.push({ op: "update", resource: "Account", id: current.id, values: { bankAccountId: null } });
  }

  // 2. The new home.
  if (choice.kind === "account" && current?.id !== choice.accountId) {
    operations.push({ op: "update", resource: "Account", id: choice.accountId, values: { bankAccountId } });
  }
  if (choice.kind === "new") {
    const name = choice.name.replace(/\s+/g, " ").trim();
    if (!name) throw new Error("The new account needs a name");
    // After the accounts that exist, like one added in the sider.
    const sortOrder = appAccounts.reduce((max, a) => Math.max(max, Number(a.sortOrder ?? 0)), -1) + 1;
    operations.push({ op: "create", resource: "Account", values: { name, notes: null, sortOrder, bankAccountId } });
  }

  // 3. "Don't import" is remembered on the connection, so the tile can tell a
  //    decision from "not chosen yet". Any other choice takes the flag back.
  const accounts = accountsJsonWithSkip(connection, bankAccountId, choice.kind === "skip");
  if (accounts !== null) operations.push({ op: "update", resource: "BankSync", id: connection.id, values: { accounts } });

  return operations;
}

/**
 * After a bank was removed at the job: the app accounts its bank accounts fed
 * stop being fed. (Everything already imported stays; this only empties the
 * mapping, so the unique ids are free and the tiles of a later reconnect
 * start clean.)
 *
 * The rows of those accounts that are still PENDING let go of their bank id
 * and count as cleared: nothing will ever report on them under that id again.
 * A bank that is added again reports the same purchases under new ids, and
 * only a row without one can be recognised as the same purchase (the
 * matching's "typed in already" step). Until Dec 2026 they came in a second
 * time and the old rows stayed Pending for good. One that still waits in the
 * inbox also gives up its import mark, or it would read as "dropped by your
 * bank".
 *
 * Posted rows keep theirs: they are not reported again (an import begins on
 * the day the bank is added), and without an id one of them could be taken
 * for tomorrow's purchase of the same price.
 */
export function unmapConnectionOperations(
  connection: BankConnectionRow,
  appAccounts: readonly AppAccountRow[],
  transactions: readonly LedgerRow[] = [],
): BatchOperation[] {
  const ids = new Set(parseBankAccounts(connection.accounts).map((a) => a.id));
  const fed = appAccounts.filter((a) => a.bankAccountId && ids.has(a.bankAccountId));
  const fedIds = new Set(fed.map((a) => a.id));
  return [
    ...fed.map((a) => ({ op: "update" as const, resource: "Account", id: a.id, values: { bankAccountId: null } })),
    ...transactions
      .filter((t) => fedIds.has(t.accountId) && isPendingRow(t))
      .map((t) => ({
        op: "update" as const,
        resource: "AccountTransaction",
        id: t.id,
        values: { bankTransactionId: null, cleared: true, ...(t.needsReview === true ? { importedAt: null } : {}) },
      })),
  ];
}

/** The names of the app accounts a bank feeds, for the Remove confirm ("Everyday and Rainy Day"). */
export function fedAccountNames(connection: BankConnectionRow, appAccounts: readonly AppAccountRow[]): string[] {
  return bankAccountTiles(connection, appAccounts)
    .filter((t) => t.feeds)
    .map((t) => t.feeds!.name);
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// ── Rules ───────────────────────────────────────────────────────────────────

/** A BankRule row as the API sends it. */
export interface BankRuleListRow {
  id: string;
  merchantKey: string;
  direction: string;
  kind: string;
  merchantName: string;
  payeeId?: string | null;
  categoryItemId?: string | null;
  createdAt?: string | null;
}

/** "Money out" / "Money in" — which way the money of a rule goes. */
export function ruleDirectionLabel(direction: string): string {
  return direction === "IN" ? "Money in" : "Money out";
}

export interface RuleTarget {
  /** What the rule does, in the list's words. */
  label: string;
  /**
   *   item     a Plan item (the normal case)
   *   income   no category, memo "Income"
   *   ask      always the inbox
   *   missing  its Plan item was deleted: the rule sends to the inbox until it gets a new one
   */
  tone: "item" | "income" | "ask" | "missing";
}

/** What a rule does. `itemName` gives the Plan item's name as the Plan shows it (null = no such item). */
export function ruleTarget(rule: BankRuleListRow, itemName: (id: string) => string | null): RuleTarget {
  if (rule.kind === "INCOME") return { label: "Income", tone: "income" };
  if (rule.kind === "ASK") return { label: "Always ask", tone: "ask" };
  const name = rule.categoryItemId ? itemName(rule.categoryItemId) : null;
  return name ? { label: name, tone: "item" } : { label: "Its Plan item was deleted", tone: "missing" };
}

/** The rules in the list's order: by merchant name, money out before money in for the same merchant. */
export function sortRules<T extends BankRuleListRow>(rules: readonly T[]): T[] {
  return rules.slice().sort(
    (a, b) =>
      a.merchantName.localeCompare(b.merchantName, "en", { sensitivity: "base" }) ||
      (a.direction === b.direction ? 0 : a.direction === "OUT" ? -1 : 1) ||
      a.id.localeCompare(b.id),
  );
}

/** What the user picks in a rule's dialog. */
export type RuleChoice = { kind: "CATEGORY"; categoryItemId: string } | { kind: "INCOME" } | { kind: "ASK" };

/**
 * The body of the PATCH that changes what a rule does. The merchant, its key
 * and the direction are never edited here: a rule for another name is another
 * rule (learned from a transaction, part 3).
 */
export function ruleUpdateValues(rule: BankRuleListRow, choice: RuleChoice): { kind: string; categoryItemId: string | null } {
  // Only money coming in can be Income — the same rule as bankRuleValues.
  if (choice.kind === "INCOME" && rule.direction !== "IN") throw new Error("Only money coming in can be Income");
  if (choice.kind === "CATEGORY") {
    if (!choice.categoryItemId) throw new Error("Pick a Plan item");
    return { kind: "CATEGORY", categoryItemId: choice.categoryItemId };
  }
  return { kind: choice.kind, categoryItemId: null };
}
