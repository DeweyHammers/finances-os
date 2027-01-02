"use client";

/**
 * OverviewBoard — everything the Overview draws under its three totals: the
 * pay weeks of the month and what is in them (graphite redesign, Dec 23 2026).
 *
 * It replaced three sections that each drew EVERY pay week as a column of
 * cards (cash flow, bills, personal). With five paydays in a month those
 * columns were about 150px wide and their text was squeezed (user reports,
 * Dec 2026). Now:
 *
 *   - the MONTH PICTURE, always there: what the month leaves over, large, and
 *     one tall bar per pay week with its three amounts under it
 *     (shared/PayWeekBars.tsx: what is left, personal, bills). It took the
 *     place of a row of small tiles plus a "Spent of each paycheck" list,
 *     which said the same thing twice and neither of them at a glance;
 *   - under it a switch for the details: "One week" (the default): the picked
 *     week as a small statement, and its bills and personal items as two
 *     lists; "Whole month": every week as a column of the same lists;
 *     "Yearly costs": the year's one-off costs by month (they have no pay week).
 *
 * In a window that is big enough (FILL) the page does not scroll: each list
 * scrolls inside its own card (user request on the design: "so the whole page
 * does not have to scroll down to see everything"). In a small or short window
 * the same blocks stack and the page scrolls as one column.
 *
 * Bills are written in rose and personal items in violet wherever the board
 * shows an amount of theirs: the same two colours as in the bars (user
 * request, Jan 2 2027). Names stay in the text colour, so a list still reads
 * as a list.
 *
 * This file only draws. Every number and every sentence comes from the model
 * (lib/overview-build.ts → lib/overview-model.ts), which the phone's Overview
 * tab uses too.
 */
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Box, Tooltip } from "@mui/material";
import CallSplitIcon from "@mui/icons-material/CallSplit";
import type { OverviewBillCard, OverviewModel, OverviewWeek } from "../../lib/overview-build";
import { personalCardSubtitle, splitPersonalSubtitle } from "../../lib/overview-model";
import { formatDollars, formatMoney, fromCents } from "../../lib/cents";
import { UI, HAIRLINE_BORDER, cardSx, cardHeadSx, rowSx, subLineSx, thinScrollSx } from "../../lib/ui";
import { tooltipStyleProps, TooltipBody, TooltipTitle } from "../../lib/tooltip-styles";
import { PayWeekBars, customLabelOf } from "../shared/PayWeekBars";
import { useOverviewPlace, type OverviewMode } from "../../lib/overview-place";

/** Wide enough for the week view's three columns, and for the month's number beside its bars. */
const WIDE = "@media (min-width: 1200px)";

/** At WIDE the month's number stands above the names of the bars' colours, in one column this wide. */
const MONTH_COLUMN = 210;

/**
 * The window is big enough for the page to stand still while its lists scroll:
 * wide enough for the columns AND tall enough for the week's statement (about
 * 270px) under the page's head and the month picture. A wide but short window
 * gets the same columns on a page that scrolls.
 * The Overview page asks `<Page>` for the same condition, so the page's height
 * and this board's layout switch together.
 */
export const OVERVIEW_FILL = "@media (min-width: 1200px) and (min-height: 860px)";

const MODES: { id: OverviewMode; label: string }[] = [
  { id: "week", label: "One week" },
  { id: "month", label: "Whole month" },
  { id: "year", label: "Yearly costs" },
];

/** "$369.00" → ["$369", ".00"], so the cents can be drawn smaller. */
const splitCents = (text: string): [string, string] => {
  const dot = text.lastIndexOf(".");
  return dot < 0 ? [text, ""] : [text.slice(0, dot), text.slice(dot)];
};

// ── The lists ───────────────────────────────────────────────────────────────

