"use client";

/**
 * StatisticsPage — top-level page component for the /Statistics route.
 *
 * Provides two orthogonal toggles: Spending vs Income (series) and Yearly vs
 * Month to month (view). Fetches all transactions/items/groups/payees via
 * Refine and derives everything else in-memory through stats-utils helpers.
 * Clicking a bar in the yearly chart jumps to that month's donut breakdown.
 *
 * THE LAYOUT (graphite redesign, Dec 23 2026) is the shared page frame
 * (shared/Page.tsx): the title with the page's three controls at the right
 * end of its row (which series, which view, which month or year), a row of
 * figures as tiles, and ONE card with the chart. Before, the whole page was
 * one big card that held two rows of tabs and a second, colour-topped card
 * with the chart inside it.
 */

import { useMemo, useState } from "react";
import { Box, Typography, CircularProgress, IconButton, Tabs, Tab } from "@mui/material";
import NavigateBeforeIcon from "@mui/icons-material/NavigateBefore";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import { useList } from "@refinedev/core";
import { MonthlyStackedBars } from "./MonthlyStackedBars";
import { MonthlyPie } from "./MonthlyPie";
import {
  computeYearlySpending,
  computeYearlyIncome,
  computeWeeklyIncomeKpi,
  computeKpis,
  MonthlySpend,
  StatsCategoryGroup,
  StatsCategoryItem,
  StatsPayee,
  StatsTransaction,
} from "./stats-utils";
import { Page } from "../../shared/Page";
import { formatMoney } from "../../../lib/cents";
import { MONTHS } from "../../../lib/constants";
import { HAIRLINE_BORDER, UI, cardHeadSx, cardSx, moneySx, subLineSx } from "../../../lib/ui";

type StatsView = "yearly" | "monthly";
type StatsSeries = "spending" | "income";

// The least the chart's card may be, side by side (md and wider), where the
// page is exactly as tall as the window and the card takes what is left of
// it. The donut is drawn up to 340px and the card has 28px of padding above
// and below; the yearly bars need their own least height (MIN_CHART_HEIGHT in
// MonthlyStackedBars) plus the month labels, the card's head and its padding.
// In a window too short for that the page scrolls instead of the chart being
// squeezed. (Until the redesign the Month-to-Month view needed 830px of page:
// two rows of tabs and two card headers stood above the donut.)
const MONTHLY_CARD_MIN_HEIGHT = 400;
const YEARLY_CARD_MIN_HEIGHT = 380;

/**
 * A segmented switch: two or three choices on one track, the chosen one
 * filled. It is MUI's Tabs underneath (so the arrow keys and `role="tab"`
 * still work), drawn as a 40px control like the buttons beside it.
 */
const segmentedSx = {
  minHeight: 0,
  p: "3px",
  flexShrink: 0,
  borderRadius: UI.radius.control,
  bgcolor: UI.surface,
  border: HAIRLINE_BORDER,
  "& .MuiTabs-indicator": { display: "none" },
  "& .MuiTab-root": {
    minHeight: 32,
    height: 32,
    minWidth: 0,
    px: 2,
    py: 0,
    borderRadius: "7px",
    fontSize: "0.8125rem",
    fontWeight: 600,
    color: UI.textSecondary,
    textTransform: "none",
    whiteSpace: "nowrap",
    transition: "background-color 120ms, color 120ms",
    "&:hover": { color: UI.text },
    "&.Mui-selected": { bgcolor: UI.neutral, color: UI.text },
  },
} as const;

