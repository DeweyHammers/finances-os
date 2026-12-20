"use client";

/**
 * BankConnectionCard — one connected bank on the Bank page, in the Income
 * page's look (user request, Dec 14 2026): where an income has its name, the
 * PRIMARY chip, a line of facts and its paycheck tiles, a bank has
 *
 *   its name · a state chip (WORKING / LOG IN AGAIN / NOT CHECKED)
 *   "Last checked 2:10 pm · last new transaction 1:52 pm"        [Remove]
 *   ───────────────────────────────────────────────────────────────────
 *   ACCOUNTS   its bank accounts as tiles: name, last four digits and the
 *              app account each one feeds (or "Not imported"). A click on a
 *              tile opens the dialog that changes that. A tile that feeds an
 *              account also carries the balance check: "Balance matches your
 *              bank", or by how much the two differ (lib/bank-balance.ts).
 *
 * NOT CHECKED (0.25.0) is the notice for an import that has stopped: nothing
 * was checked for a day. The card works it out from the row's own time, so it
 * shows even when the cloud job is not running and can say nothing itself.
 *
 * Presentation only: everything it shows comes from lib/bank-connections.ts,
 * and every action is a callback of the page.
 */
import { Box, Button, ButtonBase, Chip, Typography } from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import LockResetIcon from "@mui/icons-material/LockReset";
import ScheduleIcon from "@mui/icons-material/Schedule";
import { balanceCheckLabel, checkBalance, type BalanceRow } from "../../lib/bank-balance";
import {
  CONNECTION_STATE_LABEL,
  bankAccountTiles,
  connectionLine,
  connectionState,
  connectionTroubleNote,
  type AppAccountRow,
  type BankAccountTile,
  type BankConnectionRow,
} from "../../lib/bank-connections";

const AMBER = "#fbbf24";
const GREEN = "#3DBC83";

interface BankConnectionCardProps {
  connection: BankConnectionRow;
  appAccounts: readonly AppAccountRow[];
  /**
   * Every account's transactions, for the balance check on the tiles. Left
   * out (the page is still loading them), no tile says anything about its
   * balance — never "differs" from rows that are not there yet.
   */
  transactions?: readonly (BalanceRow & { accountId?: string | null })[];
  /** Add / Remove / Log in again are switched off (a sandbox is open, or one of them is running). */
  actionsDisabled?: boolean;
  onPickAccount: (tile: BankAccountTile) => void;
  onLogInAgain: () => void;
  onRemove: () => void;
}

