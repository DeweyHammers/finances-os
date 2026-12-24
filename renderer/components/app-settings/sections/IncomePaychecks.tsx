"use client";

/**
 * IncomePaychecks — the per-week editor under each income on the Income page
 * (Nov 2026): "my hours jump between 32 and 40".
 *
 * Shows the income's paychecks from the current pay week onward as small
 * tiles ("Nov 18 – Nov 24 · $700.00"). Clicking one opens a dialog where that
 * ONE paycheck can be set to different hours / a different amount. The
 * current week ("Now") can be edited too — to correct it to what was really
 * paid — but its dialog carries an amber warning: that paycheck is already
 * paid and the week's bills are locked, so the change only moves the week's
 * income and surplus on the Overview (user decision, Nov 10 2026: it was
 * read-only for a moment, then reopened with the warning). "Show more weeks"
 * / "Show fewer weeks" grow and shrink the list 8 weeks at a time. The result
 * is an `IncomeOverride` row keyed by this income + the payday's date, so it
 * changes exactly that week — never "every week 3" — and everything that
 * counts paychecks (Overview, Plan, Optimize) reads it through the shared
 * helpers in lib/pay-period-utils.ts ("Per-week income overrides").
 *
 * Saving goes through Refine, so the automatic re-plan (lib/auto-optimize.tsx)
 * runs about a second later and moves bills out of a short week by itself.
 * "Use regular amount" deletes the row: no row = the income's regular amount.
 *
 * WHICH WEEK? Pay is a period in arrears: the hours worked Nov 11–17 are in
 * the Nov 18 paycheck, which is pay week "Nov 18 – Nov 24" on the Overview.
 * A tile is a PAYCHECK (headed by its pay week, so it matches the Overview's
 * cards), and it says "Worked Nov 11 – Nov 17" underneath; the dialog's hours
 * field is labelled with those work dates. Without that, "32 hours next
 * week" invites clicking the wrong tile (user clarification, Nov 10 2026).
 *
 * Hours are a convenience, not the source of truth: with "Regular hours" set
 * on the income, typing hours fills in the amount the way a pay stub works
 * (lib/paycheck-estimate.ts): gross pay and taxes scale with the hours, flat
 * deductions such as union dues do not — so a 32-hour week pays a bit less
 * than 80% of a 40-hour one. When the income has taxes or flat deductions
 * entered, the dialog shows that breakdown. The amount stays editable (real
 * withholding is not exactly proportional), and only the saved amount is
 * used in any math.
 */

import { useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Dialog,
  DialogActions,
  DialogContent,
  TextField,
  Typography,
} from "@mui/material";
import { useCreate, useDelete, useUpdate } from "@refinedev/core";
import { CancelButton } from "../../shared/CancelButton";
import { DialogHeader } from "../../shared/DialogHeader";
import { FORM_DIALOG_ACTIONS_SX } from "../../shared/form-dialog";
import {
  findIncomeOverride,
  listIncomePaychecks,
  type IncomePaycheck,
} from "../../../lib/pay-period-utils";
import { estimatePaycheck, paycheckBasisOf } from "../../../lib/paycheck-estimate";
import { HAIRLINE_BORDER, UI, insetSx, moneySx, pillSx, subLineSx } from "../../../lib/ui";

/** How many paychecks are listed at first, and how many "Show more" adds. */
const PAGE_SIZE = 8;

const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "Nov 18" */
const shortDate = (d: Date) => `${d.toLocaleString("default", { month: "short" })} ${d.getDate()}`;
/** "Nov 18 – Nov 24" (one date when the paycheck covers a single day). */
const rangeLabel = (p: IncomePaycheck) =>
  p.start.getTime() === p.end.getTime() ? shortDate(p.start) : `${shortDate(p.start)} – ${shortDate(p.end)}`;
/** The days whose hours a paycheck pays for: "Nov 11 – Nov 17". */
const workLabel = (p: IncomePaycheck) =>
  p.workStart.getTime() === p.workEnd.getTime() ? shortDate(p.workStart) : `${shortDate(p.workStart)} – ${shortDate(p.workEnd)}`;
/** 32 → "32", 37.5 → "37.5" */
const hoursText = (h: number) => String(Math.round(h * 100) / 100);

interface IncomePaychecksProps {
  /** The Income row (id, name, amount, payDay, paymentCycle, payWeekOffset, baseHours, baseTaxes, baseFlatDeductions). */
  income: any;
  /** Every IncomeOverride row (all incomes) — this component picks its own. */
  overrides: any[];
}

