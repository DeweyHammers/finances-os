/**
 * PayWeekBars — the month's paychecks as a picture with its numbers: one tall
 * bar per pay week, and under the bars a small table that says what each
 * colour is and how much.
 *
 * A bar IS that week's paycheck. From the top down: what is left over (mint),
 * what goes to personal items (violet) and what goes to bills (rose). Every
 * bar of the month is drawn to one scale, so a short week is a short bar. When
 * a week spends more than its paycheck the bar is as high as the spending and
 * a dashed line marks where the paycheck ended.
 *
 * The bars carry NO text. Under each stand its three amounts, one under the
 * other in the bar's own order, and the names of the three colours stand once
 * at the left of those rows. The first build wrote the amounts into the parts
 * where they fitted: violet mostly had none, mint never had one (its number
 * stood above the bar) and rose always did, which read as a mess (user report,
 * Dec 29 2026: "I'm a little lost on the Green/blue/Red colors"). So keep all
 * three amounts of every week in the table, also a zero, and keep the bars
 * clean. Each name and amount is written in its part's own colour (user
 * request, Jan 2 2027: "the text for personal and bills should match the
 * colors"), so a number leads to its piece of the bar without the legend.
 *
 * It is the one picture the Overview is known by, on the desktop
 * (dashboard/OverviewBoard.tsx) and on the phone (phone/src/screens/overview,
 * `compact`: five weeks have to fit a phone's width, so whole dollars and no
 * dates). A week's column is also a button: it picks its pay week, which then
 * lies on the lifted "picked" ground. The other weeks keep their full colours
 * (they were dimmed once, and no longer matched the colours' names).
 *
 * Only draws: every amount comes from the Overview's model
 * (lib/overview-build.ts). No Next or Refine import — the phone uses this file.
 */
import { Box } from "@mui/material";
import type { OverviewWeek } from "../../lib/overview-build";
import { formatDollars, formatWholeDollars } from "../../lib/cents";
import { UI, moneySx, pillSx } from "../../lib/ui";

/** Whole dollars with the minus in front of the sign: "$369", "-$95". */
const wholeDollars = (dollars: number) => (Math.round(dollars) < 0 ? `-${formatWholeDollars(-dollars)}` : formatWholeDollars(dollars));

/** A week's custom paycheck label ("32 hrs", "Custom"), when one of its paychecks was changed for that week. */
export const customLabelOf = (week: OverviewWeek): string | undefined =>
  week.cash.incomeSources.find((source) => source.customLabel)?.customLabel;

/** Everything a week's column says, as one sentence: the button's name. */
const describeWeek = ({ period, cash }: OverviewWeek): string => {
  const left = cash.allowance < 0 ? `short by ${formatDollars(-cash.allowance)}` : `${formatDollars(cash.allowance)} left over`;
  return `${period.label}, ${period.dateRange}${period.isCurrent ? ", this pay week" : ""}: ${left}, ${formatDollars(cash.expenses)} spent of ${formatDollars(cash.income)}`;
};

/** The three parts of a paycheck, in the order a bar has them from the top and the table has its rows. */
const PARTS = [
  { key: "left", label: "Left over", color: UI.positive, dollarsOf: (week: OverviewWeek) => week.cash.allowance },
  { key: "personal", label: "Personal", color: UI.personal, dollarsOf: (week: OverviewWeek) => week.cash.expensesBreakdown.personal },
  { key: "bills", label: "Bills", color: UI.bills, dollarsOf: (week: OverviewWeek) => week.cash.expensesBreakdown.bills },
] as const;

export interface PayWeekBarsProps {
  weeks: OverviewWeek[];
  /** The picked week's `period.key`; null = none is picked. */
  pickedKey: string | null;
  onPick: (periodKey: string) => void;
  /** The weekly surplus target in dollars: what is left over turns amber below it. Left out: no target. */
  target?: number;
  /** The phone's form. */
  compact?: boolean;
  /** Under this media query the column with the colours' names is `width` wide (the desktop puts the month's own number above the names there). */
  wideLabels?: { media: string; width: number };
}

