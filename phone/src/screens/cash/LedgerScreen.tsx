/**
 * LedgerScreen — one account's transactions, newest first (plans/phone-app.md
 * → "Screens" 3).
 *
 * Each row: the payee on the left with the category and memo under it, the
 * amount on the right (outflow red, inflow green) with the date under it.
 * A tap opens the row in the edit form.
 *
 * Two kinds of rows are shown but not editable here, the same two the
 * desktop's ledger labels specially:
 *   - a transfer leg ("Transfer"): it has a twin in another account, and
 *     changing one side on the phone would leave the two disagreeing;
 *   - a balance adjustment ("Manual Balance Adjustment"): made by the
 *     desktop's account dialogs.
 * A tap on one explains that instead of opening the form.
 *
 * A long ledger is drawn a page at a time (PAGE rows, "Show older" for the
 * next): a phone renders a thousand rows slowly, and what the user wants is
 * almost always on top.
 */
import { useMemo, useState } from "react";
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import { useNavigate, useParams } from "react-router";
import { computeAccountBalance } from "../../../../renderer/lib/budget-utils";
import { formatMoney } from "../../../../renderer/lib/cents";
import { formatDate } from "../../../../renderer/lib/date-utils";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useAccounts, useCategoryNames, usePayees, useTransactions } from "../../data/cash";
import { rowKind, type RowKind, type TransactionRow } from "../../data/transaction-form";
import { useBackHandler } from "../../use-android-back";
import { balanceColor } from "./AccountsScreen";

const PAGE = 60;
const OUTFLOW = "#f43f5e";
const INFLOW = "#3DBC83";

/** What a row shows, worked out once per row. */
interface LedgerLine {
  txn: TransactionRow;
  kind: RowKind;
  title: string;
  category: string;
  categoryDeleted: boolean;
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

  const account = accounts.data?.find((a) => a.id === accountId) ?? null;

  const lines = useMemo<LedgerLine[]>(() => {
    const payeeNames = new Map((payees.data ?? []).map((p) => [p.id, p.name]));
    return (transactions.data ?? [])
      .filter((t) => t.accountId === accountId)
      .map((txn) => {
        const kind = rowKind(txn);
        // The desktop ledger's three payee labels.
        const title =
          kind === "adjustment"
            ? "Manual Balance Adjustment"
            : kind === "transfer"
              ? "Transfer"
              : (txn.payeeId && payeeNames.get(txn.payeeId)) || "No payee";
        // …and its category rule: the live item, else the name saved when
        // the item was deleted, else money that is not in an envelope.
        const live = categories.nameOf(txn.categoryItemId);
        const snapshot = txn.categoryName || "";
        const categoryDeleted = !live && !txn.categoryItemId && !!snapshot;
        // A transfer or an adjustment gets no category line: its title and
        // memo ("Transfer to Savings") already say what it is, and "Ready to
        // Assign" under money that only moved between accounts reads wrong.
        const category = kind === "normal" ? live || snapshot || "Ready to Assign" : "";
        return { txn, kind, title, category, categoryDeleted };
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
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <Box sx={{ px: 0.5 }}>
        <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", color: "text.secondary" }}>
          BALANCE
        </Typography>
        <Typography data-testid="ledger-balance" sx={{ fontSize: "1.9rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: balanceColor(balanceCents) }}>
          {formatMoney(balanceCents)}
        </Typography>
      </Box>

      {lines.length === 0 ? (
        <ScreenMessage icon={<ReceiptLongIcon />} title="No transactions yet" text="Tap + to add the first one." />
      ) : (
        <Box sx={{ bgcolor: "background.paper", borderRadius: 2, overflow: "hidden", "& > * + *": { borderTop: "1px solid rgba(148, 163, 184, 0.14)" } }}>
          {lines.slice(0, shown).map(({ txn, kind, title, category, categoryDeleted }) => {
            const out = txn.outflowCents > 0;
            const cents = out ? txn.outflowCents : txn.inflowCents;
            return (
              <ButtonBase
                key={txn.id}
                data-testid="ledger-row"
                onClick={() => (kind === "normal" ? navigate(`/transaction/${txn.id}`) : setNotEditable(kind))}
                sx={{ width: "100%", minHeight: 64, px: 2, py: 1.1, display: "flex", alignItems: "flex-start", gap: 1.5, textAlign: "left" }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: "0.98rem", fontWeight: 700, display: "flex", alignItems: "center", gap: 0.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: title === "No payee" ? "text.secondary" : "text.primary" }}>
                    {kind === "transfer" && <SwapHorizIcon sx={{ fontSize: 18, color: "text.secondary" }} />}
                    {title}
                  </Typography>
                  {category && (
                    <Typography sx={{ fontSize: "0.82rem", color: categoryDeleted ? "text.disabled" : "text.secondary", fontStyle: categoryDeleted ? "italic" : "normal", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {category}
                      {categoryDeleted ? " (deleted)" : ""}
                    </Typography>
                  )}
                  {txn.memo && (
                    <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", opacity: 0.8, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {txn.memo}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ textAlign: "right", flexShrink: 0 }}>
                  <Typography sx={{ fontSize: "0.98rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: out ? OUTFLOW : INFLOW }}>
                    {out ? "-" : "+"}
                    {formatMoney(cents)}
                  </Typography>
                  <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>{formatDate(txn.date, "MMM d")}</Typography>
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
      )}

      {lines.length > shown && (
        <Button variant="outlined" onClick={() => setShown((n) => n + PAGE)} sx={{ minHeight: 48, borderRadius: 2 }}>
          Show older ({(lines.length - shown).toLocaleString()} more)
        </Button>
      )}

      <Dialog open={notEditable !== null} onClose={() => setNotEditable(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>{notEditable === "transfer" ? "A transfer" : "A balance adjustment"}</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: "text.secondary", fontSize: "0.95rem" }}>
            {notEditable === "transfer"
              ? "This is one side of a transfer between two accounts. Change or delete it in the desktop app, where both sides can be kept in step."
              : "This row was made when the account's balance was set in the desktop app. It can be changed there."}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNotEditable(null)} sx={{ minHeight: 44 }}>
            OK
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
