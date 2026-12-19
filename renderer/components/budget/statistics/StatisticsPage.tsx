"use client";

/**
 * StatisticsPage — top-level page component for the /Statistics route.
 *
 * Provides two orthogonal toggles: Spending vs Income (series) and Yearly vs
 * Month-to-Month (view). Fetches all transactions/items/groups/payees via
 * Refine and derives everything else in-memory through stats-utils helpers.
 * Clicking a bar in the yearly chart jumps to that month's donut breakdown.
 */

import { useMemo, useState } from "react";
import {
  Box,
  Typography,
  Paper,
  CircularProgress,
  IconButton,
  Tabs,
  Tab,
} from "@mui/material";
import InsightsIcon from "@mui/icons-material/Insights";
import PieChartIcon from "@mui/icons-material/PieChart";
import TrendingDownIcon from "@mui/icons-material/TrendingDown";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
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
import { formatMoney } from "../../../lib/cents";
import { MONTHS } from "../../../lib/constants";

// Outer card wrapping both series tabs + view tabs + chart.
const sectionPaperSx = {
  p: { xs: 2.5, md: 3.5 },
  borderRadius: 4,
  bgcolor: "rgba(30, 41, 59, 0.5)",
  border: "1px solid rgba(129, 140, 248, 0.1)",
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

// The Month-to-Month view at md and wider is exactly as tall as the page's
// area, so its card has a real height and the legend scrolls INSIDE it beside
// a donut that stays put. This is the least it may be: everything above the
// donut (title, the two tab rows, the month picker, the card's header and the
// paddings) measured 534px on Dec 19 2026, and the donut's ring needs about
// 290px (its 320px box has empty margin around the ring, so a few clipped
// pixels of the box do not show). In a shorter window the page scrolls
// instead of the donut being squeezed.
const MONTHLY_VIEW_MIN_HEIGHT = 830;

type StatsView = "yearly" | "monthly";
type StatsSeries = "spending" | "income";

// Series-level accent colors — red for spending (outflow), green for income.
// Reused as tab indicator, section header border, and inner card top border.
const SPENDING_ACCENT = "#f87171";
const INCOME_ACCENT = "#34d399";

export const StatisticsPage = () => {
  // Memoized `now` so the "Current Year/Month" sublabels don't flicker on
  // every re-render caused by hover/scroll state elsewhere.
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

  return (
    // minHeight (not height) 100%: on a tall window the chart stretches to
    // fill the page as before; on a short one the page grows past the
    // viewport and the layout's main area scrolls instead of the chart being
    // squeezed out of existence (it was invisible at 700px tall).
    // MonthlyStackedBars enforces its own minimum height.
    //
    // The Month-to-Month view side by side (md+) is the exception: it takes
    // the page's height exactly, so a long list of items scrolls inside its
    // own column and never pushes the page down (user request, Dec 2026).
    <Box
      sx={{
        ...(view === "monthly"
          ? { height: { md: "100%" }, minHeight: { xs: "100%", md: MONTHLY_VIEW_MIN_HEIGHT } }
          : { minHeight: "100%" }),
        p: { xs: 2, md: 4 },
        display: "flex",
        flexDirection: "column",
        gap: 3,
      }}
    >
      <Box sx={{ flexShrink: 0 }}>
        <Typography
          variant="h4"
          sx={{ color: "white", fontWeight: 800, letterSpacing: "-0.5px" }}
        >
          Statistics
        </Typography>
        <Typography sx={{ color: "text.secondary", fontWeight: 500 }}>
          Spending and income trends across the year.
        </Typography>
      </Box>

      {isLoading ? (
        <Box sx={{ display: "flex", justifyContent: "center", p: 8 }}>
          <CircularProgress />
        </Box>
      ) : (
        // IIFE keeps series-dependent locals (accent, tiles, empty labels) scoped
        // to render, so the JSX below reads as one branch even though it toggles
        // on spending vs income.
        (() => {
          const isSpending = series === "spending";
          const accent = isSpending ? SPENDING_ACCENT : INCOME_ACCENT;
          const seriesTitle = isSpending ? "Spending" : "Income";
          const seriesIcon = isSpending ? (
            <TrendingDownIcon sx={{ fontSize: 22 }} />
          ) : (
            <TrendingUpIcon sx={{ fontSize: 22 }} />
          );
          const yearlyForSeries = isSpending ? yearlySpending : yearlyIncome;
          const kpisForSeries = isSpending ? spendingKpis : incomeKpis;
          const allItemsForSeries = isSpending ? items : payees;
          const monthForSeries = isSpending
            ? selectedSpendingMonth
            : selectedIncomeMonth;
          const itemsLabel = isSpending ? "ITEMS" : "SOURCES";
          const emptyTotalLabel = isSpending
            ? "No spending recorded"
            : "No income recorded";
          const emptyMonthLabel = isSpending
            ? `No spending in ${MONTHS[monthIndex]} ${year}`
            : `No income in ${MONTHS[monthIndex]} ${year}`;

          return (
            <Paper elevation={0} sx={sectionPaperSx}>
              <Tabs
                value={series}
                onChange={(_, v) => setSeries(v)}
                sx={{
                  flexShrink: 0,
                  borderBottom: "1px solid rgba(255,255,255,0.06)",
                  "& .MuiTab-root": {
                    textTransform: "none",
                    fontWeight: 800,
                    fontSize: "1rem",
                    color: "text.secondary",
                    minHeight: 48,
                    px: 3,
                  },
                  "& .MuiTab-root.Mui-selected[data-series='spending']": {
                    color: SPENDING_ACCENT,
                  },
                  "& .MuiTab-root.Mui-selected[data-series='income']": {
                    color: INCOME_ACCENT,
                  },
                  "& .MuiTabs-indicator": {
                    height: 3,
                    borderRadius: "3px 3px 0 0",
                    backgroundColor: accent,
                  },
                }}
              >
                <Tab
                  value="spending"
                  icon={<TrendingDownIcon sx={{ fontSize: 20 }} />}
                  iconPosition="start"
                  label="Spending"
                  data-series="spending"
                />
                <Tab
                  value="income"
                  icon={<TrendingUpIcon sx={{ fontSize: 20 }} />}
                  iconPosition="start"
                  label="Income"
                  data-series="income"
                />
              </Tabs>

              <Tabs
                value={view}
                onChange={(_, v) => setView(v)}
                sx={{
                  flexShrink: 0,
                  mt: 2,
                  mb: 3,
                  minHeight: 36,
                  "& .MuiTab-root": {
                    textTransform: "none",
                    fontWeight: 600,
                    fontSize: "0.82rem",
                    color: "text.secondary",
                    minHeight: 32,
                    py: 0.5,
                    px: 2,
                    borderRadius: 1.5,
                    mr: 1,
                    "&.Mui-selected": {
                      color: "white",
                      bgcolor: "rgba(129, 140, 248, 0.15)",
                    },
                  },
                  "& .MuiTabs-indicator": { display: "none" },
                }}
              >
                <Tab
                  value="yearly"
                  icon={<InsightsIcon sx={{ fontSize: 16 }} />}
                  iconPosition="start"
                  label="Yearly Overview"
                />
                <Tab
                  value="monthly"
                  icon={<PieChartIcon sx={{ fontSize: 16 }} />}
                  iconPosition="start"
                  label="Month-to-Month"
                />
              </Tabs>

              {view === "yearly" && (
                <Box
                  sx={{
                    flex: 1,
                    minHeight: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                    overflow: "hidden",
                  }}
                >
                  <Box
                    sx={{
                      flexShrink: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 2,
                      flexWrap: "wrap",
                    }}
                  >
                    <Typography
                      sx={{
                        color: "text.secondary",
                        fontSize: "0.8rem",
                        fontStyle: "italic",
                      }}
                    >
                      Click a bar to jump into that month&apos;s breakdown.
                    </Typography>
                    <ChevronPill
                      label={String(year)}
                      sublabel={year === now.getFullYear() ? "Current Year" : undefined}
                      onPrev={() => shiftYear(-1)}
                      onNext={() => shiftYear(1)}
                      prevAria="Previous year"
                      nextAria="Next year"
                    />
                  </Box>

                  <YearlySection
                    title={seriesTitle}
                    icon={seriesIcon}
                    accent={accent}
                    year={year}
                    data={yearlyForSeries}
                    kpis={kpisForSeries}
                    allItems={allItemsForSeries}
                    emptyTotalLabel={emptyTotalLabel}
                    tilesAfterAverage={
                      isSpending
                        ? []
                        : [
                            {
                              label: "Weekly Average",
                              value: formatMoney(
                                Math.round(weeklyIncomeKpi.avg),
                              ),
                              hint:
                                weeklyIncomeKpi.activeWeeks > 0
                                  ? `over ${weeklyIncomeKpi.activeWeeks} active ${
                                      weeklyIncomeKpi.activeWeeks === 1
                                        ? "week"
                                        : "weeks"
                                    }`
                                  : "no activity",
                            },
                          ]
                    }
                    onMonthClick={(idx) => {
                      setMonthIndex(idx);
                      setView("monthly");
                    }}
                  />
                </Box>
              )}

              {view === "monthly" && (
                <Box
                  sx={{
                    flex: 1,
                    minHeight: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                    overflow: "hidden",
                  }}
                >
                  <Box
                    sx={{
                      flexShrink: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 2,
                      flexWrap: "wrap",
                    }}
                  >
                    <Typography
                      sx={{
                        color: "text.secondary",
                        fontSize: "0.8rem",
                        fontStyle: "italic",
                      }}
                    >
                      Hover a slice or row to highlight that{" "}
                      {isSpending ? "item" : "source"}.
                    </Typography>
                    <ChevronPill
                      label={`${MONTHS[monthIndex]} ${year}`}
                      sublabel={year === now.getFullYear() && monthIndex === now.getMonth() ? "Current Month" : undefined}
                      onPrev={() => shiftMonth(-1)}
                      onNext={() => shiftMonth(1)}
                      prevAria="Previous month"
                      nextAria="Next month"
                    />
                  </Box>

                  <MonthlySection
                    title={seriesTitle}
                    icon={seriesIcon}
                    accent={accent}
                    month={monthForSeries}
                    year={year}
                    allItems={allItemsForSeries}
                    itemsLabel={itemsLabel}
                    emptyLabel={emptyMonthLabel}
                  />
                </Box>
              )}
            </Paper>
          );
        })()
      )}
    </Box>
  );
};

// KPI card used across both series (Total, Monthly Avg, Highest Month, and
// series-specific extras like Weekly Average).
const StatTile = ({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) => (
  <Box
    sx={{
      p: 2,
      borderRadius: 2,
      bgcolor: "rgba(15, 23, 42, 0.5)",
      border: "1px solid rgba(255,255,255,0.05)",
    }}
  >
    <Typography
      sx={{
        fontSize: "0.7rem",
        fontWeight: 800,
        letterSpacing: 1,
        color: "text.secondary",
        textTransform: "uppercase",
        mb: 0.5,
      }}
    >
      {label}
    </Typography>
    <Typography
      sx={{
        fontSize: "1.4rem",
        fontWeight: 800,
        color: "white",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {value}
    </Typography>
    {hint && (
      <Typography
        sx={{
          fontSize: "0.72rem",
          color: "text.secondary",
          fontWeight: 600,
          mt: 0.25,
        }}
      >
        {hint}
      </Typography>
    )}
  </Box>
);

// Prev/Next date picker used in both the yearly and monthly headers. `sublabel`
// shows "Current Year"/"Current Month" so the user immediately knows whether
// they're viewing live-current or a historical navigation. Uses NavigateBefore/
// NavigateNext because ChevronLeft/Right are hidden globally via CSS.
const ChevronPill = ({
  label,
  sublabel,
  onPrev,
  onNext,
  prevAria,
  nextAria,
}: {
  label: string;
  sublabel?: string;
  onPrev: () => void;
  onNext: () => void;
  prevAria: string;
  nextAria: string;
}) => (
  <Box
    sx={{
      display: "flex",
      alignItems: "center",
      gap: 1,
      px: 1,
      py: 0.5,
      borderRadius: 2,
      bgcolor: "rgba(15, 23, 42, 0.5)",
      border: "1px solid rgba(129, 140, 248, 0.15)",
    }}
  >
    <IconButton
      onClick={onPrev}
      aria-label={prevAria}
      sx={{
        color: "primary.light",
        "&:hover": { bgcolor: "rgba(129, 140, 248, 0.18)" },
      }}
    >
      <NavigateBeforeIcon sx={{ fontSize: 28 }} />
    </IconButton>
    <Box sx={{ minWidth: 140, textAlign: "center" }}>
      <Typography
        sx={{
          fontWeight: 800,
          color: "white",
          fontSize: "0.95rem",
          letterSpacing: 0.3,
          lineHeight: 1.2,
        }}
      >
        {label}
      </Typography>
      {sublabel && (
        <Typography
          sx={{
            fontSize: "0.6rem",
            fontWeight: 900,
            letterSpacing: "1px",
            textTransform: "uppercase",
            color: "primary.light",
            mt: 0.3,
          }}
        >
          {sublabel}
        </Typography>
      )}
    </Box>
    <IconButton
      onClick={onNext}
      aria-label={nextAria}
      sx={{
        color: "primary.light",
        "&:hover": { bgcolor: "rgba(129, 140, 248, 0.18)" },
      }}
    >
      <NavigateNextIcon sx={{ fontSize: 28 }} />
    </IconButton>
  </Box>
);

const SectionHeader = ({
  title,
  icon,
  accent,
}: {
  title: string;
  icon: React.ReactNode;
  accent: string;
}) => (
  <Box
    sx={{
      display: "flex",
      alignItems: "center",
      gap: 1.25,
      mb: 2.5,
      pb: 1.5,
      borderBottom: `1px solid ${accent}22`,
    }}
  >
    <Box
      sx={{
        color: accent,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: 36,
        height: 36,
        borderRadius: 1.5,
        bgcolor: `${accent}18`,
        border: `1px solid ${accent}33`,
      }}
    >
      {icon}
    </Box>
    <Typography
      variant="h6"
      sx={{
        color: "white",
        fontWeight: 800,
        textTransform: "uppercase",
        letterSpacing: 0.5,
      }}
    >
      {title}
    </Typography>
  </Box>
);

const innerCardSx = (accent: string) => ({
  p: { xs: 2.5, md: 3 },
  borderRadius: 3,
  bgcolor: "rgba(15, 23, 42, 0.55)",
  border: `1px solid ${accent}30`,
  borderTop: `3px solid ${accent}`,
  boxShadow: "0 2px 8px rgba(0,0,0,0.25)",
});

// Yearly panel: KPI tiles above the MonthlyStackedBars chart. Grid column
// count is dynamically computed from tilesAfterAverage so all tiles stay
// evenly spaced regardless of series (income adds Weekly Average, spending
// doesn't — so spending has 3 tiles, income has 4).
const YearlySection = ({
  title,
  icon,
  accent,
  year,
  data,
  kpis,
  allItems,
  emptyTotalLabel,
  onMonthClick,
  tilesAfterAverage = [],
}: {
  title: string;
  icon: React.ReactNode;
  accent: string;
  year: number;
  data: MonthlySpend[];
  kpis: ReturnType<typeof computeKpis>;
  allItems: { id: string; name?: string }[];
  emptyTotalLabel: string;
  onMonthClick?: (idx: number) => void;
  tilesAfterAverage?: { label: string; value: string; hint?: string }[];
}) => (
  <Paper
    elevation={0}
    sx={{
      ...innerCardSx(accent),
      flex: 1,
      minHeight: 0,
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
    }}
  >
    <SectionHeader title={title} icon={icon} accent={accent} />
    <Box
      sx={{
        flexShrink: 0,
        display: "grid",
        gridTemplateColumns: {
          xs: "1fr",
          sm: "repeat(2, 1fr)",
          md: `repeat(${3 + tilesAfterAverage.length}, 1fr)`,
        },
        gap: 2,
        mb: 3,
      }}
    >
      <StatTile
        label={`${year} Total`}
        value={
          kpis.total > 0 ? formatMoney(kpis.total) : emptyTotalLabel
        }
      />
      <StatTile
        label="Monthly Average"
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
        label="Highest Month"
        value={
          kpis.highest && kpis.highest.totalCents > 0
            ? formatMoney(kpis.highest.totalCents)
            : "—"
        }
        hint={
          kpis.highest && kpis.highest.totalCents > 0
            ? `${MONTHS[kpis.highest.monthIndex]} ${year}`
            : undefined
        }
      />
    </Box>
    <Box
      sx={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <MonthlyStackedBars
        data={data}
        allItems={allItems}
        year={year}
        onMonthClick={onMonthClick}
      />
    </Box>
  </Paper>
);

// Monthly panel: single donut breakdown for the selected month. Thin wrapper
// around MonthlyPie so the section styling (border, header, accent) stays
// consistent with YearlySection.
const MonthlySection = ({
  title,
  icon,
  accent,
  month,
  year,
  allItems,
  itemsLabel,
  emptyLabel,
}: {
  title: string;
  icon: React.ReactNode;
  accent: string;
  month: MonthlySpend | undefined;
  year: number;
  allItems: { id: string; name?: string }[];
  itemsLabel: string;
  emptyLabel: string;
}) => (
  <Paper
    elevation={0}
    sx={{
      ...innerCardSx(accent),
      flex: 1,
      minHeight: 0,
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
    }}
  >
    <SectionHeader title={title} icon={icon} accent={accent} />
    {month ? (
      <MonthlyPie
        month={month}
        year={year}
        allItems={allItems}
        itemsLabel={itemsLabel}
        emptyLabel={emptyLabel}
      />
    ) : null}
  </Paper>
);
