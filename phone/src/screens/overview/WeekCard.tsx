/**
 * WeekCard — one pay week of the Overview (plans/phone-app.md → "Screens" 1),
 * the one picked in the month picture above it.
 *
 * Three cards, top to bottom:
 *   - the week itself: what is left over, large; the three numbers in whole
 *     dollars; and under a hairline the paychecks and the expenses to the cent;
 *   - its bills, one row each;
 *   - its personal items, one row each.
 * (The desktop spreads the same over three sections of its Overview page.)
 *
 * Every number and word comes from the model (data/overview.ts, which gets
 * them from the desktop's own calculations): this file only lays them out.
 * What is left over is mint, a shortfall rose, an hours label amber, a skipped or not-charged bill
 * dimmed.
 *
 * Read-only. The one thing that reacts to a tap is a SPLIT bill: it shows the
 * sentence the desktop keeps in the split badge's tooltip (the bill's total
 * and where the rest is saved) — a phone has no hover.
 */
import { useState, type ReactNode } from "react";
import { Box, ButtonBase, Typography } from "@mui/material";
import CallSplitIcon from "@mui/icons-material/CallSplitOutlined";
import { formatMoney, formatWholeDollars } from "../../../../renderer/lib/cents";
import { personalCardSubtitle, splitPersonalSubtitle } from "../../../../renderer/lib/overview-model";
import { HAIRLINE_BORDER, UI, moneySx } from "../../../../renderer/lib/ui";
import type { OverviewBillCard, OverviewWeek } from "../../data/overview";
import { amountSx, nameSx, oneLineSx, phoneCardSx, phoneHeadSx, subSx } from "../../ui";

/** Dollars (the cash-flow numbers are floats) → "$1,234.56". */
export const dollars = (amount: number) => formatMoney(Math.round(amount * 100));

/**
 * Dollars → "$1,235", without cents: how the desktop's pay-week cards print a
 * week's income and expenses — the same shared function since the Dec 2026 UI
 * pass, so the two cannot drift. Used for the week card's three numbers,
 * which have to fit side by side on a narrow phone.
 */
export const wholeDollars = formatWholeDollars;

/** A row's side padding and height: the same in the bills and the personal card. */
const ROW = { width: "100%", px: 2, py: 1.375, minHeight: 52, borderTop: HAIRLINE_BORDER, textAlign: "left" } as const;

/**
 * Several short texts as ONE grey line, a middle dot between them ("Due 19th
 * · Usually $65.00"). The dots are drawn by the style sheet, so the texts
 * stay the model's own words with nothing typed between them.
 */
function DottedLine({ texts }: { texts: (string | undefined)[] }) {
  const shown = texts.filter(Boolean) as string[];
  if (shown.length === 0) return null;
  return (
    <Typography sx={{ ...subSx, "& > span + span::before": { content: '" · "' } }}>
      {shown.map((text) => (
        <span key={text}>{text}</span>
      ))}
    </Typography>
  );
}

