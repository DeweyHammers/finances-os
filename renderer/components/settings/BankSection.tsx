"use client";

/**
 * BankSection — Settings → Bank: the keys of the bank import, and nothing
 * else (plans/bank-import.md, point 17 and "The Bank page").
 *
 * The banks themselves, their accounts and the rules are on the Bank page.
 * What lives here is typed ONCE and never touched again, so it would only be
 * clutter there — and everything secret is then in one place, beside the
 * cloud database's address and token, kept the same way:
 *
 *   1. YOUR CLOUD JOB      its address and its key. Saved only after the job
 *                          at that address answered as the job and accepted
 *                          the key. The key is stored encrypted on this PC,
 *                          never in the database, and never shown again.
 *   2. THE CONNECTOR'S KEYS the two keys of the user's bank connector
 *                          account. They are handed to the job (it works
 *                          while this PC is off) and are NOT kept on this PC;
 *                          the row only remembers that it was done.
 *
 * "Forget" removes the address and key from this PC. It does not disconnect a
 * bank — that is the Bank page's Remove — and says so.
 *
 * The state is shared with the Bank page (lib/use-bank-status.ts), which is
 * usually open right behind this popup: saving here changes it at once.
 */
import { useState } from "react";
import { Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, InputAdornment, TextField } from "@mui/material";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import LinkIcon from "@mui/icons-material/Link";
import LinkOffIcon from "@mui/icons-material/LinkOff";
import VpnKeyIcon from "@mui/icons-material/VpnKey";
import { forgetBankJob, saveConnectorKeys, setUpBankJob } from "../../lib/bank-api";
import { useBankStatus } from "../../lib/use-bank-status";
import { CancelButton } from "../shared/CancelButton";
import { Row } from "./SettingsRows";

interface BankSectionProps {
  /** The docs site, for the "Step-by-step guide" link. */
  docsUrl?: string;
  toast: (message: string) => void;
  /** Go to the Bank page (closes the popup when Settings is one). */
  onOpenBankPage: () => void;
}

const button = { size: "small" as const, sx: { fontWeight: 800, borderRadius: 2, whiteSpace: "nowrap" } };
const code = { fontSize: "0.78rem", color: "#cbd5e1" } as const;

/** A password field with the show / hide eye — the same control as the sync token's. */
const SecretField = ({
  label,
  value,
  onChange,
  disabled,
  onEnter,
  testId,
  width,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onEnter?: () => void;
  testId: string;
  width: number;
}) => {
  const [show, setShow] = useState(false);
  return (
    <TextField
      size="small"
      label={label}
      type={show ? "text" : "password"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      onKeyDown={(e) => {
        if (e.key === "Enter") onEnter?.();
      }}
      // autoComplete off: a browser must not offer to remember these.
      autoComplete="off"
      slotProps={{
        htmlInput: { spellCheck: false, autoCapitalize: "none", autoComplete: "off", "data-testid": testId },
        input: {
          endAdornment: (
            <InputAdornment position="end">
              <IconButton size="small" onClick={() => setShow((s) => !s)} aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}>
                {show ? <VisibilityOffIcon sx={{ fontSize: 18 }} /> : <VisibilityIcon sx={{ fontSize: 18 }} />}
              </IconButton>
            </InputAdornment>
          ),
        },
      }}
      sx={{ width: { xs: "100%", sm: width } }}
    />
  );
};

