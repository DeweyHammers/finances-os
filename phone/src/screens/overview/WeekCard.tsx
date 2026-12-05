/**
 * WeekCard — one pay week of the Overview (plans/phone-app.md → "Screens" 1).
 *
 * Closed, it is one line: the pay week, its dates, "Income · Expenses" and the
 * surplus. Open, it lists what the desktop spreads over three sections for
 * that week — the paychecks, the bill cards and the personal cards — in one
 * column. A tap on the head opens and closes it. The screen opens the pay
 * week that covers today; the others start closed.
 *
 * Every number and word comes from the model (data/overview.ts, which gets
 * them from the desktop's own calculations): this file only lays them out.
 * Colours follow the desktop: each pay week has its colour, a negative
 * surplus is red whatever the week, income green, expenses rose, an hours
 * label amber, a skipped or not-charged bill dimmed.
 *
 * Read-only. The one thing that reacts to a tap besides the head is a SPLIT
 * bill: it shows the sentence the desktop keeps in the split badge's tooltip
 * (the bill's total and where the rest is saved) — a phone has no hover.
 */
import { useState, type ReactNode } from "react";
import { Box, ButtonBase, Collapse, Typography } from "@mui/material";
import CallSplitIcon from "@mui/icons-material/CallSplit";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { formatMoney } from "../../../../renderer/lib/cents";
import { personalCardSubtitle, splitPersonalSubtitle } from "../../../../renderer/lib/overview-model";
import type { OverviewBillCard, OverviewWeek } from "../../data/overview";

const RED = "#f43f5e";
const GREEN = "#3DBC83";
const AMBER = "#fbbf24";
const HAIRLINE = "1px solid rgba(148, 163, 184, 0.14)";

/** Dollars (the cash-flow numbers are floats) → "$1,234.56". */
export const dollars = (amount: number) => formatMoney(Math.round(amount * 100));

/**
 * Dollars → "$1,235", without cents: how the desktop's pay-week cards print a
 * week's income and expenses (`toFixed(0)`). Used for the closed card's one
 * line, which has to fit beside the surplus on a narrow phone.
 */
export const wholeDollars = (amount: number) => `$${Number(amount.toFixed(0)).toLocaleString()}`;

/** The small caps heading of a group inside the open card, with its total at the right end. */
function GroupHeading({ title, total }: { title: string; total: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2, pt: 1.5, pb: 0.5, borderTop: HAIRLINE }}>
      <Typography sx={{ fontSize: "0.68rem", fontWeight: 800, letterSpacing: "0.1em", color: "text.secondary" }}>{title}</Typography>
      <Typography sx={{ fontSize: "0.8rem", fontWeight: 700, color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>{total}</Typography>
    </Box>
  );
}

