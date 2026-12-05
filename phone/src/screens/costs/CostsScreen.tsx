/**
 * CostsScreen — the Costs tab (plans/phone-app.md → "Screens" 4): the
 * desktop's Bills, Personal and Yearly Costs pages on one screen, read-only.
 *
 * One card per list, each with its total in the head:
 *   Bills          per month — name, amount, "Due 15th"; a bill with a
 *                  temporary amount carries the desktop's amber line under
 *                  its regular amount ("$40.00 · Dec 2026 – Feb 2027");
 *   Personal       per month — name, amount and when it comes out ("Every
 *                  Week", "Week 2", "Split Monthly", "Due 5th");
 *   Yearly costs   per YEAR — name, amount, "Mar 15".
 * A card's head opens and closes it (three long lists on one phone screen),
 * all three start open.
 *
 * The totals are the Overview's three summary numbers for this calendar
 * month, so two things need a sentence when they apply: the Bills total
 * counts a temporary amount ("Usually $1,165.00 …"), and the Personal total
 * counts an "Every Week" amount once per pay week of this month.
 *
 * Deliberately NOT here: adding, editing, deleting. Costs are managed in the
 * desktop app (plans/phone-app.md → "Decisions"), and an empty list says so
 * in the desktop's own words.
 *
 * Where the rows, words and numbers come from: data/costs.ts, which only
 * calls the desktop's own functions (renderer/lib/costs-model.ts and
 * overview-model.ts).
 */
import { useState, type ReactNode } from "react";
import { Box, ButtonBase, Collapse, Typography } from "@mui/material";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import CloudOffIcon from "@mui/icons-material/CloudOff";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import PersonIcon from "@mui/icons-material/Person";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import { formatMoney } from "../../../../renderer/lib/cents";
import { COSTS_EMPTY_WORDS, type CostsEmptyWords } from "../../../../renderer/lib/costs-model";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useCosts, type CostsModel } from "../../data/costs";
import { useToday } from "../../data/overview";

/** The three lists' colours — the desktop's (its summary tiles and empty states). */
const ROSE = "#f43f5e";
const INDIGO = "#818cf8";
const GREEN = "#3DBC83";
/** The desktop's warning colour (TOOLTIP_AMBER) — the temporary-amount line. */
const AMBER = "#fbbf24";
const HAIRLINE = "1px solid rgba(148, 163, 184, 0.14)";

type SectionKey = "bills" | "personal" | "yearly";

/** "6 bills" / "1 bill" — how many rows a list has, in the head of its card. */
const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ── A row ────────────────────────────────────────────────────────────────────

/**
 * One cost: its name with a line of detail under it, and its amount at the
 * right. `under` is what sits below the amount (a bill's temporary amount).
 */