export const BankSection = ({ docsUrl, toast, onOpenBankPage }: BankSectionProps) => {
  const { status, error: statusError, apply } = useBankStatus();
  const configured = !!status?.configured;
  const ready = !!status?.ready;

  const [busy, setBusy] = useState<null | "job" | "keys" | "forget">(null);

  // ── 1. The cloud job ──
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [jobError, setJobError] = useState<string | null>(null);
  const connectJob = async () => {
    if (!url.trim() || !key.trim() || busy) return;
    setBusy("job");
    setJobError(null);
    try {
      const next = await setUpBankJob(url.trim(), key.trim());
      apply(next);
      // The key is not kept in this form a moment longer than needed.
      setKey("");
      setUrl("");
      toast(next.ready ? "Your cloud job is connected. It already has the connector's keys." : "Your cloud job is connected. Next: the bank connector's keys.");
    } catch (e: any) {
      setJobError(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  // ── 2. The connector's keys ──
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [keysError, setKeysError] = useState<string | null>(null);
  /** "Replace" on a set-up that already has keys shows the two fields again. */
  const [replacing, setReplacing] = useState(false);
  const saveKeys = async () => {
    if (!clientId.trim() || !secret.trim() || busy) return;
    setBusy("keys");
    setKeysError(null);
    try {
      apply(await saveConnectorKeys(clientId.trim(), secret.trim()));
      setClientId("");
      setSecret("");
      setReplacing(false);
      toast("The connector's keys are with your cloud job. You can add a bank now.");
    } catch (e: any) {
      setKeysError(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  // ── Forget ──
  const [confirmForget, setConfirmForget] = useState(false);
  const forget = async () => {
    setConfirmForget(false);
    setBusy("forget");
    try {
      apply(await forgetBankJob());
      setReplacing(false);
      toast("The cloud job's address and key were removed from this PC.");
    } catch (e: any) {
      toast(`Could not forget the cloud job: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  // The bank step of the picture tour (written when the feature is finished).
  const guideHref = docsUrl ? `${docsUrl.replace(/\/?$/, "/")}#bank` : undefined;
  const guide = guideHref && (
    <>
      {" "}
      <a href={guideHref} target="_blank" rel="noreferrer" style={{ color: "#818cf8" }}>
        Step-by-step guide <OpenInNewIcon sx={{ fontSize: 12, verticalAlign: "middle" }} />
      </a>
    </>
  );
  const keysSavedOn = status?.connectorKeysSavedAt
    ? new Date(status.connectorKeysSavedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : null;

  return (
    <>
      <Row
        label="Bank import"
        description={
          ready
            ? "Set up. Your banks, their accounts and the rules are on the Bank page."
            : configured
              ? "Your cloud job is connected. The bank connector's keys are still missing."
              : "Not set up. Transactions can come in from your bank by themselves, through a small cloud job and a bank connector account that both belong to you (both free)."
        }
      >
        <Chip
          label={ready ? "Set up" : configured ? "Keys missing" : "Not set up"}
          size="small"
          variant={configured ? "filled" : "outlined"}
          sx={{
            fontWeight: 800,
            ...(ready ? { bgcolor: "rgba(61,188,131,0.15)", color: "#3DBC83" } : configured ? { bgcolor: "rgba(251,191,36,0.15)", color: "#fbbf24" } : {}),
          }}
        />
        <Button {...button} variant="outlined" onClick={onOpenBankPage}>
          Open the Bank page
        </Button>
      </Row>

      {statusError && !status && (
        <Alert severity="error" sx={{ my: 1.5, borderRadius: 2 }}>
          The bank settings could not be read: {statusError}
        </Alert>
      )}
      {/* Said plainly wherever the made-up job answers (the demo app): nothing typed here goes anywhere. */}
      {status?.standIn && (
        <Alert severity="info" sx={{ my: 1.5, borderRadius: 2 }} data-testid="bank-standin-note">
          Demo: a made-up cloud job answers here. Any address and key work, the banks are invented, and nothing leaves
          this PC.
        </Alert>
      )}

      {/* ── 1. The cloud job ── */}
      {!configured ? (
        <Row
          label="1 · Your cloud job"
          description={
            <>
              The small program in your own cloud account that reads your bank while this PC is off. Paste its address
              and its key. The key is stored encrypted on this PC, never inside the database, and is not shown again.
              {guide}
            </>
          }
        >
          <TextField
            size="small"
            label="Job address"
            // No example address on purpose: a made-up one could be somebody's
            // real host, and the next thing typed beside it is a key.
            placeholder="https://…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={busy !== null}
            slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: "none", "data-testid": "bank-job-url" } }}
            sx={{ width: { xs: "100%", sm: 300 } }}
          />
          <SecretField label="Job key" value={key} onChange={setKey} disabled={busy !== null} onEnter={connectJob} testId="bank-job-key" width={200} />
          <Button {...button} variant="contained" disableElevation startIcon={<LinkIcon />} onClick={connectJob} disabled={busy !== null || !url.trim() || !key.trim()}>
            {busy === "job" ? "Checking…" : "Connect"}
          </Button>
        </Row>
      ) : (
        <Row
          label="1 · Your cloud job"
          description={
            <>
              Connected to <code style={code}>{status?.jobUrl}</code>. Its key is stored encrypted on this PC. Forgetting
              it removes the address and key from this PC only: banks that are connected stay connected and keep
              importing. To disconnect a bank, remove it on the Bank page.
            </>
          }
        >
          <Button {...button} variant="outlined" color="warning" startIcon={<LinkOffIcon />} onClick={() => setConfirmForget(true)} disabled={busy !== null}>
            Forget this job
          </Button>
        </Row>
      )}
      {/* Outside the Row: its description is a <p>, and an Alert is a <div>. */}
      {!configured && jobError && (
        <Alert severity="error" sx={{ my: 1.5, borderRadius: 2 }} onClose={() => setJobError(null)}>
          {jobError}
        </Alert>
      )}

      {/* ── 2. The connector's keys (only once there is a job to hand them to) ── */}
      {configured && (
        <Row
          label="2 · Your bank connector's keys"
          description={
            ready && !replacing ? (
              <>Handed to your cloud job on {keysSavedOn}. They are kept by the job, not on this PC.</>
            ) : (
              <>
                The two keys of your own bank connector account (its client id and its secret). They are handed to your
                cloud job, which keeps them; this PC does not store them.
                {guide}
              </>
            )
          }
        >
          {ready && !replacing ? (
            <Button {...button} variant="outlined" startIcon={<VpnKeyIcon />} onClick={() => setReplacing(true)} disabled={busy !== null}>
              Replace the keys
            </Button>
          ) : (
            <>
              <TextField
                size="small"
                label="Client id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                disabled={busy !== null}
                autoComplete="off"
                slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: "none", autoComplete: "off", "data-testid": "bank-client-id" } }}
                sx={{ width: { xs: "100%", sm: 220 } }}
              />
              <SecretField label="Secret" value={secret} onChange={setSecret} disabled={busy !== null} onEnter={saveKeys} testId="bank-client-secret" width={200} />
              <Button {...button} variant="contained" disableElevation startIcon={<VpnKeyIcon />} onClick={saveKeys} disabled={busy !== null || !clientId.trim() || !secret.trim()}>
                {busy === "keys" ? "Sending…" : "Save"}
              </Button>
              {replacing && (
                <CancelButton
                  size="small"
                  onClick={() => {
                    setReplacing(false);
                    setClientId("");
                    setSecret("");
                    setKeysError(null);
                  }}
                />
              )}
            </>
          )}
        </Row>
      )}
      {configured && keysError && (
        <Alert severity="error" sx={{ my: 1.5, borderRadius: 2 }} onClose={() => setKeysError(null)}>
          {keysError}
        </Alert>
      )}

      {/* ── Forget: confirm ── */}
      <Dialog open={confirmForget} onClose={() => setConfirmForget(false)} maxWidth="xs" fullWidth slotProps={{ paper: { sx: { borderRadius: 2, bgcolor: "background.paper", backgroundImage: "none" } } }}>
        <DialogTitle sx={{ fontWeight: 800, fontSize: "1.2rem", pb: 1 }}>Forget this cloud job?</DialogTitle>
        <DialogContent sx={{ pb: 2 }}>
          <DialogContentText sx={{ color: "text.secondary", fontSize: "0.9rem" }}>
            Its address and key are removed from this PC. Banks that are connected stay connected and keep importing —
            this PC just cannot add, remove or re-log a bank until the job is set up here again.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, gap: 1 }}>
          <CancelButton onClick={() => setConfirmForget(false)} size="small" />
          <Button onClick={forget} variant="contained" color="warning" size="small" disableElevation sx={{ px: 2, borderRadius: 1.5, fontWeight: 700, textTransform: "none" }}>
            Forget
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
