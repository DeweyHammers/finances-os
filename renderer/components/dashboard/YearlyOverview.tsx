"use client";

/**
 * YearlyOverview — annual (non-monthly) costs grouped by calendar month.
 *
 * Renders YearlyCost records (things like annual insurance, subscriptions
 * renewing once/year) grouped by their `month` field, each group sorted
 * chronologically. Green (YEARLY_GREEN) is the yearly colour everywhere: this
 * section's icon, the summary tile at the top of the Overview, the Yearly
 * Costs page and the phone's Costs tab. Until the Dec 2026 UI pass the month
 * headings and cards here were pink (#ec4899), which is also pay week 2's
 * colour one section up, so the section read as two unrelated things.
 *
 * Read-only. Props: `yearlyCosts` (raw list) and `months` (localized month
 * names supplied by the parent — makes it locale-swappable without
 * duplicating month arrays here).
 */

import { Fragment } from "react";
import { Box } from "@mui/material";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonthOutlined";
import { useRouter } from "next/navigation";
import { EmptyState } from "../shared/EmptyState";
import { formatDollars } from "../../lib/cents";
import { UI, cardHeadSx, rowSx, subLineSx } from "../../lib/ui";

interface YearlyCost {
  id: string;
  name: string;
  amount: number;
  month: number;
  day: number;
}

interface YearlyOverviewProps {
  yearlyCosts: YearlyCost[];
  months: string[];
}

export const YearlyOverview: React.FC<YearlyOverviewProps> = ({
  yearlyCosts,
  months,
}) => {
  const router = useRouter();
  // Group yearly costs by month number, then sort chronologically
  // Two-step so numeric ordering happens BEFORE the number→name conversion —
  // sorting month name strings alphabetically ("April" before "January")
  // would be wrong. `cost.month` is 1-indexed; `months` array is 0-indexed.
  const groupedByMonthNum = yearlyCosts.reduce((acc: any, cost: any) => {
    const m = cost.month;
    if (!acc[m]) acc[m] = { costs: [], total: 0 };
    acc[m].costs.push(cost);
    acc[m].total += Number(cost.amount) || 0;
    return acc;
  }, {});
  const groupedYearly = Object.fromEntries(
    Object.entries(groupedByMonthNum)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([m, data]) => [months[Number(m) - 1], data]),
  );

  const yearTotal = yearlyCosts.reduce((sum, cost) => sum + (Number(cost.amount) || 0), 0);

  // Drawn as the inside of a card (the Overview's "Yearly costs" view gives
  // it the card and the scrolling): a heading with the year's total, then
  // each month that has a cost as a grey band with its rows under it.
  return (
    <Box>
      {/* Heading, months and amounts in the yearly teal, like the tile above (Jan 2 2027). */}
      <Box sx={{ ...cardHeadSx, color: UI.yearly }}>
        <span>Yearly costs</span>
        <span>{formatDollars(yearTotal)}</span>
      </Box>
      {Object.keys(groupedYearly).length > 0 ? (
        Object.entries(groupedYearly).map(([monthName, data]: [string, any]) => (
          <Fragment key={monthName}>
            <Box
              sx={{
                display: "flex",
                justifyContent: "space-between",
                gap: 1,
                px: 2.5,
                py: 1.375,
                fontWeight: 600,
                fontSize: "0.8125rem",
                color: UI.yearly,
                bgcolor: UI.raised,
                borderTop: `1px solid ${UI.hairline}`,
              }}
            >
              <span>{monthName}</span>
              <span>{formatDollars(data.total)}</span>
            </Box>
            {data.costs.map((cost: any) => (
              <Box key={cost.id} sx={rowSx}>
                <Box sx={{ minWidth: 0 }}>
                  <Box component="span" sx={{ display: "block", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {cost.name}
                  </Box>
                  <Box component="span" sx={subLineSx}>
                    {monthName} {cost.day}
                  </Box>
                </Box>
                <Box component="b" sx={{ fontWeight: 600, fontSize: "0.9375rem", flexShrink: 0, color: UI.yearly }}>
                  {formatDollars(cost.amount)}
                </Box>
              </Box>
            ))}
          </Fragment>
        ))
      ) : (
        // First-run card (shared EmptyState) linking to the Yearly Costs page.
        <Box sx={{ p: 2.5, borderTop: `1px solid ${UI.hairline}` }}>
          <EmptyState
            icon={<CalendarMonthIcon />}
            accent={UI.textSecondary}
            title="No yearly costs yet"
            description="Annual expenses like registrations, memberships and gifts show up here, laid out by the month they're due."
            actionLabel="Add a yearly cost"
            onAction={() => router.push("/YearlyCosts")}
            compact
          />
        </Box>
      )}
    </Box>
  );
};
