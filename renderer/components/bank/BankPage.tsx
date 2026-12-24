"use client";

/**
 * BankPage — the /Bank route: the user's bank connections and the rules the
 * import has learned (plans/bank-import.md → "The Bank page"; user decision,
 * Dec 14 2026: its own page in the sider under Income, one card per bank).
 *
 *   Bank                                                   [ Add a bank ]
 *   Connection set up · change in Settings
 *   ┌ Example Bank  (Working)                                  Remove ┐
 *   │ Last checked 2:10 pm · last new transaction 1:52 pm              │
 *   │ [Everyday Checking ••4821 → Everyday] [ Rainy Day Savings … ]    │
 *   └──────────────────────────────────────────────────────────────────┘
 *   ┌ Rules · 4                                                        ┐
 *   │ [Corner Market  Money out → Groceries] [ … ]                     │
 *   └──────────────────────────────────────────────────────────────────┘
 *
 * BEFORE THE CONNECTION IS SET UP the page shows the steps instead
 * (BankSetupSteps) and sends the user to Settings, where the keys live
 * (point 17 of the plan). "Add a bank" is not offered until then.
 *
 * WHERE THE DATA COMES FROM
 *   - the banks are `BankSync` rows. THE CLOUD JOB writes them; this page
 *     only reads them. So "Add a bank" does not get a bank back: it opens the
 *     bank's login page and then WATCHES the list until the job's row arrives
 *     (through sync, like any other device's change);
 *   - which app account a bank account feeds is `Account.bankAccountId`, and
 *     the rules are `BankRule` rows: ordinary data, saved here through the
 *     ordinary API (one batch per change — lib/bank-connections.ts);
 *   - whether the connection is set up comes from lib/use-bank-status.ts.
 *
 * The page is drawn in the shared page frame (shared/Page.tsx) like every
 * full page (graphite redesign, Dec 23 2026): the title with "Add a bank" at
 * its right end, one quiet line under it, then cards straight on the window's
 * ground — a bank each, and the rules. No panel around them any more.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Fade,
  Snackbar,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/AddOutlined";
import AssuredWorkloadIcon from "@mui/icons-material/AssuredWorkloadOutlined";
import { useDelete, useInvalidate, useList, useUpdate } from "@refinedev/core";
import { Page } from "../shared/Page";
import type { LedgerRow } from "../../lib/bank-matching";
import { UI, thinScrollSx } from "../../lib/ui";
import { EmptyState } from "../shared/EmptyState";
import { CancelButton } from "../shared/CancelButton";
import { ConfirmDeleteDialog } from "../shared/ConfirmDeleteDialog";
import { useSettingsDialog } from "../settings/SettingsDialogContext";
import { useSandbox } from "../sandbox/SandboxContext";
import { BankApiError, checkBankConnections, reconnectBank, removeBank, startBankConnection } from "../../lib/bank-api";
import { useBankStatus } from "../../lib/use-bank-status";
import { applyBatch } from "../../lib/batch-api";
import { notifyLocalWrite, useConnectionStatus } from "../../lib/use-connection-status";
import { loadMeta } from "../../lib/meta-api";
import { groupCategoryItems } from "../../lib/category-picker";
import { resolveItemDisplay } from "../../lib/budget-display";
import {
  fedAccountNames,
  joinNames,
  mappingOperations,
  ruleUpdateValues,
  unmapConnectionOperations,
  visibleConnections,
  type AppAccountRow,
  type BankAccountChoice,
  type BankAccountTile,
  type BankConnectionRow,
  type BankRuleListRow,
  type RuleChoice,
} from "../../lib/bank-connections";
import { BankSetupSteps } from "./BankSetupSteps";
import { BankConnectionCard } from "./BankConnectionCard";
import { BankAccountDialog } from "./BankAccountDialog";
import { BankRulesSection } from "./BankRulesSection";

/** While the page waits for the job to write a row: how often it looks, and for how long. */
export const BANK_WATCH_INTERVAL_MS = 2000;
export const BANK_WATCH_FOR_MS = 10 * 60 * 1000;
/** While watching and synced: ask for a sync this often, so the job's row is pulled without waiting for the 60 s timer. */
const WATCH_SYNC_EVERY = 5;
/**
 * While watching: ask the JOB to look this often (every 6 seconds). The
 * connector reports a finished login to the job by itself — this is the net
 * for a report that is late or lost, and the only way a "log in again" is
 * noticed at once.
 */
