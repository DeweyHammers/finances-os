"use client";

/**
 * BankBalanceNote — the balance check in an account's ledger
 * (plans/bank-import.md, the finish): an amber strip under the header when
 * the account's balance here is NOT the balance the bank reported with its
 * last import.
 *
 *   ⚠ Your bank's posted balance is $1,234.56. Here it is $1,247.06: $12.50 more.
 *     The bank's number is from the last import … (what the difference may be)
 *
 * QUIET BY DESIGN. It draws nothing — and loads nothing — for an account no
 * bank feeds, nothing while no import has noted a balance yet, and nothing
 * while the two are in step (the Bank page's tile says "Balance matches your
 * bank"; a ledger that is fine does not need a line saying so).
 *
 * Every word and the rule itself come from lib/bank-balance.ts, which the
 * Bank page's tiles use too, so the two places cannot disagree.
 */
import { Box, Typography } from "@mui/material";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import { useList } from "@refinedev/core";
import { balanceDifferenceNote, checkBalance, type BalanceRow } from "../../lib/bank-balance";
import { describeMoment, parseBankAccounts, type BankConnectionRow } from "../../lib/bank-connections";
import { UI } from "../../lib/ui";

interface BankBalanceNoteProps {
  /** The Account row (null while it loads). */
  account: { id: string; bankAccountId?: string | null } | null | undefined;
  /** Every transaction of the account — unfiltered, like the header's balances. */
  transactions: readonly BalanceRow[];
}

export const BankBalanceNote = ({ account, transactions }: BankBalanceNoteProps) => {
  // Only an account a bank feeds has a balance to be held against.
  if (!account?.bankAccountId) return null;
  return <FedAccountNote bankAccountId={account.bankAccountId} transactions={transactions} />;
};

/** Mounted only for a fed account, so the connections are read only then. */
const FedAccountNote = ({ bankAccountId, transactions }: { bankAccountId: string; transactions: readonly BalanceRow[] }) => {
  // Quiet: the Bank page and the phone's Settings read the same list.
  const { query } = useList({ resource: "BankSync", pagination: { mode: "off" }, successNotification: false, errorNotification: false });
  const banks = (query.data?.data as BankConnectionRow[] | undefined) ?? [];

  // The bank account that feeds this one, in whichever connection still lists it.
  const reading = banks
    .filter((bank) => !bank.removedAt)
    .flatMap((bank) => parseBankAccounts(bank.accounts))
    .find((bankAccount) => bankAccount.id === bankAccountId);
  const check = checkBalance(reading, transactions);
  const note = balanceDifferenceNote(check);
  if (!note) return null;
  const when = check.state === "differs" ? describeMoment(check.at) : null;

  return (
    // One of the app's amber notices: a flat tinted card with an amber
    // hairline (the bank inbox under it is the same family). The page's own
    // gap spaces it from its neighbours, so it carries no margin.
    <Box
      role="status"
      data-testid="bank-balance-note"
      sx={{
        display: "flex",
        alignItems: "flex-start",
        gap: 1.5,
        px: 2.5,
        py: 1.75,
        borderRadius: UI.radius.surface,
        border: `1px solid ${UI.warningBorder}`,
        bgcolor: UI.warningGround,
        flexShrink: 0,
      }}
    >
      <WarningAmberOutlinedIcon sx={{ color: UI.warning, fontSize: 20, mt: "1px", flexShrink: 0 }} />
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 600, fontSize: "0.875rem", color: UI.warning }}>
          {note.headline}
          {when && (
            <Box component="span" sx={{ fontWeight: 500, color: UI.textSecondary }}>
              {" "}
              · bank read {when}
            </Box>
          )}
        </Typography>
        <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary, mt: 0.25 }}>{note.detail}</Typography>
      </Box>
    </Box>
  );
};
