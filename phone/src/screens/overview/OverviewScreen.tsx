/**
 * OverviewScreen — the Overview tab (plans/phone-app.md → "Screens" 1): the
 * desktop's Overview page, read-only, laid out for one hand.
 *
 * Top to bottom:
 *   - the month picker (‹ November 2026 ›);
 *   - the three summary numbers as one row (Bills and Personal per month,
 *     Yearly costs per year) with the month's surplus under them;
 *   - the month picture: one bar per pay week, in calendar order, the same
 *     component as on the desktop (renderer/components/shared/PayWeekBars.tsx:
 *     bills, personal items and what is left of each paycheck). The bar that
 *     covers today reads "Now" and is the one picked when the tab opens; a tap
 *     picks another;
 *   - the picked pay week: what is left over, its bills, its personal items
 *     (WeekCard.tsx).
 *
 * Until the graphite redesign (Dec 23 2026) every pay week was a card that
 * opened and closed, today's first. One week at a time is the mock-up's
 * layout: the screen is one week long instead of five cards long, and the
 * week's left-over can be the biggest number on it.
 *
 * Deliberately NOT here: Optimize, the "plan is out of date" alert and the
 * surplus-target editor. The phone never changes the plan — it shows the one
 * the desktop keeps current by itself.
 *
 * Where the numbers come from: data/overview.ts, which only calls the
 * desktop's own calculations (renderer/lib/overview-model.ts).
 */
import { useState } from "react";
import { Box, ButtonBase, IconButton, Typography } from "@mui/material";
// Not ChevronLeft / ChevronRight: the desktop hides those two icons globally,
// and the phone keeps to the same pair so shared habits stay shared.
import NavigateBeforeIcon from "@mui/icons-material/NavigateBefore";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWalletOutlined";
import CloudOffIcon from "@mui/icons-material/CloudOffOutlined";
import { PayWeekBars, PayWeekLegend } from "../../../../renderer/components/shared/PayWeekBars";
import { HAIRLINE_BORDER, UI, moneySx } from "../../../../renderer/lib/ui";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { shiftMonth, useOverview, useToday, type MonthRef, type OverviewModel } from "../../data/overview";
import { SCREEN_GAP, phoneCardSx, subSx } from "../../ui";
import { WeekCard, dollars } from "./WeekCard";

const sameMonth = (a: MonthRef, b: MonthRef) => a.year === b.year && a.month === b.month;

/** "November 2026". */
const monthName = ({ year, month }: MonthRef) => new Date(year, month, 1).toLocaleString("default", { month: "long", year: "numeric" });

/**
 * ‹ November 2026 ›, with a line under the name that says where that month
 * stands: "Current month", "Current pay week" (the first days of a month,
 * while today's pay week still belongs to the month before) or, anywhere
 * else, "Tap for today" — a tap on the name goes back.
 */
function MonthPicker({
  viewed,
  home,
  today,
  onChange,
  onHome,
}: {
  viewed: MonthRef;
  home: MonthRef;
  today: Date;
  onChange: (month: MonthRef) => void;
  onHome: () => void;
}) {
  const calendar: MonthRef = { year: today.getFullYear(), month: today.getMonth() };
  const atHome = sameMonth(viewed, home);
  const hint = sameMonth(viewed, calendar) ? "Current month" : atHome ? "Current pay week" : "Tap for today";

  const arrowSx = { width: 48, height: 48, color: UI.textSecondary };
  return (
    <Box sx={{ ...phoneCardSx, display: "flex", alignItems: "center", justifyContent: "space-between", px: 0.5 }}>
      <IconButton aria-label="Previous month" onClick={() => onChange(shiftMonth(viewed, -1))} sx={arrowSx}>
        <NavigateBeforeIcon sx={{ fontSize: 24 }} />
      </IconButton>
      <ButtonBase
        data-testid="month-label"
        aria-label={atHome ? monthName(viewed) : `${monthName(viewed)}. Back to today`}
        onClick={onHome}
        disabled={atHome}
        sx={{ flex: 1, minHeight: 56, borderRadius: UI.radius.control, display: "flex", flexDirection: "column", justifyContent: "center" }}
      >
        <Typography sx={{ fontSize: "1rem", fontWeight: 600, lineHeight: 1.25 }}>{monthName(viewed)}</Typography>
        {/* Bright while the month is where today is; grey when the line is an offer to go back there. */}
        <Typography sx={{ fontSize: "0.75rem", fontWeight: 500, color: atHome || sameMonth(viewed, calendar) ? UI.text : UI.textSecondary, mt: 0.125 }}>
          {hint}
        </Typography>
      </ButtonBase>
      <IconButton aria-label="Next month" onClick={() => onChange(shiftMonth(viewed, 1))} sx={arrowSx}>
        <NavigateNextIcon sx={{ fontSize: 24 }} />
      </IconButton>
    </Box>
  );
}