/** One bill of a pay week: its name, the model's lines under it, and this week's share. */
const BillRow = ({ card, dense }: { card: OverviewBillCard; dense?: boolean }) => {
  const { row, text } = card;
  // A $0 card (nothing charged that month, or the optimizer's "skipped"
  // marker) is drawn dimmed: it is there to explain, not to be paid.
  const dimmed = text.isNoCharge || text.isSkipped;
  return (
    <Box sx={{ ...rowSx, ...(dense ? { px: 2, py: 1.25, gap: 1.25 } : {}), opacity: dimmed ? 0.6 : 1 }} data-testid="overview-bill">
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, fontWeight: 500, minWidth: 0 }}>
          <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {row.bill.name}
          </Box>
          {row.isSplit && (
            // The split mark: hover (or tap) for the sentence that explains
            // how this payment is spread over the pay weeks.
            <Tooltip
              {...tooltipStyleProps(UI.textMuted)}
              title={
                <>
                  <TooltipTitle color={UI.text}>Split across pay weeks</TooltipTitle>
                  <TooltipBody>{text.splitNote}</TooltipBody>
                </>
              }
            >
              <CallSplitIcon aria-label="Split across pay weeks" sx={{ fontSize: 16, color: UI.textMuted, flexShrink: 0 }} />
            </Tooltip>
          )}
        </Box>
        {text.subtitleLines.map((line, i) => (
          <Box
            key={i}
            component="span"
            sx={{
              ...subLineSx,
              ...(dense ? { fontSize: "0.75rem" } : {}),
              // "Usually $65.00": this payment has a temporary amount.
              ...(text.isTemporary && i > 0 ? { color: UI.warning } : {}),
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {line}
          </Box>
        ))}
      </Box>
      <Box component="b" sx={{ fontWeight: 600, fontSize: dense ? "0.875rem" : "0.9375rem", flexShrink: 0, color: UI.bills }}>
        {formatMoney(row.amountCents)}
      </Box>
    </Box>
  );
};

/** One personal item of a pay week. */
const PersonalRow = ({ name, note, amount, dense }: { name: string; note?: string; amount: string; dense?: boolean }) => (
  <Box sx={{ ...rowSx, ...(dense ? { px: 2, py: 1.25, gap: 1.25 } : {}) }} data-testid="overview-personal">
    <Box sx={{ minWidth: 0 }}>
      <Box component="span" sx={{ display: "block", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {name}
      </Box>
      {note && (
        <Box component="span" sx={{ ...subLineSx, ...(dense ? { fontSize: "0.75rem" } : {}) }}>
          {note}
        </Box>
      )}
    </Box>
    <Box component="b" sx={{ fontWeight: 600, fontSize: dense ? "0.875rem" : "0.9375rem", flexShrink: 0, color: UI.personal }}>
      {amount}
    </Box>
  </Box>
);

const billRowsOf = (week: OverviewWeek, dense?: boolean) =>
  week.bills.map((card) => <BillRow key={`${card.row.bill.id}-${card.row.coord}`} card={card} dense={dense} />);

const personalRowsOf = (week: OverviewWeek, dense?: boolean) => [
  ...week.personal.fixed.map((item) => (
    <PersonalRow key={item.id} name={item.name} note={personalCardSubtitle(item)} amount={formatDollars(item.amount)} dense={dense} />
  )),
  ...week.personal.splits.map(({ bill, cents }) => (
    <PersonalRow key={`split-${bill.id}`} name={bill.name} note={splitPersonalSubtitle(bill)} amount={formatMoney(cents)} dense={dense} />
  )),
];

/** The line a list shows when the week has nothing of its kind. */
const NothingRow = ({ children }: { children: ReactNode }) => (
  <Box sx={{ ...rowSx, color: UI.textMuted, fontSize: "0.8125rem" }}>{children}</Box>
);

/**
 * A card whose rows scroll inside it (FILL), or that simply grows with its
 * rows (a small window). It hugs its rows: a week with two bills is a short
 * card, not a tall empty one.
 */
const ListCard = ({ title, total, color, children, testId }: { title: string; total: string; color: string; children: ReactNode; testId?: string }) => (
  <Box
    component="section"
    aria-label={title}
    data-testid={testId}
    sx={{
      ...cardSx,
      minWidth: 0,
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
      [OVERVIEW_FILL]: { alignSelf: "start", maxHeight: "100%" },
    }}
  >
    <Box sx={{ ...cardHeadSx, flexShrink: 0, color }}>
      <span>{title}</span>
      <span>{total}</span>
    </Box>
    <Box sx={{ [OVERVIEW_FILL]: { flex: "1 1 auto", minHeight: 0, ...thinScrollSx } }}>{children}</Box>
  </Box>
);

// ── One week ────────────────────────────────────────────────────────────────

/** One line of the week's statement: what it is on the left, its amount on the right. */
const StatementRow = ({ label, note, amount, color, labelColor }: { label: ReactNode; note?: ReactNode; amount: string; color?: string; labelColor?: string }) => (
  <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2, py: 1, borderTop: HAIRLINE_BORDER }}>
    <Box sx={{ minWidth: 0 }}>
      <Box component="span" sx={{ color: labelColor ?? UI.textSecondary }}>
        {label}
      </Box>
      {note}
    </Box>
    <Box component="b" sx={{ fontWeight: 600, whiteSpace: "nowrap", color: color ?? UI.text }}>
      {amount}
    </Box>
  </Box>
);

