/**
 * use-inbox.ts — the React side of inbox.ts: the lists the phone's bank inbox
 * reads, as hooks.
 *
 * Like every Cash screen (data/cash.ts) it asks for the SAME lists with the
 * SAME queries — all transactions, all accounts, all payees, the Plan's item
 * names — so nothing is fetched twice. The one list of its own is the learned
 * rules (`BankRule`), and that one is only asked for while a transaction
 * actually waits: a phone whose bank brought nothing to answer reads nothing
 * extra.
 */
import { useCallback, useMemo } from "react";
import { describeInboxRow, inboxRows, type InboxEntry, type ItemNamer } from "../../../renderer/lib/bank-inbox";
import type { BankRuleRow, LedgerRow } from "../../../renderer/lib/bank-matching";
import { useAccounts, useCategoryNames, usePayees, useTransactions } from "./cash";
import { waitingCounts, type InboxContext } from "./inbox";
import { useList } from "./queries";

/** A transaction as the bank code reads it. The phone's rows carry every column; this only names the ones that matter here. */
export const asLedgerRows = (rows: readonly unknown[] | undefined): LedgerRow[] => (rows ?? []) as LedgerRow[];

/**
 * How many transactions wait — in all (the badge on the Cash tab) and per
 * account (the pill on an account's row). Zero while the lists are loading.
 */
export function useWaitingCounts(): { total: number; byAccount: Map<string, number> } {
  const transactions = useTransactions();
  const accounts = useAccounts();
  return useMemo(() => waitingCounts(asLedgerRows(transactions.data), accounts.data ?? []), [transactions.data, accounts.data]);
}

export interface InboxView {
  /** Everything needed to describe and answer the rows has arrived. */
  ready: boolean;
  /** A list could not be read. */
  failed: boolean;
  /** The waiting rows — of one account, or of every open account — described, newest first. */
  entries: InboxEntry[];
  /** What the answers are planned against (inbox.ts → InboxContext). */
  context: InboxContext;
  /** An account's name, for a row shown outside its ledger. */
  accountName(accountId: string): string;
  /** More than one open account exists, so a row outside a ledger should say which one it is in. */
  severalAccounts: boolean;
}

/**
 * The inbox of one account (`accountId` given) or of all open accounts.
 * With nothing waiting it is `ready` with no entries, and the rules are not
 * even asked for.
 */
export function useInbox(accountId?: string | null): InboxView {
  const transactions = useTransactions();
  const accounts = useAccounts();
  const payees = usePayees();
  const categories = useCategoryNames();

  const all = useMemo(() => asLedgerRows(transactions.data), [transactions.data]);
  // The rows that wait, newest first (the shared rule), in accounts the phone shows.
  const waiting = useMemo(() => {
    const open = new Set((accounts.data ?? []).filter((account) => !account.closed).map((account) => account.id));
    return inboxRows(all, accountId).filter((row) => open.has(row.accountId));
  }, [all, accounts.data, accountId]);

  // Only while something waits (see the file comment).
  const rules = useList<BankRuleRow & Record<string, unknown>>("BankRule", {}, { enabled: waiting.length > 0 });

  // A Plan item's name as the Plan shows it; null once the item is gone — the
  // desktop picker's `itemName`, from the same shared display rule.
  const itemName = useCallback<ItemNamer>((id) => categories.nameOf(id), [categories]);

  const ruleRows = rules.data;
  const entries = useMemo(
    () => (ruleRows ? waiting.map((row) => describeInboxRow(row, ruleRows, itemName)) : []),
    [waiting, ruleRows, itemName],
  );

  const context = useMemo<InboxContext>(
    () => ({ rules: ruleRows ?? [], transactions: all, payees: payees.data ?? [], itemName }),
    [ruleRows, all, payees.data, itemName],
  );

  const accountRows = accounts.data;
  const accountName = useCallback((id: string) => accountRows?.find((account) => account.id === id)?.name ?? "Account", [accountRows]);

  const loaded = !!transactions.data && !!accounts.data;
  return {
    // Nothing waiting needs nothing more; something waiting needs the rules, the payees and the Plan's names.
    ready: loaded && (waiting.length === 0 || (!!ruleRows && !!payees.data && categories.ready)),
    failed: transactions.isError || accounts.isError || (waiting.length > 0 && (rules.isError || payees.isError || categories.failed)),
    entries,
    context,
    accountName,
    severalAccounts: (accountRows ?? []).filter((account) => !account.closed).length > 1,
  };
}
