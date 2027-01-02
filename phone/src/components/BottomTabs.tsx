/**
 * BottomTabs — the four tabs at the bottom of the screen (plans/phone-app.md →
 * "Screens"). Plan is the start page and the first tab, Overview the second
 * (user decision, Dec 5 2026 — the plan had them the other way round until
 * the first complete APK: the Plan is what gets looked at most on the phone).
 * They are the phone's only navigation: there is no sidebar.
 *
 * The open tab is bright, the others grey. A tab can carry a small amber count
 * on its icon (`counts`): the Cash tab shows how many bank transactions wait
 * for a Plan item, so it is seen from whichever tab is open — the start page
 * included.
 *
 * Icons are the ones the desktop's sider uses for the same pages. The bar
 * lies on the sider's ground (a shade under the window) and pads itself above
 * the phone's gesture / navigation bar (`env(safe-area-inset-bottom)`).
 */
import { BottomNavigation, BottomNavigationAction, Box } from "@mui/material";
import SpaceDashboardIcon from "@mui/icons-material/SpaceDashboardOutlined";
import PlanIcon from "@mui/icons-material/DonutLargeOutlined";
import AccountBalanceWalletIcon from "@mui/icons-material/AccountBalanceWalletOutlined";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLongOutlined";
import { UI, pillSx } from "../../../renderer/lib/ui";

export interface TabDefinition {
  path: string;
  label: string;
  icon: React.ReactNode;
}

/** The tabs, in order. `path` is the route; "/" is the start page. */
export const TABS: readonly TabDefinition[] = [
  { path: "/", label: "Plan", icon: <PlanIcon /> },
  { path: "/overview", label: "Overview", icon: <SpaceDashboardIcon /> },
  { path: "/cash", label: "Cash", icon: <AccountBalanceWalletIcon /> },
  { path: "/costs", label: "Costs", icon: <ReceiptLongIcon /> },
];

interface BottomTabsProps {
  /** The open tab's path, or null on a screen that is no tab (Settings). */
  current: string | null;
  onChange: (path: string) => void;
  /** A count to show on a tab's icon, by the tab's path; none or 0 = no badge. */
  counts?: Readonly<Record<string, number>>;
  /** What a tab's count means, for a screen reader ("3 transactions need a category"). */
  countLabel?: (path: string, count: number) => string;
}

export function BottomTabs({ current, onChange, counts = {}, countLabel }: BottomTabsProps) {
  return (
    <Box
      component="nav"
      aria-label="Pages"
      sx={{ flexShrink: 0, bgcolor: UI.sider, borderTop: `1px solid ${UI.hairline}`, pb: "env(safe-area-inset-bottom)" }}
    >
      <BottomNavigation
        showLabels
        value={current ?? false}
        onChange={(_event, path: string) => onChange(path)}
        sx={{
          height: 60,
          bgcolor: "transparent",
          "& .MuiBottomNavigationAction-root": { color: UI.textSecondary, minWidth: 0, gap: 0.5, px: 0 },
          "& .MuiBottomNavigationAction-root.Mui-selected": { color: UI.text },
          "& .MuiBottomNavigationAction-root svg": { fontSize: 22 },
          // MUI enlarges the open tab's label; here only its weight and colour change.
          "& .MuiBottomNavigationAction-label": { fontSize: "0.75rem", fontWeight: 500 },
          "& .MuiBottomNavigationAction-label.Mui-selected": { fontSize: "0.75rem", fontWeight: 600 },
        }}
      >
        {TABS.map((tab) => {
          const count = counts[tab.path] ?? 0;
          return (
            <BottomNavigationAction
              key={tab.path}
              value={tab.path}
              label={tab.label}
              icon={
                count > 0 ? (
                  <Box component="span" sx={{ position: "relative", display: "flex" }}>
                    {tab.icon}
                    {/* The inbox's amber pill at the icon's top right corner, whether or not the tab is the open one. */}
                    <Box
                      component="span"
                      data-testid={`tab-count-${tab.label}`}
                      aria-label={countLabel?.(tab.path, count)}
                      sx={{ ...pillSx("warning"), position: "absolute", top: -6, left: "62%", height: 18, px: 0.75 }}
                    >
                      {count > 99 ? "99+" : count}
                    </Box>
                  </Box>
                ) : (
                  tab.icon
                )
              }
            />
          );
        })}
      </BottomNavigation>
    </Box>
  );
}
