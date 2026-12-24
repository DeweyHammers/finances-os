/**
 * PlanScreen — the Plan tab (plans/phone-app.md → "Screens" 2): the desktop's
 * Plan page for the current month, read-only, laid out for one hand.
 *
 * Top to bottom:
 *   - Ready to Assign, which stays at the top while the list scrolls;
 *   - one card per group: its name, what its envelopes hold together, and —
 *     while any of them is out of sync with the plan — how many;
 *   - in an open card one row per envelope: its name, under it what the
 *     desktop's label says in brackets ("$15.00 · 4th"), and at the right what
 *     is available — a mint pill when money is there, plain grey "$0.00" when
 *     not, a rose pill below zero (not what was assigned this month — the
 *     user asked for that line to go). A subsection is ONE block between the
 *     rows where the desktop has it: its heading (with its own total) and its
 *     envelopes share a violet rail down the left and sit on a light tint —
 *     the desktop's look, so it is plain which envelopes are in the
 *     subsection and which are not.
 *
 * The amber ⚠ is the desktop's "Out of sync with plan" badge, decided by the
 * same function; a tap on such a row shows the sentence the desktop keeps in
 * the badge's tooltip. A bill payment marked "not charged" says so in teal.
 *
 * Deliberately NOT here: Assign, Auto-assign, Sync Plan, Move money, the
 * "not charged" switch, reordering and adding. The phone changes nothing in
 * the Plan (plans/phone-app.md → "Decisions").
 *
 * Where the numbers come from: data/plan.ts, which only calls the desktop's
 * own calculations (renderer/lib/plan-model.ts).
 */
import { useState } from "react";
import { Box, ButtonBase, Collapse, Typography } from "@mui/material";
import CloudOffIcon from "@mui/icons-material/CloudOffOutlined";
import ArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import ArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import PlanIcon from "@mui/icons-material/DonutLargeOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmberRounded";
import { formatMoney } from "../../../../renderer/lib/cents";
import { SUBSECTION_HEADER_TINT, SUBSECTION_ITEMS_TINT, SUBSECTION_RAIL } from "../../../../renderer/lib/constants";
import { NOT_CHARGED_EXPLANATION, type ReadyToAssignState } from "../../../../renderer/lib/plan-model";
import { HAIRLINE_BORDER, UI, moneySx } from "../../../../renderer/lib/ui";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useToday } from "../../data/overview";
import { usePlan, type PlanGroupView, type PlanItemView, type PlanRowView, type PlanView } from "../../data/plan";
import {
  MAIN_PAD_TOP,
  MAIN_PAD_X,
  SCREEN_GAP,
  chevronSx,
  countPillSx,
  footNoteSx,
  moneyPillSx,
  nameSx,
  phoneCardSx,
  phoneHeadSx,
  subSx,
} from "../../ui";

/**
 * The desktop's "not charged" colour (BudgetTable.tsx → NO_CHARGE_COLOR). Not
 * one of the shared tokens; kept the desktop's, so the mark means the same
 * thing in both apps.
 */
const NOT_CHARGED = "#2dd4bf";
const NOT_CHARGED_SOFT = "#10292a";
const NOT_CHARGED_BORDER = "#1c5450";

// ── Ready to Assign ──────────────────────────────────────────────────────────

/**
 * The bar's three looks. Mint ground only while there is money to assign —
 * that is when the bar asks for something; with everything assigned it is a
 * plain card, and over-assigned it turns rose.
 */
const READY_LOOK: Record<ReadyToAssignState, { ground: string; border: string; label: string; amount: string }> = {
  balanced: { ground: UI.surface, border: UI.hairline, label: UI.textSecondary, amount: UI.textSecondary },
  "to-assign": { ground: UI.accentGround, border: UI.accentBorder, label: UI.accentTextSoft, amount: UI.accent },
  "over-assigned": { ground: UI.negativeSoft, border: UI.negativeBorder, label: UI.negativeTextSoft, amount: UI.negative },
};

