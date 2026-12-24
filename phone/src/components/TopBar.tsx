/**
 * TopBar — the title row at the top of every screen.
 *
 * On a tab it shows the tab's name and the button that opens Settings; on a
 * screen opened from a screen (Settings, a ledger, the two forms) it shows a
 * back arrow instead. It pads itself below the phone's status bar
 * (`env(safe-area-inset-top)`): the app draws edge to edge, so without that
 * the title would sit under the clock.
 *
 * It lies on the window's own ground with no line under it: the first card of
 * the screen is the edge.
 */
import { Box, IconButton, Typography } from "@mui/material";
// Not ChevronLeft: the desktop hides that icon globally, and the phone keeps to the same set.
import ArrowBackIcon from "@mui/icons-material/ArrowBackIosNew";
// The desktop sider's Settings icon.
import SettingsIcon from "@mui/icons-material/TuneOutlined";
import { UI } from "../../../renderer/lib/ui";

interface TopBarProps {
  title: string;
  /** Show the back arrow (Settings) instead of the gear (tabs). */
  onBack?: () => void;
  onOpenSettings?: () => void;
}

/** 44 px is the smallest comfortable touch target; every button here is at least that. */
const TOUCH = 44;

export function TopBar({ title, onBack, onOpenSettings }: TopBarProps) {
  return (
    <Box component="header" sx={{ flexShrink: 0, pt: "env(safe-area-inset-top)", bgcolor: UI.canvas }}>
      <Box sx={{ height: 64, display: "flex", alignItems: "center", gap: 0.5, pl: onBack ? 1 : 2.5, pr: 1.5 }}>
        {onBack && (
          <IconButton aria-label="Back" onClick={onBack} sx={{ width: TOUCH, height: TOUCH, color: UI.text }}>
            <ArrowBackIcon sx={{ fontSize: 18 }} />
          </IconButton>
        )}
        <Typography
          component="h1"
          sx={{
            flex: 1,
            minWidth: 0,
            // A tab's name is the page's title; a stacked screen's is a step smaller, beside its arrow.
            fontSize: onBack ? "1.25rem" : "1.375rem",
            fontWeight: 700,
            letterSpacing: "-0.02em",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {title}
        </Typography>
        {onOpenSettings && (
          <IconButton aria-label="Settings" onClick={onOpenSettings} sx={{ width: TOUCH, height: TOUCH, color: UI.textSecondary }}>
            <SettingsIcon sx={{ fontSize: 22 }} />
          </IconButton>
        )}
      </Box>
    </Box>
  );
}
