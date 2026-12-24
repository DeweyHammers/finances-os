/**
 * ConnectionGate — what a data screen shows while it has no data to show.
 *
 * Every tab wraps its content in this, so the four "not there yet" cases look
 * the same everywhere and no screen has to think about them:
 *   - nothing set up → a hint and a button to Settings
 *   - connecting     → skeleton rows (never half a screen)
 *   - offline        → what went wrong and a Try again button
 *   - update needed  → which app to update
 * Connected → the screen itself.
 */
import type { ReactNode } from "react";
import { Box, Button, Skeleton, Typography } from "@mui/material";
import CloudOffIcon from "@mui/icons-material/CloudOffOutlined";
import LinkIcon from "@mui/icons-material/LinkOutlined";
import SystemUpdateIcon from "@mui/icons-material/SystemUpdateOutlined";
import { UI } from "../../../renderer/lib/ui";
import { useConnection, useConnectionStatus } from "../data/ConnectionProvider";
import { describeStatus, explainStatus } from "../data/status-words";

interface ConnectionGateProps {
  children: ReactNode;
  onOpenSettings: () => void;
}

/** A centred icon, headline, sentence and optional button. */
export function ScreenMessage({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <Box sx={{ minHeight: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", px: 2, py: 4, gap: 1 }}>
      {/* The icon in a quiet round tile, like the desktop's empty states. */}
      <Box sx={{ width: 56, height: 56, mb: 1, borderRadius: "50%", bgcolor: UI.neutral, color: UI.textSecondary, display: "flex", alignItems: "center", justifyContent: "center", "& svg": { fontSize: 26 } }}>
        {icon}
      </Box>
      <Typography sx={{ fontSize: "1.0625rem", fontWeight: 600 }}>{title}</Typography>
      <Typography sx={{ color: UI.textSecondary, fontSize: "0.875rem", lineHeight: 1.5, maxWidth: 320 }}>{text}</Typography>
      {action && <Box sx={{ mt: 1.5 }}>{action}</Box>}
    </Box>
  );
}

/** Rows that stand in for a list while the first answer is on its way. */
export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <Box aria-busy="true" aria-label="Loading" sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={56} sx={{ bgcolor: UI.surface, borderRadius: UI.radius.surface }} />
      ))}
    </Box>
  );
}

export function ConnectionGate({ children, onOpenSettings }: ConnectionGateProps) {
  const connection = useConnection();
  const status = useConnectionStatus();

  switch (status.state) {
    case "connected":
      return <>{children}</>;
    case "connecting":
      return <SkeletonRows />;
    case "notSetUp":
      return (
        <ScreenMessage
          icon={<LinkIcon />}
          title="Connect to your database"
          text="Paste the database URL and token — the same two values the desktop app uses under Settings → Phone & sync."
          action={
            <Button variant="contained" onClick={onOpenSettings} sx={{ minHeight: 48, px: 3 }}>
              Open Settings
            </Button>
          }
        />
      );
    case "offline":
      return (
        <ScreenMessage
          icon={<CloudOffIcon />}
          title="Can't reach your database"
          text={explainStatus(status)}
          action={
            <Button variant="outlined" onClick={() => void connection.check()} disabled={status.checking} sx={{ minHeight: 48, px: 3 }}>
              {status.checking ? "Trying…" : "Try again"}
            </Button>
          }
        />
      );
    case "updateNeeded":
      return <ScreenMessage icon={<SystemUpdateIcon />} title={describeStatus(status, 0).label} text={explainStatus(status)} />;
  }
}
