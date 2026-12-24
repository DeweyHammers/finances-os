/**
 * plan.ts — everything the Plan tab shows, as plain data, plus the hook that
 * reads it (plans/phone-app.md → "Screens" 2).
 *
 * NO ARITHMETIC LIVES HERE. Every number, every ⚠ badge and every sentence
 * comes from renderer/lib/plan-model.ts — the desktop Plan page's own
 * calculations, which that page calls from its memos. This file does the
 * plumbing the desktop's BudgetPage does (read the rows, hand them over) and
 * arranges the answer the way the phone draws it: one list of rows per group,
 * each row already carrying its label and its badge.
 *
 * The plumbing is where a phone-only mistake could hide, so it is pinned by
 * plan.parity.test.tsx against the desktop's rendered Plan page:
 *   - BillSplit rows of the current month AND the month before are read (a
 *     bill due in the month's first pay week was partly saved for the month
 *     before) — but not all 36 planned months, as the desktop does;
 *   - EVERY BudgetMonth row and EVERY transaction is read: Available rolls
 *     forward from an envelope's first month, and Ready to Assign counts
 *     them all;
 *   - the BillOverride rows (a temporary bill amount) and the BillNoCharge
 *     rows (a payment marked not charged) must reach the calculations, or the
 *     phone would show a ⚠ the desktop does not.
 *
 * Read-only: the phone assigns nothing, moves nothing and reorders nothing.
 */
import { useMemo } from "react";
import { resolveItemDisplay } from "../../../renderer/lib/budget-display";
import { monthKeyOf } from "../../../renderer/lib/pay-period-utils";
import {
  buildPlan,
  describePlanSync,
  describeReadyToAssign,
  groupAvailableCents,
  notChargedNote,
  planMonthOf,
  subsectionAvailableCents,
  unifiedGroupRows,
  type BudgetItem,
  type PlanModel,
  type PlanRows,
  type PlanSyncBadge,
  type ReadyToAssignState,
} from "../../../renderer/lib/plan-model";
import { BY_SORT_ORDER, useTransactions } from "./cash";
import { useList } from "./queries";

/** One envelope as the phone draws it. */
export interface PlanItemView {
  item: BudgetItem;
  /** The desktop row's label: "Streaming ($15.00 - 4th)", "Gas ($40.00)", "Vacation". */
  label: string;
  /**
   * The same label in the two lines a phone row draws it in: the name
   * ("Streaming") and, when the label says more, the rest ("$15.00 · 4th").
   */
  name: string;
  detail: string | null;
  /** The ⚠ badge and its sentence (describePlanSync). */
  badge: PlanSyncBadge;
  /** "Not charged · Nov 10" when a payment in view is marked not charged, else null. */
  notCharged: string | null;
}

/** A row directly under a group: an envelope, or a subsection with its own envelopes. */
export type PlanRowView =
  | { kind: "item"; id: string; item: PlanItemView }
  | { kind: "subsection"; id: string; name: string; availableCents: number; items: PlanItemView[] };

export interface PlanGroupView {
  id: string;
  name: string;
  /** The header amount: what all the group's envelopes have available. */
  availableCents: number;
  /** How many of its envelopes carry a ⚠ — shown on the header while the group is closed. */
  outOfSyncCount: number;
  /** Items and subsections as ONE list in the Plan's order (unifiedGroupRows). */
  rows: PlanRowView[];
}

export interface PlanView {
  /** The calculations' full answer (pay weeks, the enriched groups, …). */
  model: PlanModel;
  readyToAssign: { cents: number; state: ReadyToAssignState; label: string };
  groups: PlanGroupView[];
  /** Envelopes with a ⚠ in the whole Plan. */
  outOfSyncCount: number;
}

/**
 * A Plan label as the phone's two lines. The desktop writes one line, the
 * name with its amount and due day in brackets ("Streaming ($15.00 - 4th)");
 * a phone row is narrower and has a second line for exactly that. Only the
 * arrangement differs: the words are cut out of the desktop's own label, so
 * the two apps cannot name an envelope differently. A label that is not "the
 * name, then brackets" (a custom item, a bill that is gone) is the name alone.
 */
export function splitPlanLabel(name: string, label: string): { name: string; detail: string | null } {
  const open = `${name} (`;
  if (!name || !label.startsWith(open) || !label.endsWith(")")) return { name: label, detail: null };
  return { name, detail: label.slice(open.length, -1).replace(" - ", " · ") };
}

/**
 * The Plan of the month `today` is in, arranged for the phone. The rows go
 * straight into `buildPlan` (the desktop's calculations in the desktop's
 * order); what is added here is only arrangement — the label, badge and note
 * of each envelope looked up once, and each group's rows as one ordered list.
 */
