/**
 * SettingsScreen — all of the phone's settings (plans/phone-app.md →
 * "Screens" 5): the connection to the database, and the app's version.
 *
 * Not connected: two fields — the database URL and token, the same two values
 * the desktop app uses under Settings → Phone & sync — and Connect. Nothing
 * is saved unless the database answers and is a Finances OS database
 * (connection.ts → connect).
 *
 * Connected: which database, how the connection is, "Check now", and "Forget
 * this device" behind a confirm. Forget removes the two values from the phone;
 * it changes nothing in the database.
 *
 * The token is typed into a password field and never shown again.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from "@mui/material";
import { Capacitor } from "@capacitor/core";
import { ConnectError } from "../data/connection";
import { useConnection, useConnectionStatus } from "../data/ConnectionProvider";
import { describeStatus, explainStatus } from "../data/status-words";
import { useBackHandler } from "../use-android-back";

/** Below 1.0 the app is an alpha, and says so — the desktop's rule. */
const isAlpha = (version: string) => /^0\./.test(version);

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.08em", color: "text.secondary", mb: 0.75 }}>
      {children}
    </Typography>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ bgcolor: "background.paper", borderRadius: 2, px: 2, "& > * + *": { borderTop: "1px solid rgba(148, 163, 184, 0.14)" } }}>
      {children}
    </Box>
  );
}

function Fact({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 2, minHeight: 48, py: 0.75 }}>
      <Typography sx={{ color: "text.secondary", fontSize: "0.9rem", whiteSpace: "nowrap" }}>
        {label}
      </Typography>
      <Typography sx={{ fontSize: "0.9rem", fontWeight: 600, textAlign: "right", wordBreak: "break-word", color: valueColor }}>
        {value}
      </Typography>
    </Box>
  );
}

// ── Not connected: the form ─────────────────────────────────────────────────

function ConnectForm() {
  const connection = useConnection();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await connection.connect(url, token);
      // Connected: this form unmounts, the token leaves the page's memory.
    } catch (e) {
      setError(e instanceof ConnectError ? e.message : "Something went wrong while connecting. Try again.");
      setBusy(false);
    }
  }

  return (
    <Box component="form" onSubmit={submit} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <Typography sx={{ color: "text.secondary", fontSize: "0.92rem" }}>
        Paste the same two values the desktop app uses under Settings → Phone & sync. They are kept on this phone only.
      </Typography>
      <TextField
        label="Database URL"
        placeholder="libsql://your-db-name.turso.io"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        disabled={busy}
        fullWidth
        slotProps={{ htmlInput: { inputMode: "url", autoCapitalize: "none", autoCorrect: "off", spellCheck: false, autoComplete: "off" } }}
      />
      <TextField
        label="Token"
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        disabled={busy}
        fullWidth
        slotProps={{ htmlInput: { autoCapitalize: "none", autoCorrect: "off", spellCheck: false, autoComplete: "off" } }}
      />
      {error && (
        <Alert severity="error" variant="outlined">
          {error}
        </Alert>
      )}
      <Button type="submit" variant="contained" disabled={busy || !url.trim() || !token.trim()} sx={{ minHeight: 48 }}>
        {busy ? "Connecting…" : "Connect"}
      </Button>
    </Box>
  );
}

// ── Connected: the facts, Check now, Forget ─────────────────────────────────

function ConnectionCard() {
  const connection = useConnection();
  const status = useConnectionStatus();
  const [confirmForget, setConfirmForget] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  // Android's back button closes the confirm before it leaves Settings.
  useBackHandler(confirmForget, () => !forgetting && setConfirmForget(false));
  const { color, label } = describeStatus(status, Date.now());

  async function forget() {
    setForgetting(true);
    try {
      await connection.forget();
    } finally {
      setForgetting(false);
      setConfirmForget(false);
    }
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Card>
        <Fact label="Database" value={status.host ?? ""} />
        <Fact label="Status" value={label} valueColor={color} />
      </Card>
      <Typography sx={{ color: "text.secondary", fontSize: "0.85rem" }}>
        {explainStatus(status)}
      </Typography>
      <Button variant="outlined" onClick={() => void connection.check()} disabled={status.checking} sx={{ minHeight: 48 }}>
        {status.checking ? "Checking…" : "Check now"}
      </Button>
      <Button variant="outlined" color="error" onClick={() => setConfirmForget(true)} sx={{ minHeight: 48 }}>
        Forget this device
      </Button>

      <Dialog open={confirmForget} onClose={() => !forgetting && setConfirmForget(false)} fullWidth maxWidth="xs">
        <DialogTitle>Forget this device?</DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: "0.95rem" }}>
            The database URL and token are removed from this phone. Nothing in your database changes, and the desktop app is not affected. To
            use the phone app again you paste the two values again.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmForget(false)} disabled={forgetting} sx={{ minHeight: 44 }}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={() => void forget()} disabled={forgetting} sx={{ minHeight: 44 }}>
            {forgetting ? "Forgetting…" : "Forget"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

// ── The screen ──────────────────────────────────────────────────────────────

export function SettingsScreen() {
  const status = useConnectionStatus();
  const native = Capacitor.isNativePlatform();
  // The form shows while nothing is saved — which includes the Connect
  // button's own "connecting": the form must stay mounted to report a failure.
  const showForm = !status.configured;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <Box>
        <SectionTitle>CONNECTION</SectionTitle>
        {showForm ? <ConnectForm /> : <ConnectionCard />}
      </Box>

      <Box>
        <SectionTitle>ABOUT</SectionTitle>
        <Card>
          <Fact label="Version" value={`${isAlpha(__APP_VERSION__) ? "Alpha · " : ""}${__APP_VERSION__}`} />
          <Fact label="Running as" value={native ? "Installed app" : "Browser check"} />
        </Card>
      </Box>
    </Box>
  );
}
