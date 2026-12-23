/**
 * NotificationsSection — the Notifications part of the phone's Settings
 * (plans/bank-import.md → decided points 16 and 18).
 *
 *   1. ONE SWITCH, "Notify me about new bank transactions". On = Android's
 *      permission, this install's push address, and a row in the database
 *      that tells the cloud job where to send (data/bank-notifications.ts).
 *      Off = that row is removed.
 *   2. WHILE ON, a switch per kind of alert and the limit of the balance
 *      alert. They are stored in that same row, so the job reads them; this
 *      phone's choices are its own, another phone has its own row.
 *   3. THE BANKS, read only: each connection's name, when it was last
 *      checked, and whether it wants a new login. Nothing to tap — adding,
 *      removing and logging in again happen in the desktop app (point 15).
 *
 * With no bank connected the switch is off and cannot be switched on: there
 * would be nothing to hear about. (One that is already on can always be
 * switched off.)
 *
 * The switch is honest about where it cannot work: the browser check, and a
 * build made without a push project (data/push-plugin.ts).
 */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Alert, Box, InputAdornment, Switch, TextField, Typography } from "@mui/material";
import { CONNECTION_STATE_LABEL, connectionLineParts, connectionState, connectionTroubleNote, type BankConnectionRow } from "../../../renderer/lib/bank-connections";
import { PUSH_SWITCHES, limitDollarsText, parseLimitDollars, parsePushSettings, pushSettingsJson, type PushSettings } from "../../../renderer/lib/bank-notify";
import { Card, SectionTitle } from "../components/SettingsParts";
import { TURN_ON_WORDS, deviceName, turnOff, turnOn, type PushDeviceRow, type PushStorage } from "../data/bank-notifications";
import { useConnectionStatus } from "../data/ConnectionProvider";
import { UNAVAILABLE_WORDS, pushAvailability, type PushAvailability } from "../data/push-plugin";
import { useList, useWriter } from "../data/queries";
import { pushStorage } from "../data/settings-storage";
import { useDeviceRows } from "../data/use-push-device";

const AMBER = "#fbbf24";
const GREEN = "#3DBC83";

/** A row with words on the left and a switch on the right; the whole row is the switch's label. */
function SwitchRow({ label, hint, checked, disabled, onChange }: { label: string; hint?: ReactNode; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <Box component="label" sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, minHeight: 56, py: 1, cursor: disabled ? "default" : "pointer" }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: "0.95rem", fontWeight: 600, opacity: disabled ? 0.6 : 1 }}>{label}</Typography>
        {hint && <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>{hint}</Typography>}
      </Box>
      <Switch checked={checked} disabled={disabled} onChange={(_, on) => onChange(on)} slotProps={{ input: { role: "switch", "aria-label": label } }} />
    </Box>
  );
}

/** The balance alert's limit: typed as dollars, saved when the field is left (or Enter). */
function LimitRow({ cents, disabled, onSave }: { cents: number; disabled: boolean; onSave: (cents: number) => void }) {
  const [text, setText] = useState(limitDollarsText(cents));
  // Another device (or the saved value) changed it: show that.
  useEffect(() => setText(limitDollarsText(cents)), [cents]);
  const parsed = parseLimitDollars(text);
  const commit = () => {
    if (parsed === null) return setText(limitDollarsText(cents));
    if (parsed !== cents) onSave(parsed);
  };
  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, minHeight: 56, py: 1 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: "0.95rem", fontWeight: 600, opacity: disabled ? 0.6 : 1 }}>Low balance limit</Typography>
        <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>Tell me when checking is at or under this.</Typography>
      </Box>
      <TextField
        size="small"
        value={text}
        disabled={disabled}
        error={parsed === null}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        slotProps={{
          htmlInput: { inputMode: "decimal", "aria-label": "Low balance limit", style: { textAlign: "right" } },
          input: { startAdornment: <InputAdornment position="start">$</InputAdornment> },
        }}
        sx={{ width: 120, flexShrink: 0 }}
      />
    </Box>
  );
}

/** One bank connection, read only. */
function BankLine({ bank, now }: { bank: BankConnectionRow; now: Date }) {
  // The desktop card's own states and words (bank-connections.ts): a bank that
  // wants a new login, and one where nothing was checked for a day — which the
  // phone works out from the row's time, so it shows even when the cloud job
  // has stopped and can send no notification about itself.
  const state = connectionState(bank, now);
  const trouble = connectionTroubleNote(state, "phone");
  const stateColor = trouble ? AMBER : GREEN;
  return (
    <Box sx={{ py: 1.25 }}>
      {/* The name with its "Last checked …" line on the left, the state as a
          chip at the right, centred on the two lines together. The state used
          to be bare small caps on the name's own line with the second line
          running under both, which looked like a label that had slipped (user
          report, Dec 23 2026). */}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: "0.95rem", fontWeight: 600, overflowWrap: "anywhere" }}>{bank.bankName || "Your bank"}</Typography>
          {/* A stale bank keeps its "Last checked …" line: when it stopped is the useful part. */}
          {/* Its two halves one under the other: joined they are longer than the room beside the chip, and broke in the middle of a time. */}
          {state !== "login" &&
            connectionLineParts(bank, now).map((part) => (
              <Typography key={part} sx={{ fontSize: "0.8rem", color: "text.secondary" }}>
                {part.charAt(0).toUpperCase() + part.slice(1)}
              </Typography>
            ))}
        </Box>
        <Typography
          component="span"
          data-testid="bank-state"
          sx={{
            flexShrink: 0,
            px: 1,
            py: 0.35,
            borderRadius: 1,
            fontSize: "0.68rem",
            fontWeight: 800,
            letterSpacing: "0.06em",
            lineHeight: 1.4,
            whiteSpace: "nowrap",
            color: stateColor,
            bgcolor: `${stateColor}1f`,
            border: `1px solid ${stateColor}47`,
          }}
        >
          {CONNECTION_STATE_LABEL[state]}
        </Typography>
      </Box>
      {/* What is wrong, in a sentence, across the whole card. */}
      {trouble && <Typography sx={{ fontSize: "0.8rem", color: AMBER, mt: 0.5 }}>{trouble}</Typography>}
    </Box>
  );
}

