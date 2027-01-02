/**
 * bank-notify.ts — what the phone is TOLD about the bank import
 * (plans/bank-import.md → "The notification", decided points 3, 11, 16, 18).
 *
 * Pure, like bank-matching.ts, and shared by the two programs that have to
 * agree on it:
 *
 *   the cloud job   (cloud/job) turns an import's decisions into the text of
 *                   a notification and sends it to each phone;
 *   the phone app   (phone/) shows one switch per kind of alert and stores
 *                   the choices in its `PushDevice` row, which the job reads.
 *
 * WHAT IS SAID
 *   - A transaction ONCE, when it is first seen — which at the user's bank is
 *     while it is still pending, the same day it shows on the bank's site.
 *     The matching module already says which ones (`BankDecision.announce`):
 *     never a row the user typed in themselves.
 *   - A move between the user's own accounts, as ONE line for its two halves
 *     ("Transfer: Checking → Savings $200.00"), with a reminder that the Plan
 *     does not follow it: an account's balance changed, no envelope did. It
 *     was silent until Jan 2 2027 (user report: "when I transferred I didn't
 *     get a notification and nothing telling me to move money in the plan").
 *   - Its posting is SILENT, unless the amount changed (a tip, a fuel hold):
 *     then one more line, "Diner $24.00 (was $20.00)".
 *   - What a transaction IS, in front of its name, when it is more than a
 *     purchase: a deposit, a bank fee, an overdraft fee, a returned item.
 *   - An account's balance going low, to nothing, or below it — once per
 *     crossing, not at every check.
 *   - The import itself being in trouble (`connectionNoticeText`): the bank
 *     wants a new login, or nothing could be checked for a day. Once per
 *     trouble, and nothing more until it is over.
 *
 * WHAT IS NEVER SAID: the word "pending". One purchase, one notification.
 *
 * WHAT A TAP OPENS (step 5 part 2). The phone has an inbox since 0.24.0, so a
 * notification that brings something to assign ends with "Tap to assign", and
 * every notification carries, beside its text, where a tap should land: the
 * phone's Cash tab — or, when all of its lines are about ONE of the user's
 * accounts, that account; the Plan when it is only about transfers (`NotificationTap`). The inbox sits at the top of
 * both. That is an opaque id of the user's own account and nothing else: no
 * name, no amount, no transaction.
 *
 * THE TEXT IS PRIVATE. It names merchants and amounts (the user chose that
 * knowing it passes through the push service). It is built here, handed to
 * the push service and to nothing else: never logged, never stored.
 *
 * No clock, no network, no storage in this file.
 */
import { INCOME_MEMO, type BankDecision, type ConnectorTransaction } from "./bank-matching";

// ── What a phone wants to hear (PushDevice.settings) ────────────────────────

/**
 * One phone's choices, stored as JSON in its `PushDevice.settings`. A switch
 * per kind of alert (point 18: "each gets its own switch"), and the limit of
 * the balance alert.
 */
export interface PushSettings {
  /** A purchase, a payment, or any other transaction that is none of the kinds below. */
  purchases: boolean;
  /** Money the connector files under income: a paycheck, a deposit. */
  deposits: boolean;
  /** A bank fee, an overdraft fee among them. */
  fees: boolean;
  /** A deposited item the bank sent back. */
  returned: boolean;
  /** A move between two of the user's own accounts. */
  transfers: boolean;
  /** A checking account at or under `lowBalanceCents`, at nothing, or below it. */
  balance: boolean;
  /** The import itself: the bank wants a new login, or nothing was checked for a day. */
  connection: boolean;
  /** The balance alert's limit, in cents. */
  lowBalanceCents: number;
}

/** A phone that was just switched on hears everything; the limit is a round number to start from. */
export const DEFAULT_PUSH_SETTINGS: PushSettings = {
  purchases: true,
  deposits: true,
  fees: true,
  returned: true,
  transfers: true,
  balance: true,
  connection: true,
  lowBalanceCents: 100_00,
};

/** The highest limit that is believed: beyond it a typo is more likely than a wish. */
export const MAX_LOW_BALANCE_CENTS = 1_000_000_00;

/** The switches, in the order the phone lists them, with the words it shows. */
export const PUSH_SWITCHES: readonly { key: Exclude<keyof PushSettings, "lowBalanceCents">; label: string; hint: string }[] = [
  { key: "purchases", label: "Purchases and payments", hint: "Every transaction, when your bank first shows it." },
  { key: "deposits", label: "Deposits", hint: "A paycheck or other money coming in." },
  { key: "fees", label: "Bank fees", hint: "A fee your bank charged, overdraft fees among them." },
  { key: "returned", label: "Returned items", hint: "A deposit your bank sent back." },
  { key: "transfers", label: "Transfers", hint: "Money you moved between your own accounts. Your Plan does not change by itself." },
  { key: "balance", label: "Low balance", hint: "Your checking account at or under the limit, at zero, or overdrawn." },
  { key: "connection", label: "Bank connection", hint: "Your bank wants a new login, or nothing could be checked for a day." },
];

