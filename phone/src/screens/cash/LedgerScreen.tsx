/**
 * LedgerScreen — one account's transactions, newest first (plans/phone-app.md
 * → "Screens" 3).
 *
 * On top the account's balance, large, on a card of its own. Then each row:
 * the payee on the left with the category and memo under it, the amount on
 * the right (money out plain, money in mint with a "+") with the date under
 * it. A tap opens the row in the edit form.
 *
 * Two kinds of rows are shown but not editable here, the same two the
 * desktop's ledger labels specially:
 *   - a transfer leg ("Transfer"): it has a twin in another account, and
 *     changing one side on the phone would leave the two disagreeing;
 *   - a balance adjustment ("Manual Balance Adjustment"): made by the
 *     desktop's account dialogs.
 * A tap on one explains that instead of opening the form.
 *
 * Rows that have to do with the BANK (plans/bank-import.md, step 5 part 2):
 *   - a row the import made or linked carries the desktop's BANK mark, one
 *     the bank has not posted yet PENDING (components/BankMarks.tsx);
 *   - a row that WAITS for a Plan item says "Needs a category" in the inbox's
 *     amber where its category would stand, shows the bank's name for the
 *     other party while it has no payee, and a tap opens the Assign screen
 *     instead of the edit form — the form would give it a category without
 *     teaching the rule, which is the whole point of answering it;
 *   - the waiting rows of this account are also the block above the list
 *     (InboxBlock), the place the desktop has them.
 *
 * A long ledger is drawn a page at a time (PAGE rows, "Show older" for the
 * next): a phone renders a thousand rows slowly, and what the user wants is
 * almost always on top.
 */
import { useMemo, useState } from "react";
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLongOutlined";
import SwapHorizIcon from "@mui/icons-material/SwapHorizOutlined";
import { useNavigate, useParams } from "react-router";
import { isWaitingRow, waitingLabel } from "../../../../renderer/lib/bank-inbox";
import type { LedgerRow } from "../../../../renderer/lib/bank-matching";
import { computeAccountBalance } from "../../../../renderer/lib/budget-utils";
import { formatMoney } from "../../../../renderer/lib/cents";
import { formatDate } from "../../../../renderer/lib/date-utils";
import { HAIRLINE_BORDER, UI, moneySx } from "../../../../renderer/lib/ui";
import { BankMarks } from "../../components/BankMarks";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useAccounts, useCategoryNames, usePayees, useTransactions } from "../../data/cash";
import { rowKind, type RowKind, type TransactionRow } from "../../data/transaction-form";
import { SCREEN_GAP, amountSx, nameSx, oneLineSx, phoneCardSx, subSx } from "../../ui";
import { useBackHandler } from "../../use-android-back";
import { useLastShown } from "../../../../renderer/lib/use-last-shown";
import { balanceColor } from "./AccountsScreen";
import { InboxBlock } from "./InboxBlock";

const PAGE = 60;

/** What a row shows, worked out once per row. */
interface LedgerLine {
  txn: TransactionRow;
  kind: RowKind;
  title: string;
  category: string;
  categoryDeleted: boolean;
  /** The row waits in the bank inbox: its second line says so, and a tap answers it. */
  waits: boolean;
  /** The title is the bank's name for the other party (the row has no payee yet): drawn dimmed. */
  titleFromBank: boolean;
}

