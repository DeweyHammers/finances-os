"use client";

/**
 * BankConnectionCard — one connected bank on the Bank page: a card with
 *
 *   its name · its state as a pill (Working / Log in again / Not checked)
 *   "Last checked 2:10 pm · last new transaction 1:52 pm"   [Log in again] [Remove]
 *
 *   its bank accounts as tiles inside the card: the account's name with its
 *   kind and last four digits, the app account it feeds (or "Not imported"),
 *   and for one that feeds an account the balance check: "Balance matches
 *   your bank", or by how much the two differ (lib/bank-balance.ts). A click
 *   on a tile opens the dialog that changes where the account goes.
 *
 * The look (graphite redesign, Dec 23 2026): a flat card on the card ground
 * with the tiles on the darker inset ground. Mint says "fine" (the Working
 * pill, a balance that matches), amber says "needs you" (a login, nothing
 * checked for a day, an account without an answer, a balance that differs);
 * everything else is grey. "Log in again" is offered only while the bank
 * wants a login, as before, and both buttons are quiet ones.
 *
 * Not checked (0.25.0) is the notice for an import that has stopped: nothing
 * was checked for a day. The card works it out from the row's own time, so it
 * shows even when the cloud job is not running and can say nothing itself.
 *
 * Presentation only: everything it shows comes from lib/bank-connections.ts,
 * and every action is a callback of the page.
 */
import { Box, Button, ButtonBase, Typography } from "@mui/material";
import ArrowForwardIcon from "@mui/icons-material/ArrowForwardOutlined";
import CheckIcon from "@mui/icons-material/CheckOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmberOutlined";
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
import { UI, cardSx, insetSx, pillSx, subLineSx } from "../../lib/ui";

/**
 * The state's word in sentence case ("Working"). The shared label is written
 * in capitals (the phone's chip still shows it that way); the redesign has no
 * all-caps labels, so the card lowers everything after the first letter.
 */
const connectionStateWord = (label: string) => label.charAt(0) + label.slice(1).toLowerCase();

