/**
 * What Ready to Assign shows now, and what it shows once past overspending is
 * taken off it (Dec 2026, audit A1). Made so the user can see the difference
 * on their own numbers BEFORE the new version is installed.
 *
 *   npx tsx scripts/ready-to-assign-check.ts
 *
 * READ ONLY: five GET requests to the running Finances OS app on this PC, and
 * a few lines on this screen. Nothing is written, saved or sent anywhere else.
 * (`--port 5859` asks the demo server instead.)
 */
import { computeReadyToAssign, monthStart, pastOverspending } from "../renderer/lib/budget-utils";
import { formatMoney } from "../renderer/lib/cents";
import { resolveItemDisplay } from "../renderer/lib/budget-display";

const at = process.argv.indexOf("--port");
const api = `http://127.0.0.1:${at > 0 ? Number(process.argv[at + 1]) : 5858}/api`;

async function read(resource: string): Promise<any[]> {
  const res = await fetch(`${api}/${resource}`);
  if (!res.ok) throw new Error(`${resource}: ${res.status}`);
  return res.json();
}

async function main() {
  const [transactions, assignments, items, bills, personals] = await Promise.all(["AccountTransaction", "BudgetMonth", "BudgetCategoryItem", "Bill", "Personal"].map(read));
  const now = new Date();
  const month = monthStart(new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)));
  const after = computeReadyToAssign({ transactions, assignments, month });
  const past = pastOverspending({ transactions, assignments, month });
  const total = past.reduce((sum, o) => sum + o.cents, 0);

  const nameOf = (id: string) => {
    const item = items.find((i) => i.id === id);
    return item ? resolveItemDisplay(item, bills, personals).displayName : "(deleted envelope)";
  };
  console.log("");
  console.log(`Ready to Assign now:            ${formatMoney(after + total)}`);
  console.log(`Ready to Assign with the fix:   ${formatMoney(after)}`);
  console.log(`Difference:                     ${formatMoney(-total)}`);
  console.log("");
  if (past.length === 0) console.log("No envelope was overspent in a past month, so nothing changes.");
  else {
    console.log("Where it comes from (what each envelope spent beyond its money in a finished month):");
    for (const o of [...past].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : b.cents - a.cents))) {
      console.log(`  ${o.month}  ${formatMoney(o.cents).padStart(11)}  ${nameOf(o.categoryItemId)}`);
    }
  }
  console.log("");
}

main().catch((e) => {
  console.error(`Could not read from the app. Is Finances OS open on this PC? (${(e as Error).message})`);
  process.exitCode = 1;
});