export function LedgerScreen() {
  const { accountId = "" } = useParams();
  const navigate = useNavigate();
  const accounts = useAccounts();
  const transactions = useTransactions();
  const payees = usePayees();
  const categories = useCategoryNames();
  const [shown, setShown] = useState(PAGE);
  const [notEditable, setNotEditable] = useState<RowKind | null>(null);
  // Android's back button closes the explanation before it leaves the ledger.
  useBackHandler(notEditable !== null, () => setNotEditable(null));
  // Which of the two explanations the dialog shows. While it fades out the
  // state is already null, and the words must not jump to the other
  // explanation on the way (use-last-shown.ts).
  const explained = useLastShown(notEditable);

  const account = accounts.data?.find((a) => a.id === accountId) ?? null;

  const lines = useMemo<LedgerLine[]>(() => {
    const payeeNames = new Map((payees.data ?? []).map((p) => [p.id, p.name]));
    return (transactions.data ?? [])
      .filter((t) => t.accountId === accountId)
      .map((txn) => {
        const kind = rowKind(txn);
        const payeeName = (txn.payeeId && payeeNames.get(txn.payeeId)) || "";
        // A row from the bank without a payee yet shows the bank's name for
        // the other party, dimmed, instead of "No payee" (the desktop's rule).
        const bankName = kind === "normal" && !payeeName ? String(txn.bankMerchant ?? "").trim() : "";
        // The desktop ledger's three payee labels.
        const title =
          kind === "adjustment"
            ? "Manual Balance Adjustment"
            : kind === "transfer"
              ? "Transfer"
              : payeeName || bankName || "No payee";
        // …and its category rule: the live item, else the name saved when
        // the item was deleted, else money that is not in an envelope.
        const live = categories.nameOf(txn.categoryItemId);
        const snapshot = txn.categoryName || "";
        const categoryDeleted = !live && !txn.categoryItemId && !!snapshot;
        // A row in the bank inbox says what it waits for ("Needs a category",
        // or "Dropped by your bank") instead of "Ready to Assign".
        const row = txn as unknown as LedgerRow;
        const waits = kind === "normal" && !live && !snapshot && isWaitingRow(row);
        // A transfer or an adjustment gets no category line: its title and
        // memo ("Transfer to Savings") already say what it is, and "Ready to
        // Assign" under money that only moved between accounts reads wrong.
        const category = kind === "normal" ? live || snapshot || (waits ? waitingLabel(row) : "Ready to Assign") : "";
        return { txn, kind, title, category, categoryDeleted, waits, titleFromBank: !!bankName };
      });
  }, [transactions.data, payees.data, categories, accountId]);

  if (accounts.isError || transactions.isError) {
    return <ScreenMessage icon={<ReceiptLongIcon />} title="Could not read this account" text="The database did not answer. Go back and try again." />;
  }
  if (!accounts.data || !transactions.data || !payees.data || !categories.ready) return <SkeletonRows />;
  if (!account) {
    return <ScreenMessage icon={<ReceiptLongIcon />} title="Account not found" text="It may have been removed in the desktop app." />;
  }

  const balanceCents = computeAccountBalance(lines.map((line) => line.txn));

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: SCREEN_GAP }}>
      <Box sx={{ ...phoneCardSx, px: 2.25, py: 2 }}>
        <Typography sx={{ fontSize: "0.875rem", color: UI.textSecondary }}>Balance</Typography>
        <Typography data-testid="ledger-balance" sx={{ ...moneySx, fontSize: "2rem", letterSpacing: "-0.02em", lineHeight: 1.2, mt: 0.25, color: balanceColor(balanceCents) }}>
          {formatMoney(balanceCents)}
        </Typography>
      </Box>

      {/* This account's bank transactions that wait for a Plan item; nothing at all when none does. */}
      <InboxBlock accountId={accountId} />

      {lines.length === 0 ? (
        <ScreenMessage icon={<ReceiptLongIcon />} title="No transactions yet" text="Tap + to add the first one." />
      ) : (
        <Box sx={{ ...phoneCardSx, "& > * + *": { borderTop: HAIRLINE_BORDER } }}>
          {lines.slice(0, shown).map(({ txn, kind, title, category, categoryDeleted, waits, titleFromBank }) => {
            const out = txn.outflowCents > 0;
            const cents = out ? txn.outflowCents : txn.inflowCents;
            return (
              <ButtonBase
                key={txn.id}
                data-testid="ledger-row"
                // A waiting row is answered (Assign), not edited; the two kinds the phone does not edit explain why.
                onClick={() => (waits ? navigate(`/assign/${txn.id}`) : kind === "normal" ? navigate(`/transaction/${txn.id}`) : setNotEditable(kind))}
                sx={{ width: "100%", minHeight: 60, px: 2, py: 1.375, display: "flex", alignItems: "flex-start", gap: 1.5, textAlign: "left" }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  {/* The name, cut with an ellipsis when long; the bank's marks beside it are never cut. */}
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
                    {kind === "transfer" && <SwapHorizIcon sx={{ fontSize: 18, color: UI.textMuted, flexShrink: 0, mr: -0.5 }} />}
                    <Typography sx={{ ...nameSx, ...oneLineSx, color: title === "No payee" || titleFromBank ? UI.textSecondary : UI.text }}>{title}</Typography>
                    <BankMarks row={txn as unknown as LedgerRow} />
                  </Box>
                  {category && (
                    <Typography
                      data-testid={waits ? "ledger-waits" : undefined}
                      sx={{ ...subSx, ...oneLineSx, color: waits ? UI.warning : categoryDeleted ? UI.textMuted : UI.textSecondary, fontStyle: categoryDeleted ? "italic" : "normal" }}
                    >
                      {category}
                      {categoryDeleted ? " (deleted)" : ""}
                    </Typography>
                  )}
                  {txn.memo && <Typography sx={{ ...subSx, ...oneLineSx, mt: 0, color: UI.textMuted }}>{txn.memo}</Typography>}
                </Box>
                <Box sx={{ textAlign: "right", flexShrink: 0 }}>
                  {/* Money out is the ordinary case and plain; money in is the one that is marked. */}
                  <Typography sx={{ ...amountSx, lineHeight: 1.4, color: out ? UI.text : UI.positive }}>
                    {out ? "-" : "+"}
                    {formatMoney(cents)}
                  </Typography>
                  <Typography sx={subSx}>{formatDate(txn.date, "MMM d")}</Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
      )}

      {lines.length > shown && (
        <Button variant="outlined" onClick={() => setShown((n) => n + PAGE)} sx={{ minHeight: 48 }}>
          Show older ({(lines.length - shown).toLocaleString()} more)
        </Button>
      )}

      <Dialog open={notEditable !== null} onClose={() => setNotEditable(null)} fullWidth maxWidth="xs">
        <DialogTitle>{explained === "transfer" ? "A transfer" : "A balance adjustment"}</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: UI.textSecondary, fontSize: "0.9375rem" }}>
            {explained === "transfer"
              ? "This is one side of a transfer between two accounts. Change or delete it in the desktop app, where both sides can be kept in step."
              : "This row was made when the account's balance was set in the desktop app. It can be changed there."}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNotEditable(null)}>OK</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
