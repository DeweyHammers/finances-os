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
 *
 * The look (graphite redesign, Dec 23 2026): one card, the two steps as its
 * rows with a hairline between them. The step that can be done has its number
 * on a light disc and the page's one filled button; the one that cannot yet is grey.
 */
import { Box, Button, Typography } from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNewOutlined";
import CheckIcon from "@mui/icons-material/CheckOutlined";
import type { BankStatus } from "../../lib/bank-api";
import { HAIRLINE_BORDER, UI, cardSx } from "../../lib/ui";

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
      fontWeight: 600,
      fontSize: "0.875rem",
      // The step to do now has a light disc; one that waits is grey.
      color: dimmed ? UI.textMuted : UI.onAction,
      bgcolor: dimmed ? UI.neutral : UI.action,
    }}
  >
    {done ? <CheckIcon sx={{ fontSize: 18 }} /> : n}
  </Box>
);

/** A step's row: the number, then its words. */
const stepRowSx = { display: "flex", gap: 2, px: 3, py: 2.75, alignItems: "flex-start" } as const;
/** A step's explanation: never wider than a comfortable line. */
const stepTextSx = { mt: 0.5, maxWidth: 720, lineHeight: 1.6 } as const;

export const BankSetupSteps = ({ status, onOpenSettings, guideHref }: BankSetupStepsProps) => {
  // The job's address and key are in, the connector's keys are not.
  const halfWay = !!status?.configured && !status.ready;
  return (
    <Box data-testid="bank-setup-steps" sx={{ ...cardSx, display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* ── Step 1 ── */}
      <Box sx={stepRowSx}>
        <StepNumber n={1} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ m: 0, fontWeight: 600, fontSize: "1rem", color: UI.text }}>
            Set up the connection
          </Typography>
          <Typography sx={{ ...stepTextSx, color: UI.textSecondary }}>
            Your bank is read by a small cloud job that belongs to you, so transactions keep arriving while this PC is
            off. Tell this app where your job is, then give the job the keys of your bank connector. Both are typed
            once, in Settings.
          </Typography>
          {halfWay && (
            <Typography sx={{ color: UI.warning, mt: 1, fontWeight: 500 }}>
              {/* Which half is missing: the connector's keys, or the cloud database the job writes to. */}
              {!status?.connectorKeysSavedAt
                ? "Your cloud job is connected. The bank connector's keys are still missing."
                : status.syncConfigured
                  ? "Your cloud job is connected, but does not have your cloud database yet."
                  : "Your cloud job is connected. It writes into your cloud database, so sync has to be on first (Settings → Phone & sync)."}
            </Typography>
          )}
          {/* The button and the guide link wrap as two whole pieces on a phone. */}
          <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 2.5, rowGap: 1, mt: 2 }}>
            <Button variant="contained" onClick={onOpenSettings}>
              {halfWay ? "Finish in Settings" : "Open Settings"}
            </Button>
            {guideHref && (
              <Typography
                component="a"
                href={guideHref}
                target="_blank"
                rel="noreferrer"
                sx={{ color: UI.text, fontWeight: 600, whiteSpace: "nowrap" }}
              >
                Step-by-step guide <OpenInNewIcon sx={{ fontSize: 14, verticalAlign: "middle" }} />
              </Typography>
            )}
          </Box>
        </Box>
      </Box>

      {/* ── Step 2: shown, but not yet possible ── */}
      <Box sx={{ ...stepRowSx, borderTop: HAIRLINE_BORDER }}>
        <StepNumber n={2} dimmed />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ m: 0, fontWeight: 600, fontSize: "1rem", color: UI.textSecondary }}>
            Add a bank
          </Typography>
          <Typography sx={{ ...stepTextSx, color: UI.textMuted }}>
            You log in on your bank&apos;s own page, then say which of its accounts feeds which account here. The button
            for it appears on this page once step 1 is done.
          </Typography>
        </Box>
      </Box>
    </Box>
  );
};
