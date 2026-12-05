"use client";

/**
 * PersonalOverview — pay-week breakdown of personal (non-bill) expenses.
 *
 * Renders three flavors of personal item per pay period:
 *   1. `repeatWeekly` — a flat entry every pay week (Gas, Spending, etc.).
 *   2. Fixed with `weekOfMonth` or `dueDate` — appears in exactly one week.
 *   3. `splitAcrossWeeks` — monthly amount distributed proportionally via
 *      `computeSplitPersonalAllocations` so surplus-target headroom is honored
 *      each pay week (the split's share shrinks in weeks with heavy bills).
 *
 * The arithmetic lives in lib/overview-model.ts (`computePersonalWeeks`),
 * shared with the phone app; this component only draws.
 *
 * Read-only presenter. Needs `bills` + `incomes` in addition to
 * `personalBills` because split distribution depends on per-week room
 * (income − bills − fixed personal). `splits` are the BillSplit rows so
 * bill-side allocations aren't miscounted while sizing split personals.
 */

import { Box, Grid, Typography, Paper } from "@mui/material";
import { SummarySection } from "./SummarySection";
import { DashboardCard } from "./DashboardCard";
import PersonIcon from "@mui/icons-material/Person";
import { BillSplitRecord, PayPeriod } from "../../lib/pay-period-utils";
// Which personal items land in which pay week (shared with the phone app's Overview screen).
import {
  computePersonalWeeks,
  personalCardSubtitle,
  splitPersonalSubtitle,
  type PersonalWeek,
} from "../../lib/overview-model";

interface PersonalBill {
  id: string;
  name: string;
  amount: number;
  dueDate: number;
  weekOfMonth?: number | null;
  repeatWeekly: boolean;
  splitAcrossWeeks?: boolean;
}

interface PersonalOverviewProps {
  personalBills: PersonalBill[];
  bills?: any[];
  incomes?: any[];
  /** IncomeOverride rows: a week with one has that paycheck as its income (room for split personals). */
  incomeOverrides?: any[];
  /** BillOverride rows: a payment with a temporary amount counts at that amount (room for split personals). */
  billOverrides?: any[];
  settings: any;
  viewYear?: number;
  viewMonth?: number;
  splits?: BillSplitRecord[];
}

export const PersonalOverview: React.FC<PersonalOverviewProps> = ({
  personalBills,
  bills = [],
  incomes = [],
  incomeOverrides = [],
  billOverrides = [],
  settings,
  viewYear,
  viewMonth,
  splits = [],
}) => {
  if (!settings) return null;

  // The cards of each pay week — fixed items in display order, this week's
  // slices of the split items, the week's subtotal: lib/overview-model.ts
  // (moved there unchanged in Dec 2026, so the phone app's Overview shows the
  // same cards). Split distribution needs the week's room (income − bills −
  // fixed personal), which is why bills, incomes and splits are passed along.
  const { periods, weeks, activePeriods } = computePersonalWeeks<PersonalBill>({
    personalBills,
    bills,
    incomes,
    incomeOverrides,
    billOverrides,
    settings,
    viewYear,
    viewMonth,
    splits,
    today: new Date(),
  });

  const renderPeriod = (period: PayPeriod, week: PersonalWeek<PersonalBill>) => {
    const { fixed: fixedForPeriod, splits: splitsForPeriod, subtotal } = week;

    if (fixedForPeriod.length === 0 && splitsForPeriod.length === 0) return null;

    return (
      // Responsive width based on ACTIVE (non-empty) periods — mirrors the
      // pattern in BillsOverview so both sections align column-by-column.
      <Grid
        key={period.key}
        size={{
          xs: 12,
          sm: activePeriods.length > 1 ? 6 : 12,
          md: activePeriods.length > 2 ? 4 : activePeriods.length > 1 ? 6 : 12,
          lg: activePeriods.length > 0 ? 12 / activePeriods.length : 12,
        }}
      >
        <Box
          sx={{
            mb: 2,
            borderRadius: 2,
            border: period.isCurrent
              ? `1px solid ${period.color}55`
              : "1px solid transparent",
            p: period.isCurrent ? 1.5 : 0,
            bgcolor: period.isCurrent ? `${period.color}0a` : "transparent",
          }}
        >
          <Box
            sx={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              // Same wrapping rule as BillsOverview: the TOTAL drops under the
              // label as one piece on a narrow card.
              flexWrap: "wrap",
              columnGap: 1,
              mb: 1.5,
              px: 1,
              borderBottom: `1px solid ${period.color}33`,
              pb: 1,
            }}
          >
            <Box>
              <Typography
                variant="caption"
                sx={{
                  fontWeight: 900,
                  color: period.color,
                  textTransform: "uppercase",
                  letterSpacing: "1.5px",
                  display: "block",
                  whiteSpace: "nowrap",
                }}
              >
                {period.label}
                {period.isCurrent && (
                  <Box
                    component="span"
                    sx={{
                      ml: 1,
                      px: 0.75,
                      py: 0.1,
                      bgcolor: `${period.color}22`,
                      borderRadius: 1,
                      fontSize: "0.6rem",
                      verticalAlign: "middle",
                    }}
                  >
                    NOW
                  </Box>
                )}
              </Typography>
              <Typography
                variant="caption"
                sx={{ color: "text.disabled", fontSize: "0.65rem" }}
              >
                {period.dateRange}
              </Typography>
            </Box>
            <Typography
              variant="caption"
              sx={{ fontWeight: 800, color: "text.secondary", letterSpacing: 0.5, whiteSpace: "nowrap" }}
            >
              TOTAL:{" "}
              <span style={{ color: "white" }}>
                $
                {subtotal.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </span>
            </Typography>
          </Box>

          <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
            {fixedForPeriod.map((bill) => (
              <DashboardCard
                key={bill.id}
                name={bill.name}
                amount={bill.amount}
                subtitle={personalCardSubtitle(bill)}
                color={period.color}
              />
            ))}
            {splitsForPeriod.map(({ bill, cents }) => (
              <DashboardCard
                key={bill.id}
                name={bill.name}
                amount={cents / 100}
                subtitle={splitPersonalSubtitle(bill)}
                color={period.color}
              />
            ))}
          </Box>
        </Box>
      </Grid>
    );
  };

  return (
    <SummarySection
      title="Personal"
      icon={<PersonIcon />}
      iconAccent="#818cf8"
    >
      <Grid container spacing={3}>
        {personalBills.length > 0 ? (
          periods.map((p, i) => renderPeriod(p, weeks[i]))
        ) : (
          <Grid size={{ xs: 12 }}>
            <Paper
              elevation={0}
              sx={{
                py: 6,
                textAlign: "center",
                bgcolor: "rgba(15, 23, 42, 0.2)",
                borderRadius: 3,
                border: "1px dashed rgba(255,255,255,0.05)",
              }}
            >
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ fontStyle: "italic", fontWeight: 600 }}
              >
                No personal items recorded
              </Typography>
            </Paper>
          </Grid>
        )}
      </Grid>
    </SummarySection>
  );
};
