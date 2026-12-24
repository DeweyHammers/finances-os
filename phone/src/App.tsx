/**
 * App.tsx — the phone app's frame (plans/phone-app.md → "Screens"): from top
 * to bottom the title bar, the open screen (the only part that scrolls), the
 * connection status line and the four tabs.
 *
 * Navigation rules:
 *   - a tap on a tab REPLACES the current page instead of stacking a new one,
 *     so the back button never walks back through every tab that was visited;
 *   - a screen opened FROM a screen is stacked on top of it, with a back
 *     arrow: Settings (the gear), an account's ledger (Cash → an account),
 *     the transaction form (the "+", or a ledger row) and the Assign screen
 *     (a bank transaction that waits for its Plan item);
 *   - the two forms (transaction, Assign) are full screen: no status line and
 *     no tabs under them, so the keyboard leaves room for the fields and the
 *     pinned button;
 *   - Android's back button: see use-android-back.ts.
 *
 * Three things happen here that belong to no one screen:
 *   - while notifications are on, the app hands its push address to the
 *     database again at every start (data/use-push-device.ts) — the push
 *     service may change it at any time;
 *   - a tap on a bank notification opens the Cash tab, or the account the
 *     notification is about (data/use-notification-taps.ts);
 *   - the Cash tab carries the number of bank transactions that wait for a
 *     Plan item, and a toast says what an answer did (components/Toast.tsx).
 *
 * Routes use the hash (`#/cash`): inside the APK the page is a local file, and
 * there is no server to answer a real path.
 */
import { Box } from "@mui/material";
import { Navigate, Route, Routes, matchPath, useLocation, useNavigate } from "react-router";
import { AddFab } from "./components/AddFab";
import { BottomTabs, TABS } from "./components/BottomTabs";
import { ConnectionGate } from "./components/ConnectionGate";
import { StatusLine } from "./components/StatusLine";
import { TopBar } from "./components/TopBar";
import { waitingCountLabel } from "../../renderer/lib/bank-inbox";
import { useConnectionStatus } from "./data/ConnectionProvider";
import { useAccounts } from "./data/cash";
import { useWaitingCounts } from "./data/use-inbox";
import { useNotificationTaps } from "./data/use-notification-taps";
import { useKeepPushAddress } from "./data/use-push-device";
import { SettingsScreen } from "./screens/SettingsScreen";
import { AccountsScreen } from "./screens/cash/AccountsScreen";
import { AssignScreen } from "./screens/cash/AssignScreen";
import { LedgerScreen } from "./screens/cash/LedgerScreen";
import { TransactionScreen } from "./screens/cash/TransactionScreen";
import { OverviewScreen } from "./screens/overview/OverviewScreen";
import { PlanScreen } from "./screens/plan/PlanScreen";
import { CostsScreen } from "./screens/costs/CostsScreen";
import { MAIN_PAD_BOTTOM, MAIN_PAD_TOP, MAIN_PAD_X } from "./ui";
import { useAndroidBack } from "./use-android-back";

