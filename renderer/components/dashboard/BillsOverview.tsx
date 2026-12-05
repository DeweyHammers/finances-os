"use client";

/**
 * BillsOverview — pay-week breakdown of bill obligations for the Overview page.
 *
 * Renders one card per bill occurrence per pay week, driven by the split
 * allocations persisted in `BillSplit` (see `pay-period-utils`). A single
 * monthly bill can appear more than once in a view (in-month firing plus a
 * forward-extended next-month firing), so allocations are keyed by
 * `(billId, occurrenceCoord)` — never by billId alone. Split bills show
 * "Saved X / Total Y" progress accumulated ONLY across splits for the same
 * occurrence, so a bill's Sep 4 split doesn't inflate its Oct 4 card.
 *
 * A payment due in a month with a TEMPORARY amount (a BillOverride row — the
 * bill's edit form) shows that amount, with "Usually $X" under
 * its due date; a temporary $0 is a dimmed $0.00 card rather than a missing
 * one. See CLAUDE.md → "Temporary bill amounts".
 *
 * Read-only presenter: mutations happen in the Overview optimizer which
 * writes BillSplit rows this component then reads. Props: `bills` (raw list),
 * `settings` (payday / cycle), `viewYear`/`viewMonth` (period target),
 * `splits` (persisted BillSplit rows for this month).
 */

import { Box, Grid, Typography, Paper, Tooltip } from "@mui/material";
import { SummarySection } from "./SummarySection";
import { DashboardCard } from "./DashboardCard";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import CallSplitIcon from "@mui/icons-material/CallSplit";
import { BillSplitRecord, PayPeriod } from "../../lib/pay-period-utils";
// Which bill cards a pay week has and what each one says (shared with the
// phone app's Overview screen).
import {
  describeAllocatedBill,
  resolveOverviewView,
  resolvePeriodBills as resolveBillsOfPeriod,
  type AllocatedBill as AllocatedBillOf,
} from "../../lib/overview-model";
import {
  TooltipBody,
  TooltipTitle,
  tooltipStyleProps,
} from "../../lib/tooltip-styles";

interface Bill {
  id: string;
  name: string;
  amount: number;
  dueDate: number;
  withdrawalCycle: string;
  neverSplit?: boolean;
}

interface BillsOverviewProps {
  bills: Bill[];
  /** BillOverride rows: months in which a bill has a temporary amount. */
  billOverrides?: any[];
  settings: any;
  viewYear?: number;
  viewMonth?: number;
  splits?: BillSplitRecord[];
}

/** One bill card: a bill occurrence's share in one pay week (lib/overview-model.ts). */
type AllocatedBill = AllocatedBillOf<Bill>;