/** "December 2026" from the Plan's month (a UTC first-of-month). */
const monthName = (month: Date) => month.toLocaleString("default", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Ready to Assign, pinned to the top of the scrolling page: the words left,
 * the amount right. Under the words, small: the month the Plan is for and the
 * pay week the ⚠ badges are judged against (their sentences name it: "funded
 * by Pay Week 3").
 */
function ReadyToAssign({ view }: { view: PlanView }) {
  const { cents, state, label } = view.readyToAssign;
  const look = READY_LOOK[state];
  const { month, periods, currentPayWeekIdx } = view.model;
  const payWeek = periods[currentPayWeekIdx]?.label ?? "Before the first payday";
  return (
    <Box
      sx={{
        position: "sticky",
        // MINUS main's padding: a sticky element stops at its scroller's
        // PADDING edge, so `top: 0` would leave a strip above the bar where
        // the rows scroll through (the forms' Save bar met the same thing at
        // the bottom).
        top: (theme) => theme.spacing(-MAIN_PAD_TOP),
        zIndex: 2,
        // Full width, and opaque: the page's own colour hides the rows behind.
        mx: -MAIN_PAD_X,
        mt: -MAIN_PAD_TOP,
        px: MAIN_PAD_X,
        pt: MAIN_PAD_TOP,
        // The bar keeps the gap to the first card inside itself, so rows
        // scrolling up disappear a little below it instead of touching it.
        pb: SCREEN_GAP,
        mb: -SCREEN_GAP,
        bgcolor: UI.canvas,
      }}
    >
      <Box
        data-testid="ready-to-assign"
        data-state={state}
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1.5,
          borderRadius: UI.radius.surface,
          px: 2,
          py: 1.25,
          bgcolor: look.ground,
          border: `1px solid ${look.border}`,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: "0.875rem", fontWeight: 500, color: look.label }}>{label}</Typography>
          <Typography sx={{ fontSize: "0.75rem", color: UI.textSecondary, mt: 0.125 }}>
            {monthName(month)} ·{" "}
            <Box component="span" data-testid="plan-pay-week">
              {payWeek}
            </Box>
          </Typography>
        </Box>
        <Typography data-testid="ready-amount" sx={{ ...moneySx, fontSize: "1.375rem", fontWeight: 700, letterSpacing: "-0.01em", lineHeight: 1.2, color: look.amount, flexShrink: 0 }}>
          {/* The words carry the sign ("Over-Assigned"), as on the desktop. */}
          {formatMoney(Math.abs(cents))}
        </Typography>
      </Box>
    </Box>
  );
}

// ── An envelope ──────────────────────────────────────────────────────────────

/**
 * What an envelope has available. Money that is there is a mint pill and a
 * hole (below zero) a rose one; an empty envelope is plain grey text with no
 * pill, so a card of mostly-empty envelopes is not a column of grey lozenges
 * and the ones that hold something stand out.
 */
function AvailablePill({ cents }: { cents: number }) {
  const look =
    cents === 0
      ? // The pill's box without its ground: the "$0.00" lines up with the pills above and below it.
        { ...moneyPillSx("neutral"), bgcolor: "transparent", color: UI.textMuted }
      : moneyPillSx(cents < 0 ? "negative" : "accent");
  return (
    <Box data-testid="row-available" sx={{ ...look, fontVariantNumeric: "tabular-nums" }}>
      {formatMoney(cents)}
    </Box>
  );
}

/** A sentence in a tinted box under a row: the ⚠'s explanation, or what "not charged" means. */
function Note({ tone, title, text, testId }: { tone: { ground: string; border: string; title: string }; title: string; text: string; testId: string }) {
  return (
    <Box data-testid={testId} sx={{ mt: 1, px: 1.5, py: 1.25, borderRadius: UI.radius.control, border: `1px solid ${tone.border}`, bgcolor: tone.ground }}>
      <Typography sx={{ fontSize: "0.8125rem", fontWeight: 600, color: tone.title }}>{title}</Typography>
      <Typography sx={{ fontSize: "0.8125rem", lineHeight: 1.45, mt: 0.25, color: UI.text }}>{text}</Typography>
    </Box>
  );
}

const WARNING_NOTE = { ground: UI.warningGround, border: UI.warningBorder, title: UI.warning };
const NOT_CHARGED_NOTE = { ground: NOT_CHARGED_SOFT, border: NOT_CHARGED_BORDER, title: NOT_CHARGED };