export function PayWeekBars({ weeks, pickedKey, onPick, target, compact = false, wideLabels }: PayWeekBarsProps) {
  // One scale for the month: the tallest paycheck, or the tallest spending when a week overspends it.
  const tallest = Math.max(1, ...weeks.map(({ cash }) => Math.max(cash.income, cash.expenses)));
  const share = (dollars: number) => Math.max(0, dollars) / tallest;

  // The names on the left and the amounts of every week are separate columns:
  // one row height for all of them is what keeps them in line. The first row
  // (left over) is the one that counts, so it is a little larger.
  const rowHeights = compact ? { left: 26, personal: 22, bills: 22 } : { left: 30, personal: 25, bills: 25 };
  const padY = compact ? 8 : 12;
  const columns = (labelWidth: number) => `${labelWidth}px repeat(${weeks.length}, minmax(${compact ? 0 : 104}px, 1fr))`;

  return (
    <Box
      role="group"
      aria-label="Pay weeks"
      sx={{
        display: "grid",
        // Desktop: a week is never narrower than its amounts; the row scrolls instead.
        gridTemplateColumns: columns(compact ? 72 : 100),
        columnGap: compact ? 0.25 : 1,
        minWidth: 0,
        overflowX: compact ? "visible" : "auto",
        ...(wideLabels ? { [wideLabels.media]: { gridTemplateColumns: columns(wideLabels.width) } } : {}),
      }}
    >
      {/* What the three colours are: the names of the rows. Every button says them itself, so they are for the eye only. */}
      <Box
        aria-hidden
        sx={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "flex-end",
          pl: compact ? 0.75 : 1,
          // The column's padding and its 1px border.
          pb: `${padY + 1}px`,
          // Stays in place when the weeks scroll sideways (a narrow window).
          position: "sticky",
          left: 0,
          zIndex: 1,
          bgcolor: UI.surface,
        }}
      >
        {PARTS.map((part) => (
          <Box
            key={part.key}
            component="span"
            sx={{ display: "flex", alignItems: "center", gap: compact ? 0.75 : 1, height: rowHeights[part.key], fontSize: compact ? "0.75rem" : "0.8125rem", fontWeight: 600, color: part.color, whiteSpace: "nowrap" }}
          >
            <Box component="span" sx={{ width: compact ? 8 : 10, height: compact ? 8 : 10, borderRadius: "3px", bgcolor: part.color, flexShrink: 0 }} />
            {part.label}
          </Box>
        ))}
      </Box>

      {weeks.map((week) => {
        const { period, cash } = week;
        const picked = period.key === pickedKey;
        const custom = customLabelOf(week);
        const short = cash.allowance < 0;
        const underTarget = target !== undefined && cash.allowance < target - 0.004;
        const parts = PARTS.map((part) => ({ ...part, dollars: part.dollarsOf(week) }));
        const drawn = parts.filter((part) => part.dollars > 0);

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
              px: compact ? 0.5 : 1.5,
              py: `${padY}px`,
              borderRadius: UI.radius.card,
              border: "1px solid",
              borderColor: picked ? UI.pickedBorder : "transparent",
              bgcolor: picked ? UI.pickedGround : "transparent",
              textAlign: compact ? "center" : "left",
              "&:hover": { bgcolor: picked ? UI.pickedGround : UI.hover },
              "&:focus-visible": { outline: `2px solid ${UI.action}`, outlineOffset: -2 },
            }}
          >
            {/* Which week: "Now" for the one that covers today on the phone, a pill beside the name on the desktop. */}
            {compact ? (
              <Box component="span" data-testid="pay-week-name" sx={{ display: "block", fontSize: "0.8125rem", lineHeight: "20px", fontWeight: 600, color: picked ? UI.text : UI.textSecondary, whiteSpace: "nowrap" }}>
                {period.isCurrent ? "Now" : `Wk ${period.index + 1}`}
              </Box>
            ) : (
              <>
                <Box component="span" data-testid="pay-week-name" sx={{ display: "flex", alignItems: "center", columnGap: 0.75, height: 22, fontSize: "0.875rem", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden" }}>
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
                <Box component="span" sx={{ display: "block", height: 20, fontSize: "0.8125rem", lineHeight: "20px", color: UI.textSecondary, whiteSpace: "nowrap" }}>
                  {period.dateRange}
                </Box>
              </>
            )}

            {/* The bar. Its own height decides the picture's size; the parts are percentages of it. */}
            <Box
              component="span"
              aria-hidden
              sx={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                justifyContent: "flex-end",
                gap: "2px",
                mt: compact ? 0.75 : 1,
                mb: compact ? 0.75 : 1,
                mx: compact ? 0.5 : 0,
                height: compact ? 104 : 108,
                // A tall window has room for a bigger picture.
                ...(compact ? {} : { "@media (min-height: 1000px)": { height: 160 } }),
                "& > .part:first-of-type": { borderTopLeftRadius: 8, borderTopRightRadius: 8 },
                "& > .part:last-of-type": { borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
              }}
            >
              {drawn.map((part) => (
                <Box key={part.key} component="span" className="part" sx={{ display: "block", minHeight: 3, height: `${share(part.dollars) * 100}%`, borderRadius: "3px", bgcolor: part.color }} />
              ))}
              {/* No paycheck and no spending: a thin line, so the week is still a bar among bars. */}
              {drawn.length === 0 && <Box component="span" className="part" sx={{ display: "block", height: 3, borderRadius: "3px", bgcolor: UI.hairlineStrong }} />}
              {short && cash.income > 0 && (
                <Box
                  component="span"
                  data-testid="pay-week-paycheck-line"
                  sx={{ position: "absolute", left: -4, right: -4, bottom: `${share(cash.income) * 100}%`, borderTop: `2px dashed ${UI.text}` }}
                />
              )}
            </Box>

            {/* The three amounts, in line with their names on the left. */}
            {parts.map((part) => {
              const isLeft = part.key === "left";
              return (
                <Box
                  key={part.key}
                  component="span"
                  data-testid={`pay-week-${part.key}`}
                  sx={{
                    ...moneySx,
                    display: "block",
                    height: rowHeights[part.key],
                    lineHeight: `${rowHeights[part.key]}px`,
                    whiteSpace: "nowrap",
                    fontWeight: isLeft ? 700 : 600,
                    fontSize: compact ? (isLeft ? "0.875rem" : "0.8125rem") : isLeft ? "1.125rem" : "0.875rem",
                    // What is left over says how the week stands: mint, amber under the target, rose when the week is short.
                    // Personal and bills wear their colour in the bar; a zero stays grey.
                    color: isLeft ? (short ? UI.negative : underTarget ? UI.warning : UI.positive) : part.dollars > 0 ? part.color : UI.textMuted,
                  }}
                >
                  {compact ? wholeDollars(part.dollars) : formatDollars(part.dollars)}
                </Box>
              );
            })}
          </Box>
        );
      })}
    </Box>
  );
}
