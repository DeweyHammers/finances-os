"use client";

/**
 * IncomesSection — the Income page (/Income): every income source as a card,
 * with the dialog that adds / edits one.
 *
 * Exactly one income must be marked Primary — the Primary income's
 * paymentCycle + payDay drive bill grouping and the Plan/Overview pay periods.
 *
 * Under each income's heading sits its per-week editor (IncomePaychecks.tsx,
 * Nov 2026): the upcoming paychecks, any of which can be set to different
 * hours / a different amount for that one week. "Regular hours" in the
 * income's own form is what lets a week be entered as hours.
 *
 * The page (graphite redesign, Dec 23 2026 — the "Income" mock-up): drawn in
 * `<Page>` with the count beside the title and the "Add income" button at
 * the right; one card per income — its name with the "Primary" pill and one
 * grey line that says the schedule in words, and at the right what a regular
 * paycheck is, then the pencil and the bin; under a hairline, its paychecks.
 * (Until then the page was one big panel holding its own title, a sentence of
 * explanation, a divider and the incomes as boxes inside it.)
 */

import SavingsOutlinedIcon from "@mui/icons-material/SavingsOutlined";
import { EmptyState } from "../../shared/EmptyState";
import { FieldLabel, FormSection, FormSectionNote } from "../../shared/FormSection";
import { Page } from "../../shared/Page";
import { ConfirmDeleteDialog } from "../../shared/ConfirmDeleteDialog";
import { DialogHeader } from "../../shared/DialogHeader";
import {
  FORM_DIALOG_ACTIONS_SX,
  FORM_DIALOG_BODY_SX,
  FORM_DIALOG_WIDTH,
  FORM_TOGGLE_GROUP_SX,
} from "../../shared/form-dialog";
import { useState } from "react";
import {
  Alert,
  Box,
  Typography,
  Button,
  IconButton,
  Dialog,
  DialogContent,
  DialogActions,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Switch,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlineOutlined";
import { useList, useCreate, useUpdate, useDelete } from "@refinedev/core";
import { CancelButton } from "../../shared/CancelButton";
import { IncomePaychecks } from "./IncomePaychecks";
import { formatDollars } from "../../../lib/cents";
import { normalizeWorkWeekStart } from "../../../lib/pay-period-utils";
import { HAIRLINE_BORDER, UI, cardSx, moneySx, pillSx, subLineSx } from "../../../lib/ui";

// ── Constants ──
// Weekday values match JS Date.getDay() convention (0=Sun … 6=Sat). Weekend
// paydays are intentionally omitted — no real-world payroll runs Sat/Sun and
// the pay-period utilities assume a weekday anchor.
const PAY_DAY_OPTIONS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
];

// The payday as an income's schedule line says it: "paid Fridays".
const PAY_DAY_PLURAL: Record<number, string> = {
  1: "Mondays",
  2: "Tuesdays",
  3: "Wednesdays",
  4: "Thursdays",
  5: "Fridays",
};

// Work-week start, every weekday (people do work weekends). Same 0=Sun … 6=Sat
// numbering. `long` is used to spell the week out under the picker.
const WORK_WEEK_OPTIONS = [
  { value: 0, label: "Sun", long: "Sunday" },
  { value: 1, label: "Mon", long: "Monday" },
  { value: 2, label: "Tue", long: "Tuesday" },
  { value: 3, label: "Wed", long: "Wednesday" },
  { value: 4, label: "Thu", long: "Thursday" },
  { value: 5, label: "Fri", long: "Friday" },
  { value: 6, label: "Sat", long: "Saturday" },
];
/** "Sunday – Saturday" for a work week that starts on `startDay`. */
const workWeekRange = (startDay: number) =>
  `${WORK_WEEK_OPTIONS[startDay].long} – ${WORK_WEEK_OPTIONS[(startDay + 6) % 7].long}`;

/**
 * An income's schedule in one line of words, the way the card says it:
 * "Weekly · paid Fridays · works Sun – Sat · regular week 40 hours". The last
 * two parts only when the income has them set.
 */
