"use client";

/**
 * BankAssignDialog — "Assign" on a row of the bank inbox: give ONE imported
 * transaction its Plan item, and by default teach the app to do the same from
 * now on (plans/bank-import.md → "How a rule is learned").
 *
 *   Assign                                    ×
 *   ─────────────────────────────────────────────
 *   ┌ Corner Market Fuel  Bank          −$41.80 ┐   ← what is being assigned
 *   │ Dec 15, 2026 · CORNER MARKET FUEL2409     │
 *   └───────────────────────────────────────────┘
 *   Plan item   [ Gas           $60.00 available ]   ← the transaction form's picker
 *   Payee       [ Corner Market Fuel            ]
 *   ┌ From now on                          (on) ┐
 *   │ Corner Market Fuel → Gas                  │
 *   │ Every payment to Corner Market Fuel goes  │
 *   │ to Gas by itself. You are not asked again.│
 *   └───────────────────────────────────────────┘
 *                              [Cancel]  [Assign]
 *
 * THE SWITCH is on by default: assigning creates the rule. Off is "just this
 * once"; with it off a checkbox offers the third kind of rule, "always ask" —
 * for a shop where one name covers many envelopes. Money coming IN can also be
 * "Income" (a paycheck: no Plan item, memo "Income"), offered as the first row
 * of the picker.
 *
 * Presentation and the form's own state only. What a choice WRITES is decided
 * by lib/bank-inbox.ts → planAssign, and what the card SAYS about a choice
 * comes from there too (`assignSentence` and its neighbours), because the
 * phone's Assign screen shows the same sentences; the inbox block (BankInbox.tsx) owns the
 * rows and the batch. The category picker is the transaction form's own
 * (CategoryMenuItems.tsx), so the items, their order and their Available
 * numbers are the same in both.
 */
