/**
 * CostsScreen — the Costs tab (plans/phone-app.md → "Screens" 4): the
 * desktop's Bills, Personal and Yearly Costs pages on one screen, read-only.
 *
 * One card per list, each with its count and its total in the head:
 *   Bills          per month — name, amount, "Due 15th"; a bill with a
 *                  temporary amount carries the desktop's amber line under
 *                  its regular amount ("$40.00 · Dec 2026 – Feb 2027");
 *   Personal       per month — name, amount and when it comes out ("Every
 *                  Week", "Week 2", "Split monthly", "Due 5th");
 *   Yearly costs   per YEAR — name, amount, "Mar 15".
 * A card's head opens and closes it (three long lists on one phone screen),
 * all three start open.
 *
 * The totals are the Overview's three summary numbers for this calendar
 * month, so two things need a sentence when they apply: the Bills total
 * counts a temporary amount ("Usually $1,165.00 …"), and the Personal total
 * counts an "Every week" amount once per pay week of this month.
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
import CloudOffIcon from "@mui/icons-material/CloudOffOutlined";
import ArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import ArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import { formatMoney } from "../../../../renderer/lib/cents";
import { COSTS_EMPTY_WORDS, type CostsEmptyWords } from "../../../../renderer/lib/costs-model";
import { HAIRLINE_BORDER, UI, moneySx, pillSx } from "../../../../renderer/lib/ui";
import { ScreenMessage, SkeletonRows } from "../../components/ConnectionGate";
import { useCosts, type CostsModel } from "../../data/costs";
import { useToday } from "../../data/overview";
import { SCREEN_GAP, amountSx, chevronSx, footNoteSx, nameSx, phoneCardSx, phoneHeadSx, subSx } from "../../ui";

type SectionKey = "bills" | "personal" | "yearly";

/** "6 bills" / "1 bill" — how many rows a list has, for a screen reader (the head shows the number alone). */
const countOf = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ── A row ────────────────────────────────────────────────────────────────────

/**
 * One cost: its name with a line of detail under it, and its amount at the
 * right. `under` is what sits below the amount (a bill's temporary amount).
 */
function CostRow({ id, name, amountCents, detail, under }: { id: string; name: string; amountCents: number; detail: ReactNode; under?: ReactNode }) {
  return (
    <Box data-testid="cost-row" data-id={id} sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 2, py: 1.375, minHeight: 52, borderTop: HAIRLINE_BORDER }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {/* A long name wraps: an ellipsis would hide which bill it is. */}
        <Typography data-testid="cost-name" sx={{ ...nameSx, overflowWrap: "anywhere" }}>
          {name}
        </Typography>
        <Box data-testid="cost-detail" sx={{ mt: 0.25 }}>
          {detail}
        </Box>
      </Box>
      <Box sx={{ flexShrink: 0, maxWidth: "62%", textAlign: "right" }}>
        <Typography data-testid="cost-amount" sx={amountSx}>
          {formatMoney(amountCents)}
        </Typography>
        {under}
      </Box>
    </Box>
  );
}

/** The grey line under a name: "Due 15th", "Mar 15". */
function PlainDetail({ text }: { text: string }) {
  return <Typography sx={{ ...subSx, mt: 0 }}>{text}</Typography>;
}

/** A pay-week cadence as a violet pill (violet = personal): "Every week", "Week 2", "Split monthly". */
function CadenceChip({ text }: { text: string }) {
  return (
    <Box component="span" sx={{ ...pillSx("personal"), height: 20, px: 1, fontSize: "0.6875rem", mt: 0.25 }}>
      {text}
    </Box>
  );
}

// ── A list ───────────────────────────────────────────────────────────────────

/** A sentence above a list's rows that explains its total. Amber when it is about a temporary amount. */
function SectionNote({ warning, children }: { warning?: boolean; children: ReactNode }) {
  return (
    <Typography data-testid="section-note" sx={{ ...subSx, mt: 0, lineHeight: 1.45, color: warning ? UI.warning : UI.textSecondary, px: 2, py: 1.25, borderTop: HAIRLINE_BORDER }}>
      {children}
    </Typography>
  );
}

/** What a list says while it has no rows: the desktop's headline and explanation. */
function SectionEmpty({ words }: { words: CostsEmptyWords }) {
  return (
    <Box data-testid="section-empty" sx={{ px: 2, py: 2, borderTop: HAIRLINE_BORDER }}>
      <Typography sx={nameSx}>{words.title}</Typography>
      <Typography sx={{ ...subSx, lineHeight: 1.45, mt: 0.5 }}>{words.description}</Typography>
    </Box>
  );
}

