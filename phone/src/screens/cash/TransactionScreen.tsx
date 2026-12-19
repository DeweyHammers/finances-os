/**
 * TransactionScreen — the full-screen Add / Edit Transaction form, the one
 * place the phone app writes (plans/phone-app.md → "Screens" 3).
 *
 *   /transaction/new[?account=<id>]   add (the "+" button)
 *   /transaction/<id>                 edit, with Delete behind a confirm
 *
 * Top to bottom: Outflow / Inflow, the amount, payee, category (outflows
 * only), memo, date, account, then Save pinned to the bottom edge so it sits
 * right above the keyboard.
 *
 * What is written is decided in data/transaction-form.ts, which goes through
 * the desktop's own `stateToValues` — this file is only the fields.
 * Differences from the desktop's dialog, on purpose:
 *   - the payee is created (when its name is new) on SAVE, not when the field
 *     loses focus, so an abandoned form leaves no stray payee;
 *   - a failed save keeps the form open with the reason (the desktop's dialog
 *     closes either way) — on a phone the connection is the usual reason;
 *   - no transfers (see LedgerScreen).
 *
 * This screen is NOT wrapped in the ConnectionGate the other screens share:
 * the gate swaps the screen for an "Offline" message the moment a check
 * fails, which would throw away a half-typed purchase. Once the form is up
 * it stays up; a save without a connection says so and can be tried again.
 * The gate is only used for the wait before the form's data has arrived.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  InputAdornment,
  MenuItem,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { ConnectionGate, ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useAccounts, useCategoryNames, usePayees, useTransactions } from "../../data/cash";
import { UNREACHABLE_TEXT, explainFailure, isConnectionFailure } from "../../data/connection";
import { useWriter } from "../../data/queries";
import {
  defaultAccountId,
  emptyForm,
  findPayeeByName,
  formFromRow,
  formProblem,
  openAccounts,
  rowKind,
  sanitizeAmount,
  saveTransaction,
  suggestPayees,
  type PhoneTransactionForm,
} from "../../data/transaction-form";
import { useBackHandler } from "../../use-android-back";
import { CategoryPicker } from "./CategoryPicker";
import { useKeepFieldVisible } from "./use-keep-field-visible";

const OUTFLOW = "#f43f5e";
const INFLOW = "#3DBC83";
const AMBER = "#fbbf24";

/** A sentence for a failed write: the connection's own wording, or the data layer's message. */
function failureText(error: unknown): string {
  if (!isConnectionFailure(error)) return error instanceof Error ? error.message : String(error);
  const text = explainFailure(error);
  // The form only opens once the database has answered, so the URL is known
  // to be right: a write that got no answer is the phone's connection.
  return text === UNREACHABLE_TEXT ? "Can't reach the database. Check your connection and try again." : text;
}

