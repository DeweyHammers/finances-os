/**
 * InboxBlock — "Needs a category": the bank transactions that wait for the
 * user, as a block at the top of a Cash screen (plans/bank-import.md → step 5
 * part 2).
 *
 *   NEEDS A CATEGORY  2
 *   ────────────────────────────────────────────
 *   Corner Market Fuel  BANK              -$41.80
 *   Dec 19 · CORNER MARKET FUEL2409      Assign ›
 *   [     Same as Corner Market → Groceries     ]
 *   ────────────────────────────────────────────
 *   Bright Pharmacy  BANK  PENDING        -$12.49
 *   Dec 18 · BRIGHT PHARMACY #114        Assign ›
 *
 * WHERE IT IS SHOWN, AND WHY THERE. Twice, the same component:
 *
 *   - on the Cash tab's first screen, for EVERY open account — this is the
 *     inbox's home: the badge on the Cash tab points at it and a tap on a
 *     notification lands on it, whichever account the purchase was in;
 *   - at the top of an account's ledger, for THAT account — the place the
 *     desktop has it, so a row seen in the list below ("Needs a category") is
 *     answered right above it.
 *
 * It is a block and not a screen of its own because on most days it holds one
 * or two rows: the user opens Cash, answers, and the block is gone. With
 * nothing waiting it renders NOTHING (and the bank rules are never read —
 * data/use-inbox.ts). A long list (the first week, while rules only suggest)
 * shows its first few rows and a "Show all" line, so the accounts or the
 * ledger below stay one thumb away.
 *
 * WHAT A ROW OFFERS — the desktop block's three things:
 *   - a tap on the row: the Assign screen (Plan item, payee, the "From now
 *     on" switch). The whole row is the button — two lines high, a thumb
 *     wide — and says so with "Assign ›" at its right end, instead of the
 *     desktop's small button, which on a phone would cost every row a third
 *     line;
 *   - the one-tap answer when a rule of another name is close ("Same as
 *     Corner Market → Groceries"), as a button of its own under the row, the
 *     full width, so the Plan item it names is never cut off: it assigns the
 *     row AND stores a rule under its own name;
 *   - for a row the bank DROPPED after the user had edited it: "Delete"
 *     (behind a confirm) or "Keep".
 *
 * What an answer writes is decided by the shared renderer/lib/bank-inbox.ts
 * and sent as one batch by data/inbox.ts; this file reads, draws and reports.
 */
import { useState } from "react";
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import { useNavigate } from "react-router";
import { DROPPED_DELETE_NOTE, DROPPED_NOTE, waitingCountLabel, type InboxEntry } from "../../../../renderer/lib/bank-inbox";
import { formatMoney } from "../../../../renderer/lib/cents";
import { WARNING_AMBER } from "../../../../renderer/lib/constants";
import { formatDate } from "../../../../renderer/lib/date-utils";
import { BankMarks } from "../../components/BankMarks";
import { useToast } from "../../components/Toast";
import { failureText } from "../../data/failure-text";
import { acceptInboxSuggestion, settleDroppedRow } from "../../data/inbox";
import { useWriter } from "../../data/queries";
import { useInbox } from "../../data/use-inbox";
import { useBackHandler } from "../../use-android-back";
import { useLastShown } from "../../use-last-shown";

const AMBER = WARNING_AMBER;
const OUTFLOW = "#f43f5e";
const INFLOW = "#3DBC83";
/** How many rows show before "Show all". */
const FIRST_ROWS = 4;

/** A row's buttons: a full touch target. */
const rowButtonSx = { minHeight: 44, borderRadius: 2, fontWeight: 700, textTransform: "none", fontSize: "0.85rem", whiteSpace: "nowrap" } as const;

interface InboxBlockProps {
  /** One account's waiting rows (its ledger); left out = every open account's (the Cash tab). */
  accountId?: string;
}

