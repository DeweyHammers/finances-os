/**
 * BottomTabs — the four tabs at the bottom of the screen (plans/phone-app.md →
 * "Screens"). Plan is the start page and the first tab, Overview the second
 * (user decision, Dec 5 2026 — the plan had them the other way round until
 * the first complete APK: the Plan is what gets looked at most on the phone).
 *
 * Icons are the ones the desktop's sider uses for the same pages. The bar
 * pads itself above the phone's gesture / navigation bar
 * (`env(safe-area-inset-bottom)`).
 */
import { BottomNavigation, BottomNavigationAction, Box } from "@mui/material";
import SpaceDashboardIcon from "@mui/icons-material/SpaceDashboard";
import PieChartIcon from "@mui/icons-material/PieChart";
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWallet";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";

export interface TabDefinition {
  path: string;
  label: string;
  icon: React.ReactNode;
}

/** The tabs, in order. `path` is the route; "/" is the start page. */
export const TABS: readonly TabDefinition[] = [
  { path: "/", label: "Plan", icon: <PieChartIcon /> },
  { path: "/overview", label: "Overview", icon: <SpaceDashboardIcon /> },
  { path: "/cash", label: "Cash", icon: <AccountBalanceWalletIcon /> },
  { path: "/costs", label: "Costs", icon: <ReceiptLongIcon /> },
];

interface BottomTabsProps {
  /** The open tab's path, or null on a screen that is no tab (Settings). */
  current: string | null;
  onChange: (path: string) => void;
}

export function BottomTabs({ current, onChange }: BottomTabsProps) {
  return (
    <Box
      component="nav"
      aria-label="Pages"
      sx={{
        flexShrink: 0,
        bgcolor: "background.paper",
        borderTop: "1px solid rgba(148, 163, 184, 0.14)",
        pb: "env(safe-area-inset-bottom)",
      }}
    >
      <BottomNavigation
        showLabels
        value={current ?? false}
        onChange={(_event, path: string) => onChange(path)}
        sx={{
          height: 60,
          bgcolor: "transparent",
          "& .MuiBottomNavigationAction-root": { color: "text.secondary", minWidth: 0 },
          "& .MuiBottomNavigationAction-root.Mui-selected": { color: "primary.main" },
          "& .MuiBottomNavigationAction-label": { fontSize: "0.72rem", fontWeight: 600 },
          "& .MuiBottomNavigationAction-label.Mui-selected": { fontSize: "0.72rem" },
        }}
      >
        {TABS.map((tab) => (
          <BottomNavigationAction key={tab.path} value={tab.path} label={tab.label} icon={tab.icon} />
        ))}
      </BottomNavigation>
    </Box>
  );
}
