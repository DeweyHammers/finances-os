/**
 * PlanScreen — the Plan tab (plans/phone-app.md → "Screens" 2): the desktop's
 * Plan page for the current month, read-only, laid out for one hand.
 *
 * Top to bottom:
 *   - Ready to Assign, which stays at the top while the list scrolls;
 *   - one card per group: its name, what its envelopes hold together, and —
 *     while any of them is out of sync with the plan — how many;
 *   - in an open card one row per envelope: the desktop row's label
 *     ("Streaming ($15.00 - 4th)") and what is available as the desktop's
 *     coloured pill (not what was assigned this month — the user asked for
 *     that line to go). A subsection is ONE block
 *     between the rows where the desktop has it: its small heading (with its
 *     own total) and its envelopes share a rail down the left and sit on a
 *     light tint — the desktop's look, so it is plain which envelopes are in
 *     the subsection and which are not.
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
import CloudOffIcon from "@mui/icons-material/CloudOff";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import PieChartIcon from "@mui/icons-material/PieChart";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { formatMoney } from "../../../../renderer/lib/cents";
import { SUBSECTION_HEADER_TINT, SUBSECTION_ITEMS_TINT, SUBSECTION_RAIL } from "../../../../renderer/lib/constants";
import { NOT_CHARGED_EXPLANATION, type ReadyToAssignState } from "../../../../renderer/lib/plan-model";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useToday } from "../../data/overview";
import { usePlan, type PlanGroupView, type PlanItemView, type PlanRowView, type PlanView } from "../../data/plan";

const RED = "#f43f5e";
const GREEN = "#3DBC83";
/** The desktop's warning colour (TOOLTIP_AMBER). */
const AMBER = "#fbbf24";
/** The desktop's "not charged" colour (NO_CHARGE_COLOR). */
const TEAL = "#2dd4bf";
const HAIRLINE = "1px solid rgba(148, 163, 184, 0.14)";

/**
 * `main`'s padding (App.tsx: px 2, pt 2), which the sticky bar has to undo:
 * a sticky element stops at its scroller's PADDING edge, so `top: 0` would
 * leave a 16px strip above the bar where the rows scroll through (the Save
 * bar of the transaction form met the same thing at the bottom).
 */
const MAIN_PADDING = 2;

// ── Ready to Assign ──────────────────────────────────────────────────────────

/** The desktop pill's three looks (ReadyToAssignPill.tsx), on an opaque ground so rows can scroll under it. */
const READY_COLORS: Record<ReadyToAssignState, { tint: string; border: string; amount: string }> = {
  balanced: { tint: "rgba(255, 255, 255, 0.05)", border: "rgba(255, 255, 255, 0.1)", amount: "#cbd5e1" },
  "to-assign": { tint: "rgba(61, 188, 131, 0.18)", border: "rgba(61, 188, 131, 0.45)", amount: "#ffffff" },
  "over-assigned": { tint: "rgba(244, 63, 94, 0.15)", border: "rgba(244, 63, 94, 0.45)", amount: "#ffffff" },
};