export function TransactionScreen() {
  const { transactionId } = useParams();
  const editingId = transactionId && transactionId !== "new" ? transactionId : null;
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const writer = useWriter();

  const accounts = useAccounts();
  const transactions = useTransactions();
  const payees = usePayees();
  const categories = useCategoryNames();

  const [form, setForm] = useState<PhoneTransactionForm | null>(null);
  const [pickingCategory, setPickingCategory] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Save was tapped once: from then on the missing field is named. */
  const [triedToSave, setTriedToSave] = useState(false);

  // The field being typed in stays above the pinned Save bar when the
  // keyboard opens (the Memo sat behind it — see use-keep-field-visible.ts).
  const [formEl, setFormEl] = useState<HTMLElement | null>(null);
  const saveBarRef = useRef<HTMLDivElement>(null);
  useKeepFieldVisible(formEl, saveBarRef);

  // Android's back button closes an open layer before it leaves the form.
  useBackHandler(pickingCategory, () => setPickingCategory(false));
  useBackHandler(confirmingDelete, () => setConfirmingDelete(false));

  const editingRow = editingId ? (transactions.data?.find((t) => t.id === editingId) ?? null) : null;
  // The category names are only needed to label an edited row's category; a
  // form does not wait for them when they cannot be read.
  const loaded = !!accounts.data && !!transactions.data && !!payees.data && (categories.ready || categories.failed);

  // Fill the form ONCE, when the data it starts from has arrived. Later
  // refetches (the 30 s check, a save) must not overwrite what is being typed.
  useEffect(() => {
    if (form || !loaded) return;
    if (editingId) {
      if (editingRow && rowKind(editingRow) === "normal") setForm(formFromRow(editingRow, payees.data!));
      return;
    }
    const wanted = search.get("account");
    const open = openAccounts(accounts.data!);
    const accountId = (wanted && open.some((a) => a.id === wanted) ? wanted : defaultAccountId(accounts.data!)) ?? "";
    setForm(emptyForm(accountId));
  }, [form, loaded, editingId, editingRow, payees.data, accounts.data, search]);

  const suggestions = useMemo(
    () => (form ? suggestPayees(payees.data ?? [], transactions.data ?? [], form.payeeText) : []),
    [form, payees.data, transactions.data],
  );

  /** Back to where the form was opened from (the ledger, or a tab). */
  const leave = () => (location.key === "default" ? navigate("/cash", { replace: true }) : navigate(-1));

  if (accounts.isError || transactions.isError || payees.isError) {
    return <ScreenMessage icon={<ReceiptLongIcon />} title="Could not open the form" text="The database did not answer. Go back and try again." />;
  }
  if (!loaded) {
    // Not connected (yet): the shared gate explains why; connected: rows on their way.
    return (
      <ConnectionGate onOpenSettings={() => navigate("/settings")}>
        <SkeletonRows rows={5} />
      </ConnectionGate>
    );
  }
  // (While a delete is finishing, the row is already gone from the list: no message for that.)
  if (editingId && !editingRow && busy !== "delete") {
    return <ScreenMessage icon={<ReceiptLongIcon />} title="Transaction not found" text="It may have been deleted on another device." />;
  }
  if (editingRow && rowKind(editingRow) !== "normal") {
    return <ScreenMessage icon={<ReceiptLongIcon />} title="Not editable here" text="Transfers and balance adjustments are changed in the desktop app." />;
  }
  if (!editingId && openAccounts(accounts.data!).length === 0) {
    return <ScreenMessage icon={<ReceiptLongIcon />} title="No accounts yet" text="Add an account in the desktop app first; transactions belong to an account." />;
  }
  if (!form) return <SkeletonRows rows={5} />;

  const set = (patch: Partial<PhoneTransactionForm>) => setForm((prev) => (prev ? { ...prev, ...patch } : prev));
  const out = form.direction === "out";
  const accent = out ? OUTFLOW : INFLOW;
  const problem = formProblem(form);
  const knownPayee = findPayeeByName(payees.data!, form.payeeText);
  const newPayeeName = form.payeeText.trim() && !knownPayee ? form.payeeText.trim() : null;
  const categoryName = categories.nameOf(form.categoryItemId);
  // Editing a row on an account that was closed since: keep it selectable.
  const accountChoices = accounts.data!.filter((a) => !a.closed || a.id === form.accountId);

  const save = async () => {
    setTriedToSave(true);
    if (problem || busy) return;
    setBusy("save");
    setError(null);
    try {
      await saveTransaction(writer, form, payees.data!, editingId, editingRow);
      leave();
    } catch (e) {
      setError(`Not saved. ${failureText(e)}`);
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!editingId || busy) return;
    setBusy("delete");
    setError(null);
    try {
      await writer.remove("AccountTransaction", editingId);
      leave();
    } catch (e) {
      setConfirmingDelete(false);
      setError(`Not deleted. ${failureText(e)}`);
      setBusy(null);
    }
  };

  return (
    <Box component="form" ref={setFormEl} noValidate onSubmit={(e) => (e.preventDefault(), void save())} sx={{ display: "flex", flexDirection: "column", gap: 2, minHeight: "100%" }}>
      <ToggleButtonGroup
        exclusive
        fullWidth
        value={form.direction}
        // An inflow has no category; coming back to Outflow starts without one.
        onChange={(_e, direction) => direction && set({ direction, categoryItemId: direction === "in" ? null : form.categoryItemId })}
        aria-label="Money out or in"
        sx={{
          "& .MuiToggleButton-root": { minHeight: 48, fontWeight: 700, textTransform: "none", fontSize: "0.95rem", color: "text.secondary", borderColor: "rgba(148, 163, 184, 0.25)" },
          "& .MuiToggleButton-root.Mui-selected": { color: accent, bgcolor: `${accent}1f`, borderColor: `${accent}80` },
          "& .MuiToggleButton-root.Mui-selected:hover": { bgcolor: `${accent}29` },
        }}
      >
        <ToggleButton value="out">Outflow</ToggleButton>
        <ToggleButton value="in">Inflow</ToggleButton>
      </ToggleButtonGroup>

      <TextField
        label="Amount"
        value={form.amount}
        onChange={(e) => set({ amount: sanitizeAmount(e.target.value) })}
        autoFocus={!editingId}
        fullWidth
        placeholder="0.00"
        error={triedToSave && problem === "Enter an amount."}
        slotProps={{
          inputLabel: { shrink: true },
          htmlInput: { inputMode: "decimal", "aria-label": "Amount", autoComplete: "off" },
          input: {
            startAdornment: (
              <InputAdornment position="start">
                <Typography sx={{ fontSize: "1.5rem", fontWeight: 800, color: accent }}>{out ? "-$" : "+$"}</Typography>
              </InputAdornment>
            ),
            sx: { fontSize: "1.5rem", fontWeight: 800, fontVariantNumeric: "tabular-nums" },
          },
        }}
      />

      <Box>
        <TextField
          label="Payee"
          value={form.payeeText}
          onChange={(e) => set({ payeeText: e.target.value })}
          fullWidth
          placeholder={out ? "Who was paid (optional)" : "Who it came from (optional)"}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { "aria-label": "Payee", autoComplete: "off", autoCapitalize: "words" } }}
        />
        {/* Recent payees while the field is empty, matches while typing. Shown whether or not the
            field has focus: hiding them on blur would take them away under the finger that taps one. */}
        {suggestions.length > 0 && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75, mt: 1 }}>
            {suggestions.map((payee) => (
              <Chip
                key={payee.id}
                label={payee.name}
                data-testid="payee-suggestion"
                onClick={() => set({ payeeText: payee.name })}
                sx={{ height: 36, borderRadius: 2, fontSize: "0.85rem", bgcolor: "background.paper", border: "1px solid rgba(148, 163, 184, 0.2)" }}
              />
            ))}
          </Box>
        )}
        {newPayeeName && (
          <Typography sx={{ mt: 0.75, fontSize: "0.8rem", color: "text.secondary" }}>
            New payee: &ldquo;{newPayeeName}&rdquo; is added when you save.
          </Typography>
        )}
      </Box>

      {out ? (
        <Box>
          <ButtonBase
            onClick={() => setPickingCategory(true)}
            aria-label="Category"
            data-testid="category-field"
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
              borderColor: triedToSave && problem === "Pick a category." ? OUTFLOW : "rgba(255, 255, 255, 0.23)",
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>Category</Typography>
              <Typography sx={{ fontSize: "1rem", fontWeight: categoryName ? 600 : 500, color: categoryName ? "text.primary" : AMBER, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {categoryName ?? "Pick a category"}
              </Typography>
            </Box>
            <NavigateNextIcon sx={{ color: "text.secondary" }} />
          </ButtonBase>
        </Box>
      ) : (
        <Typography sx={{ fontSize: "0.85rem", color: "text.secondary", px: 0.5 }}>
          An inflow goes to <Box component="span" sx={{ color: AMBER, fontWeight: 700 }}>Ready to Assign</Box>, the money the plan hands out.
        </Typography>
      )}

      <Box>
        <TextField
          label="Memo"
          value={form.memo}
          onChange={(e) => set({ memo: e.target.value })}
          fullWidth
          placeholder="Optional"
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { "aria-label": "Memo", autoComplete: "off" } }}
        />
        {/* The Plan recognises a paycheck by this memo (see CLAUDE.md → "Payday gating"). */}
        {!out && form.memo.trim().toLowerCase() !== "income" && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 1 }}>
            <Chip
              label="Income"
              data-testid="memo-income"
              onClick={() => set({ memo: "Income" })}
              sx={{ height: 36, borderRadius: 2, fontSize: "0.85rem", bgcolor: "background.paper", border: "1px solid rgba(148, 163, 184, 0.2)" }}
            />
            <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>Use this memo for a paycheck.</Typography>
          </Box>
        )}
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 1.5 }}>
        <TextField
          label="Date"
          type="date"
          value={form.date}
          onChange={(e) => set({ date: e.target.value })}
          fullWidth
          error={triedToSave && problem === "Pick a date."}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { "aria-label": "Date" } }}
          // The native date picker and its icon follow the dark theme.
          sx={{ "& input": { colorScheme: "dark" } }}
        />
        <TextField
          select
          label="Account"
          value={form.accountId}
          onChange={(e) => set({ accountId: e.target.value })}
          fullWidth
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { "aria-label": "Account" } }}
        >
          {accountChoices.map((account) => (
            <MenuItem key={account.id} value={account.id} sx={{ minHeight: 48 }}>
              {account.name}
            </MenuItem>
          ))}
        </TextField>
      </Box>

      {error && (
        <Alert severity="error" sx={{ borderRadius: 2 }} data-testid="form-error">
          {error}
        </Alert>
      )}

      {editingId && (
        <Button color="error" onClick={() => setConfirmingDelete(true)} disabled={busy !== null} sx={{ minHeight: 44, alignSelf: "center", textTransform: "none", fontWeight: 700 }}>
          Delete transaction
        </Button>
      )}

      {/* Pinned to the bottom edge of the screen (above the keyboard when it is open). The negative
          margins undo the page's own padding so the bar runs edge to edge.
          `bottom` is MINUS that padding for the same reason: a sticky element stops at the scrolling
          area's padding, not at its edge, so `bottom: 0` left a 16px strip under the bar where the
          form showed through — seen on the phone as a gap between Save and the keyboard. */}
      <Box
        ref={saveBarRef}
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
        {triedToSave && problem && (
          <Typography data-testid="form-problem" sx={{ fontSize: "0.82rem", color: AMBER, mb: 1, textAlign: "center" }}>
            {problem}
          </Typography>
        )}
        <Button type="submit" variant="contained" disableElevation fullWidth disabled={busy !== null} sx={{ minHeight: 52, borderRadius: 2, fontWeight: 800, fontSize: "1rem", textTransform: "none" }}>
          {busy === "save" ? <CircularProgress size={22} sx={{ color: "inherit" }} /> : editingId ? "Save changes" : "Save transaction"}
        </Button>
      </Box>

      <CategoryPicker
        open={pickingCategory}
        selectedId={form.categoryItemId}
        onPick={(categoryItemId) => {
          set({ categoryItemId });
          setPickingCategory(false);
        }}
        onClose={() => setPickingCategory(false)}
      />

      <Dialog open={confirmingDelete} onClose={() => busy === null && setConfirmingDelete(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 800 }}>Delete this transaction?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: "text.secondary", fontSize: "0.95rem" }}>
            It is removed from the account and from the plan&apos;s numbers, on this phone and on the desktop app. This can&apos;t be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmingDelete(false)} disabled={busy !== null} sx={{ minHeight: 44 }}>
            Cancel
          </Button>
          <Button color="error" variant="contained" disableElevation onClick={() => void remove()} disabled={busy !== null} sx={{ minHeight: 44 }}>
            {busy === "delete" ? "Deleting…" : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
