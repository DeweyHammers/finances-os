"use client";

/**
 * BankRulesSection — the learned rules, under the banks on the Bank page
 * (plans/bank-import.md → "The Bank page": a rule belongs to the app, not to
 * one bank, so they are one list below all of them).
 *
 *   Corner Market        Money out   →  Groceries            [edit] [delete]
 *   Corner Market Fuel   Money out   →  Gas
 *   Acme Payroll         Money in    →  Income
 *   Megamart             Money out   →  Always ask
 *
 * A rule is LEARNED, not typed: it is made the first time the user gives an
 * imported transaction a Plan item (in the ledger — part 3 of the plan). So
 * this list has no "add" button. What can be done here is to change what a
 * rule does (another Plan item, Income, or "always ask") and to delete it —
 * the merchant then asks once again, the next time it shows up.
 *
 * The dialog is a flat form of two controls (CLAUDE.md → "Form sections are
 * cards": a few fields stay flat). Presentation and the two small dialogs
 * only; the page owns the rows and the writes.
 */
import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  ListSubheader,
  MenuItem,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import EditIcon from "@mui/icons-material/Edit";
import DeleteIcon from "@mui/icons-material/Delete";
import CallMadeIcon from "@mui/icons-material/CallMade";
import CallReceivedIcon from "@mui/icons-material/CallReceived";
import { CancelButton } from "../shared/CancelButton";
import { ConfirmDeleteDialog } from "../shared/ConfirmDeleteDialog";
import { FieldLabel } from "../shared/FormSection";
import type { CategoryPickerSection } from "../../lib/category-picker";
import {
  ruleDirectionLabel,
  ruleTarget,
  sortRules,
  type BankRuleListRow,
  type RuleChoice,
  type RuleTarget,
} from "../../lib/bank-connections";

interface BankRulesSectionProps {
  rules: readonly BankRuleListRow[];
  /** The Plan's items in the Plan's order (lib/category-picker.ts → groupCategoryItems). */
  planSections: readonly CategoryPickerSection[];
  /** A Plan item's name as the Plan shows it; null when there is no such item. */
  itemName: (id: string) => string | null;
  onChange: (rule: BankRuleListRow, choice: RuleChoice) => void;
  onDelete: (rule: BankRuleListRow) => void;
}

/** The colour of what a rule does. */
const TARGET_COLOR: Record<RuleTarget["tone"], string> = {
  item: "white",
  income: "#3DBC83",
  ask: "#fbbf24",
  missing: "#fb7185",
};

type Kind = RuleChoice["kind"];

/** The header of a group of Plan items inside the select's menu (the transaction form's look). */
const menuHeaderSx = {
  bgcolor: "#1e293b",
  color: "rgba(255,255,255,0.45)",
  fontWeight: 700,
  fontSize: "0.75rem",
  letterSpacing: 0.5,
  textTransform: "uppercase",
  lineHeight: 1.5,
  pt: 1.25,
  pb: 0.25,
  px: 2,
} as const;