/** "December 2026" from the Plan's month (a UTC first-of-month). */
const monthName = (month: Date) => month.toLocaleString("default", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Ready to Assign, pinned to the top of the scrolling page. Under the amount:
 * the month the Plan is for and the pay week the ⚠ badges are judged against
 * (their sentences name it: "funded by Pay Week 3").
 */
function ReadyToAssign({ view }: { view: PlanView }) {
  const { cents, state, label } = view.readyToAssign;
  const colors = READY_COLORS[state];
  const { month, periods, currentPayWeekIdx } = view.model;
  const payWeek = periods[currentPayWeekIdx]?.label ?? "Before the first payday";
  return (
    <Box
      sx={{
        position: "sticky",
        top: (theme) => theme.spacing(-MAIN_PADDING),
        zIndex: 2,
        // Full width, and opaque: the page's own colour hides the rows behind.
        mx: -MAIN_PADDING,
        mt: -MAIN_PADDING,
        px: MAIN_PADDING,
        pt: MAIN_PADDING,
        pb: 1.25,
        bgcolor: "background.default",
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
          borderRadius: 2,
          px: 2,
          py: 1.25,
          // The tint over the paper colour, so the bar is not see-through.
          background: (theme) => `linear-gradient(${colors.tint}, ${colors.tint}), ${theme.palette.background.paper}`,
          border: `1px solid ${colors.border}`,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography data-testid="ready-amount" sx={{ fontSize: "1.45rem", fontWeight: 800, lineHeight: 1.15, color: colors.amount, fontVariantNumeric: "tabular-nums" }}>
            {/* The words carry the sign ("Over-Assigned"), as on the desktop. */}
            {formatMoney(Math.abs(cents))}
          </Typography>
          <Typography sx={{ fontSize: "0.7rem", fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "text.secondary" }}>
            {label}
          </Typography>
        </Box>
        <Box sx={{ textAlign: "right", flexShrink: 0 }}>
          <Typography sx={{ fontSize: "0.86rem", fontWeight: 700 }}>{monthName(month)}</Typography>
          <Typography data-testid="plan-pay-week" sx={{ fontSize: "0.74rem", color: "text.secondary" }}>
            {payWeek}
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}

// ── An envelope ──────────────────────────────────────────────────────────────

/**
 * The Available pill's height in px, which the label's first line takes too:
 * a row is usually ONE line now (label left, pill right), and the label's
 * text is shorter than the pill, so without this it sat 4px above the pill's
 * middle. The row itself stays top-aligned — a wrapped label, "not charged"
 * and an opened explanation grow downwards while the pill stays up beside
 * the first line.
 */
const PILL_HEIGHT = 29;

/** What an envelope has available: the desktop's pill (AvailableCell.tsx) — red below zero, green above, plain at zero. */
function AvailablePill({ cents }: { cents: number }) {
  const look =
    cents < 0
      ? { bg: "rgba(244, 63, 94, 0.15)", text: RED }
      : cents === 0
        ? { bg: "rgba(255, 255, 255, 0.04)", text: "text.secondary" }
        : { bg: "rgba(61, 188, 131, 0.15)", text: GREEN };
  return (
    <Box
      data-testid="row-available"
      sx={{ flexShrink: 0, minHeight: PILL_HEIGHT, display: "flex", alignItems: "center", bgcolor: look.bg, borderRadius: "999px", px: 1.25, py: 0.4 }}
    >
      <Typography sx={{ fontSize: "0.92rem", fontWeight: 800, color: look.text, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
        {formatMoney(cents)}
      </Typography>
    </Box>
  );
}

/** A sentence in a tinted box under a row: the ⚠'s explanation, or what "not charged" means. */
function Note({ color, title, text, testId }: { color: string; title: string; text: string; testId: string }) {
  return (
    <Box data-testid={testId} sx={{ mt: 0.75, px: 1.25, py: 1, borderRadius: 1.5, border: `1px solid ${color}55`, bgcolor: `${color}14` }}>
      <Typography sx={{ fontSize: "0.78rem", fontWeight: 800, color }}>{title}</Typography>
      <Typography sx={{ fontSize: "0.8rem", mt: 0.25, opacity: 0.9 }}>{text}</Typography>
    </Box>
  );
}

/**
 * One envelope: its label and the Available pill, nothing else. A row that
 * has something to explain (a ⚠, or a payment marked not charged) is a
 * button — a tap opens the explanation, another closes it.
 *
 * Until 0.15.6 a small "Assigned $…" line sat under the label. The user
 * asked for it to go from the phone's Plan (Dec 6 2026) — don't bring it
 * back. The row is laid out for a second line all the same: "not charged"
 * and the explanations still go under the label.
 */
function EnvelopeRow({ envelope }: { envelope: PlanItemView }) {
  const [open, setOpen] = useState(false);
  const { item, label, badge, notCharged } = envelope;
  const explains = badge.showOutOfSync || notCharged !== null;

  const body = (
    <Box sx={{ width: "100%", display: "flex", alignItems: "flex-start", gap: 1.5, py: 1 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box data-testid="row-label" sx={{ minHeight: PILL_HEIGHT, display: "flex", alignItems: "center", gap: 0.75 }}>
          {/* The label may wrap: its amount and due day are the point, an ellipsis would hide them. */}
          <Typography sx={{ fontSize: "0.95rem", fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}>{label}</Typography>
          {badge.showOutOfSync && (
            <Box data-testid="row-warning" role="img" aria-label="Out of sync with plan" sx={{ display: "flex", flexShrink: 0, color: AMBER }}>
              <WarningAmberIcon sx={{ fontSize: 18 }} />
            </Box>
          )}
        </Box>
        {notCharged && (
          <Typography data-testid="row-not-charged" sx={{ fontSize: "0.78rem", fontWeight: 700, color: TEAL }}>
            {notCharged}
          </Typography>
        )}
        {explains && (
          <Collapse in={open} unmountOnExit>
            {badge.showOutOfSync && <Note testId="row-note" color={AMBER} title="Out of sync with plan" text={badge.sentence} />}
            {notCharged && <Note testId="row-not-charged-note" color={TEAL} title="Not charged" text={NOT_CHARGED_EXPLANATION} />}
          </Collapse>
        )}
      </Box>
      <AvailablePill cents={item.availableCents} />
    </Box>
  );

  if (!explains) {
    return (
      <Box data-testid="plan-row" data-item={item.id}>
        {body}
      </Box>
    );
  }
  return (
    <ButtonBase
      data-testid="plan-row"
      data-item={item.id}
      aria-expanded={open}
      onClick={() => setOpen((was) => !was)}
      sx={{ width: "100%", minHeight: 48, textAlign: "left", display: "block", borderRadius: 1 }}
    >
      {body}
    </ButtonBase>
  );
}

// ── A group ──────────────────────────────────────────────────────────────────

/**
 * How far a subsection's block reaches into the card's side padding on the
 * right. Its tint then runs a little past the Available pills, while the
 * pills themselves stay in one column with the rows outside the block (the
 * block gives the same amount back as its own padding).
 */
const SUBSECTION_OVERHANG = 1;

/**
 * A subsection as ONE block, the desktop's look (renderer/lib/constants.ts →
 * SUBSECTION_RAIL): a rail down the left of its heading AND its envelopes, a
 * light tint behind the heading and a fainter one behind the envelopes, and a
 * little room above and below. Before Dec 2026 it was a heading followed by
 * slightly indented rows, and where the subsection ended was a guess (the
 * same complaint the desktop's Plan had).
 *
 * The phone only reads the Plan, so there is no arrow and nothing to drag: an
 * empty subsection just says so.
 */
function SubsectionBlock({ row }: { row: Extract<PlanRowView, { kind: "subsection" }> }) {
  const side = { pl: 1.5, pr: SUBSECTION_OVERHANG };
  return (
    <Box
      data-testid="plan-subsection-block"
      data-subsection={row.id}
      sx={{ my: 1, mr: -SUBSECTION_OVERHANG, borderLeft: `2px solid ${SUBSECTION_RAIL}`, borderRadius: "0 6px 6px 0", overflow: "hidden" }}
    >
      {/* The heading: small caps name, and what the envelopes hold together. */}
      <Box
        data-testid="plan-subsection"
        sx={{ ...side, display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2, py: 0.75, bgcolor: SUBSECTION_HEADER_TINT }}
      >
        <Typography sx={{ fontSize: "0.68rem", fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase", color: "primary.light", overflowWrap: "anywhere" }}>
          {row.name}
        </Typography>
        <Typography sx={{ fontSize: "0.8rem", fontWeight: 700, color: "text.secondary", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
          {formatMoney(row.availableCents)}
        </Typography>
      </Box>
      {/* Its envelopes, beside the same rail. */}
      <Box data-testid="plan-subsection-rows" sx={{ ...side, bgcolor: SUBSECTION_ITEMS_TINT }}>
        {row.items.length === 0 && (
          <Typography sx={{ fontSize: "0.82rem", fontStyle: "italic", color: "text.secondary", py: 1 }}>Nothing in it yet.</Typography>
        )}
        {row.items.map((envelope, index) => (
          <Box key={envelope.item.id} sx={{ borderTop: index === 0 ? "none" : HAIRLINE }}>
            <EnvelopeRow envelope={envelope} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/** A group as a card. Its head opens and closes it; a closed card still says how many envelopes need a look. */
function GroupCard({ group, open, onToggle }: { group: PlanGroupView; open: boolean; onToggle: () => void }) {
  return (
    <Box
      data-testid="plan-group"
      data-group={group.id}
      data-expanded={open ? "true" : "false"}
      sx={{ borderRadius: 2, bgcolor: "background.paper", border: "1px solid rgba(148, 163, 184, 0.14)", overflow: "hidden" }}
    >
      <ButtonBase
        aria-expanded={open}
        onClick={onToggle}
        sx={{ width: "100%", minHeight: 56, pl: 2, pr: 1, py: 1, display: "flex", alignItems: "center", gap: 1, textAlign: "left" }}
      >
        <Typography sx={{ flex: 1, minWidth: 0, fontSize: "1rem", fontWeight: 800, overflowWrap: "anywhere" }}>{group.name}</Typography>
        {group.outOfSyncCount > 0 && (
          <Box
            data-testid="group-warnings"
            aria-label={`${group.outOfSyncCount} out of sync with plan`}
            sx={{ display: "flex", alignItems: "center", gap: 0.4, px: 0.9, py: 0.25, borderRadius: "999px", bgcolor: `${AMBER}1f`, color: AMBER, flexShrink: 0 }}
          >
            <WarningAmberIcon sx={{ fontSize: 15 }} />
            <Typography sx={{ fontSize: "0.78rem", fontWeight: 800 }}>{group.outOfSyncCount}</Typography>
          </Box>
        )}
        <Typography data-testid="group-total" sx={{ fontSize: "0.95rem", fontWeight: 800, color: "text.secondary", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
          {formatMoney(group.availableCents)}
        </Typography>
        <ExpandMoreIcon sx={{ color: "text.secondary", flexShrink: 0, transition: "transform 150ms", transform: open ? "rotate(180deg)" : "none" }} />
      </ButtonBase>

      <Collapse in={open} unmountOnExit>
        <Box data-testid="group-rows" sx={{ px: 2, pb: 1, borderTop: HAIRLINE }}>
          {group.rows.length === 0 && (
            <Typography sx={{ fontSize: "0.86rem", color: "text.secondary", py: 1.5 }}>No envelopes in this group yet.</Typography>
          )}
          {group.rows.map((row, index) =>
            row.kind === "item" ? (
              <Box key={row.id} sx={{ borderTop: index === 0 ? "none" : HAIRLINE }}>
                <EnvelopeRow envelope={row.item} />
              </Box>
            ) : (
              <Box key={row.id} sx={{ borderTop: index === 0 ? "none" : HAIRLINE }}>
                <SubsectionBlock row={row} />
              </Box>
            ),
          )}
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
        icon={<PieChartIcon />}
        title="Build your Plan"
        text="The Plan is a zero-based budget: every dollar from your paycheck gets a job. Create your groups and envelopes in the desktop app, on the Plan page — they show up here."
      />
    );
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <ReadyToAssign view={view} />
      {view.groups.map((group) => (
        <GroupCard
          key={group.id}
          group={group}
          open={!closed[group.id]}
          onToggle={() => setClosed((was) => ({ ...was, [group.id]: !was[group.id] }))}
        />
      ))}
      <Typography sx={{ fontSize: "0.76rem", color: "text.secondary", textAlign: "center", px: 2, py: 0.5 }}>
        Money is assigned and moved in the desktop app.
      </Typography>
    </Box>
  );
}