function CostRow({ id, name, amountCents, detail, under }: { id: string; name: string; amountCents: number; detail: ReactNode; under?: ReactNode }) {
  return (
    <Box data-testid="cost-row" data-id={id} sx={{ display: "flex", alignItems: "flex-start", gap: 1.5, py: 1.1, minHeight: 48 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {/* A long name wraps: an ellipsis would hide which bill it is. */}
        <Typography data-testid="cost-name" sx={{ fontSize: "0.95rem", fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}>
          {name}
        </Typography>
        <Box data-testid="cost-detail" sx={{ mt: 0.25 }}>
          {detail}
        </Box>
      </Box>
      <Box sx={{ flexShrink: 0, maxWidth: "62%", textAlign: "right" }}>
        <Typography data-testid="cost-amount" sx={{ fontSize: "0.95rem", fontWeight: 700, color: "primary.light", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
          {formatMoney(amountCents)}
        </Typography>
        {under}
      </Box>
    </Box>
  );
}

/** The grey line under a name: "Due 15th", "Mar 15". */
function PlainDetail({ text }: { text: string }) {
  return <Typography sx={{ fontSize: "0.78rem", color: "text.secondary" }}>{text}</Typography>;
}

/** A pay-week cadence as the desktop's indigo chip: "Every Week", "Week 2", "Split Monthly". */
function CadenceChip({ text }: { text: string }) {
  return (
    <Box
      component="span"
      sx={{
        display: "inline-block",
        px: 0.9,
        py: 0.15,
        borderRadius: "999px",
        bgcolor: "rgba(129, 140, 248, 0.15)",
        color: INDIGO,
        fontSize: "0.7rem",
        fontWeight: 800,
        letterSpacing: "0.02em",
      }}
    >
      {text}
    </Box>
  );
}

// ── A list ───────────────────────────────────────────────────────────────────

/** A sentence above a list's rows that explains its total. */
function SectionNote({ color, children }: { color?: string; children: ReactNode }) {
  return (
    <Typography data-testid="section-note" sx={{ fontSize: "0.78rem", color: color ?? "text.secondary", py: 1, borderBottom: HAIRLINE }}>
      {children}
    </Typography>
  );
}

/** What a list says while it has no rows: the desktop's headline and explanation. */
function SectionEmpty({ words }: { words: CostsEmptyWords }) {
  return (
    <Box data-testid="section-empty" sx={{ py: 1.75 }}>
      <Typography sx={{ fontSize: "0.92rem", fontWeight: 700 }}>{words.title}</Typography>
      <Typography sx={{ fontSize: "0.82rem", color: "text.secondary", mt: 0.5 }}>{words.description}</Typography>
    </Box>
  );
}

interface SectionCardProps {
  section: SectionKey;
  title: string;
  icon: ReactNode;
  accent: string;
  /** "6 bills" */
  count: string;
  totalCents: number;
  /** "per month" / "per year" */
  per: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/** A list as a card. Its head — name, how many, total — opens and closes it. */
function SectionCard({ section, title, icon, accent, count, totalCents, per, open, onToggle, children }: SectionCardProps) {
  return (
    <Box
      data-testid="costs-section"
      data-section={section}
      data-expanded={open ? "true" : "false"}
      sx={{ borderRadius: 2, bgcolor: "background.paper", border: HAIRLINE, overflow: "hidden" }}
    >
      <ButtonBase
        aria-expanded={open}
        onClick={onToggle}
        sx={{ width: "100%", minHeight: 60, pl: 2, pr: 1, py: 1, display: "flex", alignItems: "center", gap: 1.25, textAlign: "left" }}
      >
        <Box sx={{ display: "flex", flexShrink: 0, color: accent, "& svg": { fontSize: 22 } }}>{icon}</Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: "1rem", fontWeight: 800, lineHeight: 1.25 }}>{title}</Typography>
          <Typography data-testid="section-count" sx={{ fontSize: "0.74rem", color: "text.secondary" }}>
            {count}
          </Typography>
        </Box>
        <Box sx={{ flexShrink: 0, textAlign: "right" }}>
          <Typography data-testid="section-total" sx={{ fontSize: "1rem", fontWeight: 800, lineHeight: 1.25, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
            {formatMoney(totalCents)}
          </Typography>
          <Typography sx={{ fontSize: "0.74rem", color: "text.secondary" }}>{per}</Typography>
        </Box>
        <ExpandMoreIcon sx={{ color: "text.secondary", flexShrink: 0, transition: "transform 150ms", transform: open ? "rotate(180deg)" : "none" }} />
      </ButtonBase>

      <Collapse in={open} unmountOnExit>
        <Box data-testid="section-rows" sx={{ px: 2, pb: 0.5, borderTop: HAIRLINE }}>
          {children}
        </Box>
      </Collapse>
    </Box>
  );
}

/** Rows with a hairline between them. */
function Rows({ children }: { children: ReactNode[] }) {
  return (
    <>
      {children.map((row, index) => (
        <Box key={index} sx={{ borderTop: index === 0 ? "none" : HAIRLINE }}>
          {row}
        </Box>
      ))}
    </>
  );
}

// ── The three lists ──────────────────────────────────────────────────────────

function BillsCard({ model, open, onToggle }: { model: CostsModel; open: boolean; onToggle: () => void }) {
  const { rows, totalCents, regularTotalCents } = model.bills;
  return (
    <SectionCard
      section="bills"
      title="Bills"
      icon={<ReceiptLongIcon />}
      accent={ROSE}
      count={countOf(rows.length, "bill", "bills")}
      totalCents={totalCents}
      per="per month"
      open={open}
      onToggle={onToggle}
    >
      {rows.length === 0 && <SectionEmpty words={COSTS_EMPTY_WORDS.bills} />}
      {/* The total is this month's: say so when a temporary amount makes it differ from the usual one. */}
      {totalCents !== regularTotalCents && (
        <SectionNote color={AMBER}>
          Usually {formatMoney(regularTotalCents)} — a temporary amount counts in {model.monthLabel}.
        </SectionNote>
      )}
      <Rows>
        {rows.map((bill) => (
          <CostRow
            key={bill.id}
            id={bill.id}
            name={bill.name}
            amountCents={bill.amountCents}
            detail={<PlainDetail text={bill.due} />}
            under={
              bill.temporary && (
                <Typography data-testid="cost-temporary" sx={{ fontSize: "0.74rem", fontWeight: 700, color: AMBER, mt: 0.25 }}>
                  {bill.temporary}
                </Typography>
              )
            }
          />
        ))}
      </Rows>
    </SectionCard>
  );
}

function PersonalCard({ model, open, onToggle }: { model: CostsModel; open: boolean; onToggle: () => void }) {
  const { rows, totalCents, payWeekCount, hasWeekly } = model.personal;
  return (
    <SectionCard
      section="personal"
      title="Personal"
      icon={<PersonIcon />}
      accent={INDIGO}
      count={countOf(rows.length, "expense", "expenses")}
      totalCents={totalCents}
      per="per month"
      open={open}
      onToggle={onToggle}
    >
      {rows.length === 0 && <SectionEmpty words={COSTS_EMPTY_WORDS.personal} />}
      {/* Why the total is more than the rows add up to. */}
      {hasWeekly && (
        <SectionNote>
          An Every Week amount counts once per pay week — {model.monthLabel} has {payWeekCount}.
        </SectionNote>
      )}
      <Rows>
        {rows.map((personal) => (
          <CostRow
            key={personal.id}
            id={personal.id}
            name={personal.name}
            amountCents={personal.amountCents}
            detail={personal.cadenceIsChip ? <CadenceChip text={personal.cadence} /> : <PlainDetail text={personal.cadence} />}
          />
        ))}
      </Rows>
    </SectionCard>
  );
}

function YearlyCard({ model, open, onToggle }: { model: CostsModel; open: boolean; onToggle: () => void }) {
  const { rows, totalCents } = model.yearly;
  return (
    <SectionCard
      section="yearly"
      title="Yearly costs"
      icon={<CalendarMonthIcon />}
      accent={GREEN}
      count={countOf(rows.length, "cost", "costs")}
      totalCents={totalCents}
      per="per year"
      open={open}
      onToggle={onToggle}
    >
      {rows.length === 0 && <SectionEmpty words={COSTS_EMPTY_WORDS.yearly} />}
      <Rows>
        {rows.map((cost) => (
          <CostRow key={cost.id} id={cost.id} name={cost.name} amountCents={cost.amountCents} detail={<PlainDetail text={cost.date} />} />
        ))}
      </Rows>
    </SectionCard>
  );
}

// ── The screen ───────────────────────────────────────────────────────────────

export function CostsScreen() {
  const today = useToday();
  const { loading, failed, model } = useCosts(today);
  // The lists start open; this remembers the ones the user closed (until the tab is left).
  const [closed, setClosed] = useState<Partial<Record<SectionKey, boolean>>>({});
  const toggle = (section: SectionKey) => () => setClosed((was) => ({ ...was, [section]: !was[section] }));

  if (failed) {
    return <ScreenMessage icon={<CloudOffIcon />} title="Could not read your costs" text="The database did not answer. Tap the status line below to try again." />;
  }
  if (loading || !model) return <SkeletonRows rows={6} />;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <BillsCard model={model} open={!closed.bills} onToggle={toggle("bills")} />
      <PersonalCard model={model} open={!closed.personal} onToggle={toggle("personal")} />
      <YearlyCard model={model} open={!closed.yearly} onToggle={toggle("yearly")} />
      <Typography sx={{ fontSize: "0.76rem", color: "text.secondary", textAlign: "center", px: 2, py: 0.5 }}>
        Bills and costs are added and changed in the desktop app.
      </Typography>
    </Box>
  );
}
