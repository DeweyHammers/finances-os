/**
 * TopBar — the title row at the top of every screen.
 *
 * On a tab it shows the tab's name and the gear that opens Settings; on
 * Settings it shows a back arrow instead. It pads itself below the phone's
 * status bar (`env(safe-area-inset-top)`): the app draws edge to edge, so
 * without that the title would sit under the clock.
 */
import { Box, IconButton, Typography } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SettingsIcon from "@mui/icons-material/Settings";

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
    <Box
      component="header"
      sx={{
        flexShrink: 0,
        pt: "env(safe-area-inset-top)",
        bgcolor: "background.default",
        borderBottom: "1px solid rgba(148, 163, 184, 0.14)",
      }}
    >
      <Box sx={{ height: 56, display: "flex", alignItems: "center", gap: 0.5, pl: onBack ? 0.5 : 2, pr: 0.5 }}>
        {onBack && (
          <IconButton aria-label="Back" onClick={onBack} sx={{ width: TOUCH, height: TOUCH, color: "text.primary" }}>
            <ArrowBackIcon />
          </IconButton>
        )}
        <Typography component="h1" sx={{ flex: 1, minWidth: 0, fontSize: "1.25rem", fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {title}
        </Typography>
        {onOpenSettings && (
          <IconButton aria-label="Settings" onClick={onOpenSettings} sx={{ width: TOUCH, height: TOUCH, color: "text.secondary" }}>
            <SettingsIcon />
          </IconButton>
        )}
      </Box>
    </Box>
  );
}
