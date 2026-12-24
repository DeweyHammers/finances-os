"use client";

/**
 * SyncSection — Settings → Phone & sync (Phase B of
 * plans/phone-app-and-sync.md).
 *
 *   Local only (default)  URL + token fields and Connect. Connecting uploads
 *                         this PC's data into the cloud database; when the
 *                         cloud already holds data a dialog asks which side
 *                         wins (the choice is deliberate, never silent).
 *   Synced                the status row (shared with the sider), Sync now,
 *                         and "Forget this device" (confirmed): back to local
 *                         only, the data stays here, the token is removed.
 *                         Since Oct 29 2026 changes are saved on this PC
 *                         first and pushed in the background. When the cloud
 *                         changed while this PC had unpushed changes the app
 *                         combines the two by itself (Dec 2026) and says so
 *                         in a quiet notice; only when it cannot does a
 *                         Conflict row appear: "Use the cloud's copy" or
 *                         "Keep this PC's changes", each confirmed, each
 *                         with a .bak of the side that loses.
 *   Both                  Export (a plain SQLite download) and Import (a file
 *                         picker; confirmed, a backup is written first).
 *
 * Only the actions that CHANGE what the API serves reload the window (like
 * the sandbox does): Connect taking the cloud's data, and Import. Settings
 * reopens on this tab after the reload. Uploading this PC's data and Forget
 * keep the same rows, so they just update the status and Settings stays
 * open (user feedback, Oct 28 2026). The token is sent once and never shown
 * again.
 *
 * Layout (graphite redesign, Dec 23 2026): two cards of rows. The first is
 * the connection — where the app runs (SettingsPage's row, handed in as
 * `firstRow`), the sync state, and either the Connect form or the live
 * status with Sync now. The second is what can be done with the data as a
 * whole: Export, Import and, while synced, Forget this device. A notice that
 * needs the user (writes blocked, a conflict) stands between the two; the
 * quiet "the two were combined" notice stands under them.
 */
import { useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  InputAdornment,
  TextField,
} from "@mui/material";
import VisibilityIcon from "@mui/icons-material/VisibilityOutlined";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOffOutlined";
import OpenInNewIcon from "@mui/icons-material/OpenInNewOutlined";
import { pillSx } from "../../lib/ui";
import { CancelButton } from "../shared/CancelButton";
import { useConnectionStatus } from "../../lib/use-connection-status";
import {
  connectSync,
  disconnectSync,
  downloadExport,
  resolveConflict,
  uploadImport,
  SyncApiError,
  type RemoteFacts,
} from "../../lib/sync-api";
import { useSandbox } from "../sandbox/SandboxContext";
import { ConnectionStatus } from "../layout/ConnectionStatus";
import { Row, RowGroup, RowNote, rowButtonSx, rowCodeStyle, rowDangerButtonSx, rowLinkStyle } from "./SettingsRows";
import { reopenSettingsAfterReload } from "./SettingsDialogContext";

interface SyncSectionProps {
  /** The docs site, for the "Set up sync" guide link. */
  docsUrl?: string;
  toast: (message: string) => void;
  /** A row drawn at the top of the first card (SettingsPage's "Where this app runs"). */
  firstRow?: React.ReactNode;
}