export interface NotificationsSectionProps {
  /** Tests pass their own; the app asks the build and the device. */
  availability?: PushAvailability;
  storage?: PushStorage;
}

export function NotificationsSection({ availability = pushAvailability(), storage = pushStorage }: NotificationsSectionProps) {
  const { state } = useConnectionStatus();
  const connected = state === "connected";
  const rows = useDeviceRows();
  const writer = useWriter();
  const devices = useList<PushDeviceRow & Record<string, unknown>>("PushDevice");
  const banks = useList<BankConnectionRow & Record<string, unknown>>("BankSync", { _sort: "createdAt", _order: "asc" });

  // "On" is what this phone remembers: the address it handed over (undefined = still reading).
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    storage.load().then(
      (value) => alive && setAddress(value),
      () => alive && setAddress(null),
    );
    return () => {
      alive = false;
    };
  }, [storage]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const on = !!address;
  const own = on ? (devices.data ?? []).find((row) => row.address === address) : undefined;
  const settings = parsePushSettings(own?.settings);
  const activeBanks = (banks.data ?? []).filter((bank) => !bank.removedAt);
  const noBank = banks.data !== undefined && activeBanks.length === 0;
  const unavailable = availability.kind === "unavailable" ? UNAVAILABLE_WORDS[availability.reason] : null;

  async function toggle(next: boolean) {
    if (busy || availability.kind !== "ready") return;
    setBusy(true);
    setError(null);
    try {
      if (next) {
        const outcome = await turnOn({ push: availability.plugin, storage, rows, name: deviceName(navigator.userAgent) });
        if (outcome === "on") setAddress(await storage.load());
        else setError(TURN_ON_WORDS[outcome]);
      } else {
        await turnOff({ storage, rows });
        setAddress(null);
      }
    } catch {
      setError("That could not be saved to your database. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function change(patch: Partial<PushSettings>) {
    if (!own || busy) return;
    setBusy(true);
    setError(null);
    try {
      await writer.update("PushDevice", own.id, { settings: pushSettingsJson({ ...settings, ...patch }) });
    } catch {
      setError("That could not be saved to your database. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  // Off with no bank: nothing to hear about. On can always be switched off.
  const mainDisabled = busy || !connected || address === undefined || (!on && (!!unavailable || noBank));
  const now = new Date();

  return (
    // The two parts sit as far apart as every other part of Settings (the
    // screen's own gap); what belongs to the switch stays close under its card.
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
        <Box>
          <SectionTitle>NOTIFICATIONS</SectionTitle>
          <Card>
            <SwitchRow
              label="Notify me about new bank transactions"
              hint={busy && !on ? "Switching on…" : on ? "Sent by your cloud job, as soon as your bank shows them." : undefined}
              checked={on}
              disabled={mainDisabled}
              onChange={(next) => void toggle(next)}
            />
            {on &&
              own &&
              PUSH_SWITCHES.map((item) => (
                <Fragment key={item.key}>
                  <SwitchRow label={item.label} hint={item.hint} checked={settings[item.key]} disabled={busy || !connected} onChange={(next) => void change({ [item.key]: next })} />
                  {/* The limit belongs to the balance alert: it sits right under that switch, not at the end of the list. */}
                  {item.key === "balance" && settings.balance && <LimitRow cents={settings.lowBalanceCents} disabled={busy || !connected} onSave={(cents) => void change({ lowBalanceCents: cents })} />}
                </Fragment>
              ))}
          </Card>
        </Box>

        {unavailable && !on && <Typography sx={{ color: "text.secondary", fontSize: "0.85rem" }}>{unavailable}</Typography>}
        {on && !own && devices.data !== undefined && connected && (
          <Typography sx={{ color: "text.secondary", fontSize: "0.85rem" }}>
            This phone is not in your database right now. It is put back the next time the app starts; or switch notifications off and on again.
          </Typography>
        )}
        {error && (
          <Alert severity="error" variant="outlined" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
      </Box>

      <Box>
        <SectionTitle>YOUR BANKS</SectionTitle>
        {activeBanks.length > 0 ? (
          <Card>
            {activeBanks.map((bank) => (
              <BankLine key={bank.id} bank={bank} now={now} />
            ))}
          </Card>
        ) : (
          <Typography sx={{ color: "text.secondary", fontSize: "0.9rem" }}>
            {banks.data !== undefined
              ? "Connect your bank in the desktop app (Bank page). The phone only shows it."
              : connected
                ? "Looking…"
                : "Your banks show here once your database answers."}
          </Typography>
        )}
      </Box>
    </Box>
  );
}