/**
 * The picked week as a small statement: what is left over, then where it
 * comes from, line by line: the paychecks by name, bills, personal items and
 * the weekly target.
 */
const WeekSummary = ({ week, targetCents }: { week: OverviewWeek; targetCents: number }) => {
  const { cash, period } = week;
  const [whole, cents] = splitCents(formatDollars(cash.allowance));
  const target = fromCents(targetCents);
  const short = target - cash.allowance;
  const met = short <= 0.004;
  const custom = customLabelOf(week);
  const dot = (color: string) => (
    <Box component="span" sx={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", bgcolor: color, mr: 1 }} />
  );
  return (
    <Box sx={{ ...cardSx, px: 2.5, pt: 2, pb: 1, minWidth: 0, [OVERVIEW_FILL]: { alignSelf: "start", maxHeight: "100%", ...thinScrollSx } }} data-testid="overview-week-summary">
      <Box sx={{ color: UI.textSecondary }}>
        Left over in week {period.index + 1} · {period.dateRange}
      </Box>
      <Box
        sx={{
          fontSize: "2.25rem",
          fontWeight: 700,
          letterSpacing: "-0.03em",
          lineHeight: 1.2,
          mt: 0.25,
          mb: 1.25,
          // The colour the week has in the picture above: mint while the
          // weekly target is met, amber below it, rose when the week is short.
          color: cash.allowance < 0 ? UI.negative : met ? UI.positive : UI.warning,
        }}
      >
        {whole}
        <Box component="span" sx={{ fontSize: "1.25rem" }}>
          {cents}
        </Box>
      </Box>
      <StatementRow
        label={
          <>
            Paycheck
            {custom && (
              <Box component="span" sx={{ color: UI.warning, ml: 0.75 }}>
                {custom}
              </Box>
            )}
          </>
        }
        // Which incomes land in this week. One paycheck needs no list.
        note={
          cash.incomeSources.length === 0 ? (
            <Box component="span" sx={subLineSx}>
              No paycheck lands in this week.
            </Box>
          ) : cash.incomeSources.length > 1 ? (
            cash.incomeSources.map((source, i) => (
              <Box key={i} component="span" sx={subLineSx}>
                {source.name} {formatDollars(source.amount)}
                {source.customLabel ? ` · ${source.customLabel}` : ""}
              </Box>
            ))
          ) : undefined
        }
        amount={formatDollars(cash.income)}
      />
      <StatementRow label={<>{dot(UI.bills)}Bills</>} amount={formatDollars(cash.expensesBreakdown.bills)} color={UI.bills} labelColor={UI.bills} />
      <StatementRow label={<>{dot(UI.personal)}Personal</>} amount={formatDollars(cash.expensesBreakdown.personal)} color={UI.personal} labelColor={UI.personal} />
      <StatementRow label={`Target ${formatDollars(target)}`} amount={met ? "Met" : `${formatDollars(short)} short`} color={met ? UI.positive : UI.warning} />
    </Box>
  );
};

// ── The board ───────────────────────────────────────────────────────────────

export interface OverviewBoardProps {
  model: OverviewModel;
  /** The weekly surplus target, in cents. */
  targetCents: number;
  /** "October": the viewed month, for the sentence with its surplus. */
  monthName: string;
  /** The yearly costs section, drawn in the "Yearly costs" view. */
  yearly: ReactNode;
}

export const OverviewBoard = ({ model, targetCents, monthName, yearly }: OverviewBoardProps) => {
  // The view and the picked week are kept while the user is on another page
  // (lib/overview-place.tsx), so a trip to Bills or Income ends where it began.
  const place = useOverviewPlace();
  const [mode, setMode] = useState<OverviewMode>(() => place.recall()?.mode ?? "week");
  // The pay week the user picked, by index; null = none yet. Then it is the
  // one that covers today when the month has it, else the first. The pick is
  // dropped whenever another month is shown.
  const homeIndex = model.currentWeek ? model.currentWeek.period.index : 0;
  const [picked, setPicked] = useState<number | null>(() => place.recall()?.week ?? null);
  const shownMonth = useRef(model.view.monthKey);
  useEffect(() => {
    if (shownMonth.current === model.view.monthKey) return;
    shownMonth.current = model.view.monthKey;
    setPicked(null);
  }, [model.view.monthKey]);
  useEffect(() => {
    place.remember({ mode, week: picked });
  }, [place, mode, picked]);

  const week = model.weeks[Math.min(picked ?? homeIndex, model.weeks.length - 1)];
  const count = model.weeks.length;

  // In FILL the area under the switch has a fixed height and its content is
  // laid over it, so a long list scrolls inside its card instead of pushing
  // the page. Otherwise the content is in the normal flow.
  const stageSx = { position: "relative", [OVERVIEW_FILL]: { flex: 1, minHeight: 0 } } as const;
  const layerSx = { display: "grid", [OVERVIEW_FILL]: { position: "absolute", inset: 0, gridTemplateRows: "minmax(0, 1fr)" } } as const;

  return (
    <>
      {/* ── The month picture ── */}
      <Box
        component="section"
        aria-label={`${monthName}, pay week by pay week`}
        data-testid="overview-month-picture"
        sx={{
          ...cardSx,
          flexShrink: 0,
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          rowGap: 1,
          p: 1.5,
        }}
      >
        {/* The month's own number. In a small window it stands above the bars.
            In a wide one both lie in the same grid cell: the picture leaves
            the top of its first column empty, and the number fills it. */}
        <Box sx={{ px: 1, pt: 1.25, minWidth: 0, [WIDE]: { gridArea: "1 / 1", zIndex: 2, justifySelf: "start", alignSelf: "start", width: MONTH_COLUMN } }}>
          <Box sx={{ color: UI.textSecondary }}>{monthName} leaves</Box>
          <Box
            data-testid="overview-month-surplus"
            sx={{ fontSize: "2rem", fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.25, color: model.monthSurplus < 0 ? UI.negative : UI.positive }}
          >
            {formatDollars(model.monthSurplus)}
          </Box>
          <Box sx={{ color: UI.textSecondary, fontSize: "0.8125rem" }}>after bills and personal items</Box>
        </Box>
        <Box sx={{ minWidth: 0, [WIDE]: { gridArea: "1 / 1" } }}>
          <PayWeekBars
            weeks={model.weeks}
            // Only the "One week" view is about one of them.
            pickedKey={mode === "week" && week ? week.period.key : null}
            onPick={(periodKey) => {
              setPicked(model.weeks.findIndex((candidate) => candidate.period.key === periodKey));
              setMode("week");
            }}
            target={fromCents(targetCents)}
            wideLabels={{ media: WIDE, width: MONTH_COLUMN }}
          />
        </Box>
      </Box>

      {/* A split-monthly item the month has no room for shrinks in the weeks above: say by how much. */}
      {model.unplacedNote && (
        <Box data-testid="overview-unplaced" sx={{ flexShrink: 0, color: UI.warning, fontSize: "0.8125rem" }}>
          {model.unplacedNote}
        </Box>
      )}

      {/* ── What is shown under it ── */}
      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1.5, flexShrink: 0 }}>
        <Box sx={{ fontWeight: 600, fontSize: "1rem" }}>
          {mode === "year" ? "Costs that come once a year" : mode === "month" ? `Every pay week of ${monthName}` : week ? `Pay week ${week.period.index + 1}` : null}
        </Box>
        <Box role="group" aria-label="View" sx={{ display: "inline-flex", p: "3px", borderRadius: UI.radius.control, bgcolor: UI.surface, border: `1px solid ${UI.hairline}` }}>
          {MODES.map((m) => (
            <Box
              key={m.id}
              component="button"
              type="button"
              aria-pressed={mode === m.id}
              onClick={() => setMode(m.id)}
              sx={{
                all: "unset",
                boxSizing: "border-box",
                height: 34,
                px: 2,
                borderRadius: "7px",
                cursor: "pointer",
                fontWeight: 600,
                fontSize: "0.8125rem",
                whiteSpace: "nowrap",
                bgcolor: mode === m.id ? UI.neutral : "transparent",
                color: mode === m.id ? UI.text : UI.textSecondary,
                "&:hover": { color: UI.text },
                "&:focus-visible": { outline: `2px solid ${UI.action}` },
              }}
            >
              {m.label}
            </Box>
          ))}
        </Box>
      </Box>

      <Box sx={stageSx}>
        {mode === "week" && week && (
          <Box
            sx={{
              ...layerSx,
              gap: 2.5,
              // Small window: the summary on top, the two lists side by side
              // under it (one under the other on a phone).
              alignItems: "start",
              gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" },
              [WIDE]: { gridTemplateColumns: "minmax(0, 0.9fr) minmax(0, 1fr) minmax(0, 1fr)" },
              [OVERVIEW_FILL]: { ...layerSx[OVERVIEW_FILL], alignItems: "stretch" },
            }}
          >
            {/* minHeight 0 lets the statement scroll in a window that is only just big enough. */}
            <Box sx={{ display: "grid", minHeight: 0, minWidth: 0, gridColumn: { xs: "auto", sm: "1 / -1" }, [WIDE]: { gridColumn: "auto" }, [OVERVIEW_FILL]: { gridTemplateRows: "minmax(0, 1fr)" } }}>
              <WeekSummary week={week} targetCents={targetCents} />
            </Box>
            <ListCard title="Bills this week" total={formatMoney(week.billsSubtotalCents)} color={UI.bills} testId="overview-week-bills">
              {week.bills.length > 0 ? billRowsOf(week) : <NothingRow>No bills come out of this pay week.</NothingRow>}
            </ListCard>
            <ListCard title="Personal this week" total={formatDollars(week.personal.subtotal)} color={UI.personal} testId="overview-week-personal">
              {week.personal.fixed.length + week.personal.splits.length > 0 ? personalRowsOf(week) : <NothingRow>No personal items in this pay week.</NothingRow>}
            </ListCard>
          </Box>
        )}

        {mode === "month" && (
          <Box
            sx={{
              ...layerSx,
              gap: 1.5,
              alignItems: "start",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              [WIDE]: { gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` },
              [OVERVIEW_FILL]: { ...layerSx[OVERVIEW_FILL], alignItems: "stretch" },
            }}
          >
            {model.weeks.map((w) => (
              <Box
                key={w.period.key}
                component="section"
                aria-label={`Pay week ${w.period.index + 1}`}
                data-testid={`overview-month-week-${w.period.key}`}
                sx={{
                  ...cardSx,
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                  borderColor: w.period.isCurrent ? UI.pickedBorder : UI.hairline,
                  [OVERVIEW_FILL]: { alignSelf: "start", maxHeight: "100%" },
                }}
              >
                <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: 0.5, px: 2, py: 1.375, flexShrink: 0 }}>
                  <Box component="span" sx={{ fontWeight: 600 }}>
                    Week {w.period.index + 1}
                  </Box>
                  <Box component="span" sx={{ fontSize: "0.75rem", color: UI.textSecondary, whiteSpace: "nowrap" }}>
                    {w.period.dateRange}
                  </Box>
                </Box>
                <Box sx={{ [OVERVIEW_FILL]: { flex: "1 1 auto", minHeight: 0, ...thinScrollSx } }}>
                  <SubHead label="Bills" total={formatMoney(w.billsSubtotalCents)} color={UI.bills} />
                  {w.bills.length > 0 ? billRowsOf(w, true) : <NothingRow>No bills.</NothingRow>}
                  <SubHead label="Personal" total={formatDollars(w.personal.subtotal)} color={UI.personal} />
                  {w.personal.fixed.length + w.personal.splits.length > 0 ? personalRowsOf(w, true) : <NothingRow>No personal items.</NothingRow>}
                </Box>
              </Box>
            ))}
          </Box>
        )}

        {mode === "year" && (
          <Box sx={{ ...layerSx }}>
            <Box sx={{ ...cardSx, minWidth: 0, overflow: "hidden", display: "flex", flexDirection: "column", [OVERVIEW_FILL]: { alignSelf: "start", maxHeight: "100%" } }}>
              <Box sx={{ [OVERVIEW_FILL]: { flex: "1 1 auto", minHeight: 0, ...thinScrollSx } }}>{yearly}</Box>
            </Box>
          </Box>
        )}
      </Box>
    </>
  );
};

/** The band that names a part of a month column ("Bills $446.80"), in that part's colour. */
const SubHead = ({ label, total, color }: { label: string; total: string; color: string }) => (
  <Box
    sx={{
      display: "flex",
      justifyContent: "space-between",
      gap: 1,
      px: 2,
      py: 1.375,
      fontWeight: 600,
      fontSize: "0.8125rem",
      color,
      bgcolor: UI.raised,
      borderTop: HAIRLINE_BORDER,
    }}
  >
    <span>{label}</span>
    <span>{total}</span>
  </Box>
);