export function IncomePaychecks({ income, overrides }: IncomePaychecksProps) {
  const [count, setCount] = useState(PAGE_SIZE);
  // The paycheck being edited (null = dialog closed) and the dialog's fields.
  // Strings, so a half-typed number ("47.") survives editing.
  const [editing, setEditing] = useState<IncomePaycheck | null>(null);
  const [hours, setHours] = useState("");
  const [amount, setAmount] = useState("");

  const { mutate: createOverride } = useCreate();
  const { mutate: updateOverride } = useUpdate();
  const { mutate: deleteOverride } = useDelete();

  // The regular paycheck: take-home, the hours it is for, and what came out
  // of it (taxes scale with hours, flat deductions don't). All optional
  // except the take-home.
  const basis = useMemo(() => paycheckBasisOf(income), [income]);
  const regularAmount = basis.amount;
  const baseHours = basis.baseHours;
  // Whether there is anything to break down (else it is plain scaling).
  const hasDeductions = (basis.taxes ?? 0) > 0 || (basis.flatDeductions ?? 0) > 0;

  // Paydays come from the income's own schedule — the same rule the planner
  // uses, so the date saved here is the date the planner looks up.
  const paychecks = useMemo(
    () =>
      listIncomePaychecks(
        income,
        { payDay: Number(income.payDay ?? 3), paymentCycle: income.paymentCycle },
        new Date(),
        count,
      ),
    [income, count],
  );

  const overrideFor = (p: IncomePaycheck) => findIncomeOverride(overrides, income.id, p.payDate);
  const editingOverride = editing ? overrideFor(editing) : null;

  const openEditor = (p: IncomePaycheck) => {
    const existing = overrideFor(p);
    setEditing(p);
    setAmount(String(existing ? Number(existing.amount) : regularAmount));
    setHours(
      existing?.hours != null ? hoursText(Number(existing.hours)) : baseHours != null && !existing ? hoursText(baseHours) : "",
    );
  };

  // Typing hours fills the amount (when the income says how many hours its
  // regular amount is for); the amount can still be corrected afterwards.
  const onHoursChange = (value: string) => {
    setHours(value);
    const estimate = value.trim() === "" ? null : estimatePaycheck(basis, Number(value));
    if (estimate) setAmount(String(estimate.takeHome));
  };

  const amountNumber = Number(amount);
  const amountValid = amount.trim() !== "" && Number.isFinite(amountNumber) && amountNumber >= 0;
  const hoursNumber = hours.trim() === "" ? null : Number(hours);
  const hoursValid = hoursNumber === null || (Number.isFinite(hoursNumber) && hoursNumber >= 0);
  // The pay-stub breakdown for the hours typed, shown only when the income
  // has taxes / flat deductions to show. It follows the HOURS field; the
  // amount below may have been corrected by hand since.
  const breakdown = hasDeductions && hoursNumber !== null && hoursValid ? estimatePaycheck(basis, hoursNumber) : null;

  // Notifications off: the section can be mounted twice (see IncomesSection).
  const quiet = { successNotification: false as const };

  const removeOverride = () => {
    if (editingOverride?.id) deleteOverride({ resource: "IncomeOverride", id: editingOverride.id, ...quiet });
    setEditing(null);
  };

  const save = () => {
    if (!editing || !amountValid || !hoursValid) return;
    // Back to the regular paycheck (same amount, and the regular hours or
    // none) → no override at all, so the week isn't marked "custom" for
    // numbers that are not custom.
    const sameAsRegular =
      Math.round(amountNumber * 100) === Math.round(regularAmount * 100) &&
      (hoursNumber === null || (baseHours != null && hoursNumber === baseHours));
    if (sameAsRegular) {
      removeOverride();
      return;
    }
    const values = { incomeId: income.id, payDate: editing.payDate, amount: amountNumber, hours: hoursNumber };
    if (editingOverride?.id) {
      updateOverride({ resource: "IncomeOverride", id: editingOverride.id, values, ...quiet });
    } else {
      createOverride({ resource: "IncomeOverride", values, ...quiet });
    }
    setEditing(null);
  };

  return (
    // No frame of its own: the income's card (IncomesSection) gives this part
    // its padding and the hairline above it.
    <Box>
      {/* The heading at the left, how it works in grey at the right; on a
          narrow card the grey line drops under the heading. */}
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", columnGap: 2, rowGap: 0.25, mb: 1.75 }}>
        <Typography sx={{ fontSize: "0.875rem", fontWeight: 600, whiteSpace: "nowrap" }}>Upcoming paychecks</Typography>
        <Typography sx={{ ...subLineSx, mt: 0 }}>
          Click a week to record different hours or a different amount. Only that paycheck changes.
        </Typography>
      </Box>

      {/* Four across on a wide window (the mock-up's: the first eight weeks
          are two full rows); below that as many 180px+ tiles per row as fit.
          minmax(0, 1fr) keeps a long label from widening its column
          (CLAUDE.md → "Responsive layout"). */}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "repeat(auto-fill, minmax(min(180px, 100%), 1fr))", lg: "repeat(4, minmax(0, 1fr))" },
          gap: 1.5,
        }}
      >
        {paychecks.map((p) => {
          const override = overrideFor(p);
          const paid = override ? Number(override.amount) : regularAmount;
          const shownHours = override ? (override.hours != null ? Number(override.hours) : null) : baseHours;
          // One tinted tile at most says "look here": amber for a week that
          // is not the regular paycheck, a lifted grey for the week that is running.
          const tone = override
            ? { bg: UI.warningGround, border: UI.warningBorder }
            : p.isCurrent
              ? { bg: UI.pickedGround, border: UI.pickedBorder }
              : { bg: UI.raised, border: UI.hairline };
          return (
            <ButtonBase
              key={p.payDate}
              onClick={() => openEditor(p)}
              aria-label={`Change the paycheck for ${rangeLabel(p)}`}
              sx={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                textAlign: "left",
                minWidth: 0,
                px: 2,
                py: 1.75,
                borderRadius: UI.radius.card,
                border: `1px solid ${tone.border}`,
                bgcolor: tone.bg,
                transition: "border-color 120ms",
                "&:hover": { borderColor: override ? UI.warning : p.isCurrent ? UI.textMuted : UI.hairlineStrong },
                "&.Mui-focusVisible": { outline: `2px solid ${UI.action}`, outlineOffset: 2 },
              }}
            >
              <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, width: "100%", minHeight: 24 }}>
                <Typography sx={{ fontSize: "0.8125rem", fontWeight: 600, whiteSpace: "nowrap" }}>
                  {p.start.toLocaleString("default", { month: "short" })} · week {p.weekOfMonth}
                </Typography>
                {/* The current week always says Now; a custom amount on it
                    still shows as the amber tile. Its dialog warns that the
                    week is already under way. */}
                {p.isCurrent ? (
                  <Box component="span" sx={pillSx("solid")}>Now</Box>
                ) : override ? (
                  <Box component="span" sx={pillSx("warning")}>Custom</Box>
                ) : null}
              </Box>
              <Typography sx={{ ...subLineSx, whiteSpace: "nowrap" }}>{rangeLabel(p)}</Typography>
              <Typography sx={{ ...moneySx, fontSize: "1.25rem", mt: 1, whiteSpace: "nowrap" }}>
                {money(paid)}
                {shownHours != null && (
                  <Box component="span" sx={{ fontSize: "0.8125rem", fontWeight: 400, color: UI.textSecondary }}>
                    {` · ${hoursText(shownHours)} hrs`}
                  </Box>
                )}
              </Typography>
              {/* Which work week this paycheck is for — the dates the user
                  thinks in when their hours change. */}
              <Typography sx={{ ...subLineSx, whiteSpace: "nowrap" }}>Worked {workLabel(p)}</Typography>
            </ButtonBase>
          );
        })}
      </Box>

      {/* Grow / shrink the list a page at a time. "Show fewer" appears only
          once the list is longer than the first page. */}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1.75 }}>
        <Button variant="outlined" size="small" onClick={() => setCount((c) => c + PAGE_SIZE)}>
          Show more weeks
        </Button>
        {count > PAGE_SIZE && (
          <Button variant="outlined" size="small" onClick={() => setCount((c) => Math.max(PAGE_SIZE, c - PAGE_SIZE))}>
            Show fewer weeks
          </Button>
        )}
      </Box>

      {/* ── One paycheck ── */}
      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        fullWidth
        maxWidth="xs"
        transitionDuration={{ enter: 225, exit: 0 }}
      >
        {/* Headed by the PAYDAY ("Paycheck on Nov 13"): that is the money the
            dialog changes. The pay week and the work week are in the
            sentence under it. */}
        <DialogHeader onClose={() => setEditing(null)}>
          {editing ? `Paycheck on ${shortDate(editing.start)}` : ""}
        </DialogHeader>
        <DialogContent sx={{ px: 3 }}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <Box>
              {/* Spell out the two date ranges: when it is paid / which pay week
                  it is on the Overview, and which days' hours it pays for. */}
              {editing && (
                <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary, lineHeight: 1.5 }}>
                  Paid {shortDate(editing.start)}, for the hours worked{" "}
                  <Box component="span" sx={{ fontWeight: 600, color: UI.text, whiteSpace: "nowrap" }}>{workLabel(editing)}</Box>
                  {" "}(pay week {rangeLabel(editing)}).
                </Typography>
              )}
              <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary, lineHeight: 1.5 }}>
                {income.name} · regular paycheck {money(regularAmount)}
                {baseHours != null && ` for ${hoursText(baseHours)} hrs`}
              </Typography>
            </Box>
            {/* Editing the week that is running now: allowed (to record what
                was really paid), but say plainly what it does and doesn't do.
                The theme's amber notice. */}
            {editing?.isCurrent && (
              <Alert severity="warning" sx={{ fontSize: "0.8125rem", lineHeight: 1.5 }}>
                <Box component="span" sx={{ fontWeight: 600 }}>This pay week is already under way.</Box>{" "}
                Its paycheck has been paid and its bills stay where they are. Changing it only changes this
                week&apos;s income and surplus on the Overview. Use it to match what you were really paid.
              </Alert>
            )}
            {/* The two numbers side by side (the mock-up's "Paycheck"); a
                phone-width dialog stacks them. `pt`: room for the labels
                notched into the fields' top edge. */}
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" }, gap: 2, pt: 0.5 }}>
              <TextField
                // The dates the hours are for stand in the sentence above;
                // two fields side by side have no room for them in a label.
                label="Hours worked"
                type="number"
                value={hours}
                onChange={(e) => onHoursChange(e.target.value)}
                // Select the current value on focus: the usual edit is "type
                // the new hours", which then replaces it.
                onFocus={(e) => e.target.select()}
                error={!hoursValid}
                fullWidth
                autoFocus
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal", min: 0, step: "any" } }}
              />
              <TextField
                label="Paycheck"
                type="number"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                error={!amountValid}
                fullWidth
                slotProps={{ inputLabel: { shrink: true }, htmlInput: { inputMode: "decimal", min: 0, step: "any" } }}
              />
            </Box>
            {/* How the estimate for these hours comes about — the same lines
                as a pay stub. Only when the income has taxes or flat
                deductions entered (otherwise it is plain scaling). */}
            {breakdown && (
              <Box sx={{ ...insetSx, px: 2, py: 1.75, display: "grid", rowGap: 0.75, fontVariantNumeric: "tabular-nums" }}>
                {[
                  { label: `Gross for ${hoursText(hoursNumber ?? 0)} hours`, value: money(breakdown.gross), show: true },
                  { label: "Taxes", value: `−${money(breakdown.taxes)}`, show: (basis.taxes ?? 0) > 0 },
                  { label: "Dues and fixed deductions", value: `−${money(breakdown.flatDeductions)}`, show: (basis.flatDeductions ?? 0) > 0 },
                ]
                  .filter((row) => row.show)
                  .map((row) => (
                    <Box key={row.label} sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                      <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary }}>{row.label}</Typography>
                      <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary, whiteSpace: "nowrap" }}>{row.value}</Typography>
                    </Box>
                  ))}
                <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, pt: 1, mt: 0.25, borderTop: HAIRLINE_BORDER }}>
                  <Typography sx={{ fontSize: "0.875rem", fontWeight: 600 }}>Take-home</Typography>
                  <Typography sx={{ fontSize: "0.875rem", fontWeight: 600, whiteSpace: "nowrap" }}>
                    {money(breakdown.takeHome)}
                  </Typography>
                </Box>
              </Box>
            )}
            {/* What the two fields do, in one quiet paragraph (they were a
                helper line under each field while the fields were stacked). */}
            <Typography sx={{ fontSize: "0.75rem", color: UI.textMuted, lineHeight: 1.5 }}>
              {baseHours != null
                ? `The hours fill in the paycheck from your regular ${hoursText(baseHours)} hrs. `
                : "Hours are optional. Set “Regular hours” on this income to have the paycheck filled in from them. "}
              The paycheck is your take-home: correct it once you know the real number.{" "}
              {editing?.isCurrent
                ? "Only this pay week changes. Nothing is re-planned: the week's bills are already set."
                : "Only this pay week changes. The Overview re-plans its bills around this paycheck by itself."}
            </Typography>
          </Box>
        </DialogContent>
        {/* Wraps on a phone: "Use regular amount" drops under the two main buttons. */}
        <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
          {editingOverride && (
            <Button variant="outlined" onClick={removeOverride} sx={{ mr: "auto" }}>
              Use regular amount
            </Button>
          )}
          <CancelButton onClick={() => setEditing(null)} />
          <Button variant="contained" onClick={save} disabled={!amountValid || !hoursValid}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
