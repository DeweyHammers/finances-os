/**
 * CashFlowOverview — pay-week surplus grid on the Overview page.
 *
 * For each pay period in the current view, computes income − (bills + fixed
 * personal + distributed split personal) and displays the resulting surplus
 * plus a monthly aggregate card. Splits use `computeSplitPersonalAllocations`
 * so per-week surplus-target headroom is honored proportionally rather than
 * dumping the whole monthly amount into one week.
 *
 * A pay week whose paycheck has an override (Income page → "Upcoming
 * paychecks", e.g. a 32-hour week) shows that amount as its income, with the
 * hours under the number and in the income tooltip.
 *
 * Read-only. Consumes `bills`, `personalBills`, `incomes`, `incomeOverrides`,
 * `settings`, and `splits` (persisted BillSplit rows) already fetched by the
 * Overview page.
 */

import { FC } from "react";
import { Box, Grid, Typography, Paper, Tooltip } from "@mui/material";
import { BillSplitRecord, PayPeriod } from "../../lib/pay-period-utils";
// The numbers of this section (shared with the phone app's Overview screen).
import { computeCashFlow, type IncomeLine } from "../../lib/overview-model";
import {
  TooltipBody,
  TooltipTitle,
  tooltipStyleProps,
} from "../../lib/tooltip-styles";

// Layout of the pay week row, in pixels. A pay week card needs about 150px
// for its heading, its dates on one line and INCOME beside EXPENSES; the
// surplus card beside them is 200px; the gap is the theme's spacing 3.
const MIN_PAY_WEEK_CARD_WIDTH = 150;
const SURPLUS_CARD_WIDTH = 200;
const CARD_GAP = 24;

interface CashFlowOverviewProps {
  settings: any;
  bills: any[];
  personalBills: any[];
  incomes?: any[];
  /** IncomeOverride rows: single paychecks that differ from their income's regular amount. */
  incomeOverrides?: any[];
  /** BillOverride rows: months in which a bill has a temporary amount. */
  billOverrides?: any[];
  viewYear?: number;
  viewMonth?: number;
  splits?: BillSplitRecord[];
}

