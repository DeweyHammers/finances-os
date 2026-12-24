"use client";

/**
 * BankRulesSection — the learned rules, under the banks on the Bank page
 * (plans/bank-import.md → "The Bank page": a rule belongs to the app, not to
 * one bank, so they are one list below all of them).
 *
 *   ┌ Rules · 4          Learned from your answers. A rule is made when … ┐
 *   │ ┌ Corner Market        ✎ 🗑 ┐ ┌ Corner Market Fuel     ✎ 🗑 ┐      │
 *   │ └ Money out → Groceries    ┘ └ Money out → Gas            ┘  …   │
 *   └──────────────────────────────────────────────────────────────────┘
 *
 * The look (user request, Dec 23 2026; drawn in the graphite design the same
 * day): the whole section is ONE card like a bank's card above it, and each
 * rule is a small tile on the darker inset ground like a bank account's —
 * two or three to a row on a wide window. The card's heading row has the
 * title with how many rules there are on the left and one grey sentence on
 * the right; what a rule does is in colour (mint: a Plan item or Income,
 * amber: always ask, rose: its Plan item is gone).
 *
 * Scrolling: the card is the one part of the Bank page that gives way when
 * the window is too short for everything. Its heading row stays where it is
 * and only the tiles scroll, inside the card. The card never gets smaller
 * than its head plus three rows of tiles (or all of them, when there are
 * fewer): below that the page itself scrolls, as before.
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
  IconButton,
  ListSubheader,
  MenuItem,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import EditIcon from "@mui/icons-material/EditOutlined";
import DeleteIcon from "@mui/icons-material/DeleteOutlined";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_WIDTH } from "../shared/form-dialog";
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
import { UI, cardHeadSx, cardSx, insetSx, subLineSx, thinScrollSx } from "../../lib/ui";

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
  item: UI.accentText,
  income: UI.accentText,
  ask: UI.warning,
  missing: UI.negative,
};

type Kind = RuleChoice["kind"];

// ── The card's sizes ────────────────────────────────────────────────────────
// How many tiles share a row at each window width. Written down (not left to
// `auto-fill`) because the card's smallest height is worked out from it.
const COLUMNS = { xs: 1, md: 2, wide: 3 } as const;
/**
 * From this window width on there are three tiles to a row. Not one of the
 * theme's breakpoints: at `lg` (1200px) a third of the card is too narrow for
 * "Money in → Income" beside two buttons, and `xl` (1536px) leaves the
 * design's own 1440px window at two.
 */
const WIDE = "@media (min-width: 1360px)";
/** A tile's height and the gap between tiles, in pixels. */
const TILE_HEIGHT = 64;
const TILE_GAP = 12;
/** At least this many rows of tiles stay in view before the page scrolls instead. */
const ROWS_KEPT = 3;
/**
 * The room the card's own parts take around the tiles: the heading row with
 * its sentence beside the title (56px), the padding under the list (20px)
 * and the card's two edges. Where the sentence wraps under the title (a
 * window below `md`) the page scrolls as a whole and this floor is not what
 * decides the card's height. An estimate on purpose — the card clips, so a
 * few pixels either way only move where the list's edge falls; too MUCH
 * would show as empty room under a single rule.
 */
const HEAD_HEIGHT = 78;

/** The card's smallest height when `count` rules sit `columns` to a row. */
function smallestHeight(count: number, columns: number): number {
  const rows = Math.min(Math.ceil(count / columns), ROWS_KEPT);
  return HEAD_HEIGHT + rows * TILE_HEIGHT + (rows - 1) * TILE_GAP;
}

