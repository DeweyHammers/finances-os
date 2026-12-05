/**
 * App.tsx — the phone app's frame (plans/phone-app.md → "Screens"): from top
 * to bottom the title bar, the open screen (the only part that scrolls), the
 * connection status line and the four tabs.
 *
 * Navigation rules:
 *   - a tap on a tab REPLACES the current page instead of stacking a new one,
 *     so the back button never walks back through every tab that was visited;
 *   - Settings is opened ON TOP of the tab it was opened from (the gear), so
 *     back returns there;
 *   - Android's back button: see use-android-back.ts.
 *
 * Routes use the hash (`#/plan`): inside the APK the page is a local file, and
 * there is no server to answer a real path.
 */
import { Box } from "@mui/material";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { BottomTabs, TABS } from "./components/BottomTabs";
import { ConnectionGate } from "./components/ConnectionGate";
import { StatusLine } from "./components/StatusLine";
import { TopBar } from "./components/TopBar";
import { SettingsScreen } from "./screens/SettingsScreen";
import { CashScreen, CostsScreen, OverviewScreen, PlanScreen } from "./screens/tabs";
import { useAndroidBack } from "./use-android-back";

const SETTINGS_PATH = "/settings";

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  useAndroidBack();

  const tab = TABS.find((t) => t.path === location.pathname) ?? null;
  const onSettings = location.pathname === SETTINGS_PATH;
  const openSettings = () => navigate(SETTINGS_PATH);
  /** Back from Settings: to where it was opened from, or to the start page when it was opened directly. */
  const leaveSettings = () => (location.key === "default" ? navigate("/", { replace: true }) : navigate(-1));

  /** A tab's screen, behind the "are we connected?" gate every data screen shares. */
  const gated = (screen: React.ReactNode) => <ConnectionGate onOpenSettings={openSettings}>{screen}</ConnectionGate>;

  return (
    <Box sx={{ height: "100dvh", display: "flex", flexDirection: "column", bgcolor: "background.default", color: "text.primary" }}>
      <TopBar
        title={onSettings ? "Settings" : (tab?.label ?? "Finances OS")}
        onBack={onSettings ? leaveSettings : undefined}
        onOpenSettings={onSettings ? undefined : openSettings}
      />

      <Box component="main" sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 2, py: 2 }}>
        <Routes>
          <Route path="/" element={gated(<OverviewScreen />)} />
          <Route path="/plan" element={gated(<PlanScreen />)} />
          <Route path="/cash" element={gated(<CashScreen />)} />
          <Route path="/costs" element={gated(<CostsScreen />)} />
          <Route path={SETTINGS_PATH} element={<SettingsScreen />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Box>

      <StatusLine onOpenSettings={openSettings} />
      <BottomTabs current={tab?.path ?? null} onChange={(path) => navigate(path, { replace: true })} />
    </Box>
  );
}
