/**
 * AccountsScreen — the Cash tab's first screen: the open accounts with their
 * balances (plans/phone-app.md → "Screens" 3). A tap opens the account's
 * ledger. Read-only: accounts are added, renamed and closed on the desktop.
 *
 * Bank transactions that wait for a Plan item come first: the inbox block of
 * EVERY open account sits at the top of this screen (InboxBlock — this is
 * where the Cash tab's badge points and where a tap on a notification lands),
 * and an account with waiting rows carries their count as an amber pill.
 * Both are simply absent when nothing waits.
 *
 * A balance is the sum of the account's transactions — `computeAccountBalance`,
 * the function the desktop's sider and ledger use — over the one shared
 * transaction list (data/cash.ts).
 */
import { useMemo } from "react";
import { Box, ButtonBase, Typography } from "@mui/material";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWallet";
import { useNavigate } from "react-router";
import { waitingCountLabel } from "../../../../renderer/lib/bank-inbox";
import { computeAccountBalance } from "../../../../renderer/lib/budget-utils";
import { formatMoney } from "../../../../renderer/lib/cents";
import { WARNING_AMBER } from "../../../../renderer/lib/constants";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useAccounts, useTransactions } from "../../data/cash";
import { openAccounts } from "../../data/transaction-form";
import { useWaitingCounts } from "../../data/use-inbox";
import { InboxBlock } from "./InboxBlock";

/** Red below zero, the normal text colour otherwise — a balance is not "good" or "bad" by itself. */
export const balanceColor = (cents: number) => (cents < 0 ? "#f43f5e" : "text.primary");

export function AccountsScreen() {
  const navigate = useNavigate();
  const accounts = useAccounts();
  const transactions = useTransactions();
  const waiting = useWaitingCounts();

  const rows = useMemo(() => {
    const byAccount = new Map<string, { inflowCents: number; outflowCents: number }[]>();
    for (const t of transactions.data ?? []) {
      const list = byAccount.get(t.accountId) ?? [];
      list.push(t);
      byAccount.set(t.accountId, list);
    }
    return openAccounts(accounts.data ?? []).map((account) => ({
      account,
      balanceCents: computeAccountBalance(byAccount.get(account.id) ?? []),
      count: (byAccount.get(account.id) ?? []).length,
    }));
  }, [accounts.data, transactions.data]);

  if (accounts.isError || transactions.isError) {
    return <ScreenMessage icon={<AccountBalanceWalletIcon />} title="Could not read your accounts" text="The database did not answer. Tap the status line below to try again." />;
  }
  if (!accounts.data || !transactions.data) return <SkeletonRows rows={3} />;
  if (rows.length === 0) {
    return <ScreenMessage icon={<AccountBalanceWalletIcon />} title="No accounts yet" text="Add your first account in the desktop app. It shows up here with its balance." />;
  }

  const totalCents = rows.reduce((sum, row) => sum + row.balanceCents, 0);

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {/* What waits for a Plan item, of every account. Nothing at all when nothing waits. */}
      <InboxBlock />

      {/* The total only says something with more than one account. */}
      {rows.length > 1 && (
        <Box sx={{ px: 0.5 }}>
          <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", color: "text.secondary" }}>
            ALL ACCOUNTS
          </Typography>
          <Typography data-testid="accounts-total" sx={{ fontSize: "1.9rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: balanceColor(totalCents) }}>
            {formatMoney(totalCents)}
          </Typography>
        </Box>
      )}

      <Box sx={{ bgcolor: "background.paper", borderRadius: 2, overflow: "hidden", "& > * + *": { borderTop: "1px solid rgba(148, 163, 184, 0.14)" } }}>
        {rows.map(({ account, balanceCents, count }) => {
          const waits = waiting.byAccount.get(account.id) ?? 0;
          return (
          <ButtonBase
            key={account.id}
            data-testid="account-row"
            onClick={() => navigate(`/cash/${account.id}`)}
            sx={{ width: "100%", minHeight: 68, px: 2, py: 1.25, display: "flex", alignItems: "center", gap: 1.5, textAlign: "left" }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: "1.02rem", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {account.name}
              </Typography>
              <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
                {count === 1 ? "1 transaction" : `${count.toLocaleString()} transactions`}
              </Typography>
            </Box>
            {/* How many of this account's transactions wait for a Plan item. */}
            {waits > 0 && (
              <Box
                component="span"
                data-testid="account-waiting"
                aria-label={waitingCountLabel(waits)}
                sx={{ px: 0.9, borderRadius: 999, bgcolor: `${WARNING_AMBER}2e`, color: WARNING_AMBER, fontSize: "0.75rem", fontWeight: 900, lineHeight: 1.7, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}
              >
                {waits}
              </Box>
            )}
            <Typography sx={{ fontSize: "1.05rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: balanceColor(balanceCents), whiteSpace: "nowrap" }}>
              {formatMoney(balanceCents)}
            </Typography>
            <NavigateNextIcon sx={{ color: "text.secondary", flexShrink: 0 }} />
          </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
