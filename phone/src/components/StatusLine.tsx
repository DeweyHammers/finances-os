/**
 * StatusLine — the connection status, one row above the tabs on every screen
 * (the phone's version of the line at the bottom of the desktop's sider):
 * a coloured dot, the state in a word or two, and a short detail on the right.
 *
 * The whole row is the touch target. While nothing is set up a tap opens
 * Settings; otherwise it asks the database again right now.
 */
import { useEffect, useState } from "react";
import { Box, ButtonBase, Typography } from "@mui/material";
import { useConnection, useConnectionStatus } from "../data/ConnectionProvider";
import { describeStatus } from "../data/status-words";

interface StatusLineProps {
  onOpenSettings: () => void;
}

export function StatusLine({ onOpenSettings }: StatusLineProps) {
  const connection = useConnection();
  const status = useConnectionStatus();

  // "Checked 20 s ago" has to move on without a new status: re-render every
  // 10 seconds (the words are that coarse).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const { color, label, detail } = describeStatus(status, Math.max(now, status.lastOkAt ?? 0));
  const pulsing = status.checking || status.state === "connecting";

  return (
    <ButtonBase
      aria-label={`Connection: ${label}. ${detail}`}
      data-testid="status-line"
      onClick={() => (status.state === "notSetUp" ? onOpenSettings() : void connection.check())}
      sx={{
        flexShrink: 0,
        width: "100%",
        minHeight: 44,
        px: 2,
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-start",
        gap: 1.25,
        bgcolor: "background.default",
        borderTop: "1px solid rgba(148, 163, 184, 0.14)",
        textAlign: "left",
      }}
    >
      <Box
        sx={{
          width: 10,
          height: 10,
          borderRadius: "50%",
          flexShrink: 0,
          bgcolor: color,
          boxShadow: `0 0 8px ${color}99`,
          animation: pulsing ? "fo-pulse 1s ease-in-out infinite" : "none",
          "@keyframes fo-pulse": { "0%, 100%": { opacity: 1 }, "50%": { opacity: 0.35 } },
        }}
      />
      <Typography sx={{ fontSize: "0.82rem", fontWeight: 700, color: "#cbd5e1", whiteSpace: "nowrap" }}>{label}</Typography>
      <Typography
        sx={{ flex: 1, minWidth: 0, fontSize: "0.75rem", color: "text.secondary", textAlign: "right", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
      >
        {detail}
      </Typography>
    </ButtonBase>
  );
}
