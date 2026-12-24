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
 *   3. HOW IT IMPORTS      the two things the user decides about the job's
 *                          work: whether a learned rule assigns by itself or
 *                          only suggests (a fresh job only suggests), and how
 *                          often the job asks for the bank to be read. Kept
 *                          BY the job; read from it when this tab is open.
 *   4. PHONE NOTIFICATIONS the key file of the user's own push project (a
 *                          Firebase "service account" file). It is PICKED,
 *                          not typed — it is a file of a few thousand
 *                          characters — handed to the job, which keeps it,
 *                          and NOT kept on this PC. With it the job can tell
 *                          the phone about a new transaction; the phone
 *                          itself is switched on in the phone app. "Send a
 *                          test" proves the whole path.
 *
 * THE CLOUD DATABASE is not typed here: the job writes what it imports into
 * the database this PC already syncs with, and the app hands that database's
 * address and token to the job by itself (at set-up, and again when they
 * change). So the bank import needs sync to be on; while it is not, or while
 * the hand-over has not worked, a notice under the cloud job's row says so.
 *
 * THE ROWS CARRY NO NUMBERS ON SCREEN (user request, Dec 19 2026: "Why are
 * there numbers in the Bank Settings"). They began as "1 ·" and "2 ·" for the
 * two set-up steps and were carried on to rows that are settings, not steps,
 * while "Check the bank every" had none. The order that matters is enforced
 * by what is shown: the connector's keys appear only once the job is
 * connected, and the rest only once a bank can be added. The numbers in this
 * comment are only the order the rows are drawn in.
 *
 * "Forget" removes the address and key from this PC. It does not disconnect a
 * bank — that is the Bank page's Remove — and says so.
 *
 * LAYOUT (graphite redesign, Dec 23 2026): the rows are gathered into cards
 * (SettingsRows.tsx → RowGroup) — the set-up (the state, the cloud job, the
 * connector's keys), how it imports, and phone notifications. A notice that
 * is about one row (a refused key, the missing cloud database) lies under
 * that row inside its card; the two that are about the whole tab stand above
 * the cards.
 *
 * The state is shared with the Bank page (lib/use-bank-status.ts), which is
 * usually open right behind this popup: saving here changes it at once.
 */
import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, InputAdornment, Switch, TextField, ToggleButton, ToggleButtonGroup } from "@mui/material";
import VisibilityIcon from "@mui/icons-material/VisibilityOutlined";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOffOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNewOutlined";
import { pillSx } from "../../lib/ui";
import { BANK_ASK_CHOICES, describePushTest, fetchBankJobFacts, forgetBankJob, handDatabaseToJob, saveBankJobSettings, saveConnectorKeys, savePushKey, sendTestPush, setUpBankJob, type BankJobFacts, type BankJobSettings } from "../../lib/bank-api";
import { useBankStatus } from "../../lib/use-bank-status";
import { CancelButton } from "../shared/CancelButton";
import { Row, RowGroup, RowNote, rowButtonSx, rowCodeStyle, rowDangerButtonSx, rowLinkStyle } from "./SettingsRows";

interface BankSectionProps {
  /** The docs site, for the "Step-by-step guide" link. */
  docsUrl?: string;
  toast: (message: string) => void;
  /** Go to the Bank page (closes the popup when Settings is one). */
  onOpenBankPage: () => void;
}

const code = rowCodeStyle;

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

  const [busy, setBusy] = useState<null | "job" | "keys" | "forget" | "database" | "settings" | "push" | "pushTest">(null);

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
      toast(next.connectorKeysSavedAt ? "Your cloud job is connected. It already has the connector's keys." : "Your cloud job is connected. Next: the bank connector's keys.");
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

  // ── The cloud database (handed over by the app; this is the retry) ──
  const [databaseError, setDatabaseError] = useState<string | null>(null);
  const handOver = async () => {
    if (busy) return;
    setBusy("database");
    setDatabaseError(null);
    try {
      apply(await handDatabaseToJob());
      toast("Your cloud job now has your cloud database. It can write what it imports.");
    } catch (e: any) {
      setDatabaseError(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };

  // ── 3. How it imports (the job keeps these; asked when this tab is open) ──
  const [facts, setFacts] = useState<BankJobFacts | null>(null);
  const [factsError, setFactsError] = useState<string | null>(null);
  useEffect(() => {
    if (!ready) {
      setFacts(null);
      return;
    }
    const abort = new AbortController();
    setFactsError(null);
    fetchBankJobFacts(abort.signal)
      .then(setFacts)
      .catch((e: any) => {
        if (!abort.signal.aborted) setFactsError(e?.message || String(e));
      });
    return () => abort.abort();
  }, [ready, status?.jobUrl]);
  const changeSettings = async (change: Partial<BankJobSettings>, done: string) => {
    if (busy || !facts) return;
    setBusy("settings");
    try {
      const { settings } = await saveBankJobSettings(change);
      setFacts({ ...facts, settings });
      toast(done);
    } catch (e: any) {
      toast(`Could not change that: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  // ── 4. Phone notifications (the push project's key file) ──
  const pushFileInput = useRef<HTMLInputElement | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const pickPushKey = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy("push");
    setPushError(null);
    try {
      // A key file is a few thousand characters; anything much larger is some other file.
      if (file.size > 50_000) throw new Error("That file is too large to be a push project's key file.");
      apply(await savePushKey(await file.text()));
      setFacts((current) => (current ? { ...current, pushKey: true } : current));
      toast("Your cloud job can send notifications now. Switch them on in the phone app: Settings → Notifications.");
    } catch (e: any) {
      setPushError(e?.message || String(e));
    } finally {
      setBusy(null);
      // The same file can be picked again after an error.
      if (pushFileInput.current) pushFileInput.current.value = "";
    }
  };
  const testPush = async () => {
    if (busy) return;
    setBusy("pushTest");
    setPushError(null);
    try {
      toast(describePushTest(await sendTestPush()));
    } catch (e: any) {
      setPushError(e?.message || String(e));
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
      <a href={guideHref} target="_blank" rel="noreferrer" style={rowLinkStyle}>
        Step-by-step guide <OpenInNewIcon sx={{ fontSize: 13, verticalAlign: "middle" }} />
      </a>
    </>
  );
  const dateWords = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null);
  const keysSavedOn = dateWords(status?.connectorKeysSavedAt);
  const pushSavedOn = dateWords(status?.pushKeySavedAt);
  /** The job answered, and it is one from before it could send notifications. */
  const jobTooOld = !!facts && facts.pushKey === null;

  return (
    <>
      {/* About the whole tab, so above the cards. */}
      {statusError && !status && <Alert severity="error">The bank settings could not be read: {statusError}</Alert>}
      {/* Said plainly wherever the made-up job answers (the demo app): nothing typed here goes anywhere. */}
      {status?.standIn && (
        <Alert severity="info" data-testid="bank-standin-note">
          Demo: a made-up cloud job answers here. Any address and key work, the banks are invented, and nothing leaves
          this PC.
        </Alert>
      )}

      {/* ── The set-up: its state, the cloud job, the connector's keys ── */}
      <RowGroup>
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
          {/* Mint once it is set up, amber while a half is missing, grey before. */}
          <Box component="span" sx={pillSx(ready ? "accent" : configured ? "warning" : "neutral")}>
            {ready ? "Set up" : configured ? "Keys missing" : "Not set up"}
          </Box>
          <Button variant="outlined" onClick={onOpenBankPage} sx={rowButtonSx}>
            Open the Bank page
          </Button>
        </Row>

        {/* ── 1. The cloud job ── */}
        {!configured ? (
          <Row
            stacked
            label="Your cloud job"
            description={
              <>
                The small program in your own cloud account that reads your bank while this PC is off. Paste its address
                and its key (the job shows its key once, on its own page). The key is stored encrypted on this PC, never
                inside the database, and is not shown again. Connecting also hands the job your cloud database&apos;s
                address and token, so it can write what it imports.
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
            {/* Beside the fields, so as tall as they are (40px). */}
            <Button variant="contained" onClick={connectJob} disabled={busy !== null || !url.trim() || !key.trim()}>
              {busy === "job" ? "Checking…" : "Connect"}
            </Button>
          </Row>
        ) : (
          <Row
            label="Your cloud job"
            description={
              <>
                Connected to <code style={code}>{status?.jobUrl}</code>. Its key is stored encrypted on this PC.
                {status?.databaseHandedOver && " The job also holds your cloud database's address and token, so it can write what it imports."}{" "}
                Forgetting it removes the address and key from this PC only: banks that are connected stay connected and
                keep importing. To disconnect a bank, remove it on the Bank page.
              </>
            }
          >
            <Button variant="outlined" onClick={() => setConfirmForget(true)} disabled={busy !== null} sx={rowDangerButtonSx}>
              Forget this job
            </Button>
          </Row>
        )}
        {/* Under the row it is about (a row's description is a <p>, and an Alert is a <div>). */}
        {!configured && jobError && (
          <RowNote>
            <Alert severity="error" onClose={() => setJobError(null)}>
              {jobError}
            </Alert>
          </RowNote>
        )}

        {/* The cloud database the job writes to: said only while something is missing. */}
        {configured && !status?.standIn && !status?.databaseHandedOver && (
          <RowNote>
            <Alert
              severity="warning"
              data-testid="bank-database-note"
              action={
                status?.syncConfigured ? (
                  <Button color="inherit" size="small" onClick={handOver} disabled={busy !== null}>
                    {busy === "database" ? "Handing over…" : "Hand it over"}
                  </Button>
                ) : undefined
              }
            >
              {status?.syncConfigured
                ? "Your cloud job does not have your cloud database yet (or its address or token changed). It writes what it imports there."
                : "The bank import writes into your cloud database, so that your phone and this PC both see it. Turn on sync first: Settings → Phone & sync."}
              {databaseError ? ` ${databaseError}` : ""}
            </Alert>
          </RowNote>
        )}

        {/* ── 2. The connector's keys (only once there is a job to hand them to) ── */}
        {configured && (
          <Row
            // The two fields and Save go under the words; the one button of a finished set-up stays beside them.
            stacked={!(ready && !replacing)}
            label="Your bank connector's keys"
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
              <Button variant="outlined" onClick={() => setReplacing(true)} disabled={busy !== null} sx={rowButtonSx}>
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
                <Button variant="contained" onClick={saveKeys} disabled={busy !== null || !clientId.trim() || !secret.trim()}>
                  {busy === "keys" ? "Sending…" : "Save"}
                </Button>
                {replacing && (
                  <CancelButton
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
          <RowNote>
            <Alert severity="error" onClose={() => setKeysError(null)}>
              {keysError}
            </Alert>
          </RowNote>
        )}
      </RowGroup>

      {/* ── 3. How it imports (only once a bank can be added) ── */}
      {ready && (
        <>
          <RowGroup>
            <Row
              label="Rules assign by themselves"
              description={
                facts?.settings.suggestOnly === false
                  ? "On. A transaction from a merchant you have assigned before goes to its Plan item by itself."
                  : "Off — the careful start. Every imported transaction waits in the inbox; where a rule knows the answer it is offered as one click. Turn this on once the suggestions have been right for a while."
              }
            >
              <Switch
                checked={facts ? !facts.settings.suggestOnly : false}
                disabled={!facts || busy !== null}
                onChange={(_, on) => changeSettings({ suggestOnly: !on }, on ? "From now on, rules assign by themselves." : "From now on, rules only suggest.")}
                slotProps={{ input: { role: "switch", "aria-label": "Rules assign by themselves" } }}
              />
            </Row>
            <Row
              label="Check the bank every"
              description={
                facts?.settings.askMinutes === 0
                  ? "Your cloud job is not asking for your bank to be read. New purchases only arrive when the bank connector reads your bank by itself, which it may rarely do. Pick a time to have it asked again."
                  : "How often your cloud job asks for your bank to be read. Banks and connectors limit how often they can be asked: if yours starts refusing, pick a longer pause. \"Don't ask\" stops the requests; new purchases then only arrive when the connector reads your bank by itself, which it may rarely do."
              }
            >
              <ToggleButtonGroup
                exclusive
                size="small"
                value={facts?.settings.askMinutes ?? null}
                disabled={!facts || busy !== null}
                onChange={(_, minutes: number | null) => {
                  if (minutes === null || minutes === facts?.settings.askMinutes) return;
                  const label = BANK_ASK_CHOICES.find((c) => c.minutes === minutes)?.label ?? "";
                  void changeSettings({ askMinutes: minutes }, minutes === 0 ? "Your cloud job no longer asks for your bank to be read." : `Your cloud job now asks every ${label}.`);
                }}
                aria-label="Check the bank every"
              >
                {BANK_ASK_CHOICES.map((choice) => (
                  // 36px high like a row's button; the label never breaks.
                  <ToggleButton key={choice.minutes} value={choice.minutes} sx={{ height: 36, px: 1.5, whiteSpace: "nowrap" }}>
                    {choice.label}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Row>
            {factsError && (
              <RowNote>
                <Alert severity="warning" data-testid="bank-facts-error">
                  Your cloud job could not be asked how it is set: {factsError}
                </Alert>
              </RowNote>
            )}
            {facts && facts.schemaVersion !== null && !facts.database && (
              <RowNote>
                <Alert severity="warning">Your cloud job says it has no cloud database. Use "Hand it over" above, or set the job up again.</Alert>
              </RowNote>
            )}
          </RowGroup>

          {/* ── 4. Phone notifications ── */}
          <RowGroup>
            <Row
              label="Phone notifications"
              description={
                pushSavedOn ? (
                  <>
                    Your push project's key was handed to your cloud job on {pushSavedOn}. It is kept by the job, not on this
                    PC. Each phone is switched on in the phone app (Settings → Notifications), where you also choose what it
                    tells you.
                  </>
                ) : (
                  <>
                    Optional. Your cloud job can tell your phone the moment your bank shows a new transaction. It sends
                    through a push project that belongs to you (Firebase, free): in it, open Project settings → Service
                    accounts → Generate new private key, then pick the file it downloads. The file is handed to your cloud
                    job, which keeps it; this PC does not store it.
                    {guide}
                  </>
                )
              }
            >
              {/* Picked, not typed: the key is a file. Hidden, and opened by the button beside it. */}
              <input
                ref={pushFileInput}
                type="file"
                accept=".json,application/json"
                hidden
                data-testid="bank-push-key-file"
                onChange={(e) => void pickPushKey(e.target.files?.[0])}
              />
              {pushSavedOn && (
                <Button variant="outlined" onClick={testPush} disabled={busy !== null || jobTooOld} sx={rowButtonSx}>
                  {busy === "pushTest" ? "Sending…" : "Send a test"}
                </Button>
              )}
              {/* The one thing to do in this row while there is no key; a quiet second button once there is. */}
              <Button variant={pushSavedOn ? "outlined" : "contained"} onClick={() => pushFileInput.current?.click()} disabled={busy !== null || jobTooOld} sx={rowButtonSx}>
                {busy === "push" ? "Checking…" : pushSavedOn ? "Replace the key file" : "Choose the key file"}
              </Button>
            </Row>
            {jobTooOld && (
              <RowNote>
                <Alert severity="warning" data-testid="bank-job-too-old">
                  Your cloud job is from before it could send notifications. Deploy it again (npm run bank-job:deploy); it
                  keeps its key, its settings and your banks.
                </Alert>
              </RowNote>
            )}
            {pushError && (
              <RowNote>
                <Alert severity="error" onClose={() => setPushError(null)}>
                  {pushError}
                </Alert>
              </RowNote>
            )}
          </RowGroup>
        </>
      )}

      {/* ── Forget: confirm ── */}
      <Dialog open={confirmForget} onClose={() => setConfirmForget(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Forget this cloud job?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Its address and key are removed from this PC. Banks that are connected stay connected and keep importing —
            this PC just cannot add, remove or re-log a bank until the job is set up here again.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <CancelButton onClick={() => setConfirmForget(false)} />
          <Button onClick={forget} variant="contained" color="error">
            Forget
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