/** A bill: its name, what the desktop's card says under it, the amount. A split one is a button. */
function BillRow({ card }: { card: OverviewBillCard }) {
  const [noteOpen, setNoteOpen] = useState(false);
  const { row, text } = card;
  const item = (
    // Skipped or not charged this time: still listed, but stepped back.
    <Box sx={{ width: "100%", display: "flex", alignItems: "center", gap: 1.5, opacity: text.isSkipped || text.isNoCharge ? 0.55 : 1 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Typography sx={{ ...nameSx, ...oneLineSx }}>{row.bill.name}</Typography>
          {row.isSplit && (
            // The desktop's split badge, here beside the name.
            <Box role="img" aria-label="Split across pay weeks" sx={{ display: "flex", flexShrink: 0, color: UI.textMuted }}>
              <CallSplitIcon sx={{ fontSize: 16 }} />
            </Box>
          )}
        </Box>
        <DottedLine texts={text.subtitleLines} />
        {row.isSplit && noteOpen && <Typography sx={{ fontSize: "0.8125rem", lineHeight: 1.45, mt: 0.75, color: UI.text }}>{text.splitNote}</Typography>}
      </Box>
      <Typography sx={{ ...amountSx, color: UI.bills }}>{formatMoney(row.amountCents)}</Typography>
    </Box>
  );
  if (!row.isSplit) {
    return (
      <Box data-testid="bill-row" sx={{ ...ROW, display: "flex", alignItems: "center" }}>
        {item}
      </Box>
    );
  }
  return (
    <ButtonBase data-testid="bill-row" aria-expanded={noteOpen} onClick={() => setNoteOpen((open) => !open)} sx={{ ...ROW, display: "flex", alignItems: "center" }}>
      {item}
    </ButtonBase>
  );
}

/** A personal item: its name with its cadence beside it in grey ("Gas · every week"), the amount. */
function PersonalRow({ name, cadence, amountCents }: { name: string; cadence: string | undefined; amountCents: number }) {
  return (
    <Box sx={{ ...ROW, display: "flex", alignItems: "center", gap: 1.5 }}>
      <Typography sx={{ ...nameSx, flex: 1, minWidth: 0 }}>
        {name}
        {cadence && (
          // Lower case and the dot are drawn, not typed: the words are the desktop card's own.
          <Box component="span" sx={{ fontSize: "0.8125rem", fontWeight: 400, color: UI.textMuted, textTransform: "lowercase", "&::before": { content: '" · "' } }}>
            {cadence}
          </Box>
        )}
      </Typography>
      <Typography sx={{ ...amountSx, color: UI.personal }}>{formatMoney(amountCents)}</Typography>
    </Box>
  );
}

/** One of the week card's three numbers. Bills and Personal wear the colour they have in the bars (as on the desktop). */
function Figure({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography sx={{ ...subSx, mt: 0, color: color ?? UI.textSecondary }}>{label}</Typography>
      <Typography sx={{ ...moneySx, fontSize: "1.0625rem", color: color ?? UI.text }}>{value}</Typography>
    </Box>
  );
}

/** A small "what … how much" line under the three numbers. */
function DetailLine({ children, amount }: { children: ReactNode; amount?: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 2 }}>
      <Typography sx={{ ...subSx, mt: 0 }}>{children}</Typography>
      {amount && <Typography sx={{ ...subSx, mt: 0, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{amount}</Typography>}
    </Box>
  );
}

/** A card's heading row: its name and its total, in the colour of what it lists. */
function Head({ title, total, color }: { title: string; total: string; color: string }) {
  return (
    <Box sx={{ ...phoneHeadSx, color }}>
      <span>{title}</span>
      <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>
        {total}
      </Box>
    </Box>
  );
}

export function WeekCard({ week }: { week: OverviewWeek }) {
  const { period, cash, bills, personal } = week;

  const surplusCents = Math.round(cash.allowance * 100);
  // "$465.00" as "$465" large and ".00" small beside it; together the same text.
  const surplus = formatMoney(surplusCents);
  const cut = surplus.lastIndexOf(".");
  // The week's paycheck was set by hand on the desktop's Income page: "32 hrs", or "Custom".
  const hoursLabel = cash.incomeSources.find((source) => source.customLabel)?.customLabel;
  const hasPersonal = personal.fixed.length > 0 || personal.splits.length > 0;
  const noExpenses = cash.expensesBreakdown.bills === 0 && cash.expensesBreakdown.personal === 0;

  return (
    <>
      {/* ── The week: what is left, and what it is made of ── */}
      <Box data-testid="week-card" data-period={period.key} sx={{ ...phoneCardSx, p: 2.25 }}>
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: 1.5 }}>
          <Typography sx={{ fontSize: "0.875rem", color: UI.textSecondary }}>Left over</Typography>
          <Typography sx={{ fontSize: "0.8125rem", color: UI.textSecondary }}>
            {period.label} · {period.dateRange}
            {/* Which week is the short (or long) one, at a glance. */}
            {hoursLabel && (
              <Box component="span" data-testid="week-hours" sx={{ color: UI.warning, fontWeight: 500, whiteSpace: "nowrap" }}>{` · ${hoursLabel}`}</Box>
            )}
          </Typography>
        </Box>
        <Typography
          data-testid="week-surplus"
          sx={{ ...moneySx, fontSize: "2.5rem", letterSpacing: "-0.03em", lineHeight: 1.2, mt: 0.5, color: surplusCents < 0 ? UI.negative : UI.positive }}
        >
          {surplus.slice(0, cut)}
          <Box component="span" sx={{ fontSize: "1.375rem" }}>
            {surplus.slice(cut)}
          </Box>
        </Typography>

        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1, mt: 1.75 }}>
          <Figure label="Income" value={wholeDollars(cash.income)} />
          <Figure label="Bills" value={wholeDollars(cash.expensesBreakdown.bills)} color={UI.bills} />
          <Figure label="Personal" value={wholeDollars(cash.expensesBreakdown.personal)} color={UI.personal} />
        </Box>

        {/* To the cent, and by paycheck: what the three round numbers leave out. */}
        <Box data-testid="week-details" sx={{ mt: 1.75, pt: 1.5, borderTop: HAIRLINE_BORDER, display: "flex", flexDirection: "column", gap: 0.5 }}>
          {cash.incomeSources.length === 0 ? (
            <DetailLine>No income this week</DetailLine>
          ) : (
            cash.incomeSources.map((source) => (
              <DetailLine key={source.name} amount={dollars(source.amount)}>
                {source.name}
                {source.customLabel && (
                  <Box component="span" sx={{ color: UI.warning, fontWeight: 500 }}>{` · ${source.customLabel}`}</Box>
                )}
              </DetailLine>
            ))
          )}
          {noExpenses ? <DetailLine>No expenses this week</DetailLine> : <DetailLine amount={dollars(cash.expenses)}>Expenses</DetailLine>}
        </Box>
      </Box>

      {bills.length > 0 && (
        <Box data-testid="week-bills" sx={phoneCardSx}>
          <Head title="Bills" total={formatMoney(week.billsSubtotalCents)} color={UI.bills} />
          {bills.map((card) => (
            // One bill can be in a week twice (its own payment and a slice
            // saved ahead for next month's): the coord tells them apart.
            <BillRow key={`${card.row.bill.id}-${card.row.coord}`} card={card} />
          ))}
        </Box>
      )}

      {hasPersonal && (
        <Box data-testid="week-personal" sx={phoneCardSx}>
          <Head title="Personal" total={dollars(personal.subtotal)} color={UI.personal} />
          {personal.fixed.map((item) => (
            <PersonalRow key={item.id} name={item.name} cadence={personalCardSubtitle(item)} amountCents={Math.round(Number(item.amount) * 100)} />
          ))}
          {personal.splits.map(({ bill, cents }) => (
            <PersonalRow key={bill.id} name={bill.name} cadence={splitPersonalSubtitle(bill)} amountCents={cents} />
          ))}
        </Box>
      )}
    </>
  );
}
