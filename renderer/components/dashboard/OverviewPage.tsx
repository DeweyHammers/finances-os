"use client";

/**
 * OverviewPage — the main dashboard.
 *
 * Renders the pay-period cash-flow view, the bill schedule, personal-expense
 * cards, weekly surplus target, and the yearly-cost overview. Also hosts the
 * Optimize action which re-runs `balancePayWeeks` across the next 36 months
 * and rewrites `BillSplit` rows so each pay week gets a per-occurrence share
 * of every bill.
 *
 * Data sources (all via Refine.dev useList/useOne):
 *   - Bill, Personal, YearlyCost, Income  → recurring cost inputs
 *   - IncomeOverride                       → single paychecks that differ from
 *                                            their income (a 32-hour week)
 *   - AppSettings                          → surplus weekly target, misc
 *   - BillSplit                            → per-week allocations written by Optimize
 *
 * Key invariants and gotchas documented inline near the code that enforces
 * them (locked-week semantics, legacy split migration, hooks-order rule,
 * multi-occurrence handling). See CLAUDE.md → "Overview optimizer" and the
 * pay-period-utils tests for the full contract.
 */

import { useMemo, useState, useEffect, useRef } from "react";
import {
  useList,
  BaseRecord,
  useOne,
  useInvalidate,
  useUpdate,
} from "@refinedev/core";
import {
  Box,
  CircularProgress,
  Button,
  IconButton,
  Snackbar,
  Alert,
  Fade,
} from "@mui/material";
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWalletOutlined";
import NavigateBeforeIcon from "@mui/icons-material/NavigateBefore";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import AutoFixHighIcon from "@mui/icons-material/AutoFixHigh";
import { YearlyOverview } from "./YearlyOverview";
import { OverviewBoard, OVERVIEW_FILL } from "./OverviewBoard";
import { SurplusTargetPill } from "./SurplusTargetPill";
import { Page } from "../shared/Page";
import { UI, cardSx } from "../../lib/ui";
import { buildOverview } from "../../lib/overview-build";
import { MONTHS } from "../../lib/constants";
import { formatDollars } from "../../lib/cents";
import { SHORT_MONTHS } from "../../lib/constants";
import { useRouter } from "next/navigation";
// The three summary tiles' totals and the settings the sections read (shared
// with the phone app's Overview screen).
import {
  billsMonthlyTotal,
  personalMonthlyTotal,
  viewPayWeekCount,
  yearlyCostsTotal,
} from "../../lib/overview-model";
// The horizon constant (the success toast reads it).
import { OPTIMIZE_HORIZON_MONTHS } from "../../lib/optimize-plan";
// Everything Optimize shares with the automatic re-plan (lib/auto-optimize.tsx):
// the input signatures + their baseline, the single-batch apply with the
// baseline save, and the stale-data alert's storage. Since Nov 6 2026 the
// run normally happens by itself after every input change; this page's
// button and alert are the fallback for when that run fails.
import {
  type InputSignatures,
  computeInputSignatures,
  parseOptimizedSig,
  describeInputChange,
  isInputChangeAlert,
  isAutoOptimizeFailureAlert,
  readOptimizeAlert,
  subscribeOptimizeAlert,
  runOptimize,
  surplusTargetCentsOf,
} from "../../lib/optimize-run";
import { useAutoOptimize } from "../../lib/auto-optimize-context";
import { useOverviewPlace } from "../../lib/overview-place";

// Input signatures (bills / incomes / personals / surplus target) as of the
// last SUCCESSFUL Optimize, stored as JSON in `AppSettings.optimizedInputsSig`.
// The stale-data alert compares against this baseline instead of a per-mount
// snapshot, so an edit made on another page (e.g. changing a bill on /Bill,
// then opening Overview) still raises "please Optimize".
//
// It lives in the DATABASE, not localStorage: each window/origin (dev
// renderer, PROD app, a browser tab) has its own localStorage, so a baseline
// there went stale whenever Optimize ran from a different window and the
// alert kept nagging about changes that were already optimized.
// The signature code itself is in lib/optimize-run.ts, shared with the runner.


