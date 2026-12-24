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
 *
 * The look (graphite redesign, Dec 23 2026): the theme's dialog (title and
 * button bands), and each answer a row of the list — its radio, its name and
 * a grey line under it — with a hairline between two answers.
 */
import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  FormControlLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from "@mui/material";
import { CancelButton } from "../shared/CancelButton";
import { DialogHeader } from "../shared/DialogHeader";
import { FORM_DIALOG_WIDTH } from "../shared/form-dialog";
import { HAIRLINE_BORDER, UI, subLineSx } from "../../lib/ui";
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

  // One answer: the radio at the top left of its words, a hairline above
  // every answer but the first.
  const optionSx = {
    alignItems: "flex-start",
    mx: 0,
    py: 1.25,
    borderTop: HAIRLINE_BORDER,
    "&:first-of-type": { borderTop: 0 },
    "& .MuiRadio-root": { p: 0, mt: "1px", mr: 1.5 },
    "& .MuiFormControlLabel-label": { minWidth: 0 },
  } as const;
  const optionNameSx = { fontWeight: 500 } as const;
  const optionNoteSx = { ...subLineSx, color: UI.textSecondary } as const;

  return (
    <Dialog open={!!tile} onClose={onClose} fullWidth maxWidth="sm" slotProps={{ paper: { sx: { maxWidth: FORM_DIALOG_WIDTH } } }} transitionDuration={{ enter: 225, exit: 0 }}>
      <DialogHeader onClose={onClose}>{tile ? bankAccountLabel(tile.account) : ""}</DialogHeader>
      <DialogContent>
        <Typography sx={{ color: UI.textSecondary, mb: 1 }}>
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
                    <Typography sx={optionNameSx}>{account.name}</Typography>
                    {takenBy && (
                      <Typography sx={optionNoteSx}>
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
                <Typography sx={optionNameSx}>A new account</Typography>
                <Typography sx={optionNoteSx}>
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
              fullWidth
              autoFocus
              // Under "A new account", in line with its words; no hairline of its own.
              sx={{ mt: 0.5, mb: 1.5 }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          )}
          <FormControlLabel
            value={SKIP}
            control={<Radio size="small" />}
            sx={optionSx}
            label={
              <Box>
                <Typography sx={optionNameSx}>Don&apos;t import</Typography>
                <Typography sx={optionNoteSx}>
                  Nothing from this bank account comes into the app.
                </Typography>
              </Box>
            }
          />
        </RadioGroup>

        <Typography sx={{ ...subLineSx, color: UI.textMuted, mt: 1.5, lineHeight: 1.5 }}>
          Transactions that are already in the app stay where they are. Only what the bank reports from now on follows
          this choice.
        </Typography>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <CancelButton onClick={onClose} />
        <Button variant="contained" onClick={save} disabled={!canSave}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