const WATCH_CHECK_EVERY = 3;
/** After an account choice is saved: how long until the job is asked to look (the save has to reach the cloud first). */
const FIRST_IMPORT_NUDGE_MS = 8000;

// The page shares these lists with other mounted pieces (the sider reads
// Account), so its queries stay quiet (CLAUDE.md → "Refine notifications").
const quietList = { pagination: { mode: "off" as const }, successNotification: false as const, errorNotification: false as const };

export const BankPage = () => {
  const { status, loading: statusLoading, error: statusError } = useBankStatus();
  const { openSettings } = useSettingsDialog();
  const sandbox = useSandbox();
  const sandboxActive = !!sandbox.status?.active;
  const connection = useConnectionStatus();
  const invalidate = useInvalidate();

  // ── Rows ──
  const { query: banksQuery } = useList({ resource: "BankSync", ...quietList });
  const { query: accountsQuery } = useList({ resource: "Account", sorters: [{ field: "sortOrder", order: "asc" }], ...quietList });
  const { query: rulesQuery } = useList({ resource: "BankRule", ...quietList });
  // For the balance check on the account tiles: every transaction (the sider
  // and the category picker read the same list, so it is usually cached).
  const { query: transactionsQuery } = useList({ resource: "AccountTransaction", ...quietList });
  // For the rules: the Plan's items with the names the Plan shows.
  const { query: groupsQuery } = useList({ resource: "BudgetCategoryGroup", sorters: [{ field: "sortOrder", order: "asc" }], ...quietList });
  const { query: itemsQuery } = useList({ resource: "BudgetCategoryItem", sorters: [{ field: "sortOrder", order: "asc" }], ...quietList });
  const { query: subsectionsQuery } = useList({ resource: "BudgetCategorySubsection", sorters: [{ field: "sortOrder", order: "asc" }], ...quietList });
  const { query: billsQuery } = useList({ resource: "Bill", ...quietList });
  const { query: personalsQuery } = useList({ resource: "Personal", ...quietList });

  const banks = useMemo(() => visibleConnections((banksQuery.data?.data as BankConnectionRow[] | undefined) ?? []), [banksQuery.data]);
  const appAccounts = (accountsQuery.data?.data as AppAccountRow[] | undefined) ?? [];
  const rules = (rulesQuery.data?.data as BankRuleListRow[] | undefined) ?? [];
  const groups = (groupsQuery.data?.data as any[] | undefined) ?? [];
  const items = (itemsQuery.data?.data as any[] | undefined) ?? [];
  const subsections = (subsectionsQuery.data?.data as any[] | undefined) ?? [];
  const bills = (billsQuery.data?.data as any[] | undefined) ?? [];
  const personals = (personalsQuery.data?.data as any[] | undefined) ?? [];

  const planSections = useMemo(() => groupCategoryItems(groups, items, subsections), [groups, items, subsections]);
  /** A Plan item's name as the Plan shows it (a bill's or personal entry's live name); null = no such item. */
  const itemName = useCallback(
    (id: string): string | null => {
      const item = items.find((i) => i.id === id);
      return item ? resolveItemDisplay(item, bills, personals).liveName : null;
    },
    [items, bills, personals],
  );

  // ── Toast (CLAUDE.md → "Toast pattern": the text outlives the open flag) ──
  const [toastOpen, setToastOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const toast = (message: string) => {
    setToastMsg(message);
    setToastOpen(true);
  };

  // ── The guide (the picture tour's bank step), for the set-up steps ──
  const [docsUrl, setDocsUrl] = useState<string | undefined>();
  useEffect(() => {
    loadMeta()
      .then((meta) => setDocsUrl(meta.docsUrl))
      .catch(() => {});
  }, []);
  const guideHref = docsUrl ? `${docsUrl.replace(/\/?$/, "/")}#bank` : undefined;

  // ── Watching for the job's row ──
  // After "Add a bank" or "Log in again" the change is made by the JOB, in
  // the database. Until it shows up the page refetches its list every two
  // seconds; on a synced install it also asks for a sync now and then, so the
  // row is pulled from the cloud without waiting for the minute timer.
  const [watchUntil, setWatchUntil] = useState<number | null>(null);
  const syncNowRef = useRef(connection.syncNow);
  syncNowRef.current = connection.syncNow;
  const syncedRef = useRef(connection.configured);
  syncedRef.current = connection.configured;
  useEffect(() => {
    if (watchUntil === null) return;
    let ticks = 0;
    const timer = setInterval(() => {
      if (Date.now() > watchUntil) {
        setWatchUntil(null);
        return;
      }
      ticks += 1;
      if (syncedRef.current && ticks % WATCH_SYNC_EVERY === 0) void syncNowRef.current?.();
      // Errors are not shown: the next look, or the job's own schedule, gets there.
      if (ticks % WATCH_CHECK_EVERY === 0) void checkBankConnections().catch(() => undefined);
      void banksQuery.refetch();
    }, BANK_WATCH_INTERVAL_MS);
    return () => clearInterval(timer);
    // `banksQuery.refetch` is stable; the timer restarts only with a new deadline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchUntil]);
  const watch = () => setWatchUntil(Date.now() + BANK_WATCH_FOR_MS);

  /** Open the bank's login page in the system browser (main.ts routes `_blank` there). */
  const openLoginPage = (url: string | null) => {
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  /** After a batch (which bypasses Refine): the sync indicator and the lists it touched. */
  const afterBatch = async (...resources: string[]) => {
    notifyLocalWrite();
    await Promise.all(resources.map((resource) => invalidate({ resource, invalidates: ["list", "many", "detail"] })));
  };

  // ── Add a bank ──
  // idle → asking (the job is asked for the login page) → waiting (the user is
  // on the bank's page; the list is watched) → done (the new bank is here).
  const [addOpen, setAddOpen] = useState(false);
  const [addStep, setAddStep] = useState<"idle" | "asking" | "waiting">("idle");
  const [addError, setAddError] = useState<string | null>(null);
  /** The connection ids that existed when "Add a bank" was started. */
  const knownBeforeAdd = useRef<Set<string>>(new Set());
  const newBank = addStep === "waiting" ? (banks.find((b) => !knownBeforeAdd.current.has(b.id)) ?? null) : null;

  const openAdd = () => {
    setAddError(null);
    setAddStep("idle");
    setAddOpen(true);
  };
  const closeAdd = () => {
    setAddOpen(false);
    // The watch goes on (the login may still be under way in the browser):
    // the bank simply appears on the page when the job writes it.
  };
  const startAdd = async () => {
    setAddError(null);
    setAddStep("asking");
    knownBeforeAdd.current = new Set(((banksQuery.data?.data as BankConnectionRow[] | undefined) ?? []).map((b) => b.id));
    try {
      const { url } = await startBankConnection();
      openLoginPage(url);
      setAddStep("waiting");
      watch();
    } catch (e: any) {
      setAddError(e?.message || String(e));
      setAddStep("idle");
    }
  };
  // The new bank arrived: stop watching.
  useEffect(() => {
    if (newBank) setWatchUntil(null);
  }, [newBank]);

  // ── Log in again ──
  const [busyId, setBusyId] = useState<string | null>(null);
  const logInAgain = async (bank: BankConnectionRow) => {
    setBusyId(bank.id);
    try {
      const { url } = await reconnectBank(bank.connectionId);
      openLoginPage(url);
      toast(`Log in at ${bank.bankName} in your browser. This card says Working again once the bank accepts it.`);
      watch();
    } catch (e: any) {
      toast(`Could not start the login: ${e?.message || e}`);
    } finally {
      setBusyId(null);
    }
  };
  // Stop watching once no bank needs a login any more (and no add is waiting).
  const anyNeedsLogin = banks.some((b) => b.needsReconnect === true);
  useEffect(() => {
    if (watchUntil !== null && addStep !== "waiting" && !anyNeedsLogin) setWatchUntil(null);
  }, [watchUntil, addStep, anyNeedsLogin]);

  // ── Remove ──
  const [removing, setRemoving] = useState<BankConnectionRow | null>(null);
  const confirmRemove = async () => {
    const bank = removing;
    setRemoving(null);
    if (!bank) return;
    setBusyId(bank.id);
    try {
      const operations = unmapConnectionOperations(bank, appAccounts, (transactionsQuery.data?.data as unknown as LedgerRow[] | undefined) ?? []);
      try {
        await removeBank(bank.connectionId);
      } catch (e) {
        // The job no longer knows this connection (it was removed from
        // somewhere else, or the job was set up anew): there is nothing left
        // to disconnect, so the row is taken off the list here.
        if (!(e instanceof BankApiError && e.code === "UNKNOWN_CONNECTION")) throw e;
        operations.push({ op: "update", resource: "BankSync", id: bank.id, values: { removedAt: new Date().toISOString() } });
      }
      // The app accounts the bank fed stop being fed (ordinary rows, one batch).
      if (operations.length > 0) await applyBatch(operations);
      await afterBatch("BankSync", "Account", "AccountTransaction");
      toast(`${bank.bankName} was removed. Everything it imported is still here.`);
    } catch (e: any) {
      toast(`Could not remove ${bank.bankName}: ${e?.message || e}`);
    } finally {
      setBusyId(null);
    }
  };

  // ── Which app account a bank account feeds ──
  const [picking, setPicking] = useState<{ bank: BankConnectionRow; tile: BankAccountTile } | null>(null);
  const [pickSaving, setPickSaving] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const savePick = async (choice: BankAccountChoice) => {
    if (!picking) return;
    setPickSaving(true);
    setPickError(null);
    try {
      const operations = mappingOperations({ connection: picking.bank, bankAccountId: picking.tile.account.id, choice, appAccounts });
      if (operations.length > 0) {
        await applyBatch(operations);
        await afterBatch("Account", "BankSync");
        // A bank's first import starts once every one of its accounts has an
        // answer. The job would notice at its next scheduled run (up to ten
        // minutes); asked now — a few seconds on, when this save has reached
        // the cloud — it starts at once. Nothing is shown if the ask fails.
        setTimeout(() => void checkBankConnections().catch(() => undefined), FIRST_IMPORT_NUDGE_MS);
      }
      setPicking(null);
    } catch (e: any) {
      setPickError(e?.message || String(e));
    } finally {
      setPickSaving(false);
    }
  };

  // ── Rules ──
  const { mutate: updateRule } = useUpdate();
  const { mutate: deleteRule } = useDelete();
  const changeRule = (rule: BankRuleListRow, choice: RuleChoice) =>
    updateRule({ resource: "BankRule", id: rule.id, values: ruleUpdateValues(rule, choice), successNotification: false });
  const removeRule = (rule: BankRuleListRow) => deleteRule({ resource: "BankRule", id: rule.id, successNotification: false });

  // ── Render ──
  const ready = !!status?.ready;
  const actionsOff = sandboxActive || busyId !== null;

  // What stands directly under the title, 4px below it instead of the frame's
  // 20px gap (the frame knows only a title row; this line belongs to it).
  const underTitleSx = { mt: -2, flexShrink: 0, color: UI.textSecondary } as const;

  return (
    <Page
      title="Bank"
      // As tall as the window: the title stays put and the region below
      // scrolls (or, usually, only the Rules card's own list does).
      fill
      actions={
        // Not offered until the connection is set up (the steps below say why).
        ready && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd} disabled={actionsOff}>
            Add a bank
          </Button>
        )
      }
    >
      {/* After set-up: one quiet line. The keys live in Settings and are
          never touched again, so they are not on this page. */}
      {ready ? (
        <Typography data-testid="bank-connection-line" sx={underTitleSx}>
          Connection set up ·{" "}
          <Box
            component="button"
            type="button"
            onClick={() => openSettings("bank")}
            sx={{ all: "unset", cursor: "pointer", color: UI.text, textDecoration: "underline", "&:hover": { color: UI.actionHover }, "&:focus-visible": { outline: "2px solid", outlineOffset: 2 } }}
          >
            change in Settings
          </Box>
        </Typography>
      ) : (
        // Before set-up (and while the status is read): what the page is for.
        <Typography sx={{ ...underTitleSx, maxWidth: 760 }}>
          Connect your bank and its transactions arrive by themselves. You give each merchant a Plan item once; the same
          merchant is assigned by itself from then on.
        </Typography>
      )}

      {/* The scroll region. It is a column in which everything keeps its
          height except the Rules card at the bottom: that one gives way when
          the window is too short, and scrolls its own list under its heading
          (BankRulesSection). Only when even its smallest height does not fit
          does this region scroll as a whole. Below `md` the frame does not
          fill the window, so nothing is clipped here and the page scrolls. */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          gap: 2.5,
          ...thinScrollSx,
          overflowY: { xs: "visible", md: "auto" },
          "& > :not([data-testid='bank-rules'])": { flexShrink: 0 },
        }}
      >
        {sandboxActive && ready && (
          <Alert severity="warning">
            A sandbox is open. Banks cannot be added or removed until it is closed; which account a bank feeds and the
            rules can still be changed (they follow the sandbox).
          </Alert>
        )}

        {statusLoading ? (
          // The first answer comes from a file on this PC: a blink, not a wait.
          <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
            <CircularProgress size={24} />
          </Box>
        ) : statusError && !status ? (
          <Alert severity="error">The bank settings could not be read: {statusError}</Alert>
        ) : (
          <>
            {/* Not set up (yet, or no longer): the steps, and where to go. */}
            {!ready && <BankSetupSteps status={status} onOpenSettings={() => openSettings("bank")} guideHref={guideHref} />}
            {ready && banks.length === 0 && (
              <EmptyState
                icon={<AssuredWorkloadIcon />}
                accent={UI.textSecondary}
                title="Add your first bank"
                description="You log in on your bank's own page. This app never sees your bank password. Then you say which bank account feeds which account here."
                actionLabel="Add a bank"
                onAction={actionsOff ? undefined : openAdd}
                compact
              />
            )}
            {/* The banks are shown whenever there are any — also when the
                job's address was forgotten on this PC: they are still
                connected and still importing. Removing or re-logging one
                needs the job, so those wait until the set-up is back. */}
            {banks.length > 0 && !ready && (
              <Typography sx={{ color: UI.textSecondary }}>
                {banks.length === 1 ? "This bank is" : "These banks are"} still connected and still importing. To remove
                one or log in again, finish step 1 first.
              </Typography>
            )}
            {banks.map((bank) => (
              <BankConnectionCard
                key={bank.id}
                connection={bank}
                appAccounts={appAccounts}
                transactions={transactionsQuery.data?.data as any[] | undefined}
                actionsDisabled={actionsOff || !ready}
                onPickAccount={(tile) => {
                  setPickError(null);
                  setPicking({ bank, tile });
                }}
                onLogInAgain={() => logInAgain(bank)}
                onRemove={() => setRemoving(bank)}
              />
            ))}
          </>
        )}

        {/* The rules belong to the app, not to one bank: shown whenever there
            is a connection to speak of, or rules left from an earlier one. */}
        {!statusLoading && (ready || rules.length > 0 || banks.length > 0) && (
          // No wrapper: the card itself is this column's item, so it can shrink.
          <BankRulesSection rules={rules} planSections={planSections} itemName={itemName} onChange={changeRule} onDelete={removeRule} />
        )}
      </Box>

      {/* ── Add a bank ── */}
      <Dialog open={addOpen} onClose={closeAdd} fullWidth maxWidth="xs" transitionDuration={{ enter: 225, exit: 0 }}>
        <DialogTitle>{newBank ? `${newBank.bankName} is connected` : "Add a bank"}</DialogTitle>
        <DialogContent>
          {newBank ? (
            <DialogContentText>
              Its accounts are on the page now. Click each one to say which of your accounts it feeds, or that it should
              not be imported. Nothing is imported from an account until you choose.
            </DialogContentText>
          ) : addStep === "waiting" ? (
            <Box sx={{ display: "flex", gap: 2, alignItems: "flex-start" }}>
              <CircularProgress size={20} sx={{ mt: 0.25, flexShrink: 0 }} />
              <Box>
                <Typography sx={{ fontWeight: 600 }}>Waiting for your bank…</Typography>
                <DialogContentText sx={{ mt: 0.5 }}>
                  Finish the login in your browser. The bank appears here by itself when it is done; you can close this
                  and carry on meanwhile.
                </DialogContentText>
              </Box>
            </Box>
          ) : (
            <DialogContentText>
              Your bank&apos;s own login page opens in your browser. You log in there. This app and your cloud job never
              see your bank password, and the connection can only read: it cannot move money.
            </DialogContentText>
          )}
          {addError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {addError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          {newBank ? (
            <Button variant="contained" onClick={closeAdd}>
              Done
            </Button>
          ) : addStep === "waiting" ? (
            <Button variant="outlined" onClick={closeAdd}>
              Close
            </Button>
          ) : (
            <>
              <CancelButton onClick={closeAdd} />
              <Button variant="contained" onClick={startAdd} disabled={addStep === "asking"}>
                {addStep === "asking" ? "Opening…" : "Open the login page"}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>

      {/* ── Which app account a bank account feeds ── */}
      <BankAccountDialog
        tile={picking?.tile ?? null}
        connection={picking?.bank ?? null}
        connections={banks}
        appAccounts={appAccounts}
        saving={pickSaving}
        error={pickError}
        onSave={savePick}
        onClose={() => setPicking(null)}
      />

      {/* ── Remove a bank ── */}
      <ConfirmDeleteDialog
        open={!!removing}
        title={`Remove ${removing?.bankName ?? "this bank"}?`}
        description={(() => {
          const fed = removing ? fedAccountNames(removing, appAccounts) : [];
          return (
            <>
              The bank is disconnected and nothing more is imported from it. Everything already imported stays in your
              accounts, and your rules stay too.
              {fed.length > 0 && ` ${joinNames(fed)} ${fed.length === 1 ? "stops" : "stop"} being fed.`}
            </>
          );
        })()}
        confirmLabel="Remove"
        onConfirm={confirmRemove}
        onClose={() => setRemoving(null)}
      />

      <Snackbar
        open={toastOpen}
        autoHideDuration={5000}
        onClose={() => setToastOpen(false)}
        message={toastMsg}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        slots={{ transition: Fade }}
        slotProps={{ transition: { onExited: () => setToastMsg("") } as any }}
      />
    </Page>
  );
};
