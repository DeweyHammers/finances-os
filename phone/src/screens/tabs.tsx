/**
 * tabs.tsx — the tab screens that are still placeholders reading a few counts
 * (see ComingScreen). Each one moves to its own file when its real screen is
 * built: Cash did in piece 4 (screens/cash/), Overview follows in 5, Plan in
 * 6, Costs in 7.
 */
import { ComingScreen } from "./ComingScreen";

export function OverviewScreen() {
  return (
    <ComingScreen
      what="Your pay weeks: income, the bills due, allowances and what is left over."
      counts={[
        { label: "Income sources", resource: "Income" },
        { label: "Bills", resource: "Bill" },
      ]}
    />
  );
}

export function PlanScreen() {
  return (
    <ComingScreen
      what="Your monthly plan: Ready to Assign, and what each envelope holds."
      counts={[
        { label: "Plan groups", resource: "BudgetCategoryGroup" },
        { label: "Plan items", resource: "BudgetCategoryItem" },
      ]}
    />
  );
}

export function CostsScreen() {
  return (
    <ComingScreen
      what="Your bills, personal expenses and yearly costs with their totals."
      counts={[
        { label: "Bills", resource: "Bill" },
        { label: "Personal expenses", resource: "Personal" },
        { label: "Yearly costs", resource: "YearlyCost" },
      ]}
    />
  );
}