/** A name, the lines under it and an amount at the right end — a bill or a personal item. */
function ItemRow({
  name,
  badge,
  lines,
  note,
  amountCents,
  dimmed = false,
}: {
  name: string;
  badge?: ReactNode;
  lines: (string | undefined)[];
  /** A longer sentence under the lines (a split bill's explanation, once tapped). */
  note?: string;
  amountCents: number;
  dimmed?: boolean;
}) {
  return (
    <Box sx={{ width: "100%", display: "flex", alignItems: "flex-start", gap: 1.5, py: 0.9, opacity: dimmed ? 0.55 : 1 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
          <Typography sx={{ fontSize: "0.97rem", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</Typography>
          {badge}
        </Box>
        {lines.filter(Boolean).map((line, i) => (
          <Typography key={line} sx={{ fontSize: "0.78rem", color: "text.secondary", opacity: i === 0 ? 1 : 0.85 }}>
            {line}
          </Typography>
        ))}
        {note && <Typography sx={{ fontSize: "0.76rem", mt: 0.5, color: "text.primary", opacity: 0.8 }}>{note}</Typography>}
      </Box>
      <Typography sx={{ fontSize: "0.97rem", fontWeight: 700, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
        {formatMoney(amountCents)}
      </Typography>
    </Box>
  );
}

/** A bill card. A split one is a button: a tap shows (and hides) the sentence that explains the split. */
function BillRow({ card, color }: { card: OverviewBillCard; color: string }) {
  const [noteOpen, setNoteOpen] = useState(false);
  const { row, text } = card;
  const item = (
    <ItemRow
      name={row.bill.name}
      badge={
        row.isSplit ? (
          // The desktop's split badge, here beside the name.
          <Box
            aria-label="Split across pay weeks"
            sx={{ display: "flex", alignItems: "center", justifyContent: "center", width: 20, height: 20, borderRadius: "50%", bgcolor: `${color}33`, color, flexShrink: 0 }}
          >
            <CallSplitIcon sx={{ fontSize: 13 }} />
          </Box>
        ) : undefined
      }
      lines={text.subtitleLines}
      note={row.isSplit && noteOpen ? text.splitNote : undefined}
      amountCents={row.amountCents}
      dimmed={text.isSkipped || text.isNoCharge}
    />
  );
  if (!row.isSplit) return <Box data-testid="bill-row">{item}</Box>;
  return (
    <ButtonBase
      data-testid="bill-row"
      aria-expanded={noteOpen}
      onClick={() => setNoteOpen((open) => !open)}
      sx={{ width: "100%", minHeight: 44, textAlign: "left", display: "block", borderRadius: 1 }}
    >
      {item}
    </ButtonBase>
  );
}

/** "Income" / "Expenses" with the amount, and the lines that make it up underneath. */
function MoneyLine({ label, amount, color, parts }: { label: string; amount: string; color: string; parts: ReactNode }) {
  return (
    <Box sx={{ py: 0.75 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2 }}>
        <Typography sx={{ fontSize: "0.97rem", fontWeight: 600 }}>{label}</Typography>
        <Typography sx={{ fontSize: "1.02rem", fontWeight: 800, color, fontVariantNumeric: "tabular-nums" }}>{amount}</Typography>
      </Box>
      {parts}
    </Box>
  );
}

/** One of the lines under "Income" / "Expenses". */
function PartLine({ children, amount }: { children: ReactNode; amount?: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2 }}>
      <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>{children}</Typography>
      {amount && <Typography sx={{ fontSize: "0.8rem", color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>{amount}</Typography>}
    </Box>
  );
}

interface WeekCardProps {
  week: OverviewWeek;
  /** Open from the start (the pay week that covers today). */
  defaultExpanded?: boolean;
}

export function WeekCard({ week, defaultExpanded = false }: WeekCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const { period, cash, bills, personal } = week;

  const surplusCents = Math.round(cash.allowance * 100);
  // A shortfall is red whatever the week's own colour, as on the desktop.
  const surplusColor = surplusCents < 0 ? RED : period.color;
  // The week's paycheck was set by hand on the desktop's Income page: "32 hrs", or "Custom".
  const hoursLabel = cash.incomeSources.find((source) => source.customLabel)?.customLabel;
  const hasPersonal = personal.fixed.length > 0 || personal.splits.length > 0;

  return (
    <Box
      data-testid="week-card"
      data-period={period.key}
      data-expanded={expanded ? "true" : "false"}
      sx={{
        position: "relative",
        overflow: "hidden",
        borderRadius: 2,
        bgcolor: "background.paper",
        border: `1px solid ${period.isCurrent ? `${period.color}66` : "rgba(148, 163, 184, 0.14)"}`,
      }}
    >
      {/* The week's colour as a strip down the left edge. */}
      <Box sx={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 4, bgcolor: surplusColor, opacity: 0.85 }} />

      {/* ── Head: always visible, opens and closes the card ── */}
      <ButtonBase
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        sx={{ width: "100%", minHeight: 68, pl: 2.25, pr: 1, py: 1.25, display: "flex", alignItems: "center", gap: 1, textAlign: "left" }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase", color: period.color, whiteSpace: "nowrap" }}>
            {period.label}
            {period.isCurrent && (
              <Box component="span" sx={{ ml: 1, px: 0.75, py: 0.1, borderRadius: 1, bgcolor: `${period.color}22`, fontSize: "0.62rem" }}>
                NOW
              </Box>
            )}
          </Typography>
          <Typography sx={{ fontSize: "0.86rem", color: "text.secondary" }}>
            {period.dateRange}
            {/* Beside the dates, open or closed: which week is the short (or long) one, at a glance. */}
            {hoursLabel && (
              <Box component="span" data-testid="week-hours" sx={{ color: AMBER, fontWeight: 700, whiteSpace: "nowrap" }}>{` · ${hoursLabel}`}</Box>
            )}
          </Typography>
          {/* Closed: the week in one line, in whole dollars as on the desktop's
              cards. Open, the same numbers are the rows below, to the cent. */}
          {!expanded && (
            <Typography data-testid="week-line" sx={{ fontSize: "0.8rem", color: "text.secondary", fontVariantNumeric: "tabular-nums", mt: 0.25 }}>
              Income {wholeDollars(cash.income)} · Expenses {wholeDollars(cash.expenses)}
            </Typography>
          )}
        </Box>
        <Box sx={{ textAlign: "right", flexShrink: 0 }}>
          <Typography sx={{ fontSize: "0.62rem", fontWeight: 800, letterSpacing: "0.1em", color: "text.secondary" }}>SURPLUS</Typography>
          <Typography data-testid="week-surplus" sx={{ fontSize: "1.18rem", fontWeight: 800, color: surplusColor, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            {formatMoney(surplusCents)}
          </Typography>
        </Box>
        <ExpandMoreIcon sx={{ color: "text.secondary", flexShrink: 0, transition: "transform 150ms", transform: expanded ? "rotate(180deg)" : "none" }} />
      </ButtonBase>

      {/* ── Body: what the week is made of ── */}
      <Collapse in={expanded} unmountOnExit>
        <Box data-testid="week-details" sx={{ pl: 2.25, pr: 2, pb: 1.5 }}>
          <Box sx={{ borderTop: HAIRLINE, pt: 0.75 }}>
            <MoneyLine
              label="Income"
              amount={dollars(cash.income)}
              color={GREEN}
              parts={
                cash.incomeSources.length === 0 ? (
                  <PartLine>No income this week</PartLine>
                ) : (
                  cash.incomeSources.map((source) => (
                    <PartLine key={source.name} amount={dollars(source.amount)}>
                      {source.name}
                      {source.customLabel && (
                        <Box component="span" sx={{ color: AMBER, fontWeight: 700 }}>{` · ${source.customLabel}`}</Box>
                      )}
                    </PartLine>
                  ))
                )
              }
            />
            <MoneyLine
              label="Expenses"
              amount={dollars(cash.expenses)}
              color={RED}
              parts={
                cash.expensesBreakdown.bills === 0 && cash.expensesBreakdown.personal === 0 ? (
                  <PartLine>No expenses this week</PartLine>
                ) : (
                  <>
                    {cash.expensesBreakdown.bills > 0 && <PartLine amount={dollars(cash.expensesBreakdown.bills)}>Bills</PartLine>}
                    {cash.expensesBreakdown.personal > 0 && <PartLine amount={dollars(cash.expensesBreakdown.personal)}>Personal</PartLine>}
                  </>
                )
              }
            />
          </Box>

          {bills.length > 0 && (
            <Box data-testid="week-bills" sx={{ mt: 0.75 }}>
              <GroupHeading title="BILLS" total={formatMoney(week.billsSubtotalCents)} />
              {bills.map((card) => (
                // One bill can be in a week twice (its own payment and a slice
                // saved ahead for next month's): the coord tells them apart.
                <BillRow key={`${card.row.bill.id}-${card.row.coord}`} card={card} color={period.color} />
              ))}
            </Box>
          )}

          {hasPersonal && (
            <Box data-testid="week-personal" sx={{ mt: 0.75 }}>
              <GroupHeading title="PERSONAL" total={dollars(personal.subtotal)} />
              {personal.fixed.map((item) => (
                <ItemRow key={item.id} name={item.name} lines={[personalCardSubtitle(item)]} amountCents={Math.round(Number(item.amount) * 100)} />
              ))}
              {personal.splits.map(({ bill, cents }) => (
                <ItemRow key={bill.id} name={bill.name} lines={[splitPersonalSubtitle(bill)]} amountCents={cents} />
              ))}
            </Box>
          )}
        </Box>
      </Collapse>
    </Box>
  );
}
