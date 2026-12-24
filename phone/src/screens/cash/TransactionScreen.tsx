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
import ReceiptLongIcon from "@mui/icons-material/ReceiptLongOutlined";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { UI } from "../../../../renderer/lib/ui";
import { cuid } from "../../../../shared/data";
import { ConnectionGate, ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { PickerField } from "../../components/PickerField";
import { useAccounts, useCategoryNames, usePayees, useTransactions } from "../../data/cash";
import { failureText } from "../../data/failure-text";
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
  type TransactionRow,
} from "../../data/transaction-form";
import { bigButtonSx, pinnedBarSx, subSx } from "../../ui";
import { useBackHandler } from "../../use-android-back";
import { CategoryPicker } from "./CategoryPicker";
import { useKeepFieldVisible } from "./use-keep-field-visible";

/** A tappable suggestion under a field (a recent payee, the memo "Income"): a neutral pill, a thumb high. */
const suggestionChipSx = { height: 36, px: 0.5, fontSize: "0.8125rem", fontWeight: 500, bgcolor: UI.neutral, color: UI.text } as const;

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
  /** The row as it was when the form was filled: a save of a bank row writes only what was changed since. */
  const openedRow = useRef<TransactionRow | null>(null);
  /** The id a new transaction gets, one per opened form: a second Save after a lost answer finds the first one's row. */
  const [newId] = useState(cuid);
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
      if (editingRow && rowKind(editingRow) === "normal") {
        openedRow.current = editingRow;
        setForm(formFromRow(editingRow, payees.data!));
      }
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
      await saveTransaction(writer, form, payees.data!, editingId, openedRow.current, newId);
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
    <Box
      component="form"
      ref={setFormEl}
      noValidate
      onSubmit={(e) => (e.preventDefault(), void save())}
      // 18px between fields: each carries its label in its top edge, so they need the room to stay apart.
      sx={{ display: "flex", flexDirection: "column", gap: 2.25, pt: 1.25, minHeight: "100%" }}
    >
      {/* Which way the money went: a two-part switch, the chosen side lifted on a neutral ground. */}
      <ToggleButtonGroup
        exclusive
        fullWidth
        value={form.direction}
        // An inflow has no category; coming back to Outflow starts without one.
        onChange={(_e, direction) => direction && set({ direction, categoryItemId: direction === "in" ? null : form.categoryItemId })}
        aria-label="Money out or in"
        sx={{
          "& .MuiToggleButton-root": { minHeight: 48, fontSize: "0.9375rem", borderRadius: UI.radius.card },
          "& .MuiToggleButton-root.Mui-selected": { fontWeight: 600 },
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
        // The one large number of the form. Less padding than the other fields, so it is not much taller than they are.
        sx={{ "& .MuiOutlinedInput-input": { paddingTop: "12px", paddingBottom: "12px" } }}
        slotProps={{
          inputLabel: { shrink: true },
          htmlInput: { inputMode: "decimal", "aria-label": "Amount", autoComplete: "off" },
          input: {
            startAdornment: (
              <InputAdornment position="start">
                {/* Money out is the ordinary case and plain; money in is the one that is marked. */}
                <Typography sx={{ fontSize: "1.5rem", fontWeight: 700, color: out ? UI.textSecondary : UI.positive }}>{out ? "-$" : "+$"}</Typography>
              </InputAdornment>
            ),
            sx: { fontSize: "1.5rem", fontWeight: 700, letterSpacing: "-0.01em", fontVariantNumeric: "tabular-nums" },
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
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1.25 }}>
            {suggestions.map((payee) => (
              <Chip key={payee.id} label={payee.name} data-testid="payee-suggestion" onClick={() => set({ payeeText: payee.name })} sx={suggestionChipSx} />
            ))}
          </Box>
        )}
        {newPayeeName && (
          <Typography sx={{ ...subSx, mt: 1 }}>
            New payee: &ldquo;{newPayeeName}&rdquo; is added when you save.
          </Typography>
        )}
      </Box>

      {out ? (
        <PickerField
          label="Category"
          value={categoryName ?? null}
          placeholder="Pick a category"
          error={triedToSave && problem === "Pick a category."}
          onClick={() => setPickingCategory(true)}
          testId="category-field"
        />
      ) : (
        <Typography sx={{ ...subSx, mt: 0, px: 0.5 }}>
          An inflow goes to <Box component="span" sx={{ color: UI.accentText, fontWeight: 500 }}>Ready to Assign</Box>, the money the plan hands out.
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
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 1.25 }}>
            <Chip label="Income" data-testid="memo-income" onClick={() => set({ memo: "Income" })} sx={suggestionChipSx} />
            <Typography sx={{ ...subSx, mt: 0 }}>Use this memo for a paycheck.</Typography>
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
            <MenuItem key={account.id} value={account.id}>
              {account.name}
            </MenuItem>
          ))}
        </TextField>
      </Box>

      {error && (
        <Alert severity="error" data-testid="form-error">
          {error}
        </Alert>
      )}

      {editingId && (
        <Button color="error" onClick={() => setConfirmingDelete(true)} disabled={busy !== null} sx={{ alignSelf: "center" }}>
          Delete transaction
        </Button>
      )}

      {/* Pinned to the bottom edge of the screen, above the keyboard when it is open (ui.ts → pinnedBarSx has the why of its margins). */}
      <Box ref={saveBarRef} sx={pinnedBarSx}>
        {triedToSave && problem && (
          <Typography data-testid="form-problem" sx={{ fontSize: "0.8125rem", color: UI.warning, mb: 1, textAlign: "center" }}>
            {problem}
          </Typography>
        )}
        <Button type="submit" variant="contained" fullWidth disabled={busy !== null} sx={bigButtonSx}>
          {busy === "save" ? <CircularProgress size={22} sx={{ color: "inherit" }} /> : "Save"}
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
        <DialogTitle>Delete this transaction?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: UI.textSecondary, fontSize: "0.9375rem" }}>
            It is removed from the account and from the plan&apos;s numbers, on this phone and on the desktop app. This can&apos;t be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmingDelete(false)} disabled={busy !== null}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={() => void remove()} disabled={busy !== null}>
            {busy === "delete" ? "Deleting…" : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