export const StatisticsPage = () => {
  // Memoized `now` so the page opens on the current month and does not move
  // on every re-render caused by hover/scroll state elsewhere.
  const now = useMemo(() => new Date(), []);
  const [year, setYear] = useState(now.getFullYear());
  const [monthIndex, setMonthIndex] = useState(now.getMonth());
  const [view, setView] = useState<StatsView>("yearly");
  const [series, setSeries] = useState<StatsSeries>("spending");

  // Pull everything unpaginated — stats aggregate over all-time data and we
  // filter to `year` client-side.
  const { query: txnsQuery } = useList({
    resource: "AccountTransaction",
    pagination: { mode: "off" },
  });
  const { query: itemsQuery } = useList({
    resource: "BudgetCategoryItem",
    pagination: { mode: "off" },
  });
  const { query: groupsQuery } = useList({
    resource: "BudgetCategoryGroup",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: payeesQuery } = useList({
    resource: "Payee",
    pagination: { mode: "off" },
  });

  const isLoading =
    txnsQuery.isLoading ||
    itemsQuery.isLoading ||
    groupsQuery.isLoading ||
    payeesQuery.isLoading;

  const transactions = (txnsQuery.data?.data as StatsTransaction[]) || [];
  const items = (itemsQuery.data?.data as StatsCategoryItem[]) || [];
  const groups = (groupsQuery.data?.data as StatsCategoryGroup[]) || [];
  const payees = (payeesQuery.data?.data as StatsPayee[]) || [];

  const yearlySpending = useMemo(
    () =>
      computeYearlySpending({
        year,
        transactions,
        items,
        groups,
      }),
    [year, transactions, items, groups],
  );

  const yearlyIncome = useMemo(
    () =>
      computeYearlyIncome({
        year,
        transactions,
        payees,
      }),
    [year, transactions, payees],
  );

  const spendingKpis = useMemo(() => computeKpis(yearlySpending), [yearlySpending]);
  const incomeKpis = useMemo(() => computeKpis(yearlyIncome), [yearlyIncome]);
  const weeklyIncomeKpi = useMemo(
    () => computeWeeklyIncomeKpi({ year, transactions }),
    [year, transactions],
  );

  const selectedSpendingMonth: MonthlySpend = yearlySpending[monthIndex];
  const selectedIncomeMonth: MonthlySpend = yearlyIncome[monthIndex];

  // The month BEFORE the viewed one, for the "Against September" tile. It is
  // in the year already computed, except for January, whose previous month is
  // last year's December: only then is last year worked out too (the same
  // pure helpers, so the tile cannot disagree with that month's own page).
  const previousDecember = useMemo(() => {
    if (monthIndex !== 0) return null;
    return {
      spending: computeYearlySpending({ year: year - 1, transactions, items, groups })[11],
      income: computeYearlyIncome({ year: year - 1, transactions, payees })[11],
    };
  }, [monthIndex, year, transactions, items, groups, payees]);

  // Month navigation with automatic year-crossover.
  // The `((total % 12) + 12) % 12` idiom yields a proper non-negative modulo
  // (JS's % returns negative for negative operands), and Math.floor handles
  // the year rollover in both directions.
  const shiftMonth = (delta: number) => {
    const total = monthIndex + delta;
    const newYear = year + Math.floor(total / 12);
    const newMonth = ((total % 12) + 12) % 12;
    if (newYear !== year) setYear(newYear);
    setMonthIndex(newMonth);
  };

  const shiftYear = (delta: number) => setYear((y) => y + delta);

  const isSpending = series === "spending";
  const isMonthly = view === "monthly";

  // Who gets which colour. The charts colour an item by its place in the list
  // they are handed (stats-utils → itemColor), and the series colours start
  // with colours and end in greys — so the list is the year's items from the
  // biggest to the smallest: the big blocks get the strong colours, the many
  // small ones the quiet ones, and an item has ONE colour in the donut and in
  // every bar of the year. (Items with nothing this year follow in their own
  // order; they are not drawn anyway.)
  const seriesData = isSpending ? yearlySpending : yearlyIncome;
  const seriesItems: { id: string; name?: string }[] = isSpending ? items : payees;
  const colorOrder = useMemo(() => {
    const yearCents = new Map<string, number>();
    seriesData.forEach((m) => m.items.forEach((it) => yearCents.set(it.itemId, (yearCents.get(it.itemId) ?? 0) + it.cents)));
    const ranked = [...yearCents.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => ({ id }));
    return [...ranked, ...seriesItems.filter((it) => !yearCents.has(it.id))];
  }, [seriesData, seriesItems]);

  // The page's three controls, at the right end of the title row. They wrap
  // under the title in a narrow window (Page lays the row out).
  const controls = (
    <>
      <Tabs value={series} onChange={(_, v) => setSeries(v)} aria-label="What to show" sx={segmentedSx}>
        <Tab value="spending" label="Spending" />
        <Tab value="income" label="Income" />
      </Tabs>
      <Tabs value={view} onChange={(_, v) => setView(v)} aria-label="View" sx={segmentedSx}>
        <Tab value="monthly" label="Month to month" />
        <Tab value="yearly" label="Yearly" />
      </Tabs>
      {isMonthly ? (
        <PeriodPicker
          label={`${MONTHS[monthIndex]} ${year}`}
          minLabelWidth={128}
          onPrev={() => shiftMonth(-1)}
          onNext={() => shiftMonth(1)}
          prevAria="Previous month"
          nextAria="Next month"
        />
      ) : (
        <PeriodPicker
          label={String(year)}
          minLabelWidth={56}
          onPrev={() => shiftYear(-1)}
          onNext={() => shiftYear(1)}
          prevAria="Previous year"
          nextAria="Next year"
        />
      )}
    </>
  );

  return (
    // `fill`: from 900px up the page is exactly as tall as the window, so the
    // chart's card takes the height that is left — the bars stretch to it,
    // and beside the donut a long list of items scrolls inside its own column
    // and never pushes the page down (user request, Dec 2026). The card has a
    // least height (above), so a short window scrolls the page instead of
    // squeezing the chart away; below 900px the page simply grows and scrolls.
    <Page title="Statistics" actions={controls} fill>
      {isLoading ? (
        <Box sx={{ display: "flex", justifyContent: "center", p: 8 }}>
          <CircularProgress />
        </Box>
      ) : isMonthly ? (
        <MonthlyView
          isSpending={isSpending}
          monthIndex={monthIndex}
          year={year}
          spendingMonth={selectedSpendingMonth}
          incomeMonth={selectedIncomeMonth}
          previousSpendingCents={
            (monthIndex === 0 ? previousDecember?.spending : yearlySpending[monthIndex - 1])?.totalCents ?? 0
          }
          previousIncomeCents={
            (monthIndex === 0 ? previousDecember?.income : yearlyIncome[monthIndex - 1])?.totalCents ?? 0
          }
          allItems={colorOrder}
        />
      ) : (
        <YearlyView
          isSpending={isSpending}
          year={year}
          data={isSpending ? yearlySpending : yearlyIncome}
          kpis={isSpending ? spendingKpis : incomeKpis}
          allItems={colorOrder}
          tilesAfterAverage={
            isSpending
              ? []
              : [
                  {
                    label: "Weekly average",
                    value: formatMoney(Math.round(weeklyIncomeKpi.avg)),
                    hint:
                      weeklyIncomeKpi.activeWeeks > 0
                        ? `over ${weeklyIncomeKpi.activeWeeks} active ${weeklyIncomeKpi.activeWeeks === 1 ? "week" : "weeks"}`
                        : "no activity",
                  },
                ]
          }
          onMonthClick={(idx) => {
            setMonthIndex(idx);
            setView("monthly");
          }}
        />
      )}
    </Page>
  );
};

// One figure above the chart: a small grey label over a big number, on its
// own card. `hint` stands after the number on its baseline ("less spent",
// "over 10 active months") and drops under it when the tile is too narrow.
const StatTile = ({
  label,
  value,
  hint,
  color = UI.text,
}: {
  label: string;
  value: string;
  hint?: string;
  color?: string;
}) => (
  <Box sx={{ ...cardSx, px: 2.5, py: 2, minWidth: 0 }}>
    <Typography sx={{ ...subLineSx, mt: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</Typography>
    <Box sx={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 1 }}>
      <Typography sx={{ ...moneySx, letterSpacing: "-0.02em", fontSize: { xs: "1.375rem", sm: "1.625rem" }, lineHeight: 1.3, color }}>
        {value}
      </Typography>
      {hint && <Typography sx={{ ...subLineSx, mt: 0 }}>{hint}</Typography>}
    </Box>
  </Box>
);

/** The row of tiles: one column on a phone, then two, then all of them side by side. */
const tilesRowSx = (count: number) =>
  ({
    display: "grid",
    gridTemplateColumns: {
      xs: "minmax(0, 1fr)",
      sm: "repeat(2, minmax(0, 1fr))",
      md: `repeat(${count}, minmax(0, 1fr))`,
    },
    gap: 1.5,
    flexShrink: 0,
  }) as const;

// Prev/Next date picker in the title row: one bordered 40px control, "‹
// October 2026 ›". Uses NavigateBefore/NavigateNext because ChevronLeft/Right
// are hidden globally via CSS. The label keeps a least width so the arrows do
// not jump when "May" becomes "September".
const PeriodPicker = ({
  label,
  minLabelWidth,
  onPrev,
  onNext,
  prevAria,
  nextAria,
}: {
  label: string;
  minLabelWidth: number;
  onPrev: () => void;
  onNext: () => void;
  prevAria: string;
  nextAria: string;
}) => (
  <Box
    sx={{
      display: "flex",
      alignItems: "center",
      height: 40,
      px: 0.5,
      flexShrink: 0,
      borderRadius: UI.radius.control,
      bgcolor: UI.surface,
      border: HAIRLINE_BORDER,
    }}
  >
    <IconButton onClick={onPrev} aria-label={prevAria} sx={{ width: 32, height: 32 }}>
      <NavigateBeforeIcon sx={{ fontSize: 20 }} />
    </IconButton>
    <Typography sx={{ minWidth: minLabelWidth, px: 0.5, textAlign: "center", fontWeight: 600, color: UI.text, whiteSpace: "nowrap" }}>
      {label}
    </Typography>
    <IconButton onClick={onNext} aria-label={nextAria} sx={{ width: 32, height: 32 }}>
      <NavigateNextIcon sx={{ fontSize: 20 }} />
    </IconButton>
  </Box>
);

// Yearly view: the year's figures as tiles (3 for spending; income adds the
// weekly average, so 4), then the stacked bars in one card.
const YearlyView = ({
  isSpending,
  year,
  data,
  kpis,
  allItems,
  onMonthClick,
  tilesAfterAverage,
}: {
  isSpending: boolean;
  year: number;
  data: MonthlySpend[];
  kpis: ReturnType<typeof computeKpis>;
  allItems: { id: string; name?: string }[];
  onMonthClick?: (idx: number) => void;
  tilesAfterAverage: { label: string; value: string; hint?: string }[];
}) => (
  <>
    <Box sx={tilesRowSx(3 + tilesAfterAverage.length)}>
      <StatTile
        label={isSpending ? `Spent in ${year}` : `Income in ${year}`}
        value={kpis.total > 0 ? formatMoney(kpis.total) : isSpending ? "No spending recorded" : "No income recorded"}
        // Mint is the colour of money coming in (and of nothing else here).
        color={!isSpending && kpis.total > 0 ? UI.positive : UI.text}
      />
      <StatTile
        label="Monthly average"
        value={formatMoney(Math.round(kpis.avg))}
        hint={
          kpis.nonZeroMonths > 0
            ? `over ${kpis.nonZeroMonths} active ${kpis.nonZeroMonths === 1 ? "month" : "months"}`
            : "no activity"
        }
      />
      {tilesAfterAverage.map((t) => (
        <StatTile key={t.label} label={t.label} value={t.value} hint={t.hint} />
      ))}
      <StatTile
        label="Highest month"
        value={kpis.highest && kpis.highest.totalCents > 0 ? formatMoney(kpis.highest.totalCents) : "—"}
        hint={kpis.highest && kpis.highest.totalCents > 0 ? `${MONTHS[kpis.highest.monthIndex]} ${year}` : undefined}
      />
    </Box>

    <Box
      sx={{
        ...cardSx,
        // Takes the height the page has left; never less than the bars need.
        flex: "1 1 auto",
        minHeight: YEARLY_CARD_MIN_HEIGHT,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      <Box sx={{ ...cardHeadSx, flexWrap: "wrap", rowGap: 0.25, px: { xs: 2.5, md: 3.5 }, pt: 3, pb: 1 }}>
        {isSpending ? "Spending by month" : "Income by month"}
        <Typography sx={{ ...subLineSx, mt: 0, fontWeight: 400 }}>Click a bar to open that month.</Typography>
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", px: { xs: 1.5, md: 2.5 }, pb: 2 }}>
        <MonthlyStackedBars data={data} allItems={allItems} year={year} onMonthClick={onMonthClick} />
      </Box>
    </Box>
  </>
);

// Month-to-month view: the month's spending, its income and the change
// against the month before as tiles, then the donut with its list in one card.
const MonthlyView = ({
  isSpending,
  monthIndex,
  year,
  spendingMonth,
  incomeMonth,
  previousSpendingCents,
  previousIncomeCents,
  allItems,
}: {
  isSpending: boolean;
  monthIndex: number;
  year: number;
  spendingMonth: MonthlySpend | undefined;
  incomeMonth: MonthlySpend | undefined;
  previousSpendingCents: number;
  previousIncomeCents: number;
  allItems: { id: string; name?: string }[];
}) => {
  const month = isSpending ? spendingMonth : incomeMonth;
  const spentCents = spendingMonth?.totalCents ?? 0;
  const incomeCents = incomeMonth?.totalCents ?? 0;

  // The third tile compares the series being looked at with the month before:
  // "−$148.10 less spent", "+$200.00 more income". With nothing in either
  // month there is nothing to compare, and the tile says so with a dash.
  const nowCents = isSpending ? spentCents : incomeCents;
  const beforeCents = isSpending ? previousSpendingCents : previousIncomeCents;
  const delta = nowCents - beforeCents;
  const nothingToCompare = nowCents === 0 && beforeCents === 0;
  const noun = isSpending ? "spent" : "income";
  const deltaValue = nothingToCompare
    ? "—"
    : `${delta < 0 ? "\u2212" : delta > 0 ? "+" : ""}${formatMoney(Math.abs(delta))}`;
  const deltaHint = nothingToCompare
    ? undefined
    : delta === 0
      ? "the same"
      : `${delta < 0 ? "less" : "more"} ${noun}`;
  const previousMonthName = MONTHS[(monthIndex + 11) % 12];

  return (
    <>
      <Box sx={tilesRowSx(3)}>
        <StatTile label={`Spent in ${MONTHS[monthIndex]}`} value={formatMoney(spentCents)} />
        <StatTile
          label={`Income in ${MONTHS[monthIndex]}`}
          value={formatMoney(incomeCents)}
          // Mint is the colour of money coming in; nothing is plain.
          color={incomeCents > 0 ? UI.positive : UI.text}
        />
        <StatTile label={`Against ${previousMonthName}`} value={deltaValue} hint={deltaHint} />
      </Box>

      <Box
        sx={{
          ...cardSx,
          p: { xs: 2.5, md: 3.5 },
          // Side by side the card is as tall as the page has left (its list
          // scrolls inside it); stacked on a phone it is as tall as its content.
          flex: { xs: "0 0 auto", md: "1 1 0" },
          minHeight: { md: MONTHLY_CARD_MIN_HEIGHT },
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {month ? (
          <MonthlyPie
            month={month}
            year={year}
            allItems={allItems}
            centerLabel={isSpending ? "Spent" : "Income"}
            listTitle={isSpending ? "Where it went" : "Where it came from"}
            itemsLabel={isSpending ? "item" : "source"}
            emptyLabel={isSpending ? `No spending in ${MONTHS[monthIndex]} ${year}` : `No income in ${MONTHS[monthIndex]} ${year}`}
          />
        ) : null}
      </Box>
    </>
  );
};