export function OverviewPage() {
  const router = useRouter();
  const today = new Date();

  // ── View state ──
  // viewYear/viewMonth drive the month picker at the top of the cash-flow
  // section. They only affect what we RENDER; the Optimize action always
  // recomputes the full next-36-months window starting from `today`.
  // Coming back from another page opens the month that was left (lib/overview-place.tsx).
  const place = useOverviewPlace();
  const [viewYear, setViewYear] = useState(() => place.recall()?.year ?? today.getFullYear());
  const [viewMonth, setViewMonth] = useState(() => place.recall()?.month ?? today.getMonth());
  useEffect(() => {
    place.remember({ year: viewYear, month: viewMonth });
  }, [place, viewYear, viewMonth]);
  const isCurrentMonthView = viewYear === today.getFullYear() && viewMonth === today.getMonth();
  const [isOptimizing, setIsOptimizing] = useState(false);

  // Stale-data alert banner. Persisted to localStorage so it survives page
  // navigation and app restarts — the user keeps seeing it until a run
  // succeeds (the automatic one, or the button). Cleared by a successful
  // handleOptimize(), and by the runner through the subscription below.
  const [optimizeAlert, setOptimizeAlert] = useState<string | null>(() => readOptimizeAlert());
  // The automatic re-plan's state: while a run is pending or in flight, the
  // input-change check below holds back its alert — the run is about to make
  // the inputs match again, and a one-second flash of "please Optimize" would
  // only be noise. Idle (no provider) in the lock-in tests.
  const autoOptimize = useAutoOptimize();
  // Result toast. Message and open flag are split (see CLAUDE.md → "Toast
  // pattern") so the text doesn't collapse during the exit animation.
  // Severity lets the same Snackbar report failures — the old success-only
  // toast fired from a `finally` and claimed success even after a 500.
  const [toastOpen, setToastOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [toastSeverity, setToastSeverity] = useState<"success" | "error">("success");
  const showToast = (msg: string, severity: "success" | "error") => {
    setToastMsg(msg);
    setToastSeverity(severity);
    setToastOpen(true);
  };

  // One-shot guard so the legacy-split migration alert only evaluates on the
  // first fully-loaded render.
  const initializedRef = useRef(false);

  // Mirror the alert state to localStorage so it persists across navigations
  // and app restarts (see comment on optimizeAlert declaration above).
  useEffect(() => {
    try {
      if (optimizeAlert) localStorage.setItem("overviewOptimizeAlert", optimizeAlert);
      else localStorage.removeItem("overviewOptimizeAlert");
    } catch {}
  }, [optimizeAlert]);
  // The automatic re-plan writes the same stored text (a failure message, or
  // null on success) from whatever page the user is on; pick its changes up
  // while this page is mounted.
  useEffect(() => subscribeOptimizeAlert(setOptimizeAlert), []);

  // ── Data queries ──
  // `successNotification: false, errorNotification: false` is required
  // because Plan/Settings pages also mount some of these resources
  // simultaneously — duplicate Refine notification keys cause React key
  // warnings otherwise. See CLAUDE.md → "Refine notifications".
  const { query: billsQuery } = useList<BaseRecord>({ resource: "Bill", successNotification: false, errorNotification: false });
  // Temporary bill amounts (the bill's edit form → "Temporary amount"): a
  // payment due in a month that has one is shown and planned at that amount.
  const { query: billOverridesQuery } = useList<BaseRecord>({
    resource: "BillOverride",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  const { query: personalQuery } = useList<BaseRecord>({ resource: "Personal", successNotification: false, errorNotification: false });
  const { query: yearlyQuery } = useList<BaseRecord>({ resource: "YearlyCost", successNotification: false, errorNotification: false });
  const { query: settingsQuery } = useOne<BaseRecord>({
    resource: "AppSettings",
    id: "global",
    successNotification: false,
    errorNotification: false,
  });
  const { query: incomesQuery } = useList<BaseRecord>({
    resource: "Income",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  // Per-week paychecks (Income page → "Upcoming paychecks"): a week with an
  // override shows that amount as its income here, and Optimize plans the
  // week's bills around it.
  const { query: incomeOverridesQuery } = useList<BaseRecord>({
    resource: "IncomeOverride",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  const { query: splitsQuery } = useList<BaseRecord>({
    resource: "BillSplit",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });
  // Optimize's BillSplit writes go out as ONE batch request (lib/batch-api.ts),
  // not through useCreate / useDelete — see handleOptimize. `invalidate`
  // refetches the BillSplit lists afterwards, as those hooks would have.
  const invalidate = useInvalidate();
  const { mutateAsync: updateSettings } = useUpdate();
  // Guards the one-time "no baseline yet → adopt current inputs" DB write so
  // re-renders before the settings refetch lands don't fire it repeatedly.
  const baselineAdoptedRef = useRef(false);

  // ── All hooks must run in the same order every render. Pull data out of the
  // query results (defaulting while loading) BEFORE any conditional return so
  // every useMemo/useEffect below sits above the loading + no-income guards.
  const bills = (billsQuery.data?.data || []) as any[];
  const billOverrides = (billOverridesQuery.data?.data || []) as any[];
  const personalBills = (personalQuery.data?.data || []) as any[];
  const yearlyCosts = (yearlyQuery.data?.data || []) as any[];
  const settings = (settingsQuery.data?.data || {}) as any;
  const incomes = (incomesQuery.data?.data || []) as any[];
  const incomeOverrides = (incomeOverridesQuery.data?.data || []) as any[];
  const primaryIncome = incomes.find((i) => i.isPrimary) as any | undefined;
  const splitRowsRaw = (splitsQuery.data?.data as any[]) || [];

  // Minimum weekly surplus target (cents). Default $300 if unset.
  // DB column is `wifeWeeklyTargetCents` for backward compat with earlier
  // installs — the field is user-facing as "Surplus Target".
  const targetSurplusCents = surplusTargetCentsOf(settings);

  // ── Top-of-page summary totals ──
  // High-overview trio at the very top: how much money the user is committed
  // to across each cost bucket. Kept simple:
  //   - Bills:    monthly obligation = sum of bill amounts, each at what it
  //     costs in the VIEWED month (a temporary amount there counts instead
  //     of the regular one).
  //   - Personal: monthly obligation = one-shot amounts + repeatWeekly items
  //     scaled by the CURRENT view's pay-week count (the same count
  //     the pay weeks below add up to).
  //   - Yearly:   raw annual total = sum of YearlyCost amounts. Left in yearly
  //     units so the label ("YEAR") tells the user this is annual, not monthly.
  // The arithmetic is in lib/overview-model.ts (moved there unchanged in Dec
  // 2026 — the phone app's Overview shows the same three numbers).
  const currentViewPayWeekCount = useMemo(
    () => viewPayWeekCount(primaryIncome, viewYear, viewMonth, today),
    [primaryIncome, viewYear, viewMonth],
  );
  const summaryBillsMonthly = useMemo(
    () => billsMonthlyTotal(bills, billOverrides, viewYear, viewMonth),
    [bills, billOverrides, viewYear, viewMonth],
  );
  const summaryPersonalMonthly = useMemo(
    () => personalMonthlyTotal(personalBills, currentViewPayWeekCount),
    [personalBills, currentViewPayWeekCount],
  );
  const summaryYearlyTotal = useMemo(() => yearlyCostsTotal(yearlyCosts), [yearlyCosts]);

  // Detect legacy BillSplit rows (occurrenceCoord=0) — these were written by
  // the pre-multi-occurrence algorithm and need to be re-optimized so
  // per-occurrence allocations land correctly. Missing this migration causes
  // "phantom" double-loading in P1 (natural fallback for the in-month
  // occurrence stacks on top of the legacy split for the next-month one).
  const hasLegacySplits = useMemo(
    () => splitRowsRaw.length > 0 && splitRowsRaw.every((r: any) => Number(r.occurrenceCoord ?? 0) === 0),
    [splitRowsRaw],
  );

  // ── Change detection → stale-data alert ──
  // Signatures of every Optimize input (lib/optimize-run.ts — the runner
  // computes the very same ones from the API). Anything that changes the
  // plan's inputs must be reflected there, or edits to it won't raise the
  // alert or start an automatic run.
  const inputSigs: InputSignatures = useMemo(
    () => computeInputSignatures({ bills, billOverrides, incomes, incomeOverrides, personalBills, targetSurplusCents }),
    [bills, billOverrides, incomes, incomeOverrides, personalBills, targetSurplusCents],
  );

  // Persist the inputs (as their JSON) as the new "last optimized" baseline.
  // Shared by the first-run adoption below and a successful Optimize. Its
  // only key is `optimizedInputsSig`, which the automatic re-plan's trigger
  // ignores — otherwise every run would schedule the next one.
  const saveOptimizedSig = (sigJson: string) =>
    updateSettings({
      resource: "AppSettings",
      id: "global",
      values: { optimizedInputsSig: sigJson },
      successNotification: false,
      errorNotification: false,
    });

  // Compares the current inputs against the baseline saved by the last
  // successful Optimize (`AppSettings.optimizedInputsSig`) and fires the
  // alert on any difference — whether the edit happened while Overview was
  // mounted or on another page before navigating here. The old version
  // snapshotted on mount, so "edit a bill on /Bill → open Overview" never
  // alerted (the snapshot already contained the new amount).
  //
  // When the inputs MATCH the baseline, a leftover input-change alert is
  // cleared — e.g. Optimize ran in another window, or an edit was reverted.
  //
  // First run with no baseline (fresh install / upgrade from the old
  // detector): adopt the current inputs as the baseline without alerting.
  // Legacy `occurrenceCoord=0` splits still trigger the one-time migration
  // alert on first load.
  useEffect(() => {
    const loading =
      billsQuery.isLoading || billOverridesQuery.isLoading || personalQuery.isLoading ||
      settingsQuery.isLoading || incomesQuery.isLoading || incomeOverridesQuery.isLoading ||
      splitsQuery.isLoading;
    if (loading) return;

    if (!initializedRef.current) {
      initializedRef.current = true;
      if (hasLegacySplits) {
        setOptimizeAlert(
          "Bill schedule needs re-optimization — the multi-occurrence fix requires re-running Optimize so each pay week gets the correct allocation.",
        );
        return;
      }
    }

    const baseline = parseOptimizedSig(settings?.optimizedInputsSig);
    if (!baseline) {
      if (!baselineAdoptedRef.current) {
        baselineAdoptedRef.current = true;
        saveOptimizedSig(JSON.stringify(inputSigs)).catch((err) => console.error("Saving optimize baseline failed:", err));
      }
      return;
    }

    const change = describeInputChange(inputSigs, baseline);
    if (change) {
      // An automatic re-plan is on its way (or running): it will make the
      // inputs match again in a moment, or leave its own failure alert.
      if (autoOptimize.busy) return;
      // A failed automatic run's text carries the error — keep it over the
      // generic "were added or updated".
      setOptimizeAlert((prev) => (isAutoOptimizeFailureAlert(prev) ? prev : change));
    } else {
      // Inputs match what was last optimized — drop any stale change alert
      // (a failed automatic run has nothing left to re-plan either).
      setOptimizeAlert((prev) => (prev && (isInputChangeAlert(prev) || isAutoOptimizeFailureAlert(prev)) ? null : prev));
    }
  }, [inputSigs, settings?.optimizedInputsSig, hasLegacySplits, autoOptimize.busy, billsQuery.isLoading, billOverridesQuery.isLoading, personalQuery.isLoading, settingsQuery.isLoading, incomesQuery.isLoading, incomeOverridesQuery.isLoading, splitsQuery.isLoading]);

  // ── Optimize action ──
  // The button's run: `runOptimize` (lib/optimize-run.ts) is PHASE A
  // (planOptimize — zero DB writes; locked-week preservation and every
  // fail-loud guard live there) followed by PHASE B (the whole plan as ONE
  // batch request / ONE transaction) and the baseline save, success only.
  // The automatic re-plan calls the very same function, so the two cannot
  // drift; this one adds the toast.
  const handleOptimize = async () => {
    if (isOptimizing || !primaryIncome) return;
    setIsOptimizing(true);
    try {
      await runOptimize(
        {
          today,
          bills,
          billOverrides,
          personalBills,
          incomes,
          incomeOverrides,
          primaryIncome,
          splitRows: splitRowsRaw,
          targetSurplusCents,
        },
        inputSigs,
        {
          saveBaseline: (sigJson) => saveOptimizedSig(sigJson),
          invalidateSplits: () => invalidate({ resource: "BillSplit", invalidates: ["list", "many"] }),
        },
      );

      // Success only — the alert is cleared ONLY when every write landed, so
      // a failed run keeps nagging.
      setOptimizeAlert(null);
      showToast(`Pay weeks optimized across the next ${OPTIMIZE_HORIZON_MONTHS} months!`, "success");
    } catch (err: any) {
      console.error("Optimize failed:", err);
      showToast(`Optimize failed: ${err?.message ?? String(err)}`, "error");
    } finally {
      setIsOptimizing(false);
    }
  };

  // ── Loading gate ──
  // Must come AFTER every hook above so React's hooks-order rule stays
  // satisfied across the loading → loaded transition. Same reason the
  // no-income guard below sits after this one.
  if (
    billsQuery.isLoading ||
    personalQuery.isLoading ||
    yearlyQuery.isLoading ||
    settingsQuery.isLoading ||
    incomesQuery.isLoading ||
    incomeOverridesQuery.isLoading ||
    splitsQuery.isLoading
  ) {
    return (
      // `fill` as below: the panel has the same height before and after.
      <Page title="Overview" fill={OVERVIEW_FILL}>
        <Box sx={{ display: "flex", justifyContent: "center", p: 8 }}>
          <CircularProgress size={36} thickness={4} />
        </Box>
      </Page>
    );
  }

  // Month picker handlers — wrap year boundary in both directions.
  const prevMonth = () => {
    if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11); }
    else setViewMonth(m => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0); }
    else setViewMonth(m => m + 1);
  };

  const monthLabel = new Date(viewYear, viewMonth, 1).toLocaleString("default", {
    month: "long",
    year: "numeric",
  });

  // The yearly costs list: the "Yearly costs" view of the board, and the one
  // thing the page can still show before an income exists.
  const yearlySection = <YearlyOverview yearlyCosts={yearlyCosts} months={SHORT_MONTHS} />;

  // ── Empty state ──
  // If the user hasn't added a primary income source we can't compute pay
  // periods at all, so show a friendly CTA to the Income page instead of a
  // broken dashboard. The yearly costs still render — they don't depend on income.
  if (!primaryIncome) {
    return (
      <Page title="Overview">
        <Box
          sx={{
            ...cardSx,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            px: 3,
            py: 8,
            gap: 2,
          }}
        >
          <AccountBalanceWalletIcon sx={{ fontSize: 36, color: UI.textSecondary }} />
          <Box>
            <Box sx={{ fontSize: "1.25rem", fontWeight: 600, mb: 0.75 }}>No income added yet</Box>
            <Box sx={{ color: UI.textSecondary, maxWidth: 420 }}>
              Add a primary income source on the Income page so the Overview can show your cash flow, bill schedule, and allowance.
            </Box>
          </Box>
          {/* Income lives at /Income (the old /Settings route no longer exists
              and this button used to land on a 404). */}
          <Button variant="contained" onClick={() => router.push("/Income")}>
            Go to Income
          </Button>
        </Box>
        <Box sx={{ ...cardSx, overflow: "hidden" }}>{yearlySection}</Box>
      </Page>
    );
  }

  // Everything the board draws, pay week by pay week. `buildOverview` merges
  // the primary income's pay cadence into the settings itself
  // (effectiveOverviewSettings) and runs the shared model; the BillSplit rows
  // keep their `occurrenceCoord` (see CLAUDE.md → "Plan-page mapping invariant").
  const model = buildOverview(
    {
      settings,
      incomes,
      incomeOverrides,
      bills,
      billOverrides,
      personals: personalBills,
      yearlyCosts,
      splitRows: splitRowsRaw,
    },
    { year: viewYear, month: viewMonth },
    today,
  );

  // The three totals of the page, each in the colour its kind has everywhere
  // (name and amount). Each is also the way to its list.
  const summaryTiles = [
    { key: "bills", label: "Bills", amount: summaryBillsMonthly, per: "a month", color: UI.bills, href: "/Bill" },
    { key: "personal", label: "Personal", amount: summaryPersonalMonthly, per: "a month", color: UI.personal, href: "/Personal" },
    { key: "yearly", label: "Yearly costs", amount: summaryYearlyTotal, per: "a year", color: UI.yearly, href: "/YearlyCosts" },
  ];

  return (
    <Page
      title="Overview"
      // The page stands still (and its lists scroll inside their cards) only
      // in a window with room for that; see OVERVIEW_FILL.
      fill={OVERVIEW_FILL}
      actions={
        <>
          {/* The month: one bordered control, arrows either side of the name. */}
          <Box
            sx={{
              display: "inline-flex",
              alignItems: "center",
              height: 40,
              px: 0.5,
              borderRadius: UI.radius.control,
              border: `1px solid ${UI.hairlineStrong}`,
              bgcolor: UI.surface,
            }}
          >
            <IconButton aria-label="Previous month" onClick={prevMonth} size="small" sx={{ width: 32, height: 32 }}>
              <NavigateBeforeIcon sx={{ fontSize: 20 }} />
            </IconButton>
            {/* The calendar month of today is bright, any other month grey
                (the old picker wrote "Current Month" under it), so a look at
                another month reads as such. */}
            <Box
              title={isCurrentMonthView ? "The current month" : undefined}
              sx={{
                px: 1.5,
                minWidth: 132,
                textAlign: "center",
                fontWeight: 600,
                whiteSpace: "nowrap",
                color: isCurrentMonthView ? UI.text : UI.textSecondary,
              }}
            >
              {monthLabel}
            </Box>
            <IconButton aria-label="Next month" onClick={nextMonth} size="small" sx={{ width: 32, height: 32 }}>
              <NavigateNextIcon sx={{ fontSize: 20 }} />
            </IconButton>
          </Box>
          <SurplusTargetPill />
          {/* Always there: a manual re-plan. In day-to-day use the plan keeps
              itself current (CLAUDE.md → "Automatic Optimize"). */}
          <Button
            variant="contained"
            disabled={isOptimizing}
            onClick={() => handleOptimize()}
            startIcon={isOptimizing ? <CircularProgress size={14} color="inherit" /> : <AutoFixHighIcon sx={{ fontSize: 18 }} />}
          >
            {isOptimizing ? "Optimizing…" : "Optimize"}
          </Button>
        </>
      }
    >
      {/* ── The three totals ── */}
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 1.5, flexShrink: 0 }}>
        {summaryTiles.map((tile) => (
          <Box
            key={tile.key}
            role="link"
            tabIndex={0}
            onClick={() => router.push(tile.href)}
            onKeyDown={(e) => {
              if (e.key === "Enter") router.push(tile.href);
            }}
            sx={{
              ...cardSx,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              // The amount goes under the name when the two do not fit side by side.
              flexWrap: "wrap",
              columnGap: 1.5,
              rowGap: 0.25,
              px: 2.5,
              py: 1.75,
              cursor: "pointer",
              minWidth: 0,
              "&:hover": { borderColor: UI.hairlineStrong },
              "&:focus-visible": { outline: `2px solid ${UI.textMuted}`, outlineOffset: 2 },
            }}
          >
            <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1.25, fontWeight: 600, color: tile.color }}>
              <Box component="span" sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: tile.color, flexShrink: 0 }} />
              {tile.label}
            </Box>
            <Box component="span" sx={{ whiteSpace: "nowrap" }}>
              <Box component="b" sx={{ fontSize: "1.25rem", fontWeight: 700, letterSpacing: "-0.01em", color: tile.color }}>
                {formatDollars(tile.amount)}
              </Box>{" "}
              <Box component="span" sx={{ color: UI.textSecondary }}>
                {tile.per}
              </Box>
            </Box>
          </Box>
        ))}
      </Box>

      {/* ── Stale-data alert ── */}
      {optimizeAlert && (
        <Box
          role="alert"
          sx={{
            display: "flex",
            alignItems: "center",
            // The Optimize now button wraps under the text on narrow windows
            // instead of crushing the message into a sliver.
            flexWrap: "wrap",
            gap: 2,
            px: 2.5,
            py: 1.75,
            flexShrink: 0,
            borderRadius: UI.radius.surface,
            bgcolor: UI.warningGround,
            border: `1px solid ${UI.warningBorder}`,
          }}
        >
          <WarningAmberIcon sx={{ color: UI.warning, fontSize: 22, flexShrink: 0 }} />
          <Box sx={{ flex: 1, minWidth: 220 }}>
            <Box sx={{ fontWeight: 600, lineHeight: 1.35 }}>{optimizeAlert}</Box>
            <Box sx={{ color: UI.textSecondary, fontSize: "0.8125rem", mt: 0.25 }}>
              {isAutoOptimizeFailureAlert(optimizeAlert)
                ? "The pay week schedule could not be re-planned by itself after your last change — run it again here."
                : "Re-optimize your pay week schedule to reflect the latest changes."}
            </Box>
          </Box>
          <Button
            variant="contained"
            size="small"
            disabled={isOptimizing}
            onClick={() => handleOptimize()}
            startIcon={isOptimizing ? <CircularProgress size={12} color="inherit" /> : <AutoFixHighIcon sx={{ fontSize: 14 }} />}
            sx={{ flexShrink: 0 }}
          >
            {isOptimizing ? "Optimizing…" : "Optimize now"}
          </Button>
        </Box>
      )}

      {/* ── The pay weeks ── */}
      {model && (
        <OverviewBoard model={model} targetCents={targetSurplusCents} monthName={MONTHS[viewMonth]} yearly={yearlySection} />
      )}

      <Snackbar
        open={toastOpen}
        // Errors stay up longer so there's time to read the message.
        autoHideDuration={toastSeverity === "error" ? 8000 : 3000}
        onClose={() => setToastOpen(false)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        slots={{ transition: Fade }}
        slotProps={{ transition: { onExited: () => setToastMsg("") } }}
      >
        <Alert severity={toastSeverity} variant="filled" onClose={() => setToastOpen(false)}>
          {toastMsg}
        </Alert>
      </Snackbar>
    </Page>
  );
}