const scheduleLine = (income: any): string => {
  const parts = [
    income.paymentCycle === "BI_WEEKLY" ? "Bi-weekly" : "Weekly",
    PAY_DAY_PLURAL[Number(income.payDay)] ? `paid ${PAY_DAY_PLURAL[Number(income.payDay)]}` : `paid on day ${income.payDay}`,
  ];
  // Its own work week, when one is set.
  const workStart = normalizeWorkWeekStart(income.workWeekStart);
  if (workStart !== null) {
    parts.push(`works ${WORK_WEEK_OPTIONS[workStart].label} – ${WORK_WEEK_OPTIONS[(workStart + 6) % 7].label}`);
  }
  // The hours the regular amount is for, when the user set them.
  if (income.baseHours != null) {
    const hours = Number(income.baseHours);
    parts.push(`regular ${income.paymentCycle === "BI_WEEKLY" ? "paycheck" : "week"} ${hours} ${hours === 1 ? "hour" : "hours"}`);
  }
  return parts.join(" · ");
};

const CYCLE_OPTIONS = [
  { value: "WEEKLY", label: "Weekly" },
  { value: "BI_WEEKLY", label: "Bi-weekly" },
];

// Local form state — `amount` is stored as string so the raw TextField input
// survives editing (empty, partial decimals, etc.) and is coerced on save.
// `payWeekOffset` only matters for BI_WEEKLY (0 = 1st & 3rd week, 1 = 2nd & 4th).
// `baseHours`, `baseTaxes` and `baseFlatDeductions` (all optional, "" = not
// set) describe the regular paycheck: the hours `amount` is paid for and what
// came out of it. They only feed the per-week editor's estimate
// (lib/paycheck-estimate.ts), never the plan.
// `workWeekStart` (null = not set) is the weekday the work week starts on when
// it is not the pay week; it only moves the "Worked …" dates on the paycheck
// tiles (lib/pay-period-utils.ts → listIncomePaychecks).
interface IncomeFormState {
  name: string;
  amount: string;
  baseHours: string;
  baseTaxes: string;
  baseFlatDeductions: string;
  paymentCycle: string;
  payDay: number;
  payWeekOffset: number;
  workWeekStart: number | null;
  isPrimary: boolean;
}

// Defaults: WEEKLY / Wednesday payday / not primary. `isPrimary` gets flipped
// to true in openAdd() when this is the very first income being created.
const DEFAULT_FORM: IncomeFormState = {
  name: "",
  amount: "",
  baseHours: "",
  baseTaxes: "",
  baseFlatDeductions: "",
  paymentCycle: "WEEKLY",
  payDay: 3,
  payWeekOffset: 0,
  workWeekStart: null,
  isPrimary: false,
};

/** "" → null (not set), otherwise the number typed. */
const optionalNumber = (text: string): number | null => (text.trim() === "" ? null : Number(text));