export const CashFlowOverview: FC<CashFlowOverviewProps> = ({
  settings,
  bills,
  personalBills,
  incomes = [],
  incomeOverrides = [],
  billOverrides = [],
  viewYear,
  viewMonth,
  splits = [],
}) => {
  if (!settings) return null;

  // Income, expenses and surplus per pay week — the rows of the AllowanceCard
  // grid: lib/overview-model.ts (moved there unchanged in Dec 2026, so the
  // phone app's Overview shows the same numbers).
  const { periods, periodData, totalAllowance } = computeCashFlow({
    settings,
    bills,
    personalBills,
    incomes,
    incomeOverrides,
    billOverrides,
    viewYear,
    viewMonth,
    splits,
    today: new Date(),
  });

  // Big-number display: the dollar sign, integer part and decimal use
  // different font sizes/weights so the amount reads at a glance. Split
  // into components rather than a single Typography so the styling can
  // differ per segment (small $ prefix, huge digits, medium .XX suffix).
  const AmountDisplay = ({
    amount,
    color,
    size = "large",
  }: {
    amount: number;
    color: string;
    size?: "medium" | "large";
  }) => {
    const absAmount = Math.abs(amount);
    const integerPart = Math.floor(absAmount).toLocaleString();
    const decimalPart = absAmount.toFixed(2).split(".")[1];
    const isLarge = size === "large";
    const isNegative = amount < 0;

    return (
      <Box
        sx={{
          display: "inline-flex",
          alignItems: "baseline",
          justifyContent: "center",
          color: color,
          width: "100%",
          mt: 2,
          pt: 3,
          borderTop: "1px solid rgba(255,255,255,0.05)",
        }}
      >
        <Typography
          sx={{
            fontSize: isLarge ? "1.4rem" : "1.1rem",
            fontWeight: 900,
            mr: 0.5,
            opacity: 0.6,
            lineHeight: 1,
          }}
        >
          $
        </Typography>
        {isNegative && (
          <Typography
            sx={{
              fontSize: isLarge ? "3.2rem" : "2.2rem",
              fontWeight: 900,
              letterSpacing: "-1.5px",
              lineHeight: 1,
            }}
          >
            -
          </Typography>
        )}
        <Typography
          sx={{
            fontSize: isLarge ? "3.2rem" : "2.2rem",
            fontWeight: 900,
            letterSpacing: "-1.5px",
            lineHeight: 1,
          }}
        >
          {integerPart}
        </Typography>
        <Typography
          sx={{
            fontSize: isLarge ? "1.6rem" : "1.2rem",
            fontWeight: 800,
            ml: 0.2,
            opacity: 0.8,
            lineHeight: 1,
          }}
        >
          .{decimalPart}
        </Typography>
      </Box>
    );
  };

  const AllowanceCard = ({
    period,
    amount,
    income,
    expenses,
    incomeSources,
    expensesBreakdown,
  }: {
    period: PayPeriod;
    amount: number;
    income: number;
    expenses: number;
    incomeSources: IncomeLine[];
    expensesBreakdown: { bills: number; personal: number };
  }) => {
    // Negative surplus → red regardless of the period's usual color, so
    // shortfall weeks visually pop against the standard color-coded grid.
    const cardColor = amount < 0 ? "#f43f5e" : period.color;

    return (
      <Paper
        elevation={0}
        sx={{
          p: 3,
          borderRadius: 4,
          display: "flex",
          flexDirection: "column",
          bgcolor: period.isCurrent
            ? `${period.color}0d`
            : "rgba(15, 23, 42, 0.55)",
          border: `1px solid ${amount < 0 ? "rgba(244, 63, 94, 0.2)" : period.isCurrent ? `${period.color}44` : "rgba(129, 140, 248, 0.1)"}`,
          textAlign: "center",
          flex: 1,
          width: "100%",
          justifyContent: "space-between",
          position: "relative",
          overflow: "hidden",
        }}
      >
        <Box
          sx={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 4,
            bgcolor: cardColor,
            opacity: 0.8,
          }}
        />

        <Box>
          <Typography
            variant="caption"
            sx={{
              fontWeight: 900,
              color: "text.secondary",
              letterSpacing: "2px",
              mb: 0.5,
              textTransform: "uppercase",
              display: "block",
            }}
          >
            {/* "PAY WEEK 4" never breaks across lines; on a narrow card only
                the NOW tag moves down to its own line. */}
            <Box component="span" sx={{ whiteSpace: "nowrap" }}>
              {period.label}
            </Box>
            {period.isCurrent && (
              <Box
                component="span"
                sx={{
                  ml: 1,
                  px: 0.75,
                  py: 0.1,
                  bgcolor: `${period.color}22`,
                  color: period.color,
                  borderRadius: 1,
                  fontSize: "0.6rem",
                  verticalAlign: "middle",
                  display: "inline-block",
                  whiteSpace: "nowrap",
                }}
              >
                NOW
              </Box>
            )}
          </Typography>
          <Typography
            variant="caption"
            sx={{
              display: "block",
              color: "text.disabled",
              fontSize: "0.65rem",
              mb: 2,
            }}
          >
            {period.dateRange}
          </Typography>

          <Grid container spacing={2} sx={{ mb: 3 }}>
            <Grid size={{ xs: 6 }} sx={{ position: "relative" }}>
              <Typography
                variant="caption"
                sx={{ display: "block", color: "text.secondary", fontWeight: 800, fontSize: "0.65rem", mb: 0.5 }}
              >
                INCOME
              </Typography>
              <Tooltip
                placement="top"
                arrow
                {...tooltipStyleProps(period.color)}
                title={
                  <>
                    <TooltipTitle color={period.color}>Income sources</TooltipTitle>
                    {incomeSources.length === 0 ? (
                      <TooltipBody>No income this week</TooltipBody>
                    ) : (
                      incomeSources.map((s) => (
                        <Box key={s.name} sx={{ display: "flex", justifyContent: "space-between", gap: 3 }}>
                          <Typography sx={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.85)", lineHeight: 1.4 }}>
                            {s.name}
                            {/* This week's paycheck was set by hand on the Income page. */}
                            {s.customLabel && (
                              <Box component="span" sx={{ color: "#fbbf24", fontWeight: 700 }}>{` · ${s.customLabel}`}</Box>
                            )}
                          </Typography>
                          <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, color: "#3DBC83", lineHeight: 1.4 }}>${s.amount.toFixed(2)}</Typography>
                        </Box>
                      ))
                    )}
                  </>
                }
              >
                <Typography variant="body1" sx={{ fontWeight: 900, color: "success.light", cursor: "default", display: "inline-block" }}>
                  ${income.toFixed(0)}
                </Typography>
              </Tooltip>
              {/* Only on a week whose paycheck has a per-week override: says
                  at a glance which week is the short (or long) one. Absolutely
                  positioned in the gap under the amount (the grid's mb: 3), so
                  the card keeps the height of its neighbours and the Surplus
                  rows stay level across the row. */}
              {incomeSources.some((s) => s.customLabel) && (
                <Typography
                  sx={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: "100%",
                    color: "#fbbf24",
                    fontWeight: 800,
                    fontSize: "0.6rem",
                    lineHeight: 1.2,
                    whiteSpace: "nowrap",
                  }}
                >
                  {incomeSources.find((s) => s.customLabel)!.customLabel}
                </Typography>
              )}
            </Grid>

            <Grid size={{ xs: 6 }}>
              <Typography
                variant="caption"
                sx={{ display: "block", color: "text.secondary", fontWeight: 800, fontSize: "0.65rem", mb: 0.5 }}
              >
                EXPENSES
              </Typography>
              <Tooltip
                placement="top"
                arrow
                {...tooltipStyleProps(period.color)}
                title={
                  <>
                    <TooltipTitle color={period.color}>Expenses breakdown</TooltipTitle>
                    {expensesBreakdown.bills > 0 && (
                      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 3 }}>
                        <Typography sx={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.85)", lineHeight: 1.4 }}>Bills</Typography>
                        <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, color: "#f43f5e", lineHeight: 1.4 }}>${expensesBreakdown.bills.toFixed(2)}</Typography>
                      </Box>
                    )}
                    {expensesBreakdown.personal > 0 && (
                      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 3 }}>
                        <Typography sx={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.85)", lineHeight: 1.4 }}>Personal</Typography>
                        <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, color: "#f43f5e", lineHeight: 1.4 }}>${expensesBreakdown.personal.toFixed(2)}</Typography>
                      </Box>
                    )}
                    {expensesBreakdown.bills === 0 && expensesBreakdown.personal === 0 && (
                      <TooltipBody>No expenses this week</TooltipBody>
                    )}
                  </>
                }
              >
                <Typography variant="body1" sx={{ fontWeight: 900, color: "#f43f5e", cursor: "default", display: "inline-block" }}>
                  ${expenses.toFixed(0)}
                </Typography>
              </Tooltip>
            </Grid>
          </Grid>
        </Box>

        <Box sx={{ mt: "auto" }}>
          <Typography
            variant="caption"
            sx={{
              display: "block",
              color: "text.secondary",
              fontWeight: 800,
              fontSize: "0.65rem",
              letterSpacing: "1.5px",
              textTransform: "uppercase",
              mb: 0.5,
            }}
          >
            Surplus
          </Typography>
          <AmountDisplay
            amount={amount}
            color={cardColor}
            size={periods.length > 2 ? "medium" : "large"}
          />
        </Box>
      </Paper>
    );
  };

  // The widest this section may be and still be too narrow for every pay week
  // card to sit BESIDE the 200px surplus card. Up to that width the surplus
  // card takes a row of its own and the pay weeks share the first row.
  //
  // The lg breakpoint alone was not enough (user report, Dec 23 2026: the
  // tour's sandbox clip, recorded in a 1280px window): what counts is the room
  // this section has, not the window, and how many pay weeks the month has. A
  // month with five paydays in a 1280px window left each card 106px — the
  // "PAY WEEK 1" heading cut off, INCOME and EXPENSES printed over each other.
  // So it is a container query on the section's own width.
  const besideSurplusMinWidth =
    periodData.length * MIN_PAY_WEEK_CARD_WIDTH + SURPLUS_CARD_WIDTH + periodData.length * CARD_GAP;
  const tooNarrowForOneRow = `@container (max-width: ${besideSurplusMinWidth - 1}px)`;

  return (
    <Box sx={{ width: "100%", containerType: "inline-size" }}>
      {/* Pay week cards share one wrapping row: each card is at least 170px
          wide, so on a narrow window they flow onto two or three rows instead
          of squeezing five cards (plus the surplus card) into one line. */}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: `${CARD_GAP}px`, alignItems: "stretch" }}>
        {/* Pay week cards */}
        {periodData.map((data) => (
          // lg and up: plain `flex: 1` as before, so five cards + the
          // surplus card always share one row on a wide window. Below lg the
          // 170px basis makes them wrap instead of squashing.
          <Box
            key={data.period.key}
            sx={{ flex: { xs: "1 1 170px", lg: "1 1 0%" }, minWidth: 0 }}
          >
            <AllowanceCard
              period={data.period}
              amount={data.allowance}
              income={data.income}
              expenses={data.expenses}
              incomeSources={data.incomeSources}
              expensesBreakdown={data.expensesBreakdown}
            />
          </Box>
        ))}

        {/* Monthly surplus total */}
        <Paper
          elevation={0}
          sx={{
            p: 3,
            borderRadius: 4,
            // Fixed 200px beside the cards on a wide window; once the row
            // wraps it takes a full line of its own.
            flex: { xs: "1 1 100%", lg: `0 0 ${SURPLUS_CARD_WIDTH}px` },
            // A wide window whose section is still too narrow for this
            // month's pay weeks: the same full line. "&&" so it wins over
            // the lg rule above whatever order the two are written out in.
            [tooNarrowForOneRow]: { "&&": { flex: "1 1 100%" } },
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            bgcolor: totalAllowance < 0 ? "rgba(244,63,94,0.08)" : "rgba(61,188,131,0.08)",
            border: `1px solid ${totalAllowance < 0 ? "rgba(244,63,94,0.25)" : "rgba(61,188,131,0.25)"}`,
            position: "relative",
            overflow: "hidden",
            textAlign: "center",
          }}
        >
          <Box
            sx={{
              position: "absolute",
              top: 0, left: 0, right: 0,
              height: 4,
              bgcolor: totalAllowance < 0 ? "#f43f5e" : "#3DBC83",
            }}
          />
          <Typography
            variant="caption"
            sx={{
              fontWeight: 900,
              color: "text.secondary",
              letterSpacing: "1.5px",
              textTransform: "uppercase",
              display: "block",
              mt: 0.5,
            }}
          >
            Monthly<br />Surplus Total
          </Typography>
          <Box>
            <AmountDisplay
              amount={totalAllowance}
              color={totalAllowance < 0 ? "#f43f5e" : "#3DBC83"}
              size="medium"
            />
          </Box>
        </Paper>
      </Box>
    </Box>
  );
};