export const SyncSection = ({ docsUrl, toast, firstRow }: SyncSectionProps) => {
  const connection = useConnectionStatus();
  const sandbox = useSandbox();
  const status = connection.status;
  const sandboxActive = !!sandbox.status?.active;

  // ── Connect ──
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [busy, setBusy] = useState<null | "connect" | "sync" | "forget" | "export" | "import" | "resolve">(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  /** The cloud already holds data: ask which side wins. */
  const [remoteHasData, setRemoteHasData] = useState<RemoteFacts | null>(null);

  const connect = async (source?: "local" | "cloud") => {
    setBusy("connect");
    setConnectError(null);
    setRemoteHasData(null);
    try {
      const next = await connectSync(url.trim(), token.trim(), source);
      connection.apply(next);
      setToken("");
      if (source === "cloud") {
        // This PC now shows the cloud's data instead of its own: every
        // Refine cache must start over, so reload (and come back here).
        reopenSettingsAfterReload("sync", "Synced. This PC now shows your cloud database's data.");
        window.location.reload();
      } else {
        // The data is the same rows, now also in the cloud: nothing to reload.
        toast("Synced. This PC's data is in your cloud database.");
      }
    } catch (e: any) {
      if (e instanceof SyncApiError && e.code === "REMOTE_HAS_DATA") {
        setRemoteHasData(e.details as RemoteFacts);
      } else {
        setConnectError(e?.message || String(e));
      }
    } finally {
      setBusy(null);
    }
  };

  // ── Sync now / Forget ──
  const syncNowClick = async () => {
    setBusy("sync");
    try {
      await connection.syncNow();
    } finally {
      setBusy(null);
    }
  };

  const [confirmForget, setConfirmForget] = useState(false);
  const forget = async () => {
    setConfirmForget(false);
    setBusy("forget");
    try {
      const next = await disconnectSync();
      connection.apply(next);
      // Same rows, now in the local file: no reload needed, Settings stays open.
      toast("This device is local only again. Your data stayed on this PC.");
    } catch (e: any) {
      toast(`Could not forget this device: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  // ── Conflict ──
  const [confirmResolve, setConfirmResolve] = useState<null | "cloud" | "local">(null);
  const resolve = async () => {
    const keep = confirmResolve;
    setConfirmResolve(null);
    if (!keep) return;
    setBusy("resolve");
    try {
      const next = await resolveConflict(keep);
      if (keep === "cloud") {
        // This PC now shows the cloud's data instead of its own: every Refine
        // cache must start over, so reload (and come back here).
        reopenSettingsAfterReload(
          "sync",
          "Settled: this PC now shows your cloud database's data. The changes it had are in a backup beside the database.",
        );
        window.location.reload();
      } else {
        connection.apply(next);
        toast("Settled: your cloud database now holds this PC's data. The cloud's previous rows are in a backup beside the database.");
      }
    } catch (e: any) {
      toast(`Could not settle the conflict: ${e?.message || e}`);
    } finally {
      if (keep !== "cloud") setBusy(null);
    }
  };

  // ── Export / Import ──
  const exportClick = async () => {
    setBusy("export");
    try {
      const name = await downloadExport();
      toast(`Exported ${name}`);
    } catch (e: any) {
      toast(`Export failed: ${e?.message || e}`);
    } finally {
      setBusy(null);
    }
  };

  const fileInput = useRef<HTMLInputElement | null>(null);
  const [pendingImport, setPendingImport] = useState<File | null>(null);
  const importFile = async () => {
    const file = pendingImport;
    setPendingImport(null);
    if (!file) return;
    setBusy("import");
    try {
      const r = await uploadImport(file);
      reopenSettingsAfterReload(
        "sync",
        `Imported ${r.dataRows} rows from ${file.name}${r.target === "cloud" ? " into your cloud database" : ""}. A backup of the previous data was saved beside the database.`,
      );
      window.location.reload();
    } catch (e: any) {
      toast(`Import failed: ${e?.message || e}`);
      setBusy(null);
    }
  };

  // The sync step of the picture tour (docs/index.html#sync).
  const guideHref = docsUrl ? `${docsUrl.replace(/\/?$/, "/")}#sync` : undefined;
  const configured = !!status?.configured;
  const pending = status?.pendingChanges ?? 0;
  const pendingText = pending === 1 ? "1 change" : `${pending} changes`;
  const conflict = !!status?.conflict;

  return (
    <>
      {/* ── The connection ── */}
      <RowGroup>
        {firstRow}
        <Row
          label="Sync"
          description={
            configured ? (
              <>
                Changes are saved on this PC at once and sent to your cloud database within a few seconds; other devices
                pick them up on their next sync. Cloud database: <code style={rowCodeStyle}>{status?.url}</code>
                {status?.replicaPath ? (
                  <>
                    {" "}
                    · local copy at <code style={rowCodeStyle}>{status.replicaPath}</code>
                  </>
                ) : null}
              </>
            ) : (
              "Local only. Your data stays in the database file on this PC. To use it on your phone and keep devices in step, connect a free cloud database you own."
            )
          }
        >
          {/* The state as a pill: grey while local, mint when synced, amber offline, rose for a conflict. */}
          <Box component="span" sx={pillSx(!configured ? "neutral" : conflict ? "negative" : status?.state === "offline" ? "warning" : "accent")}>
            {!configured ? "Local only" : conflict ? "Conflict" : status?.state === "offline" ? "Offline" : "Synced"}
          </Box>
        </Row>

        {!configured && (
          <Row
            stacked
            label="Connect a cloud database"
            description={
              <>
                Create a free database at Turso, copy its URL and a token, and paste them here. This PC&apos;s data is
                uploaded to it once; the token is stored encrypted on this PC and never inside the database.
                {guideHref && (
                  <>
                    {" "}
                    <a href={guideHref} target="_blank" rel="noreferrer" style={rowLinkStyle}>
                      Step-by-step guide <OpenInNewIcon sx={{ fontSize: 13, verticalAlign: "middle" }} />
                    </a>
                  </>
                )}
              </>
            }
          >
            <TextField
              size="small"
              label="Database URL"
              placeholder="libsql://your-db-name.turso.io"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={busy !== null || sandboxActive}
              slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: "none", "data-testid": "sync-url" } }}
              sx={{ width: { xs: "100%", sm: 280 } }}
            />
            <TextField
              size="small"
              label="Token"
              type={showToken ? "text" : "password"}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              disabled={busy !== null || sandboxActive}
              onKeyDown={(e) => {
                if (e.key === "Enter" && url && token) connect();
              }}
              slotProps={{
                htmlInput: { spellCheck: false, autoCapitalize: "none", "data-testid": "sync-token" },
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton size="small" onClick={() => setShowToken((s) => !s)} aria-label={showToken ? "Hide token" : "Show token"}>
                        {showToken ? <VisibilityOffIcon sx={{ fontSize: 18 }} /> : <VisibilityIcon sx={{ fontSize: 18 }} />}
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }}
              sx={{ width: { xs: "100%", sm: 220 } }}
            />
            {/* Beside the two fields, so as tall as they are (40px). */}
            <Button variant="contained" onClick={() => connect()} disabled={busy !== null || !url.trim() || !token.trim() || sandboxActive}>
              {busy === "connect" ? "Connecting…" : "Connect"}
            </Button>
          </Row>
        )}
        {/* Under the form it is about, inside its card (a row's description is a <p>, and an Alert is a <div>). */}
        {!configured && connectError && (
          <RowNote>
            <Alert severity="error" onClose={() => setConnectError(null)}>
              {connectError}
            </Alert>
          </RowNote>
        )}

        {configured && (
          <Row
            label="Connection"
            description={
              <>
                Changes are sent a few seconds after you make them and the cloud is checked every minute; click the dot
                or Sync now to do both right away. The same status sits at the bottom of the sidebar.
                {status?.state === "offline" && pending > 0 ? ` ${pendingText} waiting to be sent.` : ""}
              </>
            }
          >
            <ConnectionStatus variant="settings" />
            <Button
              variant="outlined"
              onClick={syncNowClick}
              disabled={busy !== null || status?.state === "paused" || status?.state === "blocked" || conflict}
              sx={rowButtonSx}
            >
              {busy === "sync" || status?.syncing ? "Syncing…" : "Sync now"}
            </Button>
          </Row>
        )}
      </RowGroup>

      {status?.writesBlocked && <Alert severity={status.state === "blocked" ? "error" : "warning"}>{status.writesBlocked}</Alert>}

      {/* The cloud changed while this PC had unpushed changes and the app could not combine the two by itself
          (it usually can): the user picks a side. The notice and its row stand together, above the rest. */}
      {configured && conflict && (
        <>
          <Alert severity="error" data-testid="sync-conflict">
            Your cloud database was changed from another device while this PC had {pending > 0 ? pendingText : "changes"}{" "}
            that had not reached it yet. The app could not combine the two by itself.
            {status?.conflict?.reason ? <> {status.conflict.reason}</> : null} Choose which side to keep; the other side
            is saved as a backup beside the database first. Until you choose, this PC keeps working on its own copy and
            nothing is sent to the cloud.
          </Alert>
          <RowGroup>
            <Row
              label="Settle the conflict"
              description="Use the cloud's copy: this PC takes the cloud's data (its own unsent changes go into a backup). This is the answer that keeps transactions added in the phone app. Keep this PC's changes: the cloud is replaced with this PC's data (the cloud's rows go into a backup) and every other device gets it on its next sync."
            >
              <Button variant="contained" onClick={() => setConfirmResolve("cloud")} disabled={busy !== null || sandboxActive} sx={rowButtonSx}>
                {busy === "resolve" ? "Settling…" : "Use the cloud's copy"}
              </Button>
              <Button variant="outlined" onClick={() => setConfirmResolve("local")} disabled={busy !== null || sandboxActive} sx={rowButtonSx}>
                Keep this PC&apos;s changes
              </Button>
            </Row>
          </RowGroup>
        </>
      )}

      {/* ── The data as a whole ── */}
      <RowGroup>
        <Row
          label="Export database"
          description="Save a copy of all your data as a plain SQLite file — to keep, to move to another PC, or to open in any SQLite tool. Works the same whether or not sync is on."
        >
          <Button variant="outlined" onClick={exportClick} disabled={busy !== null || sandboxActive} sx={rowButtonSx}>
            {busy === "export" ? "Exporting…" : "Export"}
          </Button>
        </Row>
        <Row
          label="Import database"
          description={
            configured
              ? "Replace your data with an exported file (or a .bak). It goes to the cloud database, so every synced device gets it. A backup of the current data is saved first."
              : "Replace your data with an exported file (or a .bak). A backup of the current data is saved first."
          }
        >
          <input
            ref={fileInput}
            type="file"
            accept=".db,.bak,.sqlite,.sqlite3,application/octet-stream"
            hidden
            data-testid="sync-import-file"
            onChange={(e) => {
              const file = e.target.files?.[0] ?? null;
              e.target.value = "";
              if (file) setPendingImport(file);
            }}
          />
          <Button
            variant="outlined"
            onClick={() => fileInput.current?.click()}
            disabled={busy !== null || sandboxActive || status?.state === "blocked"}
            sx={rowButtonSx}
          >
            {busy === "import" ? "Importing…" : "Import…"}
          </Button>
        </Row>
        {configured && (
          <Row
            label="This device"
            description={
              <>
                Forgetting this device stops syncing on this PC and removes the cloud token from it. Your data stays here
                as a local copy (a backup of the previous local file is saved first); the cloud database is untouched.
                {pending > 0 ? ` ${pendingText} on this PC never reached the cloud and would stay here only.` : ""}
              </>
            }
          >
            <Button variant="outlined" onClick={() => setConfirmForget(true)} disabled={busy !== null || sandboxActive} sx={rowDangerButtonSx}>
              Forget this device
            </Button>
          </Row>
        )}
      </RowGroup>

      {/* The app combined this PC's unsent changes with another device's by itself (main/sync.ts → replay).
          Said once, quietly, with where the safety copy is — nothing for the user to do, so it stands last. */}
      {configured && !conflict && status?.lastReplay && (
        <Alert severity="info" data-testid="sync-combined">
          At {new Date(status.lastReplay.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} your cloud
          database had been changed from another device while this PC had changes that had not reached it yet. The two
          were combined: {status.lastReplay.applied === 1 ? "1 change" : `${status.lastReplay.applied} changes`} from
          this PC {status.lastReplay.applied === 1 ? "was" : "were"} made again on top of the other device&apos;s.
          {status.lastReplay.skipped > 0 && (
            <>
              {" "}
              {status.lastReplay.skipped === 1 ? "1 change was" : `${status.lastReplay.skipped} changes were`} left out
              because the row had been deleted on the other device.
            </>
          )}
          {status.lastReplay.backupPath && (
            <>
              {" "}
              This PC&apos;s data from just before is kept at <code style={{ fontSize: "0.78rem" }}>{status.lastReplay.backupPath}</code>.
            </>
          )}
        </Alert>
      )}

      {/* The cloud database already holds data: which side wins? */}
      <Dialog open={!!remoteHasData} onClose={() => setRemoteHasData(null)} fullWidth maxWidth="sm">
        <DialogTitle>This cloud database already has data</DialogTitle>
        <DialogContent>
          <DialogContentText>
            It holds {remoteHasData?.dataRows ?? 0} rows — probably from another device. Which data should this PC
            use from now on? The other side is replaced; a backup of this PC&apos;s file stays on disk either way.
          </DialogContentText>
        </DialogContent>
        {/* Three long labels: they wrap as whole buttons in a narrow window. */}
        <DialogActions sx={{ flexWrap: "wrap", gap: 1 }}>
          <CancelButton onClick={() => setRemoteHasData(null)} />
          <Button variant="outlined" onClick={() => connect("local")}>
            Replace the cloud with this PC&apos;s data
          </Button>
          <Button variant="contained" onClick={() => connect("cloud")}>
            Use the cloud data on this PC
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmForget} onClose={() => setConfirmForget(false)} fullWidth maxWidth="xs">
        <DialogTitle>Forget this device?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Sync stops on this PC and the cloud token is removed from it. The data you see now stays here as a local
            copy; nothing in the cloud changes. You can connect again any time.
            {pending > 0
              ? ` ${pendingText} made here never reached the cloud; they stay on this PC only.`
              : ""}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <CancelButton onClick={() => setConfirmForget(false)} />
          <Button variant="contained" color="error" onClick={forget}>
            Forget this device
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!confirmResolve} onClose={() => setConfirmResolve(null)} fullWidth maxWidth="sm">
        <DialogTitle>
          {confirmResolve === "cloud" ? "Use the cloud's copy on this PC?" : "Replace the cloud with this PC's data?"}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirmResolve === "cloud"
              ? `This PC fetches your cloud database again and shows its data. The ${pending > 0 ? pendingText : "changes"} made here that never reached the cloud are not sent; they are saved as a backup beside the database first, so nothing is lost. Transactions you added in the phone app are in the cloud, so they are kept.`
              : "The cloud database's rows are replaced with this PC's data, and every other device takes it on its next sync. What the cloud holds now is saved as a backup beside the database first, so nothing is lost. Transactions added in the phone app since this PC last synced are part of what is replaced: they leave the cloud and remain only in that backup."}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <CancelButton onClick={() => setConfirmResolve(null)} />
          <Button variant="contained" color={confirmResolve === "cloud" ? "primary" : "warning"} onClick={resolve}>
            {confirmResolve === "cloud" ? "Use the cloud's copy" : "Keep this PC's changes"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!pendingImport} onClose={() => setPendingImport(null)} fullWidth maxWidth="xs">
        <DialogTitle>Import {pendingImport?.name}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Everything in the app is replaced by the file&apos;s data
            {configured ? ", in the cloud database too, so every synced device gets it" : ""}. A backup of the
            current data is saved beside the database first.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <CancelButton onClick={() => setPendingImport(null)} />
          <Button variant="contained" onClick={importFile}>
            Import
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
