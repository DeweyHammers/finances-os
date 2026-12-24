/**
 * PayWeekBars — the month's paychecks as a picture: one tall bar per pay week.
 *
 * A bar IS that week's paycheck. From the bottom up: what goes to bills
 * (rose), what goes to personal items (violet) and, on top, what is left over
 * (mint). Every bar of the month is drawn to one scale, so a short week is a
 * short bar. What is left over stands above its bar as a number, the two
 * other amounts stand inside their parts. When a week spends more than its
 * paycheck the bar is as high as the spending and a dashed line marks where
 * the paycheck ended.
 *
 * It is the one picture the Overview is known by, on the desktop
 * (dashboard/OverviewBoard.tsx) and on the phone (phone/src/screens/overview,
 * `compact`: five bars have to fit a phone's width, so whole dollars and no
 * dates). A bar is also a button: it picks its pay week. While one is picked
 * the others step back.
 *
 * Only draws: every amount comes from the Overview's model
 * (lib/overview-build.ts). No Next or Refine import — the phone uses this file.
 */
import { Box } from "@mui/material";
import type { OverviewWeek } from "../../lib/overview-build";
import { formatDollars, formatWholeDollars } from "../../lib/cents";
import { UI, moneySx, pillSx, subLineSx } from "../../lib/ui";

/** A part of a bar shows its amount only when it is at least this share of the tallest bar. */
const LABEL_MIN_SHARE = 0.15;

/** Whole dollars with the minus in front of the sign: "$369", "-$95". */
const wholeDollars = (dollars: number) => (Math.round(dollars) < 0 ? `-${formatWholeDollars(-dollars)}` : formatWholeDollars(dollars));

/** A week's custom paycheck label ("32 hrs", "Custom"), when one of its paychecks was changed for that week. */
export const customLabelOf = (week: OverviewWeek): string | undefined =>
  week.cash.incomeSources.find((source) => source.customLabel)?.customLabel;

/** Everything a bar says, as one sentence: the button's name. */
const describeWeek = ({ period, cash }: OverviewWeek): string => {
  const left = cash.allowance < 0 ? `short by ${formatDollars(-cash.allowance)}` : `${formatDollars(cash.allowance)} left over`;
  return `${period.label}, ${period.dateRange}${period.isCurrent ? ", this pay week" : ""}: ${left}, ${formatDollars(cash.expenses)} spent of ${formatDollars(cash.income)}`;
};

export interface PayWeekBarsProps {
  weeks: OverviewWeek[];
  /** The picked week's `period.key`; null = none is picked, all are drawn in full. */
  pickedKey: string | null;
  onPick: (periodKey: string) => void;
  /** The weekly surplus target in dollars: what is left over turns amber below it. Left out: no target. */
  target?: number;
  /** The phone's form. */
  compact?: boolean;
}