interface SectionCardProps {
  section: SectionKey;
  title: string;
  /** How many rows the list has. */
  count: number;
  /** The same in words, for a screen reader: "6 bills". */
  countWords: string;
  totalCents: number;
  /** "per month" / "per year" */
  per: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

/** A list as a card. Its head — name, how many, total — opens and closes it. */
function SectionCard({ section, title, count, countWords, totalCents, per, open, onToggle, children }: SectionCardProps) {
  const Arrow = open ? ArrowDownIcon : ArrowRightIcon;
  return (
    <Box data-testid="costs-section" data-section={section} data-expanded={open ? "true" : "false"} sx={phoneCardSx}>
      <ButtonBase aria-expanded={open} onClick={onToggle} sx={{ ...phoneHeadSx, justifyContent: "flex-start", width: "100%", minHeight: 60, gap: 1, textAlign: "left" }}>
        <Arrow sx={chevronSx} />
        <Typography component="span" sx={{ fontSize: "1rem", fontWeight: 600 }}>
          {title}
          {/* "Bills · 8": the dot is drawn, the number is the text. */}
          <Box
            component="span"
            data-testid="section-count"
            aria-label={countWords}
            sx={{ fontSize: "0.8125rem", fontWeight: 400, color: UI.textMuted, "&::before": { content: '" · "' } }}
          >
            {count}
          </Box>
        </Typography>
        <Box sx={{ ml: "auto", flexShrink: 0, textAlign: "right" }}>
          <Typography data-testid="section-total" sx={{ ...moneySx, fontSize: "1rem", lineHeight: 1.25, whiteSpace: "nowrap" }}>
            {formatMoney(totalCents)}
          </Typography>
          {/* The three totals are not the same kind of number: two are a month's, one a year's. */}
          <Typography sx={{ fontSize: "0.75rem", fontWeight: 400, color: UI.textMuted }}>{per}</Typography>
        </Box>
      </ButtonBase>

      <Collapse in={open} unmountOnExit>
        <Box data-testid="section-rows">{children}</Box>
      </Collapse>
    </Box>
  );
}

// ── The three lists ──────────────────────────────────────────────────────────

function BillsCard({ model, open, onToggle }: { model: CostsModel; open: boolean; onToggle: () => void }) {
  const { rows, totalCents, regularTotalCents } = model.bills;
  return (
    <SectionCard
      section="bills"
      title="Bills"
      count={rows.length}
      countWords={countOf(rows.length, "bill", "bills")}
      totalCents={totalCents}
      per="per month"
      open={open}
      onToggle={onToggle}
    >
      {rows.length === 0 && <SectionEmpty words={COSTS_EMPTY_WORDS.bills} />}
      {/* The total is this month's: say so when a temporary amount makes it differ from the usual one. */}
      {totalCents !== regularTotalCents && (
        <SectionNote warning>
          Usually {formatMoney(regularTotalCents)} — a temporary amount counts in {model.monthLabel}.
        </SectionNote>
      )}
        {rows.map((bill) => (
          <CostRow
            key={bill.id}
            id={bill.id}
            name={bill.name}
            amountCents={bill.amountCents}
            detail={<PlainDetail text={bill.due} />}
            under={
              bill.temporary && (
                <Typography data-testid="cost-temporary" sx={{ ...subSx, color: UI.warning }}>
                  {bill.temporary}
                </Typography>
              )
            }
          />
        ))}
    </SectionCard>
  );
}

function PersonalCard({ model, open, onToggle }: { model: CostsModel; open: boolean; onToggle: () => void }) {
  const { rows, totalCents, payWeekCount, hasWeekly } = model.personal;
  return (
    <SectionCard
      section="personal"
      title="Personal"
      count={rows.length}
      countWords={countOf(rows.length, "expense", "expenses")}
      totalCents={totalCents}
      per="per month"
      open={open}
      onToggle={onToggle}
    >
      {rows.length === 0 && <SectionEmpty words={COSTS_EMPTY_WORDS.personal} />}
      {/* Why the total is more than the rows add up to. */}
      {hasWeekly && (
        <SectionNote>
          An every-week amount counts once per pay week — {model.monthLabel} has {payWeekCount}.
        </SectionNote>
      )}
        {rows.map((personal) => (
          <CostRow
            key={personal.id}
            id={personal.id}
            name={personal.name}
            amountCents={personal.amountCents}
            detail={personal.cadenceIsChip ? <CadenceChip text={personal.cadence} /> : <PlainDetail text={personal.cadence} />}
          />
        ))}
    </SectionCard>
  );
}

function YearlyCard({ model, open, onToggle }: { model: CostsModel; open: boolean; onToggle: () => void }) {
  const { rows, totalCents } = model.yearly;
  return (
    <SectionCard
      section="yearly"
      title="Yearly costs"
      count={rows.length}
      countWords={countOf(rows.length, "cost", "costs")}
      totalCents={totalCents}
      per="per year"
      open={open}
      onToggle={onToggle}
    >
      {rows.length === 0 && <SectionEmpty words={COSTS_EMPTY_WORDS.yearly} />}
        {rows.map((cost) => (
          <CostRow key={cost.id} id={cost.id} name={cost.name} amountCents={cost.amountCents} detail={<PlainDetail text={cost.date} />} />
        ))}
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
    <Box sx={{ display: "flex", flexDirection: "column", gap: SCREEN_GAP }}>
      <BillsCard model={model} open={!closed.bills} onToggle={toggle("bills")} />
      <PersonalCard model={model} open={!closed.personal} onToggle={toggle("personal")} />
      <YearlyCard model={model} open={!closed.yearly} onToggle={toggle("yearly")} />
      <Typography sx={footNoteSx}>Bills and costs are added and changed in the desktop app.</Typography>
    </Box>
  );
}
