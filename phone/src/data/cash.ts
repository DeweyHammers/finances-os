/**
 * cash.ts — the reads behind the Cash tab and the transaction form, as hooks.
 *
 * One rule keeps the tab cheap: every screen asks for the SAME lists with the
 * SAME query (so TanStack Query fetches each once and shares it) — all
 * transactions newest first, all accounts in the sider's order, all payees.
 * The accounts screen sums balances from that one transaction list, a ledger
 * filters it, the form finds its row in it.
 *
 * The category data (the Plan's groups, items and what each has available) is
 * only asked for by the form's category screen.
 */
import { useMemo } from "react";
import { resolveItemDisplay, type DisplayBill, type DisplayPersonal } from "../../../renderer/lib/budget-display";
import {
  computeAvailableByItemId,
  groupCategoryItems,
  type CategoryPickerSection,
} from "../../../renderer/lib/category-picker";
import { useList } from "./queries";
import type { AccountRow, PayeeRow, TransactionRow } from "./transaction-form";

/** The Plan's own order. Exported so every screen asks with the SAME query object shape (one cached list). */
export const BY_SORT_ORDER = { _sort: "sortOrder", _order: "asc" } as const;
const NEWEST_FIRST = { _sort: "date", _order: "desc" } as const;

export const useAccounts = () => useList<AccountRow & Record<string, unknown>>("Account", BY_SORT_ORDER);
export const useTransactions = () => useList<TransactionRow & Record<string, unknown>>("AccountTransaction", NEWEST_FIRST);
export const usePayees = () => useList<PayeeRow & Record<string, unknown>>("Payee");

/** A Plan item as the screens read it. */
export interface CategoryItemRow {
  id: string;
  name: string;
  groupId: string;
  subsectionId: string | null;
  sortOrder: number;
  sourceType: string;
  sourceBillId?: string | null;
  sourcePersonalName?: string | null;
  customCycle?: string | null;
  [column: string]: unknown;
}

/**
 * Names for the categories transactions point at. A Bill / Personal item
 * shows its source's LIVE name, as the Plan does (`resolveItemDisplay`), not
 * the name stored on the item when it was made.
 */
export function useCategoryNames() {
  const items = useList<CategoryItemRow>("BudgetCategoryItem", BY_SORT_ORDER);
  const bills = useList<DisplayBill & Record<string, unknown>>("Bill");
  const personals = useList<DisplayPersonal & Record<string, unknown>>("Personal");

  return useMemo(() => {
    const itemRows = items.data ?? [];
    const display = (item: CategoryItemRow) => resolveItemDisplay(item, bills.data ?? [], personals.data ?? []);
    const byId = new Map(itemRows.map((item) => [item.id, item]));
    return {
      ready: !!items.data && !!bills.data && !!personals.data,
      failed: items.isError || bills.isError || personals.isError,
      items: itemRows,
      /** The short name ("Groceries"), or null when the item no longer exists. */
      nameOf(itemId: string | null | undefined): string | null {
        const item = itemId ? byId.get(itemId) : undefined;
        return item ? display(item).liveName : null;
      },
      /** The Plan's fuller label ("Streaming ($15.99 - 5th)") — what the desktop's picker shows. */
      labelOf(item: CategoryItemRow): string {
        return display(item).displayName;
      },
    };
  }, [items.data, items.isError, bills.data, bills.isError, personals.data, personals.isError]);
}

/**
 * Everything the category screen lists: the Plan's items in the Plan's order
 * and what each has available this month — the desktop dropdown's two
 * computations, shared (renderer/lib/category-picker.ts).
 */
export function useCategoryPicker() {
  const names = useCategoryNames();
  const groups = useList("BudgetCategoryGroup", BY_SORT_ORDER);
  const subsections = useList("BudgetCategorySubsection", BY_SORT_ORDER);
  const months = useList("BudgetMonth");
  const transactions = useTransactions();

  const sections: CategoryPickerSection[] = useMemo(
    () => groupCategoryItems(groups.data ?? [], names.items, subsections.data ?? []),
    [groups.data, names.items, subsections.data],
  );
  const available = useMemo(
    () => computeAvailableByItemId(names.items, months.data ?? [], transactions.data ?? []),
    [names.items, months.data, transactions.data],
  );

  return {
    ready: names.ready && !!groups.data && !!subsections.data && !!months.data && !!transactions.data,
    failed: names.failed || groups.isError || subsections.isError || months.isError || transactions.isError,
    sections,
    available,
    labelOf: names.labelOf,
  };
}