/**
 * `PushDevice.settings` as stored — JSON text another program wrote, so
 * nothing about it is trusted: anything missing or unreadable is the default.
 * (A row from before a switch existed therefore hears the new alert too.)
 */
export function parsePushSettings(value: unknown): PushSettings {
  let raw: Record<string, unknown> = {};
  try {
    const parsed = typeof value === "string" && value ? JSON.parse(value) : value;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
  } catch {
    // not JSON: the defaults
  }
  const flag = (key: keyof PushSettings) => (typeof raw[key] === "boolean" ? (raw[key] as boolean) : (DEFAULT_PUSH_SETTINGS[key] as boolean));
  const limit = Number(raw.lowBalanceCents);
  return {
    purchases: flag("purchases"),
    deposits: flag("deposits"),
    fees: flag("fees"),
    returned: flag("returned"),
    transfers: flag("transfers"),
    balance: flag("balance"),
    connection: flag("connection"),
    lowBalanceCents: Number.isInteger(limit) && limit >= 0 && limit <= MAX_LOW_BALANCE_CENTS ? limit : DEFAULT_PUSH_SETTINGS.lowBalanceCents,
  };
}

/** The text to store in `PushDevice.settings`. */
export function pushSettingsJson(settings: PushSettings): string {
  return JSON.stringify(parsePushSettings(settings));
}

/**
 * What the limit field holds → cents, or null while it is not an amount
 * ("", "12.345", "-5"). Whole dollars and dollars with cents both count.
 */
export function parseLimitDollars(text: string): number | null {
  const cleaned = text.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  return cents <= MAX_LOW_BALANCE_CENTS ? cents : null;
}

/** Cents → what the limit field shows: "100" for a round amount, "42.50" otherwise. */
export function limitDollarsText(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

// ── What a transaction is ───────────────────────────────────────────────────

export type NoteTag = "deposit" | "fee" | "overdraft" | "returned";

/**
 * Is this transaction one of the things the user wants told apart? The
 * connector's own category decides as far as it goes; a returned item has no
 * category of its own, so the bank's line is read for it.
 *
 * Checked on a real connection during the spike (Dec 13 2026): every
 * transaction carries a category, and deposits are told apart from transfers
 * in. A bank fee and a returned item had not occurred there — those two rest
 * on the connector's documented categories and on wording banks commonly
 * use, not on a real example.
 */
export function tagOf(raw: ConnectorTransaction | null | undefined): NoteTag | undefined {
  const primary = typeof raw?.personal_finance_category?.primary === "string" ? raw.personal_finance_category.primary.toUpperCase() : "";
  const detailed = typeof raw?.personal_finance_category?.detailed === "string" ? raw.personal_finance_category.detailed.toUpperCase() : "";
  const line = `${typeof raw?.name === "string" ? raw.name : ""} ${typeof raw?.original_description === "string" ? raw.original_description : ""}`;
  if (/\bRETURN(ED)?\b.*\b(ITEM|CHECK|DEPOSIT)\b|\b(ITEM|CHECK|DEPOSIT)\b.*\bRETURN(ED)?\b|\bCHARGEBACK\b/i.test(line)) return "returned";
  if (detailed === "BANK_FEES_OVERDRAFT_FEES" || /\bOVERDRAFT\b/i.test(line)) return "overdraft";
  if (primary === "BANK_FEES") return "fee";
  // The connector counts money IN as a negative amount.
  if (typeof raw?.amount === "number" && raw.amount < 0 && primary === "INCOME") return "deposit";
  return undefined;
}

/** Which switch a line answers to. */
function switchOf({ kind, tag }: Pick<TransactionNote, "kind" | "tag">): "purchases" | "deposits" | "fees" | "returned" | "transfers" {
  if (kind === "transfer") return "transfers";
  if (tag === "deposit") return "deposits";
  if (tag === "fee" || tag === "overdraft") return "fees";
  if (tag === "returned") return "returned";
  return "purchases";
}

// ── Notes: one per thing worth saying ───────────────────────────────────────

/** A transaction to tell the phone about. */
export interface TransactionNote {
  /**
   * "new" = first seen. "changed" = it posted at another amount than was announced.
   * "transfer" = a move between two of the user's accounts, both halves in one note.
   */
  kind: "new" | "changed" | "transfer";
  /** Who it was with: the import's own name for the other party, else the bank's line. transfer: "Checking → Savings". */
  name: string;
  /** Signed cents: money IN is positive. transfer: the amount that moved, positive. */
  amountCents: number;
  /** changed: the amount that was announced, signed the same way. */
  beforeCents?: number;
  tag?: NoteTag;
  /** Where a rule put it ("Groceries", "Income"), when one did. Absent = it waits in the inbox. */
  assignedTo?: string;
  /** The row waits in the inbox for a Plan item (no rule assigned it, or its rule always asks). */
  waits?: boolean;
  /** The app's account the transaction is in — for where a tap lands, never for the text. */
  accountId?: string;
}

/** An account whose balance is worth an alert. */
export type BalanceLevel = "low" | "zero" | "over";
export interface BalanceNote {
  kind: BalanceLevel;
  /** The app's name of the account ("Checking"). */
  name: string;
  /** Signed cents. */
  cents: number;
  /** The app's account — for where a tap lands. */
  accountId?: string;
}

const NAME_MAX = 40;
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** What to call a transaction: the import's own name for the other party, else the connector's, else the bank's line. */
function nameOf(decision: BankDecision, raw: ConnectorTransaction | undefined): string {
  const candidates = [decision.merchant, raw?.merchant_name, raw?.name, raw?.original_description];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && tidy(candidate)) return tidy(candidate).slice(0, NAME_MAX);
  }
  return "Transaction";
}