const SETTINGS_PATH = "/settings";
const CASH_PATH = "/cash";
const LEDGER_PATH = "/cash/:accountId";
const TRANSACTION_PATH = "/transaction/:transactionId";
const ASSIGN_PATH = "/assign/:transactionId";

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { state } = useConnectionStatus();
  const accounts = useAccounts();
  useAndroidBack();
  // Notifications: at every start, make sure the database still holds this install's push address.
  useKeepPushAddress();
  // …and a tap on one opens the Cash tab or the account it is about.
  useNotificationTaps();
  // How many bank transactions wait for a Plan item: the count on the Cash tab.
  const waiting = useWaitingCounts();

  // ── Where are we? ─────────────────────────────────────────────────────────
  const tab = TABS.find((t) => t.path === location.pathname) ?? null;
  const onSettings = location.pathname === SETTINGS_PATH;
  const ledgerAccountId = matchPath(LEDGER_PATH, location.pathname)?.params.accountId ?? null;
  const transactionId = matchPath(TRANSACTION_PATH, location.pathname)?.params.transactionId ?? null;
  const onAssign = matchPath(ASSIGN_PATH, location.pathname) !== null;
  // The two full-screen forms: nothing under them but their own pinned button.
  const onForm = transactionId !== null || onAssign;
  const stacked = onSettings || ledgerAccountId !== null || onForm;

  const title = onSettings
    ? "Settings"
    : onAssign
      ? "Assign"
      : onForm
        ? transactionId === "new"
          ? "Add transaction"
          : "Edit transaction"
        : ledgerAccountId
          ? (accounts.data?.find((a) => a.id === ledgerAccountId)?.name ?? "Account")
          : (tab?.label ?? "Finances OS");

  const openSettings = () => navigate(SETTINGS_PATH);
  /**
   * Back from a stacked screen: to where it was opened from. When the app
   * was opened directly on it (nothing to go back to), to its parent instead.
   */
  const goBack = () => {
    if (location.key !== "default") return navigate(-1);
    navigate(ledgerAccountId || onForm ? CASH_PATH : "/", { replace: true });
  };
  /** The "+": the Add form, starting on this ledger's account when there is one. */
  const addTransaction = () => navigate(ledgerAccountId ? `/transaction/new?account=${ledgerAccountId}` : "/transaction/new");

  // The "+" is offered wherever a transaction could be saved right now: on
  // the tabs and in a ledger, while connected (offline it would only fail).
  const showFab = state === "connected" && (tab !== null || ledgerAccountId !== null);

  /** A screen behind the "are we connected?" gate every data screen shares. */
  const gated = (screen: React.ReactNode) => <ConnectionGate onOpenSettings={openSettings}>{screen}</ConnectionGate>;

  return (
    <Box sx={{ height: "100dvh", display: "flex", flexDirection: "column", bgcolor: "background.default", color: "text.primary" }}>
      <TopBar title={title} onBack={stacked ? goBack : undefined} onOpenSettings={stacked ? undefined : openSettings} />

      <Box sx={{ flex: 1, minHeight: 0, position: "relative", display: "flex" }}>
        {/* The padding is ui.ts's (the pinned bars undo exactly this much). Extra room at the end while
            the "+" floats over the screen, so the last row scrolls clear of it. No scroll bar: a phone
            shows none, and in the browser check it would take 15px off every card. */}
        <Box
          component="main"
          sx={{ flex: 1, minWidth: 0, overflowY: "auto", scrollbarWidth: "none", px: MAIN_PAD_X, pt: MAIN_PAD_TOP, pb: showFab ? 11 : MAIN_PAD_BOTTOM }}
        >
          <Routes>
            {/* The start page is the Plan (see BottomTabs). Any unknown path — the old "#/plan" too — ends there. */}
            <Route path="/" element={gated(<PlanScreen />)} />
            <Route path="/overview" element={gated(<OverviewScreen />)} />
            <Route path={CASH_PATH} element={gated(<AccountsScreen />)} />
            <Route path={LEDGER_PATH} element={gated(<LedgerScreen />)} />
            {/* Not gated: a half-typed form must survive a dropped connection (see TransactionScreen). */}
            <Route path={TRANSACTION_PATH} element={<TransactionScreen />} />
            {/* Not gated either, for the same reason: a choice half made (see AssignScreen). */}
            <Route path={ASSIGN_PATH} element={<AssignScreen />} />
            <Route path="/costs" element={gated(<CostsScreen />)} />
            <Route path={SETTINGS_PATH} element={<SettingsScreen />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Box>
        {showFab && <AddFab onClick={addTransaction} />}
      </Box>

      {!onForm && (
        <>
          <StatusLine onOpenSettings={openSettings} />
          {/* A ledger belongs to the Cash tab, which stays lit while it is open. */}
          <BottomTabs
            current={tab?.path ?? (ledgerAccountId ? CASH_PATH : null)}
            onChange={(path) => navigate(path, { replace: true })}
            // What waits in the bank inbox is answered on the Cash tab.
            counts={{ [CASH_PATH]: waiting.total }}
            countLabel={(_path, count) => waitingCountLabel(count)}
          />
        </>
      )}
    </Box>
  );
}