export function buildPlanView(rows: PlanRows, today: Date): PlanView {
  const model = buildPlan(rows, today);

  const viewOf = (item: BudgetItem): PlanItemView => {
    // Bills at what the payment this view still saves for costs, as the
    // desktop's rows show them (model.displayBills).
    const display = resolveItemDisplay(item, model.displayBills, rows.personals as any[]);
    return {
      item,
      label: display.displayName,
      ...splitPlanLabel(display.liveName, display.displayName),
      badge: describePlanSync(item, model.periods, today),
      notCharged: notChargedNote(item),
    };
  };

  const groups = model.groups.map((group): PlanGroupView => {
    const itemsById = new Map(group.items.map((item) => [item.id, item]));
    const subsectionsById = new Map(group.subsections.map((subsection) => [subsection.id, subsection]));
    const rowViews = unifiedGroupRows(group).map((row): PlanRowView => {
      if (row.kind === "item") return { kind: "item", id: row.id, item: viewOf(itemsById.get(row.id)!) };
      const subsection = subsectionsById.get(row.id)!;
      return {
        kind: "subsection",
        id: subsection.id,
        name: subsection.name,
        availableCents: subsectionAvailableCents(subsection),
        items: subsection.items.map(viewOf),
      };
    });
    const envelopes = rowViews.flatMap((row) => (row.kind === "item" ? [row.item] : row.items));
    return {
      id: group.id,
      name: group.name,
      availableCents: groupAvailableCents(group),
      outOfSyncCount: envelopes.filter((envelope) => envelope.badge.showOutOfSync).length,
      rows: rowViews,
    };
  });

  return {
    model,
    readyToAssign: { cents: model.readyToAssignCents, ...describeReadyToAssign(model.readyToAssignCents) },
    groups,
    outOfSyncCount: groups.reduce((count, group) => count + group.outOfSyncCount, 0),
  };
}

/** Every envelope of a view, in the order the screen lists them. */
export const planEnvelopes = (view: PlanView): PlanItemView[] =>
  view.groups.flatMap((group) => group.rows.flatMap((row) => (row.kind === "item" ? [row.item] : row.items)));

export interface PlanData {
  /** The first answers are still on their way. */
  loading: boolean;
  /** A read failed; the status line offers the retry. */
  failed: boolean;
  /** No groups yet: the Plan is built in the desktop app. */
  empty: boolean;
  view: PlanView | null;
}

/**
 * Reads and builds the Plan. Thirteen plain list reads — most of them the
 * very lists the Cash tab and the Overview already hold, so TanStack Query
 * answers them from its cache (same resource, same query) — and never one
 * batch (plans/phone-app.md → "Spike results").
 */
export function usePlan(today: Date): PlanData {
  const groups = useList("BudgetCategoryGroup", BY_SORT_ORDER);
  const items = useList("BudgetCategoryItem", BY_SORT_ORDER);
  const subsections = useList("BudgetCategorySubsection", BY_SORT_ORDER);
  const months = useList("BudgetMonth");
  const transactions = useTransactions();
  const bills = useList("Bill");
  const personals = useList("Personal");
  const incomes = useList("Income");
  const incomeOverrides = useList("IncomeOverride");
  const billOverrides = useList("BillOverride");
  const noCharges = useList("BillNoCharge");
  const settings = useList("AppSettings");

  // The plan's rows (BillSplit) for the Plan's month and the month before it.
  const month = planMonthOf(today);
  const year = month.getUTCFullYear();
  const monthIndex = month.getUTCMonth();
  const before = new Date(Date.UTC(year, monthIndex - 1, 1));
  const splitsHere = useList("BillSplit", { monthKey: monthKeyOf(year, monthIndex) });
  const splitsBefore = useList("BillSplit", { monthKey: monthKeyOf(before.getUTCFullYear(), before.getUTCMonth()) });

  const queries = [
    groups, items, subsections, months, transactions, bills, personals, incomes,
    incomeOverrides, billOverrides, noCharges, settings, splitsHere, splitsBefore,
  ];
  const failed = queries.some((q) => q.isError);
  const loading = !failed && queries.some((q) => !q.data);

  const view = useMemo(() => {
    if (
      !groups.data || !items.data || !subsections.data || !months.data || !transactions.data ||
      !bills.data || !personals.data || !incomes.data || !incomeOverrides.data || !billOverrides.data ||
      !noCharges.data || !settings.data || !splitsHere.data || !splitsBefore.data
    ) {
      return null;
    }
    return buildPlanView(
      {
        groups: groups.data,
        items: items.data,
        subsections: subsections.data,
        months: months.data,
        transactions: transactions.data,
        bills: bills.data,
        personals: personals.data,
        splitRows: [...splitsBefore.data, ...splitsHere.data],
        incomes: incomes.data,
        incomeOverrides: incomeOverrides.data,
        billOverrides: billOverrides.data,
        noCharges: noCharges.data,
        settings: settings.data.find((row) => row.id === "global") ?? {},
      },
      today,
    );
  }, [
    groups.data, items.data, subsections.data, months.data, transactions.data, bills.data,
    personals.data, incomes.data, incomeOverrides.data, billOverrides.data, noCharges.data,
    settings.data, splitsHere.data, splitsBefore.data, today,
  ]);

  return {
    loading,
    failed,
    empty: !loading && !failed && (groups.data?.length ?? 0) === 0,
    view,
  };
}
