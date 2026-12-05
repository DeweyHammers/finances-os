/**
 * tabs.tsx — the tab screens that are still placeholders reading a few counts
 * (see ComingScreen). Each one moves to its own file when its real screen is
 * built: Cash did in piece 4 (screens/cash/), Overview in piece 5
 * (screens/overview/); Plan follows in 6, Costs in 7.
 */
import { ComingScreen } from "./ComingScreen";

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