/** The header of a group of Plan items inside the select's menu (the transaction form's look). */
const menuHeaderSx = {
  bgcolor: UI.overlay,
  color: UI.textMuted,
  fontWeight: 500,
  fontSize: "0.75rem",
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
    <Box
      data-testid="bank-rules"
      sx={{
        ...cardSx,
        // The card is a column whose last part, the tiles, takes what room is
        // left and scrolls. On the page it is the one part that may shrink
        // (BankPage's scroll region is a column too), down to `minHeight`.
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        flex: "0 1 auto",
        minHeight: sorted.length === 0 ? "auto" : { xs: smallestHeight(sorted.length, COLUMNS.xs), md: smallestHeight(sorted.length, COLUMNS.md) },
        ...(sorted.length === 0 ? {} : { [WIDE]: { minHeight: smallestHeight(sorted.length, COLUMNS.wide) } }),
      }}
    >
      {/* The head stays put: the title with how many rules there are, and what a rule is.
          In a narrow window the sentence wraps under the title. */}
      <Box sx={{ ...cardHeadSx, flexWrap: "wrap", rowGap: 0.5, flexShrink: 0 }}>
        <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75 }}>
          <Typography component="h2" sx={{ m: 0, fontWeight: 600, fontSize: "1rem", color: UI.text }}>
            Rules
          </Typography>
          {sorted.length > 0 && (
            <Typography
              data-testid="bank-rules-count"
              aria-label={`${sorted.length} ${sorted.length === 1 ? "rule" : "rules"}`}
              // "Rules · 6": the dot is drawn, so the element holds the number alone.
              sx={{ fontWeight: 400, color: UI.textSecondary, "&::before": { content: '"· "' } }}
            >
              {sorted.length}
            </Typography>
          )}
        </Box>
        <Typography sx={{ fontSize: "0.8125rem", fontWeight: 400, color: UI.textSecondary }}>
          Learned from your answers. A rule is made when you assign a transaction.
        </Typography>
      </Box>

      {sorted.length === 0 ? (
        <Typography sx={{ color: UI.textMuted, px: 2.5, pb: 2.5 }}>No rules yet. The first one is learned when you assign an imported transaction.</Typography>
      ) : (
        <Box
          data-testid="bank-rules-list"
          sx={{
            flex: "1 1 auto",
            minHeight: 0,
            ...thinScrollSx,
            px: 2.5,
            pb: 2.5,
            display: "grid",
            gridTemplateColumns: { xs: "minmax(0, 1fr)", md: `repeat(${COLUMNS.md}, minmax(0, 1fr))` },
            [WIDE]: { gridTemplateColumns: `repeat(${COLUMNS.wide}, minmax(0, 1fr))` },
            gridAutoRows: `${TILE_HEIGHT}px`,
            gap: `${TILE_GAP}px`,
            alignContent: "start",
          }}
        >
          {sorted.map((rule) => {
            const target = ruleTarget(rule, itemName);
            return (
              <Box
                key={rule.id}
                data-testid="bank-rule"
                sx={{
                  // A bank account tile's ground and edge.
                  ...insetSx,
                  display: "flex",
                  alignItems: "center",
                  gap: 0.25,
                  minWidth: 0,
                  pl: 1.75,
                  pr: 0.75,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  {/* Who. */}
                  <Typography sx={{ fontWeight: 500, lineHeight: 1.4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{rule.merchantName}</Typography>
                  {/* Which way the money goes, and what the rule does with it. */}
                  <Typography sx={{ ...subLineSx, lineHeight: 1.4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <Box component="span">{ruleDirectionLabel(rule.direction)}</Box>
                    <Box component="span" sx={{ mx: 0.5 }}>
                      →
                    </Box>
                    <Box component="span" sx={{ color: TARGET_COLOR[target.tone] }}>
                      {target.label}
                    </Box>
                  </Typography>
                </Box>
                <IconButton size="small" onClick={() => setEditing(rule)} aria-label={`Change the rule for ${rule.merchantName}`} sx={{ flexShrink: 0 }}>
                  <EditIcon sx={{ fontSize: 18 }} />
                </IconButton>
                <IconButton
                  size="small"
                  onClick={() => setDeleting(rule)}
                  aria-label={`Delete the rule for ${rule.merchantName}`}
                  sx={{ flexShrink: 0, "&:hover": { color: UI.negative, bgcolor: UI.negativeSoft } }}
                >
                  <DeleteIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Box>
            );
          })}
        </Box>
      )}

      {/* ── Change what a rule does ── */}
      <Dialog open={!!editing} onClose={() => setEditing(null)} fullWidth maxWidth="sm" slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }} transitionDuration={{ enter: 225, exit: 0 }}>
        <DialogHeader onClose={() => setEditing(null)}>{editing?.merchantName}</DialogHeader>
        <DialogContent>
          <Typography sx={{ color: UI.textSecondary, mb: 2 }}>
            {editing ? ruleDirectionLabel(editing.direction) : ""} · what happens when the bank reports it
          </Typography>
          <FieldLabel>What happens</FieldLabel>
          <ToggleButtonGroup
            exclusive
            fullWidth
            size="small"
            value={kind}
            onChange={(_, next: Kind | null) => next && setKind(next)}
            aria-label="What the rule does"
            sx={{ mb: 2.5, "& .MuiToggleButton-root": { whiteSpace: "nowrap" } }}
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
                select: { MenuProps: { slotProps: { paper: { sx: { maxHeight: 360 } } } } },
              }}
            >
              {planSections.flatMap((section) => [
                <ListSubheader key={`h-${section.groupId}`} sx={menuHeaderSx}>
                  {section.groupName}
                </ListSubheader>,
                ...section.rows.flatMap((row) => {
                  if (row.kind === "item") {
                    return [
                      <MenuItem key={row.item.id} value={row.item.id}>
                        {itemName(row.item.id) ?? row.item.name}
                      </MenuItem>,
                    ];
                  }
                  if (row.items.length === 0) return [];
                  return [
                    <ListSubheader key={`s-${row.subsection.id}`} sx={{ ...menuHeaderSx, color: UI.personalTextSoft, pt: 0.75, pl: 3 }}>
                      {row.subsection.name}
                    </ListSubheader>,
                    ...row.items.map((item: any) => (
                      <MenuItem key={item.id} value={item.id} sx={{ pl: 3 }}>
                        {itemName(item.id) ?? item.name}
                      </MenuItem>
                    )),
                  ];
                }),
              ])}
            </TextField>
          )}

          <Typography sx={{ color: UI.textSecondary, mt: 2 }}>{sentence()}</Typography>
          <Typography sx={{ ...subLineSx, color: UI.textMuted, mt: 1 }}>Transactions that are already in the app keep what they have.</Typography>
        </DialogContent>
        <DialogActions>
          <CancelButton onClick={() => setEditing(null)} />
          <Button variant="contained" onClick={save} disabled={!canSave}>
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