import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  FormControlLabel,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_BODY_SX, FORM_DIALOG_WIDTH } from "../shared/form-dialog";
import { FormSection, FormSectionNote } from "../shared/FormSection";
import { PayeeAutocomplete } from "../payees/PayeeAutocomplete";
import { BankBadges } from "./BankBadges";
import { AvailableAmount, categoryMenuItems, categoryMenuPaperSx } from "./CategoryMenuItems";
import { payeeFieldSx } from "./TransactionFormFields";
import { UI, insetSx, moneySx, subLineSx } from "../../lib/ui";
import { formatMoney } from "../../lib/cents";
import { formatDate } from "../../lib/date-utils";
import type { CategoryPickerSection } from "../../lib/category-picker";
import { INCOME_CHOICE_LABEL, NO_RULE_NOTE, assignSentence, fromNowOnDescription, fromNowOnLabel, rememberFor, type AssignChoice, type InboxEntry } from "../../lib/bank-inbox";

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
  const remember = rememberFor(entry, fromNowOn, alwaysAsk);

  const canSave = !!picked && !saving && !creatingPayee;
  const save = () => {
    if (!canSave) return;
    onSave({
      choice: { answer: isIncome ? { kind: "INCOME" } : { kind: "CATEGORY", categoryItemId: picked }, payeeId, remember },
      // The field was left empty: the merchant becomes the payee.
      newPayeeName: payeeId ? null : payeeDefault.newName,
    });
  };

  const switchLabel = fromNowOnLabel(name, target);

  return (
    <Dialog
      open
      onClose={saving ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      transitionDuration={{ enter: 225, exit: 0 }}
      slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }}
    >
      <DialogHeader onClose={saving ? undefined : onClose}>Assign</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        {/* Fields and cards sit 16px apart (CLAUDE.md → "Form sections are cards"). */}
        <Box sx={FORM_DIALOG_BODY_SX}>
          {/* What is being assigned, as one inset card: who and the marks,
              the day and the bank's own line under them, the amount at the
              right — the inbox row the dialog was opened from, once more. */}
          <Box sx={{ ...insetSx, px: 2, py: 1.75, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2 }}>
            <Box sx={{ minWidth: 0 }}>
              <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 1, rowGap: 0.5 }}>
                {/* A heading: the dialog is about this name ("Assign" alone says only what it does). */}
                <Typography component="h3" sx={{ m: 0, fontSize: "0.875rem", fontWeight: 600, color: UI.text, overflowWrap: "anywhere" }}>
                  {name}
                </Typography>
                <BankBadges row={entry.row} />
              </Box>
              <Typography sx={{ ...subLineSx, overflowWrap: "anywhere" }}>
                {formatDate(entry.row.date)}
                {entry.bankLine && (
                  <>
                    {" · "}
                    <Box component="span">{entry.bankLine}</Box>
                  </>
                )}
              </Typography>
            </Box>
            {/* Money out is plain with a minus, money in mint with a plus; the
                sign is its own element so the figure stays one text. */}
            <Typography sx={{ ...moneySx, fontSize: "1rem", color: moneyIn ? UI.positive : UI.text, whiteSpace: "nowrap", flexShrink: 0 }}>
              <Box component="span">{moneyIn ? "+" : "\u2212"}</Box>
              {formatMoney(entry.amountCents)}
            </Typography>
          </Box>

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
                  if (!value) return <Box component="span" sx={{ color: UI.textMuted }}>Pick where it goes</Box>;
                  if (value === INCOME_VALUE) return INCOME_CHOICE_LABEL;
                  // The picked item with what its envelope has left, as the open list shows it.
                  return (
                    // my: the pill is a little taller than a line of text and
                    // would make this field taller than the payee's.
                    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, minWidth: 0, my: "-2px" }}>
                      <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {itemName(value) ?? ""}
                      </Box>
                      {availableByItemId.has(value) && <AvailableAmount cents={availableByItemId.get(value) ?? 0} suffix="available" />}
                    </Box>
                  );
                },
                MenuProps: { slotProps: { paper: { sx: categoryMenuPaperSx } } },
              },
            }}
          >
            {/* Only money coming in can be a paycheck. */}
            {moneyIn && (
              <MenuItem value={INCOME_VALUE} sx={{ py: 0.75, mt: 0.75 }}>
                <Typography sx={{ color: UI.accentText, fontWeight: 600 }}>{INCOME_CHOICE_LABEL}</Typography>
              </MenuItem>
            )}
            {categoryMenuItems({ grouped, availableByItemId, resolveItemLabel })}
          </TextField>

          <Box sx={payeeFieldSx}>
            <PayeeAutocomplete value={payeeId} onChange={setPayeeId} onCreatingChange={setCreatingPayee} size="medium" />
            {!payeeId && payeeDefault.newName && (
              <Typography sx={{ display: "block", fontSize: "0.75rem", color: UI.textSecondary, mt: 0.75, ml: "2px", lineHeight: 1.4 }}>
                Leave it empty and &ldquo;{payeeDefault.newName}&rdquo; is added as a new payee.
              </Typography>
            )}
          </Box>

          {canLearn ? (
            <FormSection
              title="From now on"
              description={fromNowOnDescription(name, target)}
              action={
                <Switch
                  checked={fromNowOn}
                  onChange={(e) => setFromNowOn(e.target.checked)}
                  // MUI draws a plain checkbox input; the role says what it is to a screen reader.
                  slotProps={{ input: { "aria-label": switchLabel, role: "switch" } }}
                />
              }
              footer={<FormSectionNote>{assignSentence({ name, moneyIn, remember, target, income: isIncome })}</FormSectionNote>}
            >
              {/* The third kind of rule, only when the switch is off. */}
              {!fromNowOn ? (
                <FormControlLabel
                  sx={{ ml: -1, mr: 0, alignItems: "flex-start" }}
                  control={<Checkbox size="small" checked={alwaysAsk} onChange={(e) => setAlwaysAsk(e.target.checked)} sx={{ py: 0.25 }} />}
                  label={
                    <Box>
                      <Typography sx={{ fontSize: "0.875rem", fontWeight: 500 }}>Always ask about {name}</Typography>
                      <Typography sx={{ ...subLineSx, mt: 0 }}>For a shop where one name covers many envelopes.</Typography>
                    </Box>
                  }
                />
              ) : undefined}
            </FormSection>
          ) : (
            <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary, lineHeight: 1.5 }}>{NO_RULE_NOTE}</Typography>
          )}
        </Box>

        {error && (
          <Typography role="alert" sx={{ fontSize: "0.8125rem", color: UI.negative, mt: 2 }}>
            {error}
          </Typography>
        )}
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        <CancelButton onClick={onClose} disabled={saving} />
        <Button
          variant="contained"
          onClick={save}
          disabled={!canSave}
          // While it saves the button stays filled (a disabled button is grey)
          // and shows a small spinner after its label.
          sx={saving ? { "&.Mui-disabled": { bgcolor: UI.action, color: UI.onAction } } : undefined}
        >
          Assign
          {saving && <CircularProgress size={14} sx={{ ml: 1, color: "inherit" }} />}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
