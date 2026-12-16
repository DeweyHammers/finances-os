"use client";

/**
 * BankAssignDialog — "Assign" on a row of the bank inbox: give ONE imported
 * transaction its Plan item, and by default teach the app to do the same from
 * now on (plans/bank-import.md → "How a rule is learned").
 *
 *   Corner Market Fuel
 *   Dec 15, 2026 · $41.80 out · BANK
 *   CORNER MARKET FUEL2409
 *   ─────────────────────────────────────────────
 *   Plan item   [ Gas                     $60.00 ]   ← the transaction form's picker
 *   Payee       [ Corner Market Fuel            ]
 *   ┌ FROM NOW ON                          (on) ┐
 *   │ Corner Market Fuel → Gas                  │
 *   │ Every payment to Corner Market Fuel goes  │
 *   │ to Gas by itself. You are not asked again.│
 *   └───────────────────────────────────────────┘
 *                               Cancel   [Assign]
 *
 * THE SWITCH is on by default: assigning creates the rule. Off is "just this
 * once"; with it off a checkbox offers the third kind of rule, "always ask" —
 * for a shop where one name covers many envelopes. Money coming IN can also be
 * "Income" (a paycheck: no Plan item, memo "Income"), offered as the first row
 * of the picker.
 *
 * Presentation and the form's own state only. What a choice WRITES is decided
 * by lib/bank-inbox.ts → planAssign; the inbox block (BankInbox.tsx) owns the
 * rows and the batch. The category picker is the transaction form's own
 * (CategoryMenuItems.tsx), so the items, their order and their Available
 * numbers are the same in both.
 */
import { useEffect, useState, type ReactNode } from "react";
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { CancelButton } from "../shared/CancelButton";
import { FormSection, FormSectionNote } from "../shared/FormSection";
import { PayeeAutocomplete } from "../payees/PayeeAutocomplete";
import { BankBadges } from "./BankBadges";
import { categoryMenuItems, categoryMenuPaperSx } from "./CategoryMenuItems";
import { formatMoney } from "../../lib/cents";
import { formatDate } from "../../lib/date-utils";
import type { CategoryPickerSection } from "../../lib/category-picker";
import type { AssignChoice, InboxEntry, InboxRemember } from "../../lib/bank-inbox";

/** The picker's value for "this is a paycheck" (never a Plan item's id). */
const INCOME_VALUE = "__income";

/** What the dialog hands back: the choice, plus the payee to add first when the field was left empty. */
export interface AssignDialogResult {
  choice: AssignChoice;
  /** Add this name as a payee and use it (the Payee field was left empty). */
  newPayeeName: string | null;
}

interface BankAssignDialogProps {
  /** The row being assigned; null = closed. */
  entry: InboxEntry | null;
  /** The payee the dialog starts with, and the name it adds when the field stays empty (lib/bank-inbox.ts → defaultPayee). */
  payeeDefault: { payeeId: string | null; newName: string | null };
  /** The transaction form's picker (CategoryMenuItems.tsx → useCategoryPicker). */
  grouped: readonly CategoryPickerSection[];
  availableByItemId: Map<string, number>;
  resolveItemLabel: (item: any) => string;
  itemName: (id: string) => string | null;
  saving: boolean;
  error: string | null;
  onSave: (result: AssignDialogResult) => void;
  onClose: () => void;
}