/**
 * One envelope: its name, a grey second line with the amount and the due day
 * when it has them, and the Available pill. A row that has something to
 * explain (a ⚠, or a payment marked not charged) is a button — a tap opens
 * the explanation, another closes it.
 *
 * Until 0.15.6 a small "Assigned $…" line sat under the label. The user
 * asked for it to go from the phone's Plan (Dec 6 2026) — don't bring it
 * back.
 */
function EnvelopeRow({ envelope, inset }: { envelope: PlanItemView; inset?: boolean }) {
  const [open, setOpen] = useState(false);
  const { item, name, detail, badge, notCharged } = envelope;
  const explains = badge.showOutOfSync || notCharged !== null;
  // Inside a subsection the row starts a little further in, beside the rail.
  const rowSx = { width: "100%", pl: inset ? 1.75 : 2, pr: 2, py: 1.375, minHeight: 52, display: "block", textAlign: "left" } as const;

  const body = (
    // The pill stays up beside the name: a second line, "not charged" and an
    // opened explanation grow downwards under the name only.
    <Box sx={{ width: "100%", display: "flex", alignItems: "center", gap: 1.5 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box data-testid="row-label">
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            {/* The name may wrap: an ellipsis would hide which envelope it is. */}
            <Typography sx={{ ...nameSx, overflowWrap: "anywhere" }}>{name}</Typography>
            {badge.showOutOfSync && (
              <Box data-testid="row-warning" role="img" aria-label="Out of sync with plan" sx={{ display: "flex", flexShrink: 0, color: UI.warning }}>
                <WarningAmberIcon sx={{ fontSize: 18 }} />
              </Box>
            )}
          </Box>
          {detail && <Typography sx={subSx}>{detail}</Typography>}
        </Box>
        {notCharged && (
          <Typography data-testid="row-not-charged" sx={{ fontSize: "0.8125rem", fontWeight: 500, color: NOT_CHARGED }}>
            {notCharged}
          </Typography>
        )}
      </Box>
      <AvailablePill cents={item.availableCents} />
    </Box>
  );

  if (!explains) {
    return (
      <Box data-testid="plan-row" data-item={item.id} sx={rowSx}>
        {body}
      </Box>
    );
  }
  return (
    <ButtonBase data-testid="plan-row" data-item={item.id} aria-expanded={open} onClick={() => setOpen((was) => !was)} sx={rowSx}>
      {body}
      {/* Under the whole row, the pill's column included: the sentence needs the width. */}
      <Collapse in={open} unmountOnExit>
        {badge.showOutOfSync && <Note testId="row-note" tone={WARNING_NOTE} title="Out of sync with plan" text={badge.sentence} />}
        {notCharged && <Note testId="row-not-charged-note" tone={NOT_CHARGED_NOTE} title="Not charged" text={NOT_CHARGED_EXPLANATION} />}
      </Collapse>
    </ButtonBase>
  );
}

// ── A group ──────────────────────────────────────────────────────────────────

/**
 * A subsection as ONE block, the desktop's look (renderer/lib/constants.ts →
 * SUBSECTION_RAIL): a violet rail down the left of its heading AND its
 * envelopes, and a light tint behind both. Before Dec 2026 it was a heading
 * followed by slightly indented rows, and where the subsection ended was a
 * guess (the same complaint the desktop's Plan had).
 *
 * The block runs the card's full width, so its Available pills stand in ONE
 * column with the rows outside it; only the left edge moves in, by the rail.
 *
 * The phone only reads the Plan, so there is no arrow and nothing to drag: an
 * empty subsection just says so.
 */
function SubsectionBlock({ row }: { row: Extract<PlanRowView, { kind: "subsection" }> }) {
  return (
    <Box data-testid="plan-subsection-block" data-subsection={row.id} sx={{ borderLeft: `2px solid ${SUBSECTION_RAIL}` }}>
      {/* The heading: the name in the rail's colour, and what the envelopes hold together. */}
      <Box
        data-testid="plan-subsection"
        sx={{ pl: 1.75, pr: 2, py: 1, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2, bgcolor: SUBSECTION_HEADER_TINT }}
      >
        <Typography sx={{ fontSize: "0.8125rem", fontWeight: 600, color: UI.personalTextSoft, overflowWrap: "anywhere" }}>{row.name}</Typography>
        {/* In the pills' column: the same right inset as a pill's text (16px + the pill's own 10px). */}
        <Typography sx={{ ...moneySx, fontSize: "0.8125rem", color: UI.textSecondary, whiteSpace: "nowrap", pr: 1.25 }}>
          {formatMoney(row.availableCents)}
        </Typography>
      </Box>
      {/* Its envelopes, beside the same rail. */}
      <Box data-testid="plan-subsection-rows" sx={{ bgcolor: SUBSECTION_ITEMS_TINT }}>
        {row.items.length === 0 && <Typography sx={{ ...subSx, pl: 1.75, pr: 2, py: 1.5 }}>Nothing in it yet.</Typography>}
        {row.items.map((envelope) => (
          <Box key={envelope.item.id} sx={{ borderTop: HAIRLINE_BORDER }}>
            <EnvelopeRow envelope={envelope} inset />
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/** A group as a card. Its head opens and closes it; a closed card still says how many envelopes need a look. */
function GroupCard({ group, open, onToggle }: { group: PlanGroupView; open: boolean; onToggle: () => void }) {
  const Arrow = open ? ArrowDownIcon : ArrowRightIcon;
  return (
    <Box data-testid="plan-group" data-group={group.id} data-expanded={open ? "true" : "false"} sx={phoneCardSx}>
      <ButtonBase aria-expanded={open} onClick={onToggle} sx={{ ...phoneHeadSx, justifyContent: "flex-start", width: "100%", gap: 1, textAlign: "left" }}>
        <Arrow sx={chevronSx} />
        <Typography component="span" sx={{ fontSize: "1rem", fontWeight: 600, minWidth: 0, overflowWrap: "anywhere" }}>
          {group.name}
        </Typography>
        {group.outOfSyncCount > 0 && (
          <Box data-testid="group-warnings" aria-label={`${group.outOfSyncCount} out of sync with plan`} sx={countPillSx("warning")}>
            {group.outOfSyncCount}
          </Box>
        )}
        <Typography component="span" data-testid="group-total" sx={{ ...moneySx, fontSize: "1rem", ml: "auto", pl: 1, whiteSpace: "nowrap" }}>
          {formatMoney(group.availableCents)}
        </Typography>
      </ButtonBase>

      <Collapse in={open} unmountOnExit>
        <Box data-testid="group-rows">
          {group.rows.length === 0 && (
            <Typography sx={{ ...subSx, px: 2, py: 1.75, borderTop: HAIRLINE_BORDER }}>No envelopes in this group yet.</Typography>
          )}
          {group.rows.map((row) => (
            <Box key={row.id} sx={{ borderTop: HAIRLINE_BORDER }}>
              {row.kind === "item" ? <EnvelopeRow envelope={row.item} /> : <SubsectionBlock row={row} />}
            </Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  );
}

// ── The screen ───────────────────────────────────────────────────────────────

export function PlanScreen() {
  const today = useToday();
  const { loading, failed, empty, view } = usePlan(today);
  // Groups start open; this remembers the ones the user closed (until the tab is left).
  const [closed, setClosed] = useState<Record<string, boolean>>({});

  if (failed) {
    return <ScreenMessage icon={<CloudOffIcon />} title="Could not read your Plan" text="The database did not answer. Tap the status line below to try again." />;
  }
  if (loading || !view) return <SkeletonRows rows={6} />;
  if (empty) {
    return (
      <ScreenMessage
        icon={<PlanIcon />}
        title="Build your Plan"
        text="The Plan is a zero-based budget: every dollar from your paycheck gets a job. Create your groups and envelopes in the desktop app, on the Plan page — they show up here."
      />
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: SCREEN_GAP }}>
      <ReadyToAssign view={view} />
      {view.groups.map((group) => (
        <GroupCard
          key={group.id}
          group={group}
          open={!closed[group.id]}
          onToggle={() => setClosed((was) => ({ ...was, [group.id]: !was[group.id] }))}
        />
      ))}
      <Typography sx={footNoteSx}>Money is assigned and moved in the desktop app.</Typography>
    </Box>
  );
}