export const BankConnectionCard = ({ connection, appAccounts, transactions, actionsDisabled, onPickAccount, onLogInAgain, onRemove }: BankConnectionCardProps) => {
  const state = connectionState(connection);
  const needsLogin = state === "login";
  // Both kinds of trouble get the card's warning look; only a login has a button.
  const troubled = state !== "working";
  const troubleNote = connectionTroubleNote(state, "desktop");
  const tiles = bankAccountTiles(connection, appAccounts);
  return (
    <Box
      data-testid="bank-card"
      sx={{
        p: 2,
        borderRadius: 2,
        // A bank that needs a new login stands out the way the primary income
        // does, in the warning colour.
        border: troubled ? "1px solid rgba(251,191,36,0.4)" : "1px solid rgba(255,255,255,0.08)",
        bgcolor: troubled ? "rgba(251,191,36,0.05)" : "rgba(255,255,255,0.02)",
      }}
    >
      {/* Top row: name, chip and the line on the left; the actions on the right.
          Wraps on a phone, each button staying whole. */}
      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 2 }}>
        <Box sx={{ flex: "1 1 260px", minWidth: 0 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.5, flexWrap: "wrap" }}>
            <Typography sx={{ fontWeight: 700, fontSize: "0.95rem" }}>{connection.bankName}</Typography>
            <Chip
              label={CONNECTION_STATE_LABEL[state]}
              size="small"
              icon={
                needsLogin ? (
                  <LockResetIcon sx={{ fontSize: "0.8rem !important" }} />
                ) : troubled ? (
                  <ScheduleIcon sx={{ fontSize: "0.8rem !important" }} />
                ) : (
                  <CheckCircleIcon sx={{ fontSize: "0.75rem !important" }} />
                )
              }
              sx={{
                height: 20,
                fontSize: "0.65rem",
                fontWeight: 900,
                letterSpacing: 0.5,
                bgcolor: troubled ? "rgba(251,191,36,0.15)" : "rgba(61,188,131,0.13)",
                color: troubled ? AMBER : GREEN,
                border: `1px solid ${troubled ? "rgba(251,191,36,0.35)" : "rgba(61,188,131,0.3)"}`,
                "& .MuiChip-icon": { color: troubled ? AMBER : GREEN },
              }}
            />
          </Box>
          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
            {connectionLine(connection)}
          </Typography>
          {troubleNote && (
            <Typography variant="caption" sx={{ color: AMBER, display: "block", mt: 0.25 }}>
              {troubleNote}
            </Typography>
          )}
          {!needsLogin && (
            // A check that failed for another reason: the connector's code only
            // (never its message), so the user has something to look up.
            connection.lastError && (
              <Typography variant="caption" sx={{ color: AMBER, display: "block", mt: 0.25 }}>
                The last check did not work ({connection.lastError}). It is tried again by itself.
              </Typography>
            )
          )}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexShrink: 0, flexWrap: "wrap" }}>
          {needsLogin && (
            <Button
              size="small"
              variant="contained"
              disableElevation
              color="warning"
              startIcon={<LockResetIcon />}
              onClick={onLogInAgain}
              disabled={actionsDisabled}
              sx={{ fontWeight: 800, borderRadius: 2, whiteSpace: "nowrap" }}
            >
              Log in again
            </Button>
          )}
          <Button
            size="small"
            onClick={onRemove}
            disabled={actionsDisabled}
            aria-label={`Remove ${connection.bankName}`}
            sx={{ fontWeight: 700, textTransform: "none", color: "error.light", whiteSpace: "nowrap", "&:hover": { bgcolor: "rgba(244, 63, 94, 0.08)" } }}
          >
            Remove
          </Button>
        </Box>
      </Box>

      {/* ── The bank's accounts, where an income has its paychecks ── */}
      <Box sx={{ mt: 1.5, pt: 1.5, borderTop: "1px solid rgba(255,255,255,0.06)" }}>
        <Box sx={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 1.5, mb: 1 }}>
          <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", letterSpacing: 1, fontSize: "0.65rem", whiteSpace: "nowrap" }}>
            ACCOUNTS
          </Typography>
          <Typography variant="caption" sx={{ color: "text.disabled", fontSize: "0.7rem" }}>
            Each bank account feeds one of your accounts here. Click one to change where it goes.
          </Typography>
        </Box>
        {tiles.length === 0 ? (
          <Typography variant="caption" sx={{ color: "text.disabled" }}>
            The bank has not listed its accounts yet.
          </Typography>
        ) : (
          // As many 190px+ tiles per row as fit; minmax(0, 1fr) keeps a long
          // name from widening its column (CLAUDE.md → "Responsive layout").
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(190px, 100%), 1fr))", gap: 1 }}>
            {tiles.map((tile) => {
              const undecided = tile.state === "undecided";
              // The balance check, for a tile that feeds an account: the bank's
              // number (noted by the last import) against that account's rows.
              const check = tile.feeds && transactions ? checkBalance(tile.account, transactions.filter((t) => t.accountId === tile.feeds!.id)) : null;
              const balanceLabel = check ? balanceCheckLabel(check) : null;
              const differs = check?.state === "differs";
              const accent = undecided || differs ? AMBER : null;
              return (
                <ButtonBase
                  key={tile.account.id}
                  onClick={() => onPickAccount(tile)}
                  aria-label={`Change where ${tile.account.name} goes`}
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    textAlign: "left",
                    minWidth: 0,
                    px: 1.25,
                    py: 1,
                    borderRadius: 2,
                    border: `1px solid ${accent ? `${accent}66` : "rgba(255,255,255,0.08)"}`,
                    bgcolor: undecided ? "rgba(251,191,36,0.06)" : "rgba(15, 23, 42, 0.45)",
                    transition: "border-color 120ms, background-color 120ms",
                    "&:hover": { borderColor: accent ?? "rgba(129,140,248,0.5)", bgcolor: "rgba(129,140,248,0.08)" },
                  }}
                >
                  {/* What kind of account, and its last four digits. */}
                  <Typography sx={{ fontSize: "0.6rem", fontWeight: 800, letterSpacing: 0.8, color: "text.disabled", textTransform: "uppercase", whiteSpace: "nowrap" }}>
                    {tile.account.subtype || "Account"}
                    {tile.account.mask && ` · ••${tile.account.mask}`}
                  </Typography>
                  <Typography sx={{ fontSize: "0.8rem", fontWeight: 700, mt: 0.25, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {tile.account.name}
                  </Typography>
                  <Typography
                    sx={{
                      fontSize: "0.75rem",
                      fontWeight: tile.state === "skipped" ? 500 : 700,
                      maxWidth: "100%",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      color: tile.state === "feeds" ? "success.light" : undecided ? AMBER : "text.disabled",
                    }}
                  >
                    {tile.label}
                  </Typography>
                  {balanceLabel && (
                    // May run to two lines on a narrow tile: the amount must stay readable.
                    <Typography data-testid="tile-balance" sx={{ fontSize: "0.68rem", fontWeight: differs ? 700 : 500, mt: 0.25, color: differs ? AMBER : "text.disabled" }}>
                      {differs ? "⚠ " : "✓ "}
                      {balanceLabel}
                    </Typography>
                  )}
                </ButtonBase>
              );
            })}
          </Box>
        )}
      </Box>
    </Box>
  );
};
