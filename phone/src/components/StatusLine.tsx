/**
 * StatusLine — the connection status, one quiet line above the tabs on every
 * screen (the phone's version of the line at the bottom of the desktop's
 * sider): a coloured dot, the state in a word or two, and a short detail —
 * "Connected · checked 20 s ago", centred.
 *
 * The whole line is the touch target. While nothing is set up a tap opens
 * Settings; otherwise it asks the database again right now.
 */
import { useEffect, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { UI } from "../../../renderer/lib/ui";
import { useConnection, useConnectionStatus } from "../data/ConnectionProvider";
import { describeStatus } from "../data/status-words";

interface StatusLineProps {
  onOpenSettings: () => void;
}

/** "Checked 20 s ago" → "checked 20 s ago": the detail follows the state in one sentence. */
const afterTheDot = (detail: string) => detail.charAt(0).toLowerCase() + detail.slice(1);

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
        minHeight: 36,
        px: 2,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 1,
        bgcolor: UI.canvas,
        fontSize: "0.75rem",
        color: UI.textSecondary,
      }}
    >
      <Box
        sx={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          flexShrink: 0,
          bgcolor: color,
          animation: pulsing ? "fo-pulse 1s ease-in-out infinite" : "none",
          "@keyframes fo-pulse": { "0%, 100%": { opacity: 1 }, "50%": { opacity: 0.35 } },
        }}
      />
      {/* One line, cut with an ellipsis on a narrow phone rather than wrapped. */}
      <Box component="span" sx={{ minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {label} · {afterTheDot(detail)}
      </Box>
    </ButtonBase>
  );
}
