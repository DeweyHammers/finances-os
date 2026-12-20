/**
 * App.tsx — the phone app's frame (plans/phone-app.md → "Screens"): from top
 * to bottom the title bar, the open screen (the only part that scrolls), the
 * connection status line and the four tabs.
 *
 * Navigation rules:
 *   - a tap on a tab REPLACES the current page instead of stacking a new one,
 *     so the back button never walks back through every tab that was visited;
 *   - a screen opened FROM a screen is stacked on top of it, with a back
 *     arrow: Settings (the gear), an account's ledger (Cash → an account) and
 *     the transaction form (the "+", or a ledger row);
 *   - the transaction form is full screen: no status line and no tabs under
 *     it, so the keyboard leaves room for the fields and its Save bar;
 *   - Android's back button: see use-android-back.ts.
 *
 * One thing happens here that no screen shows: while notifications are on,
 * the app hands its push address to the database again at every start
 * (data/use-push-device.ts) — the push service may change it at any time.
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
import { useConnectionStatus } from "./data/ConnectionProvider";
import { useAccounts } from "./data/cash";
import { useKeepPushAddress } from "./data/use-push-device";
import { SettingsScreen } from "./screens/SettingsScreen";
import { AccountsScreen } from "./screens/cash/AccountsScreen";
import { LedgerScreen } from "./screens/cash/LedgerScreen";
import { TransactionScreen } from "./screens/cash/TransactionScreen";
import { OverviewScreen } from "./screens/overview/OverviewScreen";
import { PlanScreen } from "./screens/plan/PlanScreen";
import { CostsScreen } from "./screens/costs/CostsScreen";
import { useAndroidBack } from "./use-android-back";

const SETTINGS_PATH = "/settings";
const CASH_PATH = "/cash";
const LEDGER_PATH = "/cash/:accountId";
const TRANSACTION_PATH = "/transaction/:transactionId";

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const { state } = useConnectionStatus();
  const accounts = useAccounts();
  useAndroidBack();
  // Notifications: at every start, make sure the database still holds this install's push address.
  useKeepPushAddress();

  // ── Where are we? ─────────────────────────────────────────────────────────
  const tab = TABS.find((t) => t.path === location.pathname) ?? null;
  const onSettings = location.pathname === SETTINGS_PATH;
  const ledgerAccountId = matchPath(LEDGER_PATH, location.pathname)?.params.accountId ?? null;
  const transactionId = matchPath(TRANSACTION_PATH, location.pathname)?.params.transactionId ?? null;
  const onForm = transactionId !== null;
  const stacked = onSettings || ledgerAccountId !== null || onForm;

  const title = onSettings
    ? "Settings"
    : onForm
      ? transactionId === "new"
        ? "New transaction"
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
        {/* Extra room at the end while the "+" floats over the screen, so the last row scrolls clear of it. */}
        <Box component="main" sx={{ flex: 1, minWidth: 0, overflowY: "auto", px: 2, pt: 2, pb: showFab ? 11 : 2 }}>
          <Routes>
            {/* The start page is the Plan (see BottomTabs). Any unknown path — the old "#/plan" too — ends there. */}
            <Route path="/" element={gated(<PlanScreen />)} />
            <Route path="/overview" element={gated(<OverviewScreen />)} />
            <Route path={CASH_PATH} element={gated(<AccountsScreen />)} />
            <Route path={LEDGER_PATH} element={gated(<LedgerScreen />)} />
            {/* Not gated: a half-typed form must survive a dropped connection (see TransactionScreen). */}
            <Route path={TRANSACTION_PATH} element={<TransactionScreen />} />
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
          <BottomTabs current={tab?.path ?? (ledgerAccountId ? CASH_PATH : null)} onChange={(path) => navigate(path, { replace: true })} />
        </>
      )}
    </Box>
  );
}