/**
 * One of the three summary numbers. The dot is the colour the thing has
 * everywhere else (the month picture, the desktop's tiles).
 */
function SummaryNumber({ label, amount, per, color }: { label: string; amount: number; per: string; color: string }) {
  return (
    <Box data-testid={`summary-${label.toLowerCase()}`} sx={{ minWidth: 0 }}>
      <Typography sx={{ ...subSx, mt: 0, display: "flex", alignItems: "center", gap: 0.75 }}>
        <Box component="span" sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: color, flexShrink: 0 }} />
        {label}
      </Typography>
      <Typography sx={{ ...moneySx, fontSize: "1.0625rem", whiteSpace: "nowrap" }}>{dollars(amount)}</Typography>
      <Typography sx={{ fontSize: "0.75rem", color: UI.textMuted }}>{per}</Typography>
    </Box>
  );
}

/** The three summary numbers in one row, and what the month leaves over. */
function Summary({ model }: { model: OverviewModel }) {
  const { totals, monthSurplus } = model;
  return (
    <Box sx={phoneCardSx}>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1, px: 2, py: 1.75 }}>
        <SummaryNumber label="Bills" amount={totals.billsMonthly} per="per month" color={UI.bills} />
        <SummaryNumber label="Personal" amount={totals.personalMonthly} per="per month" color={UI.personal} />
        <SummaryNumber label="Yearly" amount={totals.yearly} per="per year" color={UI.yearly} />
      </Box>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2, px: 2, py: 1.5, borderTop: HAIRLINE_BORDER }}>
        <Typography sx={{ fontSize: "0.875rem", color: UI.textSecondary }}>Surplus this month</Typography>
        <Typography data-testid="month-surplus" sx={{ ...moneySx, fontSize: "1rem", color: monthSurplus < 0 ? UI.negative : UI.accentText }}>
          {dollars(monthSurplus)}
        </Typography>
      </Box>
      {/* A split-monthly item the month has no room for: how much was left out of the weeks. */}
      {model.unplacedNote && (
        <Box data-testid="overview-unplaced" sx={{ px: 2, pb: 1.5, color: UI.warning, fontSize: "0.875rem" }}>
          {model.unplacedNote}
        </Box>
      )}
    </Box>
  );
}

export function OverviewScreen() {
  const today = useToday();
  // The month the user picked; null = wherever today's pay week is.
  const [picked, setPicked] = useState<MonthRef | null>(null);
  // The pay week the user picked, remembered WITH its month: a week picked in
  // November is not "still picked" in December, which opens on its own
  // current (or first) week again.
  const [pickedWeek, setPickedWeek] = useState<{ monthKey: string; periodKey: string } | null>(null);
  const { loading, failed, noIncome, viewed, home, model } = useOverview(picked, today);

  if (failed) {
    return <ScreenMessage icon={<CloudOffIcon />} title="Could not read your Overview" text="The database did not answer. Tap the status line below to try again." />;
  }
  if (noIncome) {
    return (
      <ScreenMessage
        icon={<AccountBalanceWalletIcon />}
        title="No income added yet"
        text="Add your income in the desktop app, on the Income page. The Overview needs a payday to lay out your pay weeks."
      />
    );
  }

  // The week on screen: the user's pick in this month, else the pay week that covers today, else the month's first.
  const ownPick = model && pickedWeek && pickedWeek.monthKey === model.view.monthKey ? model.weeks.find((candidate) => candidate.period.key === pickedWeek.periodKey) : undefined;
  const week = model ? (ownPick ?? model.currentWeek ?? model.weeks[0]) : undefined;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: SCREEN_GAP }}>
      {/* The picker stays up while a month's rows load, so the arrows can be tapped again right away. */}
      <MonthPicker viewed={viewed} home={home} today={today} onChange={setPicked} onHome={() => setPicked(null)} />
      {loading || !model ? (
        <SkeletonRows rows={5} />
      ) : (
        <>
          <Summary model={model} />
          {week && (
            <>
              <Box data-testid="month-picture" sx={{ ...phoneCardSx, p: 0.75 }}>
                <PayWeekBars compact weeks={model.weeks} pickedKey={week.period.key} onPick={(periodKey) => setPickedWeek({ monthKey: model.view.monthKey, periodKey })} />
                <Box sx={{ display: "flex", justifyContent: "center", pt: 1, pb: 0.75 }}>
                  <PayWeekLegend />
                </Box>
              </Box>
              {/* The key: a split bill's opened sentence belongs to the week it was opened in. */}
              <WeekCard key={`${model.view.monthKey}-${week.period.key}`} week={week} />
            </>
          )}
        </>
      )}
    </Box>
  );
}