export const BillsOverview: React.FC<BillsOverviewProps> = ({
  bills,
  billOverrides = [],
  settings,
  viewYear,
  viewMonth,
  splits = [],
}) => {
  if (!settings) return null;

  // ── The view (payday cadence, pay periods, month keys) and the cards of a
  // pay week: lib/overview-model.ts (moved there unchanged in Dec 2026, so
  // the phone app's Overview shows the same cards with the same words). ──
  const view = resolveOverviewView(settings, viewYear, viewMonth, new Date());
  const { periods } = view;

  // One row per bill occurrence slice in this pay week, sorted by occurrence
  // (Sep 4 above Oct 4).
  const resolvePeriodBills = (period: PayPeriod): AllocatedBill[] =>
    resolveBillsOfPeriod(bills, period, view, splits, billOverrides);

  // Only pay weeks with at least one bill contribute to the responsive
  // grid width calc below (empty pay weeks still render null / a null Grid).
  const activePeriods = periods.filter(
    (p) => resolvePeriodBills(p).length > 0,
  );

  const renderPeriod = (period: PayPeriod) => {
    const periodBills = resolvePeriodBills(period);

    if (periodBills.length === 0) return null;

    const subtotal = periodBills.reduce(
      (acc, x) => acc + x.amountCents / 100,
      0,
    );

    return (
      // Responsive grid: xs=full row, sm=half when >1 active period, md=three
      // per row, lg=split evenly across active periods (five columns need a
      // wide window — below lg they wrapped into unreadable 80px cards).
      // Using activePeriods (not periods) so empty pay weeks don't steal
      // column width from populated ones.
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
            bgcolor: period.isCurrent
              ? `${period.color}0a`
              : "transparent",
          }}
        >
          <Box
            sx={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              // On a narrow card the TOTAL moves under the label as one piece
              // instead of "PAY WEEK" / "4 NOW" and "TOTAL:" / "$451.80"
              // breaking across lines.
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
              sx={{
                fontWeight: 800,
                color: "text.secondary",
                letterSpacing: 0.5,
                whiteSpace: "nowrap",
              }}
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
            {periodBills.map((row) => {
              const { bill, amountCents, isSplit, coord } = row;
              // What the card says (lib/overview-model.ts → describeAllocatedBill):
              //   - "Due 5th" for this month's occurrence, "Due Oct 4th" for a
              //     next-month (forward-extended) one;
              //   - a split's first slice has no "Saved $X" line (its headline
              //     amount already IS the saved number); later slices show the
              //     running total. The bill's TOTAL is in the CallSplit badge
              //     tooltip, so the card face needs no Total line;
              //   - a $0 single-row occurrence is the optimizer's "skipped"
              //     marker (the bill landed in a pay week whose paycheck was
              //     already handed out): dimmed, and it says why, rather than
              //     a bare "$0.00" that reads like a data bug;
              //   - a $0 card whose payment has a temporary amount of $0 is
              //     NOT that marker: nothing is charged that month. It is
              //     dimmed the same way but says "Usually $X" instead.
              const { isSkipped, isNoCharge, subtitleLines, splitNote } = describeAllocatedBill(row, view);
              const [firstLine, secondLine] = subtitleLines;
              // A plain "Due 5th" stays a string; every other card (split,
              // skipped, temporary) is a small block of one or two rows.
              const subtitle =
                isSplit || secondLine ? (
                  <Box>
                    <Box component="span" sx={{ display: "block" }}>
                      {firstLine}
                    </Box>
                    {secondLine && (
                      <Box component="span" sx={{ display: "block", opacity: 0.85 }}>
                        {secondLine}
                      </Box>
                    )}
                  </Box>
                ) : (
                  firstLine
                );
              return (
                <Box
                  // One bill can legitimately appear twice in a week: its own
                  // firing plus a slice saved ahead for next month (different
                  // occurrence coords), so the key carries the coord too.
                  key={`${bill.id}-${coord}-${period.key}`}
                  sx={{ position: "relative", opacity: isSkipped || isNoCharge ? 0.55 : 1 }}
                >
                  <DashboardCard
                    name={bill.name}
                    amount={amountCents / 100}
                    subtitle={subtitle}
                    color={period.color}
                  />
                  {isSplit && (
                    <Tooltip
                      placement="top"
                      arrow
                      {...tooltipStyleProps(period.color)}
                      title={
                        <>
                          <TooltipTitle color={period.color}>
                            Split across pay weeks
                          </TooltipTitle>
                          {/* The bill's total and where the rest is saved; a temporary
                              amount is mentioned here too (a split card has no room
                              for the note on its face). */}
                          <TooltipBody>{splitNote}</TooltipBody>
                        </>
                      }
                    >
                      <Box
                        sx={{
                          position: "absolute",
                          top: 8,
                          right: 8,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          bgcolor: `${period.color}33`,
                          color: period.color,
                          pointerEvents: "auto",
                        }}
                      >
                        <CallSplitIcon sx={{ fontSize: 14 }} />
                      </Box>
                    </Tooltip>
                  )}
                </Box>
              );
            })}
          </Box>
        </Box>
      </Grid>
    );
  };

  return (
    <SummarySection
      title="Bills"
      icon={<ReceiptLongIcon />}
      iconAccent="#f43f5e"
    >
      <Grid container spacing={3}>
        {bills.length > 0 ? (
          periods.map((p) => renderPeriod(p))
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
                No bills recorded
              </Typography>
            </Paper>
          </Grid>
        )}
      </Grid>
    </SummarySection>
  );
};