/**
 * The notes of one import: a line for every decision the matching module
 * marked to be announced, and one for every transfer it completed. `transactions` is the connector's answer (added and
 * modified together) — only read for what kind of transaction it is and for
 * a name when the import found none. `itemNames` maps a Plan item's id to its
 * name, for "→ Groceries". `accounts` are the app's accounts with the bank
 * account each one mirrors: a note then says which of them it is about (for
 * the tap, see `NotificationTap`).
 */
export function transactionNotes(
  decisions: readonly BankDecision[],
  transactions: readonly ConnectorTransaction[],
  itemNames: ReadonlyMap<string, string> = new Map(),
  accounts: readonly { id: string; bankAccountId?: string | null }[] = [],
): TransactionNote[] {
  const rawById = new Map<string, ConnectorTransaction>();
  for (const raw of transactions) if (raw && typeof raw.transaction_id === "string") rawById.set(raw.transaction_id, raw);
  /** The app account a reported transaction belongs to, by the bank account the connector names. */
  const accountOf = (raw: ConnectorTransaction | undefined): string | undefined => {
    const bankAccountId = typeof raw?.account_id === "string" ? raw.account_id : "";
    return bankAccountId ? accounts.find((account) => account.bankAccountId === bankAccountId)?.id : undefined;
  };

  const notes: TransactionNote[] = [];
  for (const decision of decisions) {
    if (decision.transfer) {
      const { from, to } = decision.transfer;
      // No account: the note is about two of them.
      notes.push({ kind: "transfer", name: `${tidy(from).slice(0, NAME_MAX)} → ${tidy(to).slice(0, NAME_MAX)}`, amountCents: decision.amountCents });
      continue;
    }
    if (decision.announce === "none") continue;
    const raw = rawById.get(decision.transactionId);
    const tag = tagOf(raw);
    const name = nameOf(decision, raw);
    // Only set when known, so a note without an account is the same object as before.
    const accountId = accountOf(raw);
    const where = accountId ? { accountId } : {};

    if (decision.announce === "amount-changed") {
      if (!decision.amountChange) continue;
      notes.push({ kind: "changed", name, amountCents: decision.amountChange.toCents, beforeCents: decision.amountChange.fromCents, tag, ...where });
      continue;
    }

    const note: TransactionNote = { kind: "new", name, amountCents: decision.direction === "IN" ? decision.amountCents : -decision.amountCents, tag, ...where };
    // The import put it in the inbox: there is something to do on the phone.
    if (decision.create?.needsReview === true) note.waits = true;
    // Only what a RULE decided is said; a row that waits in the inbox names no envelope.
    if (decision.step === "rule" && decision.create && decision.create.needsReview === false) {
      const itemId = decision.create.categoryItemId;
      if (itemId && itemNames.get(itemId)) note.assignedTo = tidy(itemNames.get(itemId)!).slice(0, NAME_MAX);
      else if (!itemId && decision.create.memo === INCOME_MEMO) note.assignedTo = "Income";
    }
    notes.push(note);
  }
  return notes;
}

