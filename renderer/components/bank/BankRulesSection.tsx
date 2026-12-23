"use client";

/**
 * BankRulesSection — the learned rules, under the banks on the Bank page
 * (plans/bank-import.md → "The Bank page": a rule belongs to the app, not to
 * one bank, so they are one list below all of them).
 *
 *   ┌ Rules  4 ────────────────────────────────────────────────────────┐
 *   │ What happens to a transaction from someone the app has seen …    │
 *   │ ──────────────────────────────────────────────────────────────── │
 *   │ ┌ Corner Market        ✎ 🗑 ┐ ┌ Corner Market Fuel     ✎ 🗑 ┐      │
 *   │ └ ↗ Money out → Groceries  ┘ └ ↗ Money out → Gas          ┘  …   │
 *   └──────────────────────────────────────────────────────────────────┘
 *
 * The look (user request, Dec 23 2026): the whole section is ONE card with
 * the border and ground of a bank's card above it, and each rule is a small
 * tile like a bank account's — two or three to a row on a wide window. Before
 * that the title stood bare on the page and every rule was a row as wide as
 * the page, its name at the left edge, what it does in the middle and its two
 * buttons at the far right.
 *
 * Scrolling: the card is the one part of the Bank page that gives way when
 * the window is too short for everything. Its title and description stay
 * where they are and only the tiles scroll, inside the card. The card never
 * gets smaller than its head plus three rows of tiles (or all of them, when
 * there are fewer): below that the page itself scrolls, as before.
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

// ── The card's sizes ────────────────────────────────────────────────────────
// How many tiles share a row at each window width. Written down (not left to
// `auto-fill`) because the card's smallest height is worked out from it.
const COLUMNS = { xs: 1, md: 2, xl: 3 } as const;
/** A tile's height and the gap between tiles, in pixels. */
const TILE_HEIGHT = 54;
const TILE_GAP = 8;
/** At least this many rows of tiles stay in view before the page scrolls instead. */
const ROWS_KEPT = 3;
/**
 * The room the card's own parts take around the tiles: its padding, the
 * title, the description (one or two lines) and the hairline. An estimate on
 * purpose — the card clips, so a few pixels either way only move where the
 * list's edge falls.
 */
const HEAD_HEIGHT = 124;

/** The card's smallest height when `count` rules sit `columns` to a row. */
function smallestHeight(count: number, columns: number): number {
  const rows = Math.min(Math.ceil(count / columns), ROWS_KEPT);
  return HEAD_HEIGHT + rows * TILE_HEIGHT + (rows - 1) * TILE_GAP;
}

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
    <Box
      data-testid="bank-rules"
      sx={{
        mt: 3,
        p: 2,
        borderRadius: 2,
        // The ground and border of a bank's card (BankConnectionCard).
        border: "1px solid rgba(255,255,255,0.08)",
        bgcolor: "rgba(255,255,255,0.02)",
        // The card is a column whose last part, the tiles, takes what room is
        // left and scrolls. On the page it is the one part that may shrink
        // (BankPage's scroll region is a column too), down to `minHeight`.
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        flex: "0 1 auto",
        minHeight:
          sorted.length === 0
            ? "auto"
            : { xs: smallestHeight(sorted.length, COLUMNS.xs), md: smallestHeight(sorted.length, COLUMNS.md), xl: smallestHeight(sorted.length, COLUMNS.xl) },
      }}
    >
      {/* The head stays put: the title with how many rules there are, and what a rule is. */}
      <Box sx={{ flexShrink: 0 }}>
        <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
          <Typography sx={{ fontWeight: 800, fontSize: "1.05rem", color: "white" }}>Rules</Typography>
          {sorted.length > 0 && (
            <Typography data-testid="bank-rules-count" aria-label={`${sorted.length} ${sorted.length === 1 ? "rule" : "rules"}`} sx={{ fontSize: "0.8rem", fontWeight: 700, color: "text.disabled", fontVariantNumeric: "tabular-nums" }}>
              {sorted.length}
            </Typography>
          )}
        </Box>
        <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.25 }}>
          What happens to a transaction from someone the app has seen before. A rule is learned the first time you give
          an imported transaction a Plan item; change or delete one here.
        </Typography>
      </Box>

      {sorted.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.disabled", mt: 1.5, pt: 1.5, borderTop: "1px solid rgba(255,255,255,0.06)" }}>
          No rules yet. The first one is learned when you assign an imported transaction.
        </Typography>
      ) : (
        // The hairline belongs to the head (it does not scroll away); the tiles scroll under it.
        <Box sx={{ mt: 1.5, borderTop: "1px solid rgba(255,255,255,0.06)", flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" }}>
          <Box
            data-testid="bank-rules-list"
            sx={{
              flex: "1 1 auto",
              minHeight: 0,
              overflowY: "auto",
              pt: 1.5,
              // Room for the scrollbar, so it does not lie on the tiles' buttons.
              pr: 0.5,
              display: "grid",
              gridTemplateColumns: { xs: "minmax(0, 1fr)", md: `repeat(${COLUMNS.md}, minmax(0, 1fr))`, xl: `repeat(${COLUMNS.xl}, minmax(0, 1fr))` },
              gridAutoRows: `${TILE_HEIGHT}px`,
              gap: `${TILE_GAP}px`,
              alignContent: "start",
            }}
          >
            {sorted.map((rule) => {
              const target = ruleTarget(rule, itemName);
              const In = rule.direction === "IN";
              return (
                <Box
                  key={rule.id}
                  data-testid="bank-rule"
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 0.5,
                    minWidth: 0,
                    pl: 1.5,
                    pr: 0.5,
                    borderRadius: 1.5,
                    // A bank account tile's look.
                    border: "1px solid rgba(255,255,255,0.08)",
                    bgcolor: "rgba(15, 23, 42, 0.4)",
                  }}
                >
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    {/* Who. */}
                    <Typography sx={{ fontWeight: 700, fontSize: "0.88rem", lineHeight: 1.35, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {rule.merchantName}
                    </Typography>
                    {/* Which way the money goes, and what the rule does with it. */}
                    <Typography sx={{ fontSize: "0.76rem", lineHeight: 1.4, color: "text.disabled", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {In ? <CallReceivedIcon sx={{ fontSize: 12, mr: 0.5, verticalAlign: "-1px" }} /> : <CallMadeIcon sx={{ fontSize: 12, mr: 0.5, verticalAlign: "-1px" }} />}
                      <Box component="span">{ruleDirectionLabel(rule.direction)}</Box>
                      <Box component="span" sx={{ mx: 0.75 }}>
                        →
                      </Box>
                      <Box component="span" sx={{ fontSize: "0.8rem", fontWeight: target.tone === "item" ? 600 : 800, color: TARGET_COLOR[target.tone] }}>
                        {target.label}
                      </Box>
                    </Typography>
                  </Box>
                  <IconButton size="small" onClick={() => setEditing(rule)} aria-label={`Change the rule for ${rule.merchantName}`} sx={{ color: "primary.light", flexShrink: 0 }}>
                    <EditIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                  <IconButton size="small" onClick={() => setDeleting(rule)} aria-label={`Delete the rule for ${rule.merchantName}`} sx={{ color: "error.light", flexShrink: 0 }}>
                    <DeleteIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </Box>
              );
            })}
          </Box>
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
