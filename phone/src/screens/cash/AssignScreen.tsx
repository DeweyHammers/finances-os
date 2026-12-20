/**
 * AssignScreen — give ONE waiting bank transaction its Plan item, and by
 * default teach the app to do the same from now on (plans/bank-import.md →
 * "How a rule is learned"; step 5 part 2). The phone's form of the desktop's
 * Assign dialog (renderer/components/accounts/BankAssignDialog.tsx).
 *
 *   /assign/<transaction id>      opened from a row of the inbox block, or
 *                                 from a waiting row in a ledger
 *
 *   Corner Market Fuel                       -$41.80
 *   Dec 19, 2026 · Checking · BANK
 *   CORNER MARKET FUEL2409
 *   [ Same as Corner Market → Groceries ]      ← one tap, when a rule is close
 *   Plan item   [ Pick where it goes      › ]  ← the transaction form's picker
 *   Payee       [ Corner Market Fuel        ]
 *   ┌ FROM NOW ON                       (on) ┐
 *   │ Corner Market Fuel → Gas               │
 *   │ Every payment to … goes to Gas by      │
 *   │ itself. You are not asked again.       │
 *   └────────────────────────────────────────┘
 *   [                 Assign                 ]  ← pinned above the keyboard
 *
 * THE SWITCH is on by default: assigning creates the rule. Off is "just this
 * once"; with it off a checkbox offers the third kind of rule, "always ask".
 * Money coming IN can also be "Income (a paycheck)", the picker's first row.
 * A row the bank DROPPED has nothing to assign: it gets the explanation and
 * Delete / Keep instead of the form.
 *
 * Presentation and the form's own state only:
 *   - the row, what it offers and every sentence about a choice come from the
 *     shared renderer/lib/bank-inbox.ts (the desktop dialog reads the same);
 *   - saving is data/inbox.ts, which sends the shared plan as ONE batch.
 *
 * Like the transaction form it is a full screen with no tabs under it and is
 * NOT behind the connection gate: a dropped connection must not throw away a
 * choice half made. A failed save keeps the screen open and says why — the
 * batch is all or nothing, so nothing was half-saved.
 */
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import TaskAltIcon from "@mui/icons-material/TaskAlt";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import { useLocation, useNavigate, useParams } from "react-router";
import {
  DROPPED_DELETE_NOTE,
  DROPPED_NOTE,
  NO_RULE_NOTE,
  assignSentence,
  defaultPayee,
  fromNowOnDescription,
  fromNowOnLabel,
  type InboxEntry,
} from "../../../../renderer/lib/bank-inbox";
import { formatMoney } from "../../../../renderer/lib/cents";
import { WARNING_AMBER } from "../../../../renderer/lib/constants";
import { formatDate } from "../../../../renderer/lib/date-utils";
import { BankMarks } from "../../components/BankMarks";
import { ConnectionGate, ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useToast } from "../../components/Toast";
import { failureText } from "../../data/failure-text";
import {
  INCOME_PICK,
  acceptInboxSuggestion,
  assignProblem,
  assignWaitingRow,
  pickedLabel,
  rememberOf,
  settleDroppedRow,
  startAssignForm,
  targetOf,
  type AssignForm,
} from "../../data/inbox";
import { useWriter } from "../../data/queries";
import { findPayeeByName } from "../../data/transaction-form";
import { useInbox } from "../../data/use-inbox";
import { useBackHandler } from "../../use-android-back";
import { CategoryPicker } from "./CategoryPicker";
import { useKeepFieldVisible } from "./use-keep-field-visible";

const AMBER = WARNING_AMBER;
const OUTFLOW = "#f43f5e";
const INFLOW = "#3DBC83";