export const BankRulesSection = ({ rules, planSections, itemName, onChange, onDelete }: BankRulesSectionProps) => {
  const sorted = sortRules(rules);

  // ── Edit dialog ──
  const [editing, setEditing] = useState<BankRuleListRow | null>(null);
  const [kind, setKind] = useState<Kind>("CATEGORY");
  const [itemId, setItemId] = useState("");
  useEffect(() => {
    if (!editing) return;
    setKind(editing.kind === "INCOME" || editing.kind === "ASK" ? editing.kind : "CATEGORY");
    // A Plan item that was deleted since is not offered: the select starts empty.
    setItemId(editing.categoryItemId && itemName(editing.categoryItemId) ? editing.categoryItemId : "");
    // Only when another rule is opened — not when the Plan's names reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const moneyIn = editing?.direction === "IN";
  const canSave = kind !== "CATEGORY" || !!itemId;
  const save = () => {
    if (!editing || !canSave) return;
    onChange(editing, kind === "CATEGORY" ? { kind, categoryItemId: itemId } : { kind });
    setEditing(null);
  };

  /** The sentence under the controls: what the choice will do, in words. */
  const sentence = () => {
    if (!editing) return "";
    const from = moneyIn ? `Money from ${editing.merchantName}` : `A payment to ${editing.merchantName}`;
    if (kind === "INCOME") return `${from} counts as a paycheck: no Plan item, and the Plan sees that payday has come.`;
    if (kind === "ASK") return `${from} is never assigned by itself. It waits for you every time.`;
    const name = itemId ? itemName(itemId) : null;
    return name ? `${from} goes to ${name} by itself from now on.` : "Pick the Plan item it should go to.";
  };

  // ── Delete confirm ──
  const [deleting, setDeleting] = useState<BankRuleListRow | null>(null);

  return (
    <Box data-testid="bank-rules">
      <Typography sx={{ fontWeight: 800, fontSize: "1.15rem", color: "white" }}>Rules</Typography>
      <Typography variant="body2" sx={{ color: "text.secondary", mb: 1.5, maxWidth: 760 }}>
        What happens to a transaction from someone the app has seen before. A rule is learned the first time you give
        an imported transaction a Plan item; change or delete one here.
      </Typography>

      {sorted.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.disabled", py: 1 }}>
          No rules yet. The first one is learned when you assign an imported transaction.
        </Typography>
      ) : (
        <Box sx={{ borderRadius: 2, border: "1px solid rgba(255,255,255,0.08)", bgcolor: "rgba(255,255,255,0.02)", overflow: "hidden" }}>
          {sorted.map((rule, index) => {
            const target = ruleTarget(rule, itemName);
            const In = rule.direction === "IN";
            return (
              <Box
                key={rule.id}
                data-testid="bank-rule"
                sx={{
                  display: "flex",
                  alignItems: "center",
                  // On a phone the target drops under the merchant as a whole.
                  flexWrap: "wrap",
                  columnGap: 2,
                  rowGap: 0.25,
                  px: 2,
                  py: 1,
                  borderTop: index === 0 ? "none" : "1px solid rgba(255,255,255,0.06)",
                }}
              >
                {/* Who, and which way the money goes. */}
                <Box sx={{ flex: "1 1 240px", minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 700, fontSize: "0.9rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {rule.merchantName}
                  </Typography>
                  <Typography variant="caption" sx={{ color: "text.disabled", display: "flex", alignItems: "center", gap: 0.5 }}>
                    {In ? <CallReceivedIcon sx={{ fontSize: 12 }} /> : <CallMadeIcon sx={{ fontSize: 12 }} />}
                    {ruleDirectionLabel(rule.direction)}
                  </Typography>
                </Box>
                {/* What the rule does. */}
                <Typography
                  sx={{
                    flex: "1 1 200px",
                    minWidth: 0,
                    fontSize: "0.88rem",
                    fontWeight: target.tone === "item" ? 600 : 800,
                    color: TARGET_COLOR[target.tone],
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  <Box component="span" sx={{ color: "text.disabled", fontWeight: 400, mr: 1 }}>
                    →
                  </Box>
                  {target.label}
                </Typography>
                <Box sx={{ display: "flex", gap: 0.5, flexShrink: 0, ml: "auto" }}>
                  <IconButton size="small" onClick={() => setEditing(rule)} aria-label={`Change the rule for ${rule.merchantName}`} sx={{ color: "primary.light" }}>
                    <EditIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                  <IconButton size="small" onClick={() => setDeleting(rule)} aria-label={`Delete the rule for ${rule.merchantName}`} sx={{ color: "error.light" }}>
                    <DeleteIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}

      {/* ── Change what a rule does ── */}
      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        fullWidth
        maxWidth="xs"
        transitionDuration={{ enter: 225, exit: 0 }}
        slotProps={{ paper: { sx: { borderRadius: 3, bgcolor: "background.paper", backgroundImage: "none" } } }}
      >
        <DialogTitle sx={{ fontWeight: 900, pt: 3, px: 4, pb: 0.5, fontSize: "1.25rem" }}>{editing?.merchantName}</DialogTitle>
        <DialogContent sx={{ px: 4, pb: 2 }}>
          <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
            {editing ? ruleDirectionLabel(editing.direction) : ""} · what happens when the bank reports it
          </Typography>
          <FieldLabel>WHAT HAPPENS</FieldLabel>
          <ToggleButtonGroup
            exclusive
            fullWidth
            size="small"
            value={kind}
            onChange={(_, next: Kind | null) => next && setKind(next)}
            aria-label="What the rule does"
            sx={{ mb: 2, "& .MuiToggleButton-root": { fontWeight: 700, textTransform: "none", whiteSpace: "nowrap" } }}
          >
            <ToggleButton value="CATEGORY">Plan item</ToggleButton>
            {/* Only money coming in can be a paycheck. */}
            {moneyIn && <ToggleButton value="INCOME">Income</ToggleButton>}
            <ToggleButton value="ASK">Always ask</ToggleButton>
          </ToggleButtonGroup>

          {kind === "CATEGORY" && (
            <TextField
              select
              fullWidth
              label="Plan item"
              value={itemId}
              onChange={(e) => setItemId(e.target.value)}
              slotProps={{
                inputLabel: { shrink: true },
                select: { MenuProps: { slotProps: { paper: { sx: { maxHeight: 360, bgcolor: "#1e293b", backgroundImage: "none", "& .MuiList-root": { py: 0 } } } } } },
              }}
            >
              {planSections.flatMap((section) => [
                <ListSubheader key={`h-${section.groupId}`} sx={menuHeaderSx}>
                  {section.groupName}
                </ListSubheader>,
                ...section.rows.flatMap((row) => {
                  if (row.kind === "item") {
                    return [
                      <MenuItem key={row.item.id} value={row.item.id} sx={{ py: 0.85, px: 2, fontSize: "0.9rem" }}>
                        {itemName(row.item.id) ?? row.item.name}
                      </MenuItem>,
                    ];
                  }
                  if (row.items.length === 0) return [];
                  return [
                    <ListSubheader key={`s-${row.subsection.id}`} sx={{ ...menuHeaderSx, color: "primary.light", fontSize: "0.7rem", pt: 0.75, pl: 3 }}>
                      {row.subsection.name}
                    </ListSubheader>,
                    ...row.items.map((item: any) => (
                      <MenuItem key={item.id} value={item.id} sx={{ py: 0.85, pl: 4, pr: 2, fontSize: "0.9rem" }}>
                        {itemName(item.id) ?? item.name}
                      </MenuItem>
                    )),
                  ];
                }),
              ])}
            </TextField>
          )}

          <Typography variant="body2" sx={{ color: "text.secondary", mt: 2, lineHeight: 1.5 }}>
            {sentence()}
          </Typography>
          <Typography variant="caption" sx={{ color: "text.disabled", display: "block", mt: 1, lineHeight: 1.5 }}>
            Transactions that are already in the app keep what they have.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 4, pt: 1, gap: 1 }}>
          <CancelButton onClick={() => setEditing(null)} />
          <Button variant="contained" disableElevation onClick={save} disabled={!canSave} sx={{ px: 4, py: 1, borderRadius: 2, fontWeight: 800 }}>
            Save
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDeleteDialog
        open={!!deleting}
        title={`Delete the rule for ${deleting?.merchantName ?? ""}?`}
        description="The next time the bank reports it, the transaction waits for you to give it a Plan item — and a new rule is learned from that. Transactions that are already in the app keep what they have."
        confirmLabel="Delete rule"
        onConfirm={() => {
          if (deleting) onDelete(deleting);
          setDeleting(null);
        }}
        onClose={() => setDeleting(null)}
      />
    </Box>
  );
};