export function InboxBlock({ accountId }: InboxBlockProps) {
  const inbox = useInbox(accountId);
  const writer = useWriter();
  const toast = useToast();
  const navigate = useNavigate();
  const [showAll, setShowAll] = useState(false);
  /** The row whose answer is on its way (its buttons are off meanwhile). */
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<InboxEntry | null>(null);
  // Android's back button closes the confirm before it leaves the screen.
  useBackHandler(deleting !== null, () => setDeleting(null));
  // The confirm names the row; while it fades out it keeps naming it (use-last-shown.ts).
  const deletingShown = useLastShown(deleting);

  // Nothing waits (or what waits cannot be described yet): no block at all.
  if (!inbox.ready || inbox.entries.length === 0) return null;

  const entries = inbox.entries;
  const shown = showAll ? entries : entries.slice(0, FIRST_ROWS);
  // Outside a ledger a row says which account it is in — when there is more than one to choose from.
  const nameAccounts = !accountId && inbox.severalAccounts;

  /** The one-tap answer beside Assign. */
  const acceptSuggestion = async (entry: InboxEntry) => {
    if (busyId) return;
    setBusyId(entry.row.id);
    try {
      const plan = await acceptInboxSuggestion(writer, entry, inbox.context);
      toast.show(plan.message);
    } catch (e) {
      toast.show(`Could not assign ${entry.name}. ${failureText(e)}`, "failed");
    } finally {
      setBusyId(null);
    }
  };

  /** A row the bank dropped: keep it as it is, or delete it. */
  const settleDropped = async (entry: InboxEntry, keep: boolean) => {
    if (busyId) return;
    setBusyId(entry.row.id);
    try {
      toast.show(await settleDroppedRow(writer, entry, keep));
    } catch (e) {
      toast.show(`Could not ${keep ? "keep" : "delete"} ${entry.name}. ${failureText(e)}`, "failed");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Box
      data-testid="inbox-block"
      sx={{ bgcolor: "rgba(251, 191, 36, 0.04)", border: `1px solid ${AMBER}47`, borderRadius: 2, overflow: "hidden" }}
    >
      {/* Header: what this is, and how many. */}
      <Box sx={{ px: 2, pt: 1.25, pb: 1, bgcolor: "rgba(251, 191, 36, 0.05)", borderBottom: `1px solid ${AMBER}29` }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Typography sx={{ fontSize: "0.72rem", fontWeight: 900, letterSpacing: "0.08em", color: AMBER }}>NEEDS A CATEGORY</Typography>
          <Box
            component="span"
            data-testid="inbox-count"
            aria-label={waitingCountLabel(entries.length)}
            sx={{ px: 0.9, borderRadius: 999, bgcolor: `${AMBER}2e`, color: AMBER, fontSize: "0.72rem", fontWeight: 900, lineHeight: 1.6, fontVariantNumeric: "tabular-nums" }}
          >
            {entries.length}
          </Box>
        </Box>
        <Typography sx={{ fontSize: "0.78rem", color: "text.secondary", mt: 0.25 }}>
          From your bank. Assign one and the app does it by itself from then on.
        </Typography>
      </Box>

      {shown.map((entry, index) => {
        const busy = busyId === entry.row.id;
        const dropped = entry.kind === "dropped";
        const moneyIn = entry.direction === "IN";
        const open = () => navigate(`/assign/${entry.row.id}`);
        return (
          <Box key={entry.row.id} data-testid="inbox-row" sx={{ borderTop: index === 0 ? "none" : "1px solid rgba(148, 163, 184, 0.14)", opacity: busy ? 0.55 : 1 }}>
            {/* Who, how much, when, and the bank's own line. The whole row is the button that opens the Assign screen. */}
            <ButtonBase
              onClick={open}
              disabled={!!busyId}
              // The amount is part of the name: two purchases at one shop are two buttons.
              aria-label={dropped ? `Decide about ${entry.name} ${formatMoney(entry.amountCents)}` : `Assign ${entry.name} ${formatMoney(entry.amountCents)}`}
              sx={{ width: "100%", minHeight: 60, display: "block", textAlign: "left", px: 2, pt: 1.25, pb: dropped || entry.suggestion ? 0.75 : 1.25 }}
            >
              <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                <Box sx={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 0.75 }}>
                  <Typography sx={{ fontSize: "0.98rem", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{entry.name}</Typography>
                  <BankMarks row={entry.row} />
                </Box>
                <Typography sx={{ fontSize: "0.98rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: moneyIn ? INFLOW : OUTFLOW, flexShrink: 0 }}>
                  {moneyIn ? "+" : "-"}
                  {formatMoney(entry.amountCents)}
                </Typography>
              </Box>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.25 }}>
                <Typography sx={{ flex: 1, minWidth: 0, fontSize: "0.8rem", color: "text.secondary", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {formatDate(entry.row.date, "MMM d")}
                  {nameAccounts ? ` · ${inbox.accountName(entry.row.accountId)}` : ""}
                  {entry.bankLine ? ` · ${entry.bankLine}` : ""}
                </Typography>
                {/* What a tap does, in the app's action colour. A dropped row has its own two buttons below. */}
                {!dropped && (
                  <Typography component="span" sx={{ display: "inline-flex", alignItems: "center", flexShrink: 0, fontSize: "0.85rem", fontWeight: 800, color: "primary.light" }}>
                    Assign
                    <NavigateNextIcon sx={{ fontSize: 18, mr: -0.5 }} />
                  </Typography>
                )}
              </Box>
              {dropped && <Typography sx={{ fontSize: "0.8rem", color: AMBER, lineHeight: 1.4, mt: 0.5 }}>{DROPPED_NOTE}</Typography>}
              {!dropped && entry.ruleState === "ask" && (
                <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", mt: 0.25 }}>{entry.rule?.merchantName ?? entry.name} always asks.</Typography>
              )}
            </ButtonBase>

            {/* The one-tap answer, the full width, so the Plan item it names is never cut off. */}
            {!dropped && entry.suggestion && (
              <Box sx={{ px: 2, pb: 1.25 }}>
                <Button
                  variant="outlined"
                  fullWidth
                  disabled={!!busyId}
                  onClick={() => void acceptSuggestion(entry)}
                  data-testid="inbox-suggestion"
                  sx={{ ...rowButtonSx, whiteSpace: "normal", lineHeight: 1.3 }}
                >
                  {entry.suggestion.label}
                </Button>
              </Box>
            )}

            {/* A dropped row's two answers; the one that changes nothing else (Keep) is the last, at the right edge. */}
            {dropped && (
              <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, px: 2, pb: 1.25 }}>
                <Button color="error" disabled={!!busyId} onClick={() => setDeleting(entry)} sx={{ ...rowButtonSx, px: 2 }}>
                  Delete
                </Button>
                <Button variant="outlined" disabled={!!busyId} onClick={() => void settleDropped(entry, true)} sx={{ ...rowButtonSx, minWidth: 88 }}>
                  Keep
                </Button>
              </Box>
            )}
          </Box>
        );
      })}

      {entries.length > FIRST_ROWS && (
        <ButtonBase
          onClick={() => setShowAll((all) => !all)}
          sx={{ width: "100%", minHeight: 44, borderTop: `1px solid ${AMBER}29`, fontSize: "0.85rem", fontWeight: 700, color: AMBER }}
        >
          {showAll ? "Show fewer" : `Show all ${entries.length}`}
        </ButtonBase>
      )}

      <Dialog open={deleting !== null} onClose={() => setDeleting(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800, overflowWrap: "anywhere" }}>Delete {deletingShown?.name ?? "this transaction"}?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: "text.secondary", fontSize: "0.95rem" }}>{DROPPED_DELETE_NOTE}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleting(null)} sx={{ minHeight: 44 }}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disableElevation
            onClick={() => {
              const entry = deleting;
              setDeleting(null);
              if (entry) void settleDropped(entry, false);
            }}
            sx={{ minHeight: 44 }}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
