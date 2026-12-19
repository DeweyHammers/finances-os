"use client";

/**
 * BankAccountDialog — "where do this bank account's transactions go?"
 * (a click on an account tile of the Bank page).
 *
 * Three answers, as the plan lists them: one of the user's accounts here, a
 * NEW account, or "don't import". This is where "checking and savings, no
 * credit card" is chosen.
 *
 * It only collects the choice. The page turns it into one batch of writes
 * (lib/bank-connections.ts → mappingOperations) — `Account.bankAccountId` is
 * unique in the database, so the order of those writes matters and lives in
 * one tested place, not here.
 */
import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from "@mui/material";
import { CancelButton } from "../shared/CancelButton";
import {
  bankAccountLabel,
  parseBankAccounts,
  type AppAccountRow,
  type BankAccountChoice,
  type BankAccountTile,
  type BankConnectionRow,
} from "../../lib/bank-connections";

interface BankAccountDialogProps {
  /** The tile that was clicked; null = closed. */
  tile: BankAccountTile | null;
  connection: BankConnectionRow | null;
  /** Every connection on the page: an app account fed by ANOTHER bank account says by which. */
  connections: readonly BankConnectionRow[];
  appAccounts: readonly AppAccountRow[];
  saving?: boolean;
  error?: string | null;
  onSave: (choice: BankAccountChoice) => void;
  onClose: () => void;
}

/** Radio values that are not an app account's id. */
const NEW = "__new__";
const SKIP = "__skip__";

export const BankAccountDialog = ({ tile, connection, connections, appAccounts, saving, error, onSave, onClose }: BankAccountDialogProps) => {
  const [value, setValue] = useState<string>("");
  const [newName, setNewName] = useState("");

  // Start from what the tile shows now, every time the dialog opens.
  useEffect(() => {
    if (!tile) return;
    setValue(tile.feeds ? tile.feeds.id : tile.state === "skipped" ? SKIP : "");
    setNewName(tile.account.name);
  }, [tile]);

  // Which bank account feeds each app account, for "fed by … now".
  const fedBy = new Map<string, string>();
  for (const c of connections) {
    for (const account of parseBankAccounts(c.accounts)) {
      const app = appAccounts.find((a) => a.bankAccountId === account.id);
      if (app) fedBy.set(app.id, bankAccountLabel(account));
    }
  }

  // Open accounts, plus the one this bank account feeds even if it was closed since.
  const choices = appAccounts.filter((a) => !a.closed || a.id === tile?.feeds?.id);

  const unchanged = !!tile && ((tile.feeds && value === tile.feeds.id) || (tile.state === "skipped" && value === SKIP));
  const canSave = !!value && !unchanged && (value !== NEW || !!newName.trim()) && !saving;

  const save = () => {
    if (!canSave) return;
    if (value === NEW) onSave({ kind: "new", name: newName });
    else if (value === SKIP) onSave({ kind: "skip" });
    else onSave({ kind: "account", accountId: value });
  };

  const optionSx = {
    alignItems: "flex-start",
    mx: 0,
    py: 0.25,
    "& .MuiRadio-root": { py: 0.5 },
    "& .MuiFormControlLabel-label": { pt: 0.5, minWidth: 0 },
  } as const;

  return (
    <Dialog
      open={!!tile}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      transitionDuration={{ enter: 225, exit: 0 }}
      slotProps={{ paper: { sx: { borderRadius: 3, bgcolor: "background.paper", backgroundImage: "none" } } }}
    >
      <DialogTitle sx={{ fontWeight: 900, pt: 3, px: 4, pb: 0.5, fontSize: "1.25rem" }}>
        {tile ? bankAccountLabel(tile.account) : ""}
      </DialogTitle>
      <DialogContent sx={{ px: 4, pb: 2 }}>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          {connection?.bankName}
          {tile?.account.subtype ? ` · ${tile.account.subtype}` : ""}. Where do its transactions go?
        </Typography>

        <RadioGroup value={value} onChange={(e) => setValue(e.target.value)} aria-label="Where its transactions go">
          {choices.map((account) => {
            // An app account can be fed by one bank account only. One that is
            // taken by ANOTHER bank account is shown, and says by which.
            const takenBy = account.id !== tile?.feeds?.id ? fedBy.get(account.id) : undefined;
            return (
              <FormControlLabel
                key={account.id}
                value={account.id}
                disabled={!!takenBy}
                control={<Radio size="small" />}
                sx={optionSx}
                label={
                  <Box>
                    <Typography sx={{ fontSize: "0.9rem", fontWeight: 700 }}>{account.name}</Typography>
                    {takenBy && (
                      <Typography variant="caption" sx={{ color: "text.disabled", display: "block" }}>
                        Fed by {takenBy} now
                      </Typography>
                    )}
                  </Box>
                }
              />
            );
          })}
          <FormControlLabel
            value={NEW}
            control={<Radio size="small" />}
            sx={optionSx}
            label={
              <Box>
                <Typography sx={{ fontSize: "0.9rem", fontWeight: 700 }}>A new account</Typography>
                <Typography variant="caption" sx={{ color: "text.disabled", display: "block" }}>
                  Added to Cash in the sidebar. It starts with no balance.
                </Typography>
              </Box>
            }
          />
          {value === NEW && (
            <TextField
              label="Account name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") save();
              }}
              size="small"
              fullWidth
              autoFocus
              sx={{ mt: 1, mb: 1 }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          )}
          <FormControlLabel
            value={SKIP}
            control={<Radio size="small" />}
            sx={optionSx}
            label={
              <Box>
                <Typography sx={{ fontSize: "0.9rem", fontWeight: 700 }}>Don&apos;t import</Typography>
                <Typography variant="caption" sx={{ color: "text.disabled", display: "block" }}>
                  Nothing from this bank account comes into the app.
                </Typography>
              </Box>
            }
          />
        </RadioGroup>

        <Typography variant="caption" sx={{ color: "text.disabled", display: "block", mt: 2, lineHeight: 1.5 }}>
          Transactions that are already in the app stay where they are. Only what the bank reports from now on follows
          this choice.
        </Typography>
        {error && (
          <Typography role="alert" variant="body2" sx={{ color: "error.light", mt: 1.5 }}>
            {error}
          </Typography>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 4, pt: 1, gap: 1 }}>
        <CancelButton onClick={onClose} />
        <Button variant="contained" disableElevation onClick={save} disabled={!canSave} sx={{ px: 4, py: 1, borderRadius: 2, fontWeight: 800 }}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
