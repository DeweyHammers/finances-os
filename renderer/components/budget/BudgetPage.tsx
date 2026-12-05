"use client";

/**
 * BudgetPage — YNAB-style zero-based monthly budget orchestrator.
 *
 * Fetches every resource the Plan page needs (groups, items, subsections,
 * BudgetMonth assignments, transactions, bills, personals, BillSplit rows,
 * incomes, settings) via Refine and assembles them into the hierarchical
 * `groups` structure BudgetTable renders. Computes Ready-to-Assign for the
 * pill and hosts the four write flows: assign (manual + auto), move money,
 * add group/item/subsection, edit item. Auto-assign is the trickiest piece —
 * see handleAutoAssign for the flat/cumulative/natural-period mode dispatch.
 *
 * BudgetMonth.month is stored as an ISO string keyed on the FIRST of the
 * current calendar month at UTC — `startOfThisMonth()` produces that
 * canonical key, and `monthIso` is what gets written to the DB.
 */

import PieChartIcon from "@mui/icons-material/PieChart";
import { EmptyState } from "../shared/EmptyState";
import { useState, useMemo, useRef, useEffect } from "react";
import {
  Box,
  CircularProgress,
  Button,
  Snackbar,
  Alert,
  Paper,
  Tooltip,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import AutoFixHighIcon from "@mui/icons-material/AutoFixHigh";
import {
  TOOLTIP_AMBER,
  TooltipBody,
  TooltipTitle,
  tooltipStyleProps,
} from "../../lib/tooltip-styles";
import { useList, useOne, useCreate, useUpdate, useDelete } from "@refinedev/core";
import { ReadyToAssignPill } from "./ReadyToAssignPill";
import {
  BudgetTable,
  BudgetGroup,
  BudgetItem,
  BudgetSubsection,
  BillPaymentRef,
} from "./BudgetTable";
import { AddGroupModal } from "./AddGroupModal";
import { AddItemModal } from "./AddItemModal";
import { AddSubsectionModal } from "./AddSubsectionModal";
import { EditItemModal } from "./EditItemModal";
import {
  MoveMoneyPopover,
  MoveMoneyOption,
} from "./MoveMoneyPopover";
import {
  AssignMoneyPopover,
  AssignTargetOption,
} from "./AssignMoneyPopover";
import { computeReadyToAssign, resolveAutoAssignAmountForPeriod } from "../../lib/budget-utils";
import { resolveItemDisplay } from "../../lib/budget-display";
import { usePaymentCycle } from "../../lib/usePaymentCycle";
// Shared "$D,DDD.CC" formatter — toasts/tooltips below used to inline
// toLocaleString({ style: "currency" }), which renders identically in en-US.
import { formatMoney } from "../../lib/cents";
import { getPayPeriodsForMonth, PayPeriod } from "../../lib/pay-period-utils";
// The Plan's calculations live in lib/plan-model.ts (moved out of this file
// unchanged, Dec 2026) so the phone app's Plan screen runs the very same
// code. This page fetches, calls them from its memos, draws and writes —
// change a rule THERE, never by computing here again.
import {
  planMonthOf,
  clampBillsToView,
  planDisplayBills,
  findPlanAssignment,
  buildPlanGroups,
  computeAutoAssignInputs,
  currentPayWeekIndex,
  isPaydayPending,
  billPaymentWindowsPerBill,
  noChargeIdsByKey,
  enrichPlanGroups,
  flattenPlanItems,
  computePlanSyncTotals,
} from "../../lib/plan-model";

// UTC-anchored first-of-month — canonical key for BudgetMonth records so
// timezone shifts never bump an assignment into the "next" month.
const startOfThisMonth = () => planMonthOf(new Date());

export const BudgetPage = () => {
  const month = useMemo(() => startOfThisMonth(), []);
  const { payDay, paymentCycle } = usePaymentCycle();
  const biWeekly = paymentCycle === "BI_WEEKLY";
  // Pay periods for the currently-viewed month — drives the Auto tab of
  // AssignMoneyPopover (filtered to current-only below) and bill/personal
  // allocation math inside handleAutoAssign.
  const periods: PayPeriod[] = useMemo(
    () =>
      getPayPeriodsForMonth(
        month.getUTCFullYear(),
        month.getUTCMonth(),
        payDay,
        new Date(),
        biWeekly,
      ),
    [month, payDay, biWeekly],
  );
  // ── Modal & popover state ──
  // Each modal has its own open flag; anchors also carry the target item so
  // the popover knows what to operate on without re-querying.
  const [addGroupOpen, setAddGroupOpen] = useState(false);
  const [addItemGroupId, setAddItemGroupId] = useState<string | null>(null);
  const [addSubsectionGroup, setAddSubsectionGroup] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [editItem, setEditItem] = useState<BudgetItem | null>(null);
  const [moveAnchor, setMoveAnchor] = useState<{
    item: BudgetItem;
    el: HTMLElement;
  } | null>(null);
  const [assignAnchor, setAssignAnchor] = useState<HTMLElement | null>(null);
  // Toast pattern: split message from open flag (see CLAUDE.md "Toast pattern")
  // so the text doesn't collapse during MUI Snackbar's exit animation.
  const [toastOpen, setToastOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  // While a multi-step move is in flight (decrement source then increment
  // destination), the derived Ready-to-Assign value would briefly flash to a
  // positive amount between those two writes. We snapshot the pre-move RTA
  // and hold it for a short window to keep the pill visually stable.
  const [rtaHold, setRtaHold] = useState<number | null>(null);
  const rtaHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (rtaHoldTimerRef.current) clearTimeout(rtaHoldTimerRef.current);
    };
  }, []);

  // ── Data queries (Refine) ──
  // `pagination: off` because the entire budget graph is small and we need
  // it all to compute Ready-to-Assign and per-item Available in one shot.
  const { query: groupsQuery } = useList({
    resource: "BudgetCategoryGroup",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: itemsQuery } = useList({
    resource: "BudgetCategoryItem",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: subsectionsQuery } = useList({
    resource: "BudgetCategorySubsection",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
  });
  const { query: monthsQuery } = useList({
    resource: "BudgetMonth",
    pagination: { mode: "off" },
  });
  const { query: txnsQuery } = useList({
    resource: "AccountTransaction",
    pagination: { mode: "off" },
  });
  const { query: billsQuery } = useList({
    resource: "Bill",
    pagination: { mode: "off" },
  });
  const { query: personalsQuery } = useList({
    resource: "Personal",
    pagination: { mode: "off" },
  });
  const { query: splitsQuery } = useList({
    resource: "BillSplit",
    pagination: { mode: "off" },
  });
  const { query: incomesQuery } = useList({
    resource: "Income",
    pagination: { mode: "off" },
  });
  // Per-week paychecks (Income page → "Upcoming paychecks"): a week with an
  // override has that amount as its income in the split-personal math below,
  // exactly as on the Overview.
  const { query: incomeOverridesQuery } = useList({
    resource: "IncomeOverride",
    pagination: { mode: "off" },
  });
  // Temporary bill amounts (the bill's edit form): a payment due in a month
  // that has one is planned at that amount, so the Plan must target it too —
  // the same rows the Overview and Optimize read.
  const { query: billOverridesQuery } = useList({
    resource: "BillOverride",
    pagination: { mode: "off" },
  });
  // Bill payments the user marked "not charged" (a free month from the
  // vendor). Plan page only: such a payment counts as settled here — see the
  // enrich pass below and creditBillOccurrenceCents.
  const { query: noChargesQuery } = useList({
    resource: "BillNoCharge",
    pagination: { mode: "off" },
  });
  const { query: settingsQuery } = useOne({
    resource: "AppSettings",
    id: "global",
    // Shared with usePaymentCycle; on a fresh DB (no settings row yet) both
    // 404 and their error notifications collide — CLAUDE.md "Refine notifications".
    errorNotification: false,
  });

  const { mutate: createBudgetMonth } = useCreate();
  const { mutate: updateBudgetMonth } = useUpdate();
  const { mutate: createNoCharge } = useCreate();
  const { mutate: deleteNoCharge } = useDelete();

  const allGroups = (groupsQuery.data?.data as any[]) || [];
  const allItems = (itemsQuery.data?.data as any[]) || [];
  const allSubsections = (subsectionsQuery.data?.data as any[]) || [];
  const allMonths = (monthsQuery.data?.data as any[]) || [];
  const allTxns = (txnsQuery.data?.data as any[]) || [];
  const bills = (billsQuery.data?.data as any[]) || [];
  const personals = (personalsQuery.data?.data as any[]) || [];
  const splitRowsRaw = (splitsQuery.data?.data as any[]) || [];
  const incomes = (incomesQuery.data?.data as any[]) || [];
  const incomeOverrides = (incomeOverridesQuery.data?.data as any[]) || [];
  const billOverrides = (billOverridesQuery.data?.data as any[]) || [];
  // "<billId>:<dueDateKey>" → the BillNoCharge row's id, for every payment
  // marked as not charged. The id is what un-marking deletes.
  const noChargeRows = noChargesQuery.data?.data as any[] | undefined;
  const noChargeIdByKey = useMemo(() => noChargeIdsByKey(noChargeRows), [noChargeRows]);
  const settings = (settingsQuery.data?.data as any) || {};

  const viewYear = month.getUTCFullYear();
  const viewMonth = month.getUTCMonth();
  // Due dates clamped to this month's last day (the 31st → the 30th).
  const clampedBills = clampBillsToView(bills, viewYear, viewMonth);

  // The same bills for LABELS only ("Car loan ($50.00 - 5th)"): each at what
  // the payment this view is still saving for costs — see planDisplayBills.
  // Never used for the math.
  const displayBills = planDisplayBills(clampedBills, periods, viewYear, viewMonth, billOverrides, new Date());

  const monthIso = month.toISOString();

  const getAssignment = (itemId: string, m: Date) => findPlanAssignment(allMonths, itemId, m);

  // ── Group hierarchy assembly ──
  // Flat rows → the shape BudgetTable expects: groups with direct items and
  // subsections, each item with assigned / activity / available cents (the
  // cumulative, rolled-forward Available) and its source's live name.
  const groups: BudgetGroup[] = useMemo(
    () =>
      buildPlanGroups({
        allGroups,
        allItems,
        allSubsections,
        allMonths,
        allTxns,
        bills,
        personals,
        month,
      }),
    [
      allGroups,
      allItems,
      allSubsections,
      allMonths,
      allTxns,
      bills,
      personals,
      monthIso,
    ],
  );

  // ── Auto-assign inputs (shared) ──
  // Consolidated in one memo so both the underfunded-badge computation and
  // handleAutoAssign consume the same billRefs / personalRefs / splits and
  // per-period split-personal slice arrays. Duplicating this logic in two
  // places would drift silently — anything that changes the auto-assign
  // resolution must change the badge threshold too.
  const autoAssignInputs = useMemo(
    () =>
      computeAutoAssignInputs({
        clampedBills,
        personals,
        splitRowsRaw,
        periods,
        incomes,
        incomeOverrides,
        billOverrides,
        settings,
        viewYear,
        viewMonth,
        payDay,
      }),
    [
      clampedBills,
      personals,
      splitRowsRaw,
      periods,
      incomes,
      incomeOverrides,
      billOverrides,
      settings,
      viewYear,
      viewMonth,
      payDay,
    ],
  );

  // ── Current pay-week index ──
  // The last period whose startDay is on or before today's day-of-month. -1
  // when today is before the month's first payday (no pay week has started
  // yet, so no envelope should be flagged as underfunded). Because the Plan
  // is pinned to startOfThisMonth, "today" and "the view's month" match.
  const currentPayWeekIdx = useMemo(
    () => currentPayWeekIndex(periods, viewYear, viewMonth, new Date()),
    [periods, viewYear, viewMonth],
  );

  // ── Payday pending ──
  // True when today is inside the current pay week but that week's paycheck
  // (an uncategorized inflow with memo "Income") hasn't been recorded yet.
  // While pending, the Plan only flags envelopes that are short of what
  // EARLIER pay weeks should have funded — this week's slices can't be
  // funded before the money arrives, so warning about them on payday
  // morning is just noise. See `evaluatePlanSync`.
  const paydayPending = useMemo(
    () => isPaydayPending({ currentPayWeekIdx, periods, viewYear, viewMonth, allTxns, today: new Date() }),
    [currentPayWeekIdx, periods, viewYear, viewMonth, allTxns],
  );

  // ── Bill payment grace windows ──
  // Per bill, one real-calendar window per occurrence in this view: from a
  // week before the due date until the next occurrence's window opens. A
  // transaction dated inside a window pays that occurrence. The rule and its
  // history are on billPaymentWindowsPerBill / getBillPaymentWindow.
  const graceWindowsPerBill = useMemo(
    () => billPaymentWindowsPerBill({ bills, clampedBills, periods, viewYear, viewMonth }),
    [bills, clampedBills, periods, viewYear, viewMonth],
  );

  // ── Enrich items with expectedAssignedCents + activityInBillGraceWindowCents ──
  // Second pass over the group tree: for every item, compute (a) the plan's
  // expected cumulative funding through the current pay week and (b) for
  // BILL envelopes, the subset of activity that falls inside the bill's
  // grace windows. BudgetItemRow uses these two to render an underfunded
  // warning icon when funded (available + grace-window activity) lags
  // expected. Done as a separate pass so `groups` (heavier deps) doesn't
  // have to re-run when only period math changes.
  // The rules (paid occurrence = settled, not charged = settled, the payday
  // gating inputs) are documented on enrichPlanGroups.
  const groupsWithExpected: BudgetGroup[] = useMemo(
    () =>
      enrichPlanGroups({
        groups,
        autoAssignInputs,
        currentPayWeekIdx,
        periods,
        graceWindowsPerBill,
        allTxns,
        clampedBills,
        paydayPending,
        noChargeIdByKey,
      }),
    [groups, autoAssignInputs, currentPayWeekIdx, periods, graceWindowsPerBill, allTxns, clampedBills, paydayPending, noChargeIdByKey],
  );

  // Flatten every item (direct + subsectioned) for lookups by id — used by
  // handleMoveMoney, handleManualAssign, and handleAutoAssign.
  const allFlatItems = flattenPlanItems(groupsWithExpected);

  const readyToAssign = useMemo(
    () =>
      computeReadyToAssign({
        transactions: allTxns,
        assignments: allMonths,
      }),
    [allTxns, allMonths],
  );

  // Set the total assigned amount for this item this month. Upserts because
  // an item may not yet have a BudgetMonth row (default = 0). All writes
  // suppress Refine's success notification — the page uses a single toast.
  const upsertAssignment = (itemId: string, newCents: number) => {
    const existing = getAssignment(itemId, month);
    if (existing) {
      updateBudgetMonth(
        {
          resource: "BudgetMonth",
          id: existing.id,
          values: { assignedCents: newCents },
          successNotification: false,
        },
      );
    } else {
      createBudgetMonth(
        {
          resource: "BudgetMonth",
          values: {
            month: monthIso,
            categoryItemId: itemId,
            assignedCents: newCents,
          },
          successNotification: false,
        },
      );
    }
  };

  // ── "Not charged this month" (a bill's free month) ──
  // Marks / un-marks ONE payment of a bill as not being charged. A mark is a
  // BillNoCharge row (bill + the payment's real due date); the enrich pass
  // above then treats that payment as settled, so the ⚠ badge goes away and
  // Sync Plan / Auto-assign stop funding it. Nothing else changes: the
  // Overview and Optimize keep planning the bill (user decision, Nov 12
  // 2026), and BillNoCharge is not an Optimize input, so no re-plan starts.
  const handleToggleNotCharged = (item: BudgetItem, payment: BillPaymentRef) => {
    if (!item.sourceBillId) return;
    if (payment.noChargeId) {
      deleteNoCharge({ resource: "BillNoCharge", id: payment.noChargeId, successNotification: false });
      setToastMsg(`${item.name}: saving for the ${payment.label} payment again`);
    } else {
      createNoCharge({
        resource: "BillNoCharge",
        values: { billId: item.sourceBillId, dueDateKey: payment.dueDateKey },
        successNotification: false,
      });
      setToastMsg(`${item.name}: ${payment.label} payment marked as not charged`);
    }
    setToastOpen(true);
  };

  // ── Auto-assign for a chosen pay week ──
  // Walks every budget item and computes a "target" assignment amount for
  // this pay period, then either sets it flat or tops up available depending
  // on whether the item is a repeating (weekly) or one-shot (monthly) source.
  // See AssignMoneyPopover's docblock for the three-mode summary.
  const handleAutoAssign = (targetPeriod: PayPeriod) => {
    let count = 0;
    let totalCents = 0;
    const {
      billRefs,
      personalRefs,
      splits,
      monthKey,
      splitAllocationsByPersonalNameThroughPeriod,
      billOverrides: overrideRows,
    } = autoAssignInputs;
    const targetPeriodIdx = periods.findIndex((p) => p.key === targetPeriod.key);
    // Cumulative allocation through the target period — the auto-assign
    // top-up logic treats this as the running total that Available should
    // reach after this week. Auto-assigning a later week without doing the
    // earlier ones simply pulls the whole cumulative slice at once.
    const splitAllocationsByPersonalName: Record<string, number> = {};
    Object.entries(splitAllocationsByPersonalNameThroughPeriod).forEach(
      ([name, slices]) => {
        splitAllocationsByPersonalName[name] = slices
          .slice(0, targetPeriodIdx + 1)
          .reduce((a, b) => a + b, 0);
      },
    );

    // ── Per-item application loop ──
    // resolveAutoAssignAmountForPeriod encapsulates the mode-specific target
    // computation — this loop is only responsible for translating that target
    // into the correct write (flat add vs. cumulative top-up).
    allFlatItems.forEach((it) => {
      const target = resolveAutoAssignAmountForPeriod({
        item: {
          id: it.id,
          sourceType: it.sourceType as "BILL" | "PERSONAL_NAME" | "CUSTOM",
          sourceBillId: it.sourceBillId,
          sourcePersonalName: it.sourcePersonalName,
          customAmountCents: it.customAmountCents,
          customCycle: it.customCycle,
        },
        periodKey: targetPeriod.key,
        periods,
        bills: billRefs,
        personals: personalRefs,
        splits,
        monthKey,
        splitAllocationsByPersonalName,
        billOverrides: overrideRows,
      });
      if (target <= 0) return;
      // Repeating items (custom cycle-null, personal repeatWeekly) get a fresh
      // target every pay period — compare the monthly assignment against the
      // cumulative expectation (target × periods so far). Non-repeating items
      // (bills, dated personals) fire once per month, so top up available.
      const personalMatch =
        it.sourceType === "PERSONAL_NAME"
          ? personalRefs.find((p) => p.name === it.sourcePersonalName)
          : null;
      const isRepeating =
        (it.sourceType === "CUSTOM" && it.customCycle == null) ||
        (it.sourceType === "PERSONAL_NAME" && Boolean(personalMatch?.repeatWeekly));
      let needed: number;
      if (isRepeating) {
        // Weekly allowances and recurring items: always add one period's flat
        // amount. Cumulative top-up is unreliable when existing assignments
        // from prior sessions are non-zero.
        needed = target;
      } else if (it.sourceType === "BILL") {
        // Mirror the sync-plan / underfunded-badge formula so Auto and Sync
        // agree envelope-by-envelope. Subtract the bill's grace-window activity
        // from the target — money that has already left checking for this
        // occurrence shouldn't be re-funded on Auto. Otherwise Auto P3 refunds
        // every bill that fired earlier in the month and was paid ("wrong
        // spots" bug). Compare against raw availableCents (no Math.max clamp):
        // a negative available represents a real hole the bill drilled into
        // this envelope, and Auto is the tool to refill it.
        const graceActivity = Math.max(
          0,
          it.activityInBillGraceWindowCents ?? 0,
        );
        const effectiveTarget = Math.max(0, target - graceActivity);
        needed = effectiveTarget - it.availableCents;
      } else {
        needed = target - Math.max(0, it.availableCents);
      }
      if (needed <= 0) return;
      upsertAssignment(it.id, it.assignedCents + needed);
      count++;
      totalCents += needed;
    });
    setToastMsg(`Assigned ${formatMoney(totalCents)} across ${count} items for ${targetPeriod.label}`);
    setToastOpen(true);
  };

  // Move funds between categories. destItemId=null means "back to Ready to
  // Assign" — done implicitly by only decrementing the source. Fires two
  // writes for cat-to-cat moves; snapshots RTA to prevent the flash-of-green
  // that would otherwise appear between the decrement and the increment.
  const handleMoveMoney = (params: {
    sourceItemId: string;
    destItemId: string | null;
    amountCents: number;
  }) => {
    const src = allFlatItems.find((i) => i.id === params.sourceItemId);
    if (!src) {
      setMoveAnchor(null);
      return;
    }
    // Snapshot the RTA before the two-step write so the pill stays stable
    // (avoids the green "Ready to Assign" flash between the decrement and
    // increment when moving between categories).
    if (params.destItemId) {
      setRtaHold(readyToAssign);
      if (rtaHoldTimerRef.current) clearTimeout(rtaHoldTimerRef.current);
      rtaHoldTimerRef.current = setTimeout(() => setRtaHold(null), 700);
    }
    upsertAssignment(src.id, src.assignedCents - params.amountCents);
    if (params.destItemId) {
      const dst = allFlatItems.find((i) => i.id === params.destItemId);
      if (dst)
        upsertAssignment(dst.id, dst.assignedCents + params.amountCents);
    }
    // When destItemId is null, money flows back into Ready to Assign by virtue
    // of the source's reduced assignment (RTA = uncategorized inflows - assignments).
    setMoveAnchor(null);
  };

  // Flatten the group tree into MoveMoneyPopover's option list. Grouping key
  // includes the subsection name ("Group / Subsection") so the popover's
  // Autocomplete groups options in the same shape as the Plan renders them.
  const moveOptions: MoveMoneyOption[] = useMemo(() => {
    const buildName = (it: BudgetItem) =>
      resolveItemDisplay(
        {
          name: it.name,
          sourceType: it.sourceType,
          sourceBillId: it.sourceBillId,
          sourcePersonalName: it.sourcePersonalName,
          customCycle: it.customCycle,
        },
        displayBills,
        personals,
      ).displayName;
    const result: MoveMoneyOption[] = [];
    groups.forEach((g) => {
      // Interleave direct items and subsections at the group level by sortOrder
      // so the popover lists them in the same order the Plan shows.
      type Row =
        | { kind: "item"; item: BudgetItem; sortOrder: number }
        | { kind: "sub"; sub: BudgetSubsection; sortOrder: number };
      const rows: Row[] = [
        ...g.items.map((item) => ({
          kind: "item" as const,
          item,
          sortOrder: item.sortOrder,
        })),
        ...g.subsections.map((sub) => ({
          kind: "sub" as const,
          sub,
          sortOrder: sub.sortOrder,
        })),
      ];
      rows.sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
        return a.kind === "item" ? -1 : 1;
      });
      rows.forEach((row) => {
        if (row.kind === "item") {
          result.push({
            itemId: row.item.id,
            itemName: buildName(row.item),
            availableCents: row.item.availableCents,
            groupId: g.id,
            groupName: g.name,
          });
        } else {
          row.sub.items.forEach((it) => {
            result.push({
              itemId: it.id,
              itemName: buildName(it),
              availableCents: it.availableCents,
              groupId: g.id,
              groupName: `${g.name} / ${row.sub.name}`,
            });
          });
        }
      });
    });
    return result;
  }, [groups, bills, personals, billOverrides, viewYear, viewMonth]);

  const assignOptions: AssignTargetOption[] = moveOptions;

  // Manual assign from the Manually tab in AssignMoneyPopover — always ADDS
  // to the current assignedCents (not sets), matching the popover UX which
  // frames the input as "assign this much" rather than "make it this much".
  const handleManualAssign = (params: {
    itemId: string;
    amountCents: number;
  }) => {
    const item = allFlatItems.find((i) => i.id === params.itemId);
    if (!item) return;
    upsertAssignment(item.id, item.assignedCents + params.amountCents);
    setAssignAnchor(null);
    setToastMsg(`Assigned ${formatMoney(params.amountCents)} to ${item.name}`);
    setToastOpen(true);
  };

  // ── Sync Plan computation ──
  // Walks every item and figures out how much each envelope needs to shift
  // (assigned +/-) to bring it in line with the plan schedule — via the same
  // `evaluatePlanSync` helper BudgetItemRow uses for the out-of-sync badge. Positive delta = add to assignment (under-funded),
  // negative delta = subtract from assignment (over-funded, extra pulled
  // back to Ready to Assign).
  //
  // `canSync` gates the button: over-funded pulls REPLENISH RTA before
  // under-funded items draw from it, so the check is (RTA + overTotal) >=
  // underTotal. When true, applying every delta leaves the RTA at
  // (RTA + overTotal - underTotal) ≥ 0.
  //
  // Zero tolerance — envelope funding is integer cents throughout, so any
  // non-zero diff is real drift. Overview plan is the source of truth.
  const syncPlan = useMemo(
    () => computePlanSyncTotals(allFlatItems, readyToAssign),
    [allFlatItems, readyToAssign],
  );

  // Apply every sync delta in one batch. Fire-and-forget mutations — Refine
  // + Prisma handle them independently, and the derived RTA re-computes once
  // all writes land. We don't order the writes because the mutations don't
  // observe each other's intermediate state.
  const handleSyncPlan = () => {
    if (!syncPlan.canSync || !syncPlan.hasWork) return;
    syncPlan.perItem.forEach(({ itemId, deltaCents }) => {
      const item = allFlatItems.find((i) => i.id === itemId);
      if (!item) return;
      upsertAssignment(itemId, item.assignedCents + deltaCents);
    });
    const netMovedCents = syncPlan.underTotalCents + syncPlan.overTotalCents;
    setToastMsg(
      `Synced ${syncPlan.perItem.length} envelope${syncPlan.perItem.length === 1 ? "" : "s"} with plan (${formatMoney(netMovedCents)} shifted)`,
    );
    setToastOpen(true);
  };

  const isLoading =
    groupsQuery.isLoading ||
    itemsQuery.isLoading ||
    subsectionsQuery.isLoading ||
    monthsQuery.isLoading ||
    txnsQuery.isLoading ||
    splitsQuery.isLoading ||
    incomesQuery.isLoading ||
    settingsQuery.isLoading;

  return (
    <Box
      sx={{
        height: "100%",
        p: { xs: 2, md: 4 },
        display: "flex",
        flexDirection: "column",
        gap: 3,
        minHeight: 0,
      }}
    >
      {/* Toolbar. Wide: Sync Plan | Ready to Assign | Add Group on one row.
          Below md the three don't fit, so the pill takes a full row of its
          own on top and the two buttons share the row beneath it. */}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr 1fr", md: "1fr auto 1fr" },
          alignItems: "center",
          gap: 2,
        }}
      >
        <Box
          sx={{
            display: "flex",
            justifyContent: "flex-start",
            gridRow: { xs: 2, md: "auto" },
          }}
        >
          {/* Hidden until every query has loaded — mid-load the sync math runs
              on partial data (e.g. transactions without assignments) and the
              button would flash in and out on app launch. */}
          {!isLoading && syncPlan.hasWork && (
            // Tooltip wraps a <span> because MUI Tooltips don't fire on
            // disabled buttons — span stays in the DOM to catch pointer events
            // even when the underlying button is greyed out.
            <Tooltip
              placement="bottom"
              arrow
              {...tooltipStyleProps(TOOLTIP_AMBER)}
              title={
                <>
                  <TooltipTitle color={TOOLTIP_AMBER}>
                    {syncPlan.canSync ? "Sync plan to schedule" : "Not enough to sync"}
                  </TooltipTitle>
                  <TooltipBody>
                    {syncPlan.canSync
                      ? `Pull ${formatMoney(syncPlan.overTotalCents)} back to Ready to Assign and top up ${formatMoney(syncPlan.underTotalCents)} across ${syncPlan.perItem.length} envelope${syncPlan.perItem.length === 1 ? "" : "s"}.`
                      : `Ready to Assign is short ${formatMoney(syncPlan.shortfallCents)} to fully sync the plan.`}
                  </TooltipBody>
                </>
              }
            >
              <span>
                <Button
                  variant="outlined"
                  size="small"
                  disableElevation
                  disabled={!syncPlan.canSync}
                  onClick={handleSyncPlan}
                  startIcon={<AutoFixHighIcon sx={{ fontSize: 14 }} />}
                  // Amber palette matches the ⚠ warning icon on out-of-sync
                  // envelopes and the tooltip outline — this button is the
                  // corresponding action, so the color ties them together.
                  sx={{
                    fontWeight: 800,
                    borderRadius: 2,
                    fontSize: "0.75rem",
                    borderColor: "rgba(251, 191, 36, 0.45)",
                    color: "#fbbf24",
                    "&:hover": {
                      borderColor: "#fbbf24",
                      bgcolor: "rgba(251, 191, 36, 0.08)",
                    },
                    // Fade the amber to muted grey when disabled so it
                    // reads as "not available" without losing the shape.
                    "&.Mui-disabled": {
                      borderColor: "rgba(251, 191, 36, 0.15)",
                      color: "rgba(251, 191, 36, 0.35)",
                    },
                  }}
                >
                  Sync Plan
                </Button>
              </span>
            </Tooltip>
          )}
        </Box>
        {/* `visibility: hidden` (not unmount) while loading: keeps the grid
            column's width so nothing shifts, but shows no amount. On launch the
            transactions query resolves before BudgetMonth, so for a frame RTA =
            all inflows − $0 assigned — that was the "$20k Ready to Assign"
            flash seen in PROD (Oct 2026). Hidden elements aren't clickable. */}
        <Box
          sx={{
            display: "flex",
            justifyContent: "center",
            visibility: isLoading ? "hidden" : "visible",
            // Full-width top row on narrow windows (see toolbar comment).
            gridColumn: { xs: "1 / -1", md: "auto" },
            gridRow: { xs: 1, md: "auto" },
          }}
          aria-hidden={isLoading || undefined}
        >
          <ReadyToAssignPill
            cents={rtaHold ?? readyToAssign}
            onAssignClick={(el) => setAssignAnchor(el)}
          />
        </Box>
        <Box
          sx={{
            display: "flex",
            justifyContent: "flex-end",
            gap: 1,
            gridRow: { xs: 2, md: "auto" },
          }}
        >
          <Button
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={() => setAddGroupOpen(true)}
            sx={{ fontWeight: 700, borderRadius: 2 }}
          >
            Add Group
          </Button>
        </Box>
      </Box>

      {isLoading ? (
        <Box sx={{ display: "flex", justifyContent: "center", p: 8 }}>
          <CircularProgress />
        </Box>
      ) : groups.length === 0 ? (
        // First-run card (shared EmptyState) — explains the zero-based Plan.
        <EmptyState
          icon={<PieChartIcon />}
          accent="#818cf8"
          title="Build your Plan"
          description="The Plan is a zero-based budget: every dollar from your paycheck gets a job. Create a group such as Bills or Everyday, then add your bills and personal expenses to it so you can fund each one on payday."
          actionLabel="Create your first group"
          onAction={() => setAddGroupOpen(true)}
        />
      ) : (
        <Paper
          elevation={0}
          sx={{
            p: { xs: 2, md: 3 },
            borderRadius: 4,
            bgcolor: "rgba(30, 41, 59, 0.5)",
            border: "1px solid rgba(129, 140, 248, 0.1)",
            overflow: "hidden",
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <BudgetTable
            groups={groupsWithExpected}
            bills={displayBills}
            personals={personals}
            periods={periods}
            onAvailableClick={(item, el) => setMoveAnchor({ item, el })}
            onAddItem={(groupId) => setAddItemGroupId(groupId)}
            onAddSubsection={(group) => setAddSubsectionGroup(group)}
            onEditItem={(item) => setEditItem(item)}
            onToggleNotCharged={handleToggleNotCharged}
          />
        </Paper>
      )}

      <AddGroupModal
        open={addGroupOpen}
        onClose={() => setAddGroupOpen(false)}
        nextSortOrder={allGroups.length}
      />
      <AddItemModal
        open={!!addItemGroupId}
        groupId={addItemGroupId}
        nextSortOrder={
          addItemGroupId
            ? allItems.filter((i) => i.groupId === addItemGroupId).length
            : 0
        }
        onClose={() => setAddItemGroupId(null)}
      />
      <AddSubsectionModal
        open={!!addSubsectionGroup}
        groupId={addSubsectionGroup?.id ?? null}
        groupName={addSubsectionGroup?.name}
        nextSortOrder={
          addSubsectionGroup
            ? allSubsections.filter(
                (s) => s.groupId === addSubsectionGroup.id,
              ).length
            : 0
        }
        onClose={() => setAddSubsectionGroup(null)}
      />
      <EditItemModal
        open={!!editItem}
        item={editItem}
        onClose={() => setEditItem(null)}
      />
      <MoveMoneyPopover
        open={!!moveAnchor}
        anchorEl={moveAnchor?.el || null}
        sourceItemId={moveAnchor?.item.id || ""}
        sourceName={moveAnchor?.item.name || ""}
        sourceAvailableCents={moveAnchor?.item.availableCents || 0}
        options={moveOptions}
        onClose={() => setMoveAnchor(null)}
        onMove={handleMoveMoney}
      />
      <AssignMoneyPopover
        open={!!assignAnchor}
        anchorEl={assignAnchor}
        options={assignOptions}
        // Only the current pay week(s) appear in the Auto tab — auto-assigning
        // to past/future weeks from the Plan page has no meaningful semantic.
        periods={periods.filter((p) => p.isCurrent)}
        onClose={() => setAssignAnchor(null)}
        onManualAssign={handleManualAssign}
        onAutoAssign={handleAutoAssign}
      />
      <Snackbar
        open={toastOpen}
        autoHideDuration={3000}
        onClose={() => setToastOpen(false)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        slotProps={{ transition: { onExited: () => setToastMsg("") } }}
      >
        <Alert
          severity="success"
          variant="filled"
          onClose={() => setToastOpen(false)}
        >
          {toastMsg}
        </Alert>
      </Snackbar>
    </Box>
  );
};