export function AssignScreen() {
  const { transactionId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const writer = useWriter();
  const toast = useToast();
  // Every open account's waiting rows: the screen is reached by a row's id, whichever account it is in.
  const inbox = useInbox();

  const [form, setForm] = useState<AssignForm | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Assign was tapped once: from then on the missing choice is named. */
  const [tried, setTried] = useState(false);

  // The payee field stays above the pinned Assign bar when the keyboard opens (see use-keep-field-visible.ts).
  const [formEl, setFormEl] = useState<HTMLElement | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useKeepFieldVisible(formEl, barRef);

  // Android's back button closes an open layer before it leaves the screen.
  useBackHandler(picking, () => setPicking(false));
  useBackHandler(confirmingDelete, () => setConfirmingDelete(false));

  const live = inbox.entries.find((candidate) => candidate.row.id === transactionId) ?? null;
  // The answer's own batch takes the row out of the inbox a moment before this
  // screen is left: until then it keeps drawing the row it was opened for.
  const lastSeen = useRef<InboxEntry | null>(null);
  if (live) lastSeen.current = live;
  const entry = live ?? (busy ? lastSeen.current : null);

  // Fill the form ONCE per row. Later refetches (the 30 s check, another
  // device's write) must not overwrite what is being chosen.
  const entryId = entry?.row.id ?? null;
  useEffect(() => {
    if (form || !entry) return;
    setForm(startAssignForm(entry, inbox.context.payees));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId, form]);

  /** Back to where the screen was opened from (the Cash tab, or a ledger). */
  const leave = () => (location.key === "default" ? navigate("/cash", { replace: true }) : navigate(-1));

  if (inbox.failed) {
    return <ScreenMessage icon={<ReceiptLongIcon />} title="Could not open this transaction" text="The database did not answer. Go back and try again." />;
  }
  if (!inbox.ready) {
    // Not connected (yet): the shared gate explains why; connected: rows on their way.
    return (
      <ConnectionGate onOpenSettings={() => navigate("/settings")}>
        <SkeletonRows rows={5} />
      </ConnectionGate>
    );
  }
  if (!entry) {
    // It has its answer already (given on the desktop, or by a rule made since), or the row is gone.
    return <ScreenMessage icon={<TaskAltIcon />} title="Nothing to assign here" text="This transaction is not waiting for a category any more. It may have been answered in the desktop app." />;
  }
  if (!form) return <SkeletonRows rows={5} />;

  const set = (patch: Partial<AssignForm>) => setForm((prev) => (prev ? { ...prev, ...patch } : prev));
  const { name } = entry;
  const moneyIn = entry.direction === "IN";
  const dropped = entry.kind === "dropped";
  /** A row the import found no stable name for can be assigned but cannot teach a rule. */
  const canLearn = !!entry.merchantKey;
  const { itemName, payees } = inbox.context;
  const target = targetOf(form.picked, itemName);
  const chosen = pickedLabel(form.picked, itemName);
  const remember = rememberOf(entry, form);
  const problem = assignProblem(entry, form);

  // The payee line under the field: what Assign will do with what is (not) typed.
  const typedPayee = form.payeeText.replace(/\s+/g, " ").trim();
  const start = defaultPayee(entry.row, payees);
  const payeeHint = typedPayee
    ? findPayeeByName(payees, typedPayee)
      ? null
      : `New payee: “${typedPayee}” is added when you assign.`
    : start.newName
      ? `Leave it empty and “${start.newName}” is added as a new payee.`
      : null;

  /** Run one answer: its writes, then the toast and back; a failure stays here with the reason. */
  const run = async (answer: () => Promise<string>, failedAs: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      toast.show(await answer());
      leave();
    } catch (e) {
      setError(`${failedAs} ${failureText(e)}`);
      setBusy(false);
    }
  };

  const save = () => {
    setTried(true);
    if (problem) return;
    void run(async () => (await assignWaitingRow(writer, entry, form, inbox.context)).message, "Not assigned.");
  };
  const acceptSuggestion = () => void run(async () => (await acceptInboxSuggestion(writer, entry, inbox.context)).message, "Not assigned.");
  const settle = (keep: boolean) => void run(() => settleDroppedRow(writer, entry, keep), keep ? "Not kept." : "Not deleted.");

  return (
    <Box component="form" ref={setFormEl} noValidate onSubmit={(e) => (e.preventDefault(), save())} sx={{ display: "flex", flexDirection: "column", gap: 2, minHeight: "100%" }}>
      {/* What is being assigned: who, how much, when, where, and the bank's own line. */}
      <Box data-testid="assign-summary" sx={{ bgcolor: "background.paper", borderRadius: 2, px: 2, py: 1.5 }}>
        <Box sx={{ display: "flex", alignItems: "baseline", gap: 1.5 }}>
          <Typography component="h2" sx={{ flex: 1, minWidth: 0, fontSize: "1.2rem", fontWeight: 800, overflowWrap: "anywhere" }}>
            {name}
          </Typography>
          <Typography sx={{ fontSize: "1.2rem", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: moneyIn ? INFLOW : OUTFLOW, flexShrink: 0 }}>
            {moneyIn ? "+" : "-"}
            {formatMoney(entry.amountCents)}
          </Typography>
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 1, rowGap: 0.5, mt: 0.5 }}>
          <Typography sx={{ fontSize: "0.85rem", color: "text.secondary" }}>
            {formatDate(entry.row.date)} · {inbox.accountName(entry.row.accountId)}
          </Typography>
          <BankMarks row={entry.row} />
        </Box>
        {entry.bankLine && <Typography sx={{ fontSize: "0.78rem", color: "text.disabled", overflowWrap: "anywhere", mt: 0.5 }}>{entry.bankLine}</Typography>}
      </Box>

      {dropped ? (
        <>
          {/* Nothing to assign: the bank took the purchase away after the user had edited the row. */}
          <Typography sx={{ fontSize: "0.92rem", color: AMBER, lineHeight: 1.5, px: 0.5 }}>{DROPPED_NOTE}</Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 1.5 }}>
            <Button color="error" variant="outlined" disabled={busy} onClick={() => setConfirmingDelete(true)} sx={{ minHeight: 52, borderRadius: 2, fontWeight: 800, textTransform: "none", fontSize: "1rem" }}>
              Delete
            </Button>
            <Button variant="contained" disableElevation disabled={busy} onClick={() => settle(true)} sx={{ minHeight: 52, borderRadius: 2, fontWeight: 800, textTransform: "none", fontSize: "1rem" }}>
              Keep
            </Button>
          </Box>
        </>
      ) : (
        <>
          {/* The one-tap answer, when a rule is close (or exactly this name's). */}
          {entry.suggestion && (
            <Box>
              <Button
                variant="outlined"
                fullWidth
                disabled={busy}
                onClick={acceptSuggestion}
                data-testid="assign-suggestion"
                sx={{ minHeight: 52, borderRadius: 2, fontWeight: 700, textTransform: "none", fontSize: "0.95rem", lineHeight: 1.3 }}
              >
                {entry.suggestion.label}
              </Button>
              <Typography sx={{ mt: 0.75, px: 0.5, fontSize: "0.8rem", color: "text.secondary" }}>
                {entry.suggestion.match === "close" ? `One tap, and ${name} is remembered with the same answer. Or choose below.` : "One tap uses the rule you already have. Or choose below."}
              </Typography>
            </Box>
          )}

          {/* The Plan item: the transaction form's own field and picker. */}
          <ButtonBase
            onClick={() => setPicking(true)}
            aria-label="Plan item"
            data-testid="plan-item-field"
            sx={{
              width: "100%",
              minHeight: 56,
              px: 1.75,
              display: "flex",
              alignItems: "center",
              gap: 1,
              textAlign: "left",
              borderRadius: 1,
              border: "1px solid",
              borderColor: tried && problem ? OUTFLOW : "rgba(255, 255, 255, 0.23)",
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>Plan item</Typography>
              <Typography sx={{ fontSize: "1rem", fontWeight: chosen ? 600 : 500, color: chosen ? (form.picked === INCOME_PICK ? INFLOW : "text.primary") : AMBER, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {chosen ?? "Pick where it goes"}
              </Typography>
            </Box>
            <NavigateNextIcon sx={{ color: "text.secondary" }} />
          </ButtonBase>

          <Box>
            <TextField
              label="Payee"
              value={form.payeeText}
              onChange={(e) => set({ payeeText: e.target.value })}
              fullWidth
              placeholder={moneyIn ? "Who it came from (optional)" : "Who was paid (optional)"}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { "aria-label": "Payee", autoComplete: "off", autoCapitalize: "words" } }}
            />
            {payeeHint && <Typography sx={{ mt: 0.75, fontSize: "0.8rem", color: "text.secondary" }}>{payeeHint}</Typography>}
          </Box>

          {canLearn ? (
            // One inset card, like the desktop's "FROM NOW ON" form section: heading and rule
            // on the left, the switch at the right end, and under a hairline what the choice does.
            <Box data-testid="from-now-on" sx={{ border: "1px solid rgba(148, 163, 184, 0.2)", borderRadius: 2, bgcolor: "rgba(15, 23, 42, 0.35)", overflow: "hidden" }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 1.75, pt: 1.25, pb: 1 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: "0.7rem", fontWeight: 800, letterSpacing: "0.08em", color: "text.secondary" }}>FROM NOW ON</Typography>
                  <Typography sx={{ fontSize: "0.92rem", fontWeight: 600, overflowWrap: "anywhere" }}>{fromNowOnDescription(name, target)}</Typography>
                </Box>
                <Switch
                  checked={form.fromNowOn}
                  onChange={(e) => set({ fromNowOn: e.target.checked })}
                  // MUI draws a plain checkbox input; the role says what it is to a screen reader.
                  slotProps={{ input: { "aria-label": fromNowOnLabel(name, target), role: "switch" } }}
                />
              </Box>
              {/* The third kind of rule, only when the switch is off. */}
              {!form.fromNowOn && (
                <FormControlLabel
                  sx={{ mx: 0, px: 0.75, pb: 1, alignItems: "flex-start", display: "flex" }}
                  control={<Checkbox checked={form.alwaysAsk} onChange={(e) => set({ alwaysAsk: e.target.checked })} sx={{ py: 0.5 }} />}
                  label={
                    <Box sx={{ pt: 0.6 }}>
                      <Typography sx={{ fontSize: "0.9rem", fontWeight: 600 }}>Always ask about {name}</Typography>
                      <Typography sx={{ fontSize: "0.78rem", color: "text.secondary", lineHeight: 1.4 }}>For a shop where one name covers many envelopes.</Typography>
                    </Box>
                  }
                />
              )}
              <Typography data-testid="assign-sentence" sx={{ px: 1.75, py: 1.1, fontSize: "0.82rem", color: "text.secondary", lineHeight: 1.45, borderTop: "1px solid rgba(148, 163, 184, 0.14)", bgcolor: "rgba(15, 23, 42, 0.35)" }}>
                {assignSentence({ name, moneyIn, remember, target, income: form.picked === INCOME_PICK })}
              </Typography>
            </Box>
          ) : (
            <Typography sx={{ fontSize: "0.88rem", color: "text.secondary", lineHeight: 1.5, px: 0.5 }}>{NO_RULE_NOTE}</Typography>
          )}
        </>
      )}

      {error && (
        <Alert severity="error" sx={{ borderRadius: 2 }} data-testid="assign-error">
          {error}
        </Alert>
      )}

      {/* Pinned to the bottom edge, above the keyboard when it is open — the transaction form's Save
          bar, with the same negative `bottom` (a sticky element stops at the scrolling area's
          padding, not at its edge; see TransactionScreen). A dropped row has its two buttons above. */}
      {!dropped && (
        <Box
          ref={barRef}
          sx={{
            position: "sticky",
            bottom: (theme) => `calc(-1 * ${theme.spacing(2)})`,
            mt: "auto",
            mx: -2,
            mb: -2,
            px: 2,
            pt: 1.5,
            pb: "calc(12px + env(safe-area-inset-bottom))",
            bgcolor: "background.default",
            borderTop: "1px solid rgba(148, 163, 184, 0.14)",
            zIndex: 1,
          }}
        >
          {tried && problem && (
            <Typography data-testid="assign-problem" sx={{ fontSize: "0.82rem", color: AMBER, mb: 1, textAlign: "center" }}>
              {problem}
            </Typography>
          )}
          <Button type="submit" variant="contained" disableElevation fullWidth disabled={busy} sx={{ minHeight: 52, borderRadius: 2, fontWeight: 800, fontSize: "1rem", textTransform: "none" }}>
            {busy ? <CircularProgress size={22} sx={{ color: "inherit" }} /> : "Assign"}
          </Button>
        </Box>
      )}

      <CategoryPicker
        open={picking}
        title="Plan item"
        selectedId={form.picked && form.picked !== INCOME_PICK ? form.picked : null}
        onPick={(itemId) => {
          set({ picked: itemId });
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
        // Only money coming in can be a paycheck.
        income={
          moneyIn
            ? {
                selected: form.picked === INCOME_PICK,
                onPick: () => {
                  set({ picked: INCOME_PICK });
                  setPicking(false);
                },
              }
            : undefined
        }
      />

      <Dialog open={confirmingDelete} onClose={() => !busy && setConfirmingDelete(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800, overflowWrap: "anywhere" }}>Delete {name}?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: "text.secondary", fontSize: "0.95rem" }}>{DROPPED_DELETE_NOTE}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmingDelete(false)} disabled={busy} sx={{ minHeight: 44 }}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disableElevation
            disabled={busy}
            onClick={() => {
              setConfirmingDelete(false);
              settle(false);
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