export function PayWeekBars({ weeks, pickedKey, onPick, target, compact = false }: PayWeekBarsProps) {
  // One scale for the month: the tallest paycheck, or the tallest spending when a week overspends it.
  const tallest = Math.max(1, ...weeks.map(({ cash }) => Math.max(cash.income, cash.expenses)));
  const share = (dollars: number) => Math.max(0, dollars) / tallest;

  return (
    <Box
      role="group"
      aria-label="Pay weeks"
      sx={{
        display: "grid",
        // Desktop: never narrower than the amount above a bar; the row scrolls instead.
        gridTemplateColumns: `repeat(${weeks.length}, minmax(${compact ? 0 : 104}px, 1fr))`,
        gap: compact ? 0.5 : 1,
        minWidth: 0,
        overflowX: compact ? "visible" : "auto",
      }}
    >
      {weeks.map((week) => {
        const { period, cash } = week;
        const picked = period.key === pickedKey;
        const custom = customLabelOf(week);
        const short = cash.allowance < 0;
        const underTarget = target !== undefined && cash.allowance < target - 0.004;
        const parts = [
          { key: "left", dollars: cash.allowance, ground: UI.positive, ink: UI.onAccent, labelled: false },
          { key: "personal", dollars: cash.expensesBreakdown.personal, ground: UI.personal, ink: "#11112b", labelled: true },
          { key: "bills", dollars: cash.expensesBreakdown.bills, ground: UI.bills, ink: UI.onNegative, labelled: true },
        ].filter((part) => part.dollars > 0);

        return (
          <Box
            key={period.key}
            component="button"
            type="button"
            data-testid="pay-week-bar"
            data-period={period.key}
            aria-pressed={picked}
            aria-label={describeWeek(week)}
            onClick={() => onPick(period.key)}
            sx={{
              all: "unset",
              boxSizing: "border-box",
              cursor: "pointer",
              minWidth: 0,
              px: compact ? 0.75 : 1.25,
              pt: compact ? 1 : 1.25,
              pb: compact ? 1 : 1.25,
              borderRadius: UI.radius.card,
              border: "1px solid",
              borderColor: picked ? UI.pickedBorder : "transparent",
              bgcolor: picked ? UI.pickedGround : "transparent",
              textAlign: compact ? "center" : "left",
              "& .bar": { opacity: pickedKey === null || picked ? 1 : 0.65, transition: "opacity 120ms" },
              "&:hover .bar": { opacity: 1 },
              "&:hover": { bgcolor: picked ? UI.pickedGround : UI.hover },
              "&:focus-visible": { outline: `2px solid ${UI.action}`, outlineOffset: -2 },
            }}
          >
            <Box
              component="span"
              data-testid="pay-week-left"
              sx={{
                ...moneySx,
                display: "block",
                whiteSpace: "nowrap",
                fontSize: compact ? "0.875rem" : "1.25rem",
                lineHeight: 1.3,
                color: short ? UI.negative : underTarget ? UI.warning : UI.positive,
              }}
            >
              {compact ? wholeDollars(cash.allowance) : formatDollars(cash.allowance)}
            </Box>

            {/* The bar. Its own height decides the picture's size; the parts are percentages of it. */}
            <Box
              component="span"
              aria-hidden
              className="bar"
              sx={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                justifyContent: "flex-end",
                gap: "2px",
                my: compact ? 0.75 : 1,
                height: compact ? 104 : 120,
                // A tall window has room for a bigger picture.
                ...(compact ? {} : { "@media (min-height: 1000px)": { height: 176 } }),
                "& > .part:first-of-type": { borderTopLeftRadius: 8, borderTopRightRadius: 8 },
                "& > .part:last-of-type": { borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
              }}
            >
              {parts.map((part) => (
                <Box
                  key={part.key}
                  component="span"
                  className="part"
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: 3,
                    height: `${share(part.dollars) * 100}%`,
                    borderRadius: "3px",
                    bgcolor: part.ground,
                    color: part.ink,
                    fontSize: compact ? "0.6875rem" : "0.8125rem",
                    fontWeight: 600,
                    lineHeight: 1,
                  }}
                >
                  {part.labelled && share(part.dollars) >= LABEL_MIN_SHARE && formatWholeDollars(part.dollars)}
                </Box>
              ))}
              {/* No paycheck and no spending: a thin line, so the week is still a bar among bars. */}
              {parts.length === 0 && <Box component="span" className="part" sx={{ height: 3, borderRadius: "3px", bgcolor: UI.hairlineStrong }} />}
              {short && cash.income > 0 && (
                <Box
                  component="span"
                  data-testid="pay-week-paycheck-line"
                  sx={{ position: "absolute", left: -4, right: -4, bottom: `${share(cash.income) * 100}%`, borderTop: `2px dashed ${UI.text}` }}
                />
              )}
            </Box>

            {compact ? (
              // "Now" for the pay week that covers today, else "Wk 1" …
              <Box component="span" sx={{ display: "block", fontSize: "0.8125rem", fontWeight: 600, color: picked ? UI.text : UI.textSecondary, whiteSpace: "nowrap" }}>
                {period.isCurrent ? "Now" : `Wk ${period.index + 1}`}
              </Box>
            ) : (
              <>
                <Box component="span" sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 0.75, fontSize: "0.8125rem", fontWeight: 600, minHeight: 22, whiteSpace: "nowrap" }}>
                  Week {period.index + 1}
                  {period.isCurrent && (
                    <Box component="span" sx={{ ...pillSx("solid"), height: 20, px: 1 }}>
                      Now
                    </Box>
                  )}
                  {custom && (
                    <Box component="span" sx={{ ...pillSx("warning"), height: 20, px: 1 }}>
                      {custom}
                    </Box>
                  )}
                </Box>
                <Box component="span" sx={{ ...subLineSx, mt: 0, whiteSpace: "nowrap" }}>
                  {period.dateRange}
                </Box>
              </>
            )}
          </Box>
        );
      })}
    </Box>
  );
}

/** What the three colours of a bar mean, side by side; under the media query `stackedAt`, one under the other in the order the bar has them. */
export function PayWeekLegend({ stackedAt }: { stackedAt?: string }) {
  const entries = [
    { label: "Left over", color: UI.positive },
    { label: "Personal", color: UI.personal },
    { label: "Bills", color: UI.bills },
  ];
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 2, rowGap: 0.5, fontSize: "0.8125rem", color: UI.textSecondary, ...(stackedAt ? { [stackedAt]: { flexDirection: "column" } } : {}) }}>
      {entries.map((entry) => (
        <Box key={entry.label} component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.75, whiteSpace: "nowrap" }}>
          <Box component="span" sx={{ width: 10, height: 10, borderRadius: "3px", bgcolor: entry.color }} />
          {entry.label}
        </Box>
      ))}
    </Box>
  );
}
