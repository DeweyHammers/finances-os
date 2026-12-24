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
 *
 * While a database is saved, the Notifications part sits under the
 * connection (screens/NotificationsSection.tsx): the switch that lets the
 * cloud job of the bank import notify this phone, what it should tell, and
 * the bank connections as read-only lines.
 */
import { useState, type FormEvent } from "react";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from "@mui/material";
import { Capacitor } from "@capacitor/core";
import { UI } from "../../../renderer/lib/ui";
import { Card, Fact, SectionTitle } from "../components/SettingsParts";
import { turnOff } from "../data/bank-notifications";
import { ConnectError } from "../data/connection";
import { useConnection, useConnectionStatus } from "../data/ConnectionProvider";
import { pushStorage } from "../data/settings-storage";
import { describeStatus, explainStatus } from "../data/status-words";
import { useDeviceRows } from "../data/use-push-device";
import { bigButtonSx } from "../ui";
import { useBackHandler } from "../use-android-back";
import { NotificationsSection } from "./NotificationsSection";

/** Below 1.0 the app is an alpha, and says so — the desktop's rule. */
const isAlpha = (version: string) => /^0\./.test(version);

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
    // 18px between the fields, as in the transaction form: each carries its label in its top edge.
    <Box component="form" onSubmit={submit} sx={{ display: "flex", flexDirection: "column", gap: 2.25 }}>
      <Typography sx={{ color: UI.textSecondary, fontSize: "0.875rem", lineHeight: 1.5, px: 0.5 }}>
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
        <Alert severity="error">{error}</Alert>
      )}
      <Button type="submit" variant="contained" disabled={busy || !url.trim() || !token.trim()} sx={bigButtonSx}>
        {busy ? "Connecting…" : "Connect"}
      </Button>
    </Box>
  );
}

// ── Connected: the facts, Check now, Forget ─────────────────────────────────

function ConnectionCard() {
  const connection = useConnection();
  const status = useConnectionStatus();
  const deviceRows = useDeviceRows();
  const [confirmForget, setConfirmForget] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  // Android's back button closes the confirm before it leaves Settings.
  useBackHandler(confirmForget, () => !forgetting && setConfirmForget(false));
  const { color, label } = describeStatus(status, Date.now());

  async function forget() {
    setForgetting(true);
    try {
      // A phone that forgets its database should not go on being notified
      // about it: take its row out first. If the database cannot be reached
      // the row stays (the cloud job drops it once the push service says the
      // address is gone); this phone forgets that it was on either way.
      await turnOff({ storage: pushStorage, rows: deviceRows }).catch(() => pushStorage.clear().catch(() => undefined));
      await connection.forget();
    } finally {
      setForgetting(false);
      setConfirmForget(false);
    }
  }

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Card>
        {/* A host name is long: it gets the card's whole width, under its label. */}
        <Fact label="Database" value={status.host ?? ""} stacked />
        <Fact label="Status" value={label} valueColor={color} />
      </Card>
      <Typography sx={{ color: UI.textSecondary, fontSize: "0.8125rem", lineHeight: 1.45, px: 0.5 }}>{explainStatus(status)}</Typography>
      <Button variant="outlined" onClick={() => void connection.check()} disabled={status.checking} sx={{ minHeight: 48 }}>
        {status.checking ? "Checking…" : "Check now"}
      </Button>
      <Button variant="outlined" color="error" onClick={() => setConfirmForget(true)} sx={{ minHeight: 48 }}>
        Forget this device
      </Button>

      <Dialog open={confirmForget} onClose={() => !forgetting && setConfirmForget(false)} fullWidth maxWidth="xs">
        <DialogTitle>Forget this device?</DialogTitle>
        <DialogContent>
          <Typography sx={{ color: UI.textSecondary, fontSize: "0.9375rem" }}>
            The database URL and token are removed from this phone, and its notifications are switched off. Nothing else in your database
            changes, and the desktop app is not affected. To use the phone app again you paste the two values again.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmForget(false)} disabled={forgetting}>
            Cancel
          </Button>
          <Button color="error" variant="contained" onClick={() => void forget()} disabled={forgetting}>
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
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3, pt: 1 }}>
      <Box>
        <SectionTitle>Connection</SectionTitle>
        {showForm ? <ConnectForm /> : <ConnectionCard />}
      </Box>

      {/* Only with a database saved: the switch writes into it, and the banks are read from it. */}
      {status.configured && <NotificationsSection />}

      <Box>
        <SectionTitle>About</SectionTitle>
        <Card>
          <Fact label="Version" value={`${isAlpha(__APP_VERSION__) ? "Alpha · " : ""}${__APP_VERSION__}`} />
          <Fact label="Running as" value={native ? "Installed app" : "Browser check"} />
        </Card>
      </Box>
    </Box>
  );
}