export const BankAssignDialog = ({ entry, payeeDefault, grouped, availableByItemId, resolveItemLabel, itemName, saving, error, onSave, onClose }: BankAssignDialogProps) => {
  // ── The form ──
  /** "" = nothing picked yet, INCOME_VALUE, or a Plan item's id. */
  const [picked, setPicked] = useState("");
  const [payeeId, setPayeeId] = useState<string | null>(null);
  /** The switch: learn the rule. */
  const [fromNowOn, setFromNowOn] = useState(true);
  /** With the switch off: never assign this name by itself. */
  const [alwaysAsk, setAlwaysAsk] = useState(false);
  const [creatingPayee, setCreatingPayee] = useState(false);

  // A fresh form for every row that is opened. Keyed on the row's id only: a
  // background refetch of the lists must not wipe what the user picked.
  const rowId = entry?.row.id ?? null;
  useEffect(() => {
    if (!entry) return;
    setPicked("");
    setPayeeId(payeeDefault.payeeId);
    // A name that "always asks" stays that way unless the user turns the
    // switch on: the rule exists, and this is one more choice by hand.
    const asks = entry.ruleState === "ask";
    setFromNowOn(!asks);
    setAlwaysAsk(asks);
    setCreatingPayee(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowId]);

  if (!entry) return null;

  const moneyIn = entry.direction === "IN";
  const name = entry.name;
  /** A row the import found no stable name for can be assigned but cannot teach a rule. */
  const canLearn = !!entry.merchantKey;
  const isIncome = picked === INCOME_VALUE;
  const target = isIncome ? "Income" : picked ? itemName(picked) : null;
  const remember: InboxRemember = !canLearn ? "once" : fromNowOn ? "rule" : alwaysAsk ? "ask" : "once";

  /** The sentence in the card's strip: what the choice will do, in words. */
  const sentence = (): ReactNode => {
    if (remember === "ask") return `${name} is never assigned by itself. It waits here for you every time.`;
    if (remember === "once") return `Only this one. The next time ${name} shows up, it waits here again.`;
    if (!target) return "Pick a Plan item above.";
    if (isIncome) return `Money from ${name} counts as a paycheck by itself: no Plan item, and the Plan sees that payday has come.`;
    return `${moneyIn ? `Money from ${name}` : `Every payment to ${name}`} goes to ${target} by itself. You are not asked again.`;
  };

  const canSave = !!picked && !saving && !creatingPayee;
  const save = () => {
    if (!canSave) return;
    onSave({
      choice: { answer: isIncome ? { kind: "INCOME" } : { kind: "CATEGORY", categoryItemId: picked }, payeeId, remember },
      // The field was left empty: the merchant becomes the payee.
      newPayeeName: payeeId ? null : payeeDefault.newName,
    });
  };

  const switchLabel = `From now on: ${name} → ${target ?? "…"}`;

  return (
    <Dialog
      open
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="xs"
      transitionDuration={{ enter: 225, exit: 0 }}
      slotProps={{ paper: { sx: { borderRadius: 3, bgcolor: "background.paper", backgroundImage: "none" } } }}
    >
      <DialogTitle sx={{ fontWeight: 900, pt: 3, px: 4, pb: 0.5, fontSize: "1.25rem", overflowWrap: "anywhere" }}>{name}</DialogTitle>
      <DialogContent sx={{ px: 4, pb: 2 }}>
        {/* What is being assigned: day, amount and direction, and the bank's own line. */}
        <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 1, rowGap: 0.5, mb: 0.5 }}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {formatDate(entry.row.date)} ·{" "}
            <Box component="span" sx={{ fontWeight: 800, color: moneyIn ? "#3DBC83" : "#f43f5e", fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(entry.amountCents)}
            </Box>{" "}
            {moneyIn ? "in" : "out"}
          </Typography>
          <BankBadges row={entry.row} />
        </Box>
        {entry.bankLine && (
          <Typography variant="caption" sx={{ display: "block", color: "text.disabled", overflowWrap: "anywhere", lineHeight: 1.4 }}>
            {entry.bankLine}
          </Typography>
        )}

        {/* Fields and the card sit 16px apart (CLAUDE.md → "Form sections are cards"). */}
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2, mt: 2.5 }}>
          <TextField
            select
            fullWidth
            label="Plan item"
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
            variant="outlined"
            slotProps={{
              inputLabel: { shrink: true },
              select: {
                displayEmpty: true,
                renderValue: (v) => {
                  const value = v as string;
                  if (!value) return <Box component="span" sx={{ color: "text.disabled" }}>Pick where it goes</Box>;
                  if (value === INCOME_VALUE) return "Income (a paycheck)";
                  return itemName(value) ?? "";
                },
                MenuProps: { slotProps: { paper: { sx: categoryMenuPaperSx } } },
              },
            }}
          >
            {/* Only money coming in can be a paycheck. */}
            {moneyIn && (
              <MenuItem value={INCOME_VALUE} sx={{ py: 1, px: 2, "&:hover": { bgcolor: "rgba(61, 188, 131, 0.08)" } }}>
                <Typography sx={{ color: "#3DBC83", fontWeight: 700, fontSize: "0.9rem" }}>Income (a paycheck)</Typography>
              </MenuItem>
            )}
            {categoryMenuItems({ grouped, availableByItemId, resolveItemLabel })}
          </TextField>

          <Box>
            <PayeeAutocomplete value={payeeId} onChange={setPayeeId} onCreatingChange={setCreatingPayee} />
            {!payeeId && payeeDefault.newName && (
              <Typography variant="caption" sx={{ display: "block", color: "text.disabled", mt: 0.5, lineHeight: 1.4 }}>
                Leave it empty and &ldquo;{payeeDefault.newName}&rdquo; is added as a new payee.
              </Typography>
            )}
          </Box>

          {canLearn ? (
            <FormSection
              title="FROM NOW ON"
              description={target ? `${name} → ${target}` : `Teach the app what ${name} is, so you are asked only once.`}
              action={
                <Switch
                  checked={fromNowOn}
                  onChange={(e) => setFromNowOn(e.target.checked)}
                  // MUI draws a plain checkbox input; the role says what it is to a screen reader.
                  slotProps={{ input: { "aria-label": switchLabel, role: "switch" } }}
                />
              }
              footer={<FormSectionNote>{sentence()}</FormSectionNote>}
            >
              {/* The third kind of rule, only when the switch is off. */}
              {!fromNowOn ? (
                <FormControlLabel
                  sx={{ ml: -1, mr: 0, alignItems: "flex-start" }}
                  control={<Checkbox size="small" checked={alwaysAsk} onChange={(e) => setAlwaysAsk(e.target.checked)} sx={{ py: 0.25 }} />}
                  label={
                    <Box>
                      <Typography sx={{ fontSize: "0.85rem", fontWeight: 600 }}>Always ask about {name}</Typography>
                      <Typography variant="caption" sx={{ color: "text.disabled", display: "block", lineHeight: 1.4 }}>
                        For a shop where one name covers many envelopes.
                      </Typography>
                    </Box>
                  }
                />
              ) : undefined}
            </FormSection>
          ) : (
            <Typography variant="body2" sx={{ color: "text.secondary", lineHeight: 1.5 }}>
              The bank gave no name the app can recognise again, so this one cannot teach a rule. It is assigned just
              this once.
            </Typography>
          )}
        </Box>

        {error && (
          <Typography role="alert" variant="body2" sx={{ color: "error.light", mt: 1.5 }}>
            {error}
          </Typography>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 4, pt: 1, gap: 1 }}>
        <CancelButton onClick={onClose} disabled={saving} />
        <Button
          variant="contained"
          disableElevation
          onClick={save}
          disabled={!canSave}
          sx={{ px: 4, py: 1, borderRadius: 2, fontWeight: 800, position: "relative", ...(saving && { "&.Mui-disabled": { bgcolor: "primary.main" } }) }}
        >
          Assign
          {saving && <CircularProgress size={16} sx={{ position: "absolute", right: 12, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
