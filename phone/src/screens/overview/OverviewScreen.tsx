/**
 * OverviewScreen — the Overview tab (plans/phone-app.md → "Screens" 1): the
 * desktop's Overview page, read-only, laid out for one hand.
 *
 * Top to bottom:
 *   - the month picker (‹ November 2026 ›);
 *   - the three summary numbers as one row (Bills and Personal per month,
 *     Yearly costs per year) with the month's surplus under them;
 *   - the pay week that covers today, first and open;
 *   - the month's other pay weeks, one line each, a tap opens one.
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
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWallet";
import CloudOffIcon from "@mui/icons-material/CloudOff";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { shiftMonth, useOverview, useToday, type MonthRef, type OverviewModel } from "../../data/overview";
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

  const arrowSx = { width: 48, height: 48, color: "primary.light" };
  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", bgcolor: "background.paper", borderRadius: 2, px: 0.5 }}>
      <IconButton aria-label="Previous month" onClick={() => onChange(shiftMonth(viewed, -1))} sx={arrowSx}>
        <NavigateBeforeIcon sx={{ fontSize: 28 }} />
      </IconButton>
      <ButtonBase
        data-testid="month-label"
        aria-label={atHome ? monthName(viewed) : `${monthName(viewed)}. Back to today`}
        onClick={onHome}
        disabled={atHome}
        sx={{ flex: 1, minHeight: 56, borderRadius: 1.5, display: "flex", flexDirection: "column", justifyContent: "center" }}
      >
        <Typography sx={{ fontSize: "1.05rem", fontWeight: 800, lineHeight: 1.2 }}>{monthName(viewed)}</Typography>
        <Typography sx={{ fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase", color: atHome || sameMonth(viewed, calendar) ? "primary.light" : "text.secondary", mt: 0.25 }}>
          {hint}
        </Typography>
      </ButtonBase>
      <IconButton aria-label="Next month" onClick={() => onChange(shiftMonth(viewed, 1))} sx={arrowSx}>
        <NavigateNextIcon sx={{ fontSize: 28 }} />
      </IconButton>
    </Box>
  );
}

/** One of the three summary numbers. The colours are the desktop tiles'. */
function SummaryNumber({ label, amount, per, color }: { label: string; amount: number; per: string; color: string }) {
  return (
    <Box data-testid={`summary-${label.toLowerCase()}`} sx={{ flex: 1, minWidth: 0, textAlign: "center" }}>
      <Typography sx={{ fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.1em", color: "text.secondary" }}>{label.toUpperCase()}</Typography>
      <Typography sx={{ fontSize: "1rem", fontWeight: 800, color, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{dollars(amount)}</Typography>
      <Typography sx={{ fontSize: "0.66rem", color: "text.secondary" }}>{per}</Typography>
    </Box>
  );
}

/** The three summary numbers in one row, and what the month leaves over. */
function Summary({ model }: { model: OverviewModel }) {
  const { totals, monthSurplus } = model;
  return (
    <Box sx={{ bgcolor: "background.paper", borderRadius: 2, px: 1, pt: 1.5 }}>
      <Box sx={{ display: "flex", gap: 0.5, pb: 1.5 }}>
        <SummaryNumber label="Bills" amount={totals.billsMonthly} per="per month" color="#f43f5e" />
        <SummaryNumber label="Personal" amount={totals.personalMonthly} per="per month" color="#818cf8" />
        <SummaryNumber label="Yearly" amount={totals.yearly} per="per year" color="#3DBC83" />
      </Box>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2, px: 1, py: 1.25, borderTop: "1px solid rgba(148, 163, 184, 0.14)" }}>
        <Typography sx={{ fontSize: "0.9rem", color: "text.secondary" }}>Surplus this month</Typography>
        <Typography data-testid="month-surplus" sx={{ fontSize: "1.05rem", fontWeight: 800, color: monthSurplus < 0 ? "#f43f5e" : "#3DBC83", fontVariantNumeric: "tabular-nums" }}>
          {dollars(monthSurplus)}
        </Typography>
      </Box>
    </Box>
  );
}

/** The small caps line above a group of pay-week cards. */
function SectionLabel({ children }: { children: string }) {
  return (
    <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", color: "text.secondary", px: 0.5, mt: 0.5, mb: -0.75 }}>
      {children}
    </Typography>
  );
}

/** The pay weeks of the month: today's first and open, the rest in calendar order and closed. */
function Weeks({ model }: { model: OverviewModel }) {
  const { currentWeek, weeks, view } = model;
  const others = weeks.filter((week) => week !== currentWeek);
  // A card remembers whether it is open; the key makes that per month, so a
  // week opened in November is not "still open" in December.
  const keyOf = (periodKey: string) => `${view.monthKey}-${periodKey}`;
  return (
    <>
      {currentWeek && (
        <>
          <SectionLabel>THIS PAY WEEK</SectionLabel>
          <WeekCard key={keyOf(currentWeek.period.key)} week={currentWeek} defaultExpanded />
        </>
      )}
      {others.length > 0 && (
        <>
          <SectionLabel>{currentWeek ? "OTHER PAY WEEKS" : "PAY WEEKS"}</SectionLabel>
          {others.map((week) => (
            <WeekCard key={keyOf(week.period.key)} week={week} />
          ))}
        </>
      )}
    </>
  );
}

export function OverviewScreen() {
  const today = useToday();
  // The month the user picked; null = wherever today's pay week is.
  const [picked, setPicked] = useState<MonthRef | null>(null);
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

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      {/* The picker stays up while a month's rows load, so the arrows can be tapped again right away. */}
      <MonthPicker viewed={viewed} home={home} today={today} onChange={setPicked} onHome={() => setPicked(null)} />
      {loading || !model ? (
        <SkeletonRows rows={5} />
      ) : (
        <>
          <Summary model={model} />
          <Weeks model={model} />
        </>
      )}
    </Box>
  );
}