/** One line of a tile that must never wrap: a long name is cut with an ellipsis. */
const oneLineSx = { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;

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
  // Both kinds of trouble get the amber pill and sentence; only a login has a button.
  const troubled = state !== "working";
  const troubleNote = connectionTroubleNote(state, "desktop");
  const tiles = bankAccountTiles(connection, appAccounts);
  return (
    <Box
      data-testid="bank-card"
      sx={{
        ...cardSx,
        // A bank that needs the user is told apart by its edge alone; the
        // ground stays the card's, like every other card on the page.
        ...(troubled ? { borderColor: UI.warningBorder } : {}),
      }}
    >
      {/* Top row: name, pill and the line on the left; the actions on the right.
          Wraps on a phone, each button staying whole. */}
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 2, px: 3, py: 2.75 }}>
        <Box sx={{ flex: "1 1 260px", minWidth: 0 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, flexWrap: "wrap" }}>
            <Typography component="h2" sx={{ m: 0, fontWeight: 600, fontSize: "1.125rem", lineHeight: 1.3 }}>
              {connection.bankName}
            </Typography>
            <Box component="span" data-testid="bank-state" sx={pillSx(troubled ? "warning" : "accent")}>
              {connectionStateWord(CONNECTION_STATE_LABEL[state])}
            </Box>
          </Box>
          <Typography sx={{ color: UI.textSecondary, mt: 0.5 }}>{connectionLine(connection)}</Typography>
          {troubleNote && <Typography sx={{ ...subLineSx, color: UI.warning, mt: 0.5 }}>{troubleNote}</Typography>}
          {!needsLogin && (
            // A check that failed for another reason: the connector's code only
            // (never its message), so the user has something to look up.
            connection.lastError && (
              <Typography sx={{ ...subLineSx, color: UI.warning, mt: 0.5 }}>
                The last check did not work ({connection.lastError}). It is tried again by itself.
              </Typography>
            )
          )}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, flexShrink: 0, flexWrap: "wrap" }}>
          {needsLogin && (
            <Button variant="outlined" onClick={onLogInAgain} disabled={actionsDisabled}>
              Log in again
            </Button>
          )}
          <Button
            variant="outlined"
            onClick={onRemove}
            disabled={actionsDisabled}
            aria-label={`Remove ${connection.bankName}`}
            // Quiet like its neighbour; only its word is rose.
            sx={{ color: UI.negative, "&:hover": { borderColor: UI.negativeBorder, bgcolor: UI.negativeSoft } }}
          >
            Remove
          </Button>
        </Box>
      </Box>

      {/* ── The bank's accounts ── */}
      <Box sx={{ px: 3, pb: 3 }}>
        {tiles.length === 0 ? (
          <Typography sx={{ color: UI.textMuted }}>The bank has not listed its accounts yet.</Typography>
        ) : (
          // Two tiles share the card's width, three or more wrap at 280px
          // each (`auto-fit`, so two are never left a third of the row wide);
          // minmax(0, 1fr) keeps a long name from widening its column
          // (CLAUDE.md → "Responsive layout").
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))", gap: 1.5 }}>
            {tiles.map((tile) => {
              const undecided = tile.state === "undecided";
              // The balance check, for a tile that feeds an account: the bank's
              // number (noted by the last import) against that account's rows.
              const check = tile.feeds && transactions ? checkBalance(tile.account, transactions.filter((t) => t.accountId === tile.feeds!.id)) : null;
              const balanceLabel = check ? balanceCheckLabel(check) : null;
              const differs = check?.state === "differs";
              return (
                <ButtonBase
                  key={tile.account.id}
                  onClick={() => onPickAccount(tile)}
                  aria-label={`Change where ${tile.account.name} goes`}
                  sx={{
                    ...insetSx,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "stretch",
                    justifyContent: "flex-start",
                    textAlign: "left",
                    minWidth: 0,
                    px: 2.25,
                    py: 2,
                    // A <button> does not take the page's font by itself.
                    fontFamily: "inherit",
                    fontSize: "0.875rem",
                    lineHeight: 1.45,
                    color: UI.text,
                    // An account without an answer, or a balance that differs, has an amber edge.
                    ...(undecided || differs ? { borderColor: UI.warningBorder } : {}),
                    transition: "border-color 120ms, background-color 120ms",
                    "&:hover": { borderColor: undecided || differs ? UI.warning : UI.hairlineStrong, bgcolor: UI.hover },
                  }}
                >
                  {/* The bank's account → the account here it feeds. One line
                      when the tile is wide enough; in a narrow tile the
                      arrow and the fed account go to a second line, so no
                      name is cut down to a few letters. */}
                  <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 1.25, rowGap: 0.25, minWidth: 0, fontWeight: 600 }}>
                    <Box component="span" sx={{ ...oneLineSx, maxWidth: "100%" }}>
                      {tile.account.name}
                    </Box>
                    {/* What kind of account, and its last four digits ("Checking · ••4821"). */}
                    <Box
                      component="span"
                      sx={{ flexShrink: 0, whiteSpace: "nowrap", fontWeight: 500, fontSize: "0.8125rem", color: UI.textMuted, display: "inline-block", "&::first-letter": { textTransform: "uppercase" } }}
                    >
                      {tile.account.subtype || "Account"}
                      {tile.account.mask && ` · ••${tile.account.mask}`}
                    </Box>
                    {tile.feeds && (
                      // One piece, so the arrow never ends a line by itself.
                      <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1.25, minWidth: 0, maxWidth: "100%" }}>
                        <ArrowForwardIcon aria-hidden sx={{ fontSize: 16, color: UI.textMuted, flexShrink: 0 }} />
                        <Box component="span" sx={oneLineSx}>
                          {tile.feeds.name}
                        </Box>
                      </Box>
                    )}
                  </Box>
                  <Box component="span" sx={{ ...subLineSx, ...oneLineSx, color: undecided ? UI.warning : UI.textSecondary }}>
                    {tile.label}
                  </Box>
                  {balanceLabel ? (
                    // May run to two lines on a narrow tile: the amount must stay readable.
                    <Box
                      component="span"
                      data-testid="tile-balance"
                      sx={{ display: "flex", alignItems: "flex-start", gap: 0.75, mt: 1.25, fontSize: "0.8125rem", color: differs ? UI.warning : UI.accentText }}
                    >
                      {differs ? <WarningAmberIcon aria-hidden sx={{ fontSize: 16, mt: "1px", flexShrink: 0 }} /> : <CheckIcon aria-hidden sx={{ fontSize: 16, mt: "1px", flexShrink: 0 }} />}
                      {balanceLabel}
                    </Box>
                  ) : (
                    // No account here yet: say what a click does.
                    !tile.feeds && (
                      <Box component="span" sx={{ display: "block", mt: 1.25, fontSize: "0.8125rem", color: UI.textSecondary }}>
                        Click to choose an account for it
                      </Box>
                    )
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