/**
 * How bad a balance is against a phone's limit, or null when it is fine.
 * At the limit counts as low ("at or near zero" was the user's wording, and
 * a limit of 0 then simply means: only at nothing or below).
 */
export function balanceLevel(cents: number, limitCents: number): BalanceLevel | null {
  if (cents < 0) return "over";
  if (cents === 0) return "zero";
  return cents <= limitCents ? "low" : null;
}

const RANK: Record<BalanceLevel, number> = { low: 1, zero: 2, over: 3 };

/**
 * Should a balance be announced, given what was last said about that account
 * to that phone? Only a WORSE state is news: "still low" is not, and neither
 * is a recovery. `said` after the call is what to remember — null = forget
 * (the balance is back above the limit, so the next dip is news again).
 */
export function balanceNews(cents: number, limitCents: number, said: BalanceLevel | null | undefined): { announce: BalanceLevel | null; said: BalanceLevel | null } {
  const level = balanceLevel(cents, limitCents);
  if (!level) return { announce: null, said: null };
  const before = said && RANK[said] ? said : null;
  return { announce: !before || RANK[level] > RANK[before] ? level : null, said: level };
}

// ── The text ────────────────────────────────────────────────────────────────

const dollars = (cents: number) => `$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "$42.10" for money out, "+$150.00" for money in. */
export const signedMoney = (cents: number) => `${cents > 0 ? "+" : ""}${dollars(cents)}`;

const TAG_LABELS: Record<NoteTag, string> = { deposit: "Deposit: ", fee: "Bank fee: ", overdraft: "Overdraft fee: ", returned: "Returned item: " };
const BALANCE_HEADS: Record<BalanceLevel, string> = { low: "Low balance", zero: "Balance at zero", over: "Overdrawn" };

/** How many lines a notification shows before "and N more". */
export const NOTIFICATION_MAX_LINES = 3;

export interface NotificationText {
  title: string;
  body: string;
  /**
   * True when every line is a posting at a changed amount: news the user
   * asked to get quietly (plan → "The notification": "a second, quiet one").
   */
  quiet: boolean;
  /** Where a tap on it lands in the phone app. */
  tap: NotificationTap;
}

/**
 * Where a tap on a notification lands: the phone's Cash tab, whose first
 * thing is the inbox of every account — or, when everything the notification
 * says is about one of the user's accounts, that account's ledger (its own
 * inbox on top, the new rows right under it). A notification about transfers
 * and nothing else lands on the Plan: that is what it asks to look at.
 */
export interface NotificationTap {
  open: "cash" | "plan";
  /** The app's Account id, when all lines are about one account. */
  account?: string;
}

/** The last line of a notification that brings something to assign. */
export const TAP_TO_ASSIGN = "Tap to assign";

/**
 * Said under a transfer. The app cannot know whether the money has a new job,
 * and the phone only shows the Plan, so it says both: what did not happen and
 * where it is done.
 */
export const PLAN_UNCHANGED = "Your Plan did not change. Move money there on your PC if you need to.";

/**
 * A tap as the push message's `data`: the push service only carries text, so
 * every value is a string and a missing account is simply left out.
 */
export function notificationTapData(tap: NotificationTap): Record<string, string> {
  return tap.account ? { open: tap.open, account: tap.account } : { open: tap.open };
}

/**
 * The tap out of what a notification brought with it — on the phone, where it
 * arrives from outside: anything that is not exactly this app's is "no tap of
 * ours" (null: the app just opens where it was), and an account that does not
 * look like an id of the data layer is dropped.
 */
export function readNotificationTap(data: unknown): NotificationTap | null {
  const raw = (data ?? {}) as Record<string, unknown>;
  if (raw.open === "plan") return { open: "plan" };
  if (raw.open !== "cash") return null;
  const account = typeof raw.account === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(raw.account) ? raw.account : undefined;
  return account ? { open: "cash", account } : { open: "cash" };
}

/**
 * What ONE phone is told about one import, or null when there is nothing for
 * it (nothing happened, or its switches are off for all of it).
 *
 * One line per thing, the most urgent first — balance alerts, then what is
 * more than a purchase, then transfers, then the rest — at most three, then
 * "and N more":
 *
 *   Low balance: Checking $42.10
 *   Deposit: Acme Payroll +$700.00 → Income
 *   Corner Market $23.40 → Groceries
 *   and 2 more
 *   Tap to assign
 *
 * The last line is there only when one of the transactions (shown or among
 * the "more") waits in the inbox for a Plan item. A transfer brings its own
 * last line (`PLAN_UNCHANGED`), before that one.
 */
export function notificationText(transactions: readonly TransactionNote[], balances: readonly BalanceNote[], settings: PushSettings): NotificationText | null {
  const lines: string[] = [];
  if (settings.balance) {
    for (const note of balances) lines.push(`${BALANCE_HEADS[note.kind]}: ${note.name} ${note.cents < 0 ? "-" : ""}${dollars(note.cents)}`);
  }
  const wanted = transactions.filter((note) => settings[switchOf(note)]);
  // Stable: within a group the import's own order stays.
  const transfers = wanted.filter((note) => note.kind === "transfer");
  const ordered = [...wanted.filter((note) => note.tag), ...transfers, ...wanted.filter((note) => !note.tag && note.kind !== "transfer")];
  for (const note of ordered) {
    if (note.kind === "transfer") {
      lines.push(`Transfer: ${note.name} ${dollars(note.amountCents)}`);
      continue;
    }
    const what = `${note.tag ? TAG_LABELS[note.tag] : ""}${note.name} ${signedMoney(note.amountCents)}`;
    if (note.kind === "changed") lines.push(`${what} (was ${signedMoney(note.beforeCents ?? 0)})`);
    else lines.push(note.assignedTo ? `${what} → ${note.assignedTo}` : what);
  }
  if (lines.length === 0) return null;
  const shown = lines.slice(0, NOTIFICATION_MAX_LINES);
  if (lines.length > shown.length) shown.push(`and ${lines.length - shown.length} more`);
  const quiet = (!settings.balance || balances.length === 0) && wanted.length > 0 && wanted.every((note) => note.kind === "changed");
  if (transfers.length > 0) shown.push(PLAN_UNCHANGED);
  if (wanted.some((note) => note.kind === "new" && note.waits)) shown.push(TAP_TO_ASSIGN);

  // Where a tap lands: the Plan for transfers alone, the one account every line is about, else the Cash tab.
  if (transfers.length === lines.length) return { title: "Finances OS", body: shown.join("\n"), quiet, tap: { open: "plan" } };
  const about = [...(settings.balance ? balances : []), ...wanted].map((note) => note.accountId);
  const account = about.length > 0 && about.every((id) => !!id && id === about[0]) ? about[0] : undefined;
  return { title: "Finances OS", body: shown.join("\n"), quiet, tap: account ? { open: "cash", account } : { open: "cash" } };
}

// ── The import itself being in trouble ──────────────────────────────────────

/**
 * How long a connected bank may go without a successful check before that is
 * said: a day. The job refreshes "last checked" every hour, so a day without
 * it is not a slow evening — something has stopped. Shared by the cloud job
 * (which sends the notification) and by the two apps (which say it on the
 * Bank page and in the phone's Settings by themselves, from the time alone —
 * the one notice that still appears when the job is not running at all).
 */
export const NOTHING_CHECKED_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * What can be wrong with a bank's connection:
 *   login       the bank wants the user to log in again; nothing is imported
 *               until they do
 *   login-soon  the connector says the login will lapse soon; still importing
 *   stale       nothing could be checked for a day, for any other reason
 */
export type ConnectionTrouble = "login" | "login-soon" | "stale";

/**
 * What ONE phone is told about a connection in trouble, or null when its
 * "Bank connection" switch is off. Both lines say what to do and where: the
 * fix is on the desktop (the phone only shows the connections), so a tap just
 * opens the app — this notification carries no place to land.
 *
 * The bank's name is the user's own and is in the text; like every
 * notification's text it goes to the push service and nowhere else.
 */
export function connectionNoticeText(trouble: ConnectionTrouble, bankName: string, settings: PushSettings): { title: string; body: string } | null {
  if (!settings.connection) return null;
  const bank = tidy(bankName).slice(0, NAME_MAX) || "Your bank";
  const body =
    trouble === "login"
      ? `${bank} wants you to log in again.\nNothing is imported from it until you do. On your PC: Bank → Log in again.`
      : trouble === "login-soon"
        ? `${bank} will want a new login soon.\nOn your PC: Bank → Log in again, before the import stops.`
        : `Nothing could be checked at ${bank} for a day.\nThe import is not running. On your PC: look at the Bank page and Settings → Bank.`;
  return { title: "Finances OS", body };
}

/**
 * The two Android notification channels (the phone creates them, the job
 * names one per message). A message for a channel the phone does not have
 * falls back to Android's default one, so an older phone build still shows it.
 */
export const PUSH_CHANNELS = {
  alerts: { id: "bank-alerts", name: "Bank transactions", description: "New transactions and balance alerts from your bank." },
  quiet: { id: "bank-quiet", name: "Changed amounts", description: "A purchase that posted at another amount than first shown." },
} as const;
