"use client";

/**
 * BankSetupSteps — what the Bank page shows BEFORE the connection is set up
 * (plans/bank-import.md → "The Bank page").
 *
 * The page must never be empty and must never make the user guess where the
 * keys go: it shows the two steps in order — set up the connection, then add
 * a bank — and sends them to Settings for the first, the one time it is
 * needed. "Add a bank" is not offered here at all; it appears in the page's
 * header once step 1 is done.
 *
 * Step 1 is two things typed in Settings → Bank (the cloud job's address and
 * key, then the bank connector's keys). When only the first is done the step
 * says so, so the user knows what is still missing.
 */
import { Box, Button, Typography } from "@mui/material";
import SettingsIcon from "@mui/icons-material/Settings";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import CheckIcon from "@mui/icons-material/Check";
import type { BankStatus } from "../../lib/bank-api";

interface BankSetupStepsProps {
  status: BankStatus | null;
  /** Opens Settings on the Bank tab. */
  onOpenSettings: () => void;
  /** The step-by-step guide (the picture tour's bank step), when the app knows its address. */
  guideHref?: string;
}

/** The numbered circle in front of a step; a tick once the step is done. */
const StepNumber = ({ n, done, dimmed }: { n: number; done?: boolean; dimmed?: boolean }) => (
  <Box
    sx={{
      width: 32,
      height: 32,
      flexShrink: 0,
      borderRadius: "50%",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontWeight: 900,
      fontSize: "0.9rem",
      color: done ? "#3DBC83" : dimmed ? "text.disabled" : "primary.light",
      bgcolor: done ? "rgba(61,188,131,0.12)" : dimmed ? "rgba(255,255,255,0.04)" : "rgba(129, 140, 248, 0.15)",
      border: `1px solid ${done ? "rgba(61,188,131,0.35)" : dimmed ? "rgba(255,255,255,0.08)" : "rgba(129, 140, 248, 0.35)"}`,
    }}
  >
    {done ? <CheckIcon sx={{ fontSize: 18 }} /> : n}
  </Box>
);

export const BankSetupSteps = ({ status, onOpenSettings, guideHref }: BankSetupStepsProps) => {
  // The job's address and key are in, the connector's keys are not.
  const halfWay = !!status?.configured && !status.ready;
  return (
    <Box
      data-testid="bank-setup-steps"
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: 0,
        borderRadius: 2,
        border: "1px solid rgba(255,255,255,0.08)",
        bgcolor: "rgba(255,255,255,0.02)",
        overflow: "hidden",
      }}
    >
      {/* ── Step 1 ── */}
      <Box sx={{ display: "flex", gap: 2, p: 2.5, alignItems: "flex-start" }}>
        <StepNumber n={1} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 800, fontSize: "1rem", color: "white" }}>Set up the connection</Typography>
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5, maxWidth: 720, lineHeight: 1.6 }}>
            Your bank is read by a small cloud job that belongs to you, so transactions keep arriving while this PC is
            off. Tell this app where your job is, then give the job the keys of your bank connector. Both are typed
            once, in Settings.
          </Typography>
          {halfWay && (
            <Typography variant="body2" sx={{ color: "#fbbf24", mt: 1, fontWeight: 700 }}>
              {/* Which half is missing: the connector's keys, or the cloud database the job writes to. */}
              {!status?.connectorKeysSavedAt
                ? "Your cloud job is connected. The bank connector's keys are still missing."
                : status.syncConfigured
                  ? "Your cloud job is connected, but does not have your cloud database yet."
                  : "Your cloud job is connected. It writes into your cloud database, so sync has to be on first (Settings → Phone & sync)."}
            </Typography>
          )}
          {/* The button and the guide link wrap as two whole pieces on a phone. */}
          <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 2.5, rowGap: 1, mt: 1.75 }}>
            <Button
              variant="contained"
              disableElevation
              startIcon={<SettingsIcon />}
              onClick={onOpenSettings}
              sx={{ fontWeight: 800, borderRadius: 2, px: 2.5, whiteSpace: "nowrap" }}
            >
              {halfWay ? "Finish in Settings" : "Open Settings"}
            </Button>
            {guideHref && (
              <Typography
                component="a"
                href={guideHref}
                target="_blank"
                rel="noreferrer"
                sx={{ color: "primary.light", fontSize: "0.85rem", fontWeight: 700, textDecoration: "none", whiteSpace: "nowrap", "&:hover": { textDecoration: "underline" } }}
              >
                Step-by-step guide <OpenInNewIcon sx={{ fontSize: 13, verticalAlign: "middle" }} />
              </Typography>
            )}
          </Box>
        </Box>
      </Box>

      {/* ── Step 2: shown, but not yet possible ── */}
      <Box sx={{ display: "flex", gap: 2, p: 2.5, alignItems: "flex-start", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <StepNumber n={2} dimmed />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 800, fontSize: "1rem", color: "text.secondary" }}>Add a bank</Typography>
          <Typography variant="body2" sx={{ color: "text.disabled", mt: 0.5, maxWidth: 720, lineHeight: 1.6 }}>
            You log in on your bank&apos;s own page, then say which of its accounts feeds which account here. The button
            for it appears on this page once step 1 is done.
          </Typography>
        </Box>
      </Box>
    </Box>
  );
};