export const IncomesSection = () => {
  // ── Local UI state ──
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<IncomeFormState>(DEFAULT_FORM);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  // The name in the delete question. Kept apart from deleteId so the words
  // stay as they are while the dialog fades out.
  const [deleteLabel, setDeleteLabel] = useState("");

  // ── Data ──
  // Sort primary first so it shows at the top of the list with its distinctive
  // border/badge treatment.
  const { query } = useList({
    resource: "Income",
    pagination: { mode: "off" },
    sorters: [{ field: "isPrimary", order: "desc" }],
  });
  // Per-week paychecks of every income; each row's editor picks its own.
  const { query: overridesQuery } = useList({
    resource: "IncomeOverride",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  const incomeOverrides = (overridesQuery.data?.data as any[]) ?? [];
  const { mutate: createIncome } = useCreate();
  const { mutate: updateIncome } = useUpdate();
  const { mutate: deleteIncome } = useDelete();

  const incomes = (query.data?.data as any[]) ?? [];
  const currentPrimary = incomes.find((i) => i.isPrimary) ?? null;
  const editingIncome = editingId ? incomes.find((i) => i.id === editingId) ?? null : null;

  // Primary switch is locked when: adding the first income (must be primary) or editing the existing primary (can't unset it)
  const isPrimaryLocked =
    (editingId === null && incomes.length === 0) ||
    Boolean(editingIncome?.isPrimary);

  // Warn when promoting a different income to primary
  const showPrimaryWarning =
    form.isPrimary &&
    currentPrimary !== null &&
    (editingId === null || editingIncome?.id !== currentPrimary.id);

  // ── Handlers ──
  // First income created is auto-marked primary — the app REQUIRES exactly one
  // primary income to compute pay periods; we can't let the user save a state
  // with zero.
  const openAdd = () => {
    setEditingId(null);
    setForm({ ...DEFAULT_FORM, isPrimary: incomes.length === 0 });
    setModalOpen(true);
  };

  const openEdit = (income: any) => {
    setEditingId(income.id);
    setForm({
      name: income.name,
      amount: String(income.amount),
      baseHours: income.baseHours != null ? String(income.baseHours) : "",
      baseTaxes: income.baseTaxes != null ? String(income.baseTaxes) : "",
      baseFlatDeductions: income.baseFlatDeductions != null ? String(income.baseFlatDeductions) : "",
      paymentCycle: income.paymentCycle ?? "WEEKLY",
      payDay: Number(income.payDay ?? 3),
      payWeekOffset: Number(income.payWeekOffset ?? 0),
      // Checked before converting: Number(null) would be 0 = Sunday.
      workWeekStart: normalizeWorkWeekStart(income.workWeekStart),
      isPrimary: Boolean(income.isPrimary),
    });
    setModalOpen(true);
  };

  const handleSave = () => {
    // payWeekOffset is only meaningful for BI_WEEKLY. Force to 0 for WEEKLY so
    // stale offsets from a prior bi-weekly cycle don't leak into the record.
    const values = {
      name: form.name.trim(),
      amount: Number(form.amount),
      // Empty = not set (null). Sent as numbers: the columns are Floats.
      baseHours: optionalNumber(form.baseHours),
      baseTaxes: optionalNumber(form.baseTaxes),
      baseFlatDeductions: optionalNumber(form.baseFlatDeductions),
      paymentCycle: form.paymentCycle,
      payDay: form.payDay,
      payWeekOffset: form.paymentCycle === "BI_WEEKLY" ? form.payWeekOffset : 0,
      // null = not set: the work week is the pay week.
      workWeekStart: form.workWeekStart,
      isPrimary: form.isPrimary,
    };
    // Notifications suppressed because IncomesSection can be mounted twice
    // (settings modal + /Income route) — duplicate Refine toasts would produce
    // React duplicate-key warnings.
    if (editingId) {
      updateIncome({
        resource: "Income",
        id: editingId,
        values,
        successNotification: false,
      });
    } else {
      createIncome({
        resource: "Income",
        values,
        successNotification: false,
      });
    }
    setModalOpen(false);
  };

  const handleDelete = () => {
    if (!deleteId) return;
    deleteIncome({
      resource: "Income",
      id: deleteId,
      successNotification: false,
    });
    setDeleteId(null);
  };

  // Primary income cannot be deleted — the app needs one to compute pay periods.
  // User must first promote another income to primary, then delete this one.
  const canDelete = (income: any) => !income.isPrimary;

  // ── Render ──
  return (
    <Page
      title="Income"
      note={incomes.length > 0 ? `· ${incomes.length} ${incomes.length === 1 ? "source" : "sources"}` : undefined}
      actions={
        <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>
          Add income
        </Button>
      }
    >
      {incomes.length === 0 ? (
        // First-run block (shared EmptyState). Income is step one: its payday
        // builds the pay-week grid everything else is planned on.
        <EmptyState
          icon={<SavingsOutlinedIcon />}
          accent={UI.textSecondary}
          title="Start with your income"
          description="Tell Finances OS how much you get paid and on which day. Your paydays build the pay-week schedule that every bill, allowance and budget is planned around."
          actionLabel="Add your first income"
          onAction={openAdd}
          compact
        />
      ) : (
        incomes.map((income: any) => (
          <Box key={income.id} sx={cardSx}>
            {/* The heading: name + schedule on the left; the regular paycheck,
                the pencil and the bin on the right. Wraps on a narrow window:
                the right block drops under the name as one piece. */}
            <Box
              sx={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 2,
                px: { xs: 2, sm: 3 },
                py: 2.75,
              }}
            >
              <Box sx={{ minWidth: 0, flex: "1 1 260px" }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, minWidth: 0 }}>
                  <Typography
                    sx={{ fontSize: "1.125rem", fontWeight: 600, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                  >
                    {income.name}
                  </Typography>
                  {income.isPrimary && (
                    <Box component="span" sx={{ ...pillSx("neutral"), flexShrink: 0 }}>
                      Primary
                    </Box>
                  )}
                </Box>
                <Typography sx={{ mt: 0.5, fontSize: "0.875rem", color: UI.textSecondary }}>{scheduleLine(income)}</Typography>
              </Box>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexShrink: 0 }}>
                <Box sx={{ textAlign: { xs: "left", sm: "right" } }}>
                  <Typography sx={{ ...subLineSx, mt: 0 }}>Take-home each paycheck</Typography>
                  <Typography sx={{ ...moneySx, fontSize: "1.625rem", letterSpacing: "-0.02em", lineHeight: 1.25 }}>
                    {formatDollars(income.amount)}
                  </Typography>
                </Box>
                <Box sx={{ display: "flex" }}>
                  <IconButton
                    aria-label={`Edit ${income.name}`}
                    onClick={() => openEdit(income)}
                    sx={{ width: 36, height: 36, color: UI.textSecondary }}
                  >
                    <EditOutlinedIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                  {canDelete(income) && (
                    <IconButton
                      aria-label={`Delete ${income.name}`}
                      onClick={() => {
                        setDeleteLabel(String(income.name ?? "").trim());
                        setDeleteId(income.id);
                      }}
                      sx={{ width: 36, height: 36, color: UI.textSecondary, "&:hover": { color: UI.negative, bgcolor: UI.negativeSoft } }}
                    >
                      <DeleteOutlineIcon sx={{ fontSize: 18 }} />
                    </IconButton>
                  )}
                </Box>
              </Box>
            </Box>
            {/* This income's upcoming paychecks — click one to change that week only. */}
            <Box sx={{ px: { xs: 2, sm: 3 }, pt: 2.25, pb: 3, borderTop: HAIRLINE_BORDER }}>
              <IncomePaychecks income={income} overrides={incomeOverrides} />
            </Box>
          </Box>
        ))
      )}

      {/* ── Add / Edit Modal ── */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        fullWidth
        maxWidth="sm"
        transitionDuration={{ enter: 225, exit: 0 }}
        // A little wider than the 480px of a plain form: seven weekday
        // buttons and two fields side by side need the room.
        slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH + 60 } } }}
      >
        <DialogHeader onClose={() => setModalOpen(false)}>{editingId ? "Edit income" : "Add income"}</DialogHeader>
        <DialogContent sx={{ px: 3 }}>
          <Box sx={FORM_DIALOG_BODY_SX}>
            <TextField
              label="Name"
              value={form.name}
              onChange={(e) =>
                setForm((f) => ({ ...f, name: e.target.value }))
              }
              fullWidth
              placeholder="e.g. My Paycheck, Spouse"
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              label="Amount per period"
              type="number"
              value={form.amount}
              onChange={(e) =>
                setForm((f) => ({ ...f, amount: e.target.value }))
              }
              fullWidth
              helperText="Your take-home pay: what lands in your account, after taxes and deductions."
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal" } }}
            />
            {/* The rest of the form is four cards (shared/FormSection), one per
                thing the user decides: when the income is paid, what a regular
                paycheck is made of, which days it is for, and whether it is
                the primary. They were loose "heading + caption + controls"
                groups one under another until Nov 25 2026; the pay schedule
                (needed for every income) now comes first and the two optional
                groups after it. The toggle groups take their look from the
                theme and their layout from shared/form-dialog. */}
            <FormSection title="Pay schedule" description="How often this income is paid, and on which day.">
              <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <Box>
                  <FieldLabel>Payment cycle</FieldLabel>
                  <ToggleButtonGroup
                    value={form.paymentCycle}
                    exclusive
                    onChange={(_, v) =>
                      v && setForm((f) => ({ ...f, paymentCycle: v }))
                    }
                    sx={FORM_TOGGLE_GROUP_SX}
                  >
                    {CYCLE_OPTIONS.map((o) => (
                      <ToggleButton key={o.value} value={o.value}>
                        {o.label}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                </Box>

                <Box>
                  <FieldLabel>Pay day</FieldLabel>
                  <ToggleButtonGroup
                    value={form.payDay}
                    exclusive
                    onChange={(_, v) =>
                      v != null && setForm((f) => ({ ...f, payDay: v }))
                    }
                    sx={FORM_TOGGLE_GROUP_SX}
                  >
                    {PAY_DAY_OPTIONS.map((o) => (
                      <ToggleButton key={o.value} value={o.value}>
                        {o.label}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                </Box>

                {form.paymentCycle === "BI_WEEKLY" && (
                  <Box>
                    <FieldLabel>Which weeks</FieldLabel>
                    <ToggleButtonGroup
                      value={form.payWeekOffset}
                      exclusive
                      onChange={(_, v) =>
                        v != null && setForm((f) => ({ ...f, payWeekOffset: v }))
                      }
                      sx={FORM_TOGGLE_GROUP_SX}
                    >
                      <ToggleButton value={0}>1st & 3rd</ToggleButton>
                      <ToggleButton value={1}>2nd & 4th</ToggleButton>
                    </ToggleButtonGroup>
                  </Box>
                )}
              </Box>
            </FormSection>

            {/* Optional: the regular paycheck's hours and what comes out of
                it. With hours set, a single week can be entered as hours on
                the Income page ("32 this week") and its amount is estimated
                like a pay stub: taxes shrink with the hours, flat deductions
                (union dues) don't. */}
            <FormSection
              title="When your hours change (optional)"
              description="Used to work out a week's paycheck from its hours. Take the numbers from a regular pay stub."
              // A little more air above the first field's floating label.
              bodySx={{ pt: 2.5 }}
            >
              <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <TextField
                  label="Regular hours"
                  type="number"
                  value={form.baseHours}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, baseHours: e.target.value }))
                  }
                  fullWidth
                  placeholder="e.g. 40"
                  helperText="The hours the amount above is for."
                  slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal", min: 0, step: "any" } }}
                />
                {/* Side by side on a desktop dialog, stacked on a phone. */}
                <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }, gap: 2 }}>
                  <TextField
                    label="Taxes taken out"
                    type="number"
                    value={form.baseTaxes}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, baseTaxes: e.target.value }))
                    }
                    fullWidth
                    helperText="Per regular paycheck. Shrinks with a shorter week."
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal", min: 0, step: "any" } }}
                  />
                  <TextField
                    label="Dues & fixed deductions"
                    type="number"
                    value={form.baseFlatDeductions}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, baseFlatDeductions: e.target.value }))
                    }
                    fullWidth
                    helperText="Same every paycheck, whatever the hours."
                    slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal", min: 0, step: "any" } }}
                  />
                </Box>
              </Box>
            </FormSection>

            {/* Optional: the weekday the WORK week starts on, when it is not
                the pay week (e.g. work Sunday–Saturday, paid on Wednesday).
                Clicking the selected day again clears it. It only changes the
                "Worked …" dates on the paycheck tiles — which paycheck a
                given week's hours land in — never the plan. The card's strip
                spells out what the choice means. */}
            <FormSection
              title="Work week starts on (optional)"
              description="The first day of the week your hours are counted in, if it isn't your payday."
              footer={
                <FormSectionNote>
                  {form.workWeekStart === null
                    ? "Not set: each paycheck is for the days from the payday before it up to the day before its own."
                    : `Work week: ${workWeekRange(form.workWeekStart)}. Each paycheck is for the last full work week before its payday.`}
                </FormSectionNote>
              }
            >
              <ToggleButtonGroup
                value={form.workWeekStart}
                exclusive
                // `v` is null when the selected day is clicked again: not set.
                onChange={(_, v) => setForm((f) => ({ ...f, workWeekStart: v }))}
                aria-label="Work week starts on"
                // Seven buttons in a phone-width dialog: the shared layout lets them shrink.
                sx={FORM_TOGGLE_GROUP_SX}
              >
                {WORK_WEEK_OPTIONS.map((o) => (
                  <ToggleButton key={o.value} value={o.value}>
                    {o.label}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </FormSection>

            {/* Primary: the same card as the others — heading and explanation
                on the left, the switch at the right end, centred on them. (As
                a switch with its label beside it, indented inside a card, it
                looked like a stray row; user feedback, Nov 25 2026.) The
                heads-up shows under it only when saving would move the
                primary from another income. */}
            <FormSection
              title="Primary income"
              description={
                isPrimaryLocked
                  ? "This income is the primary and cannot be unset. To change the primary, edit another income."
                  : "The primary income's pay schedule drives bill grouping and the Plan."
              }
              action={
                <Switch
                  checked={form.isPrimary}
                  disabled={isPrimaryLocked}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, isPrimary: e.target.checked }))
                  }
                  color="primary"
                  slotProps={{ input: { "aria-label": "Set as Primary" } }}
                />
              }
            >
              {showPrimaryWarning ? (
                // The theme's amber notice (flat, a hairline of its own colour).
                <Alert severity="warning" sx={{ fontSize: "0.8125rem" }}>
                  Heads up: saving will make this the new primary and remove primary status from "{currentPrimary?.name}".
                </Alert>
              ) : null}
            </FormSection>
          </Box>
        </DialogContent>
        <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
          <CancelButton onClick={() => setModalOpen(false)} />
          <Button variant="contained" onClick={handleSave} disabled={!form.name.trim() || !form.amount}>
            {editingId ? "Update income" : "Add income"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* ── Delete confirmation: the shared question every Delete asks. ── */}
      <ConfirmDeleteDialog
        open={!!deleteId}
        title={`Remove ${deleteLabel || "income"}?`}
        description="This income source will be permanently removed."
        confirmLabel="Remove"
        onConfirm={handleDelete}
        onClose={() => setDeleteId(null)}
      />
    </Page>
  );
};
