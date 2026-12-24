/**
 * CategoryPicker — the full-screen list the form's Category field opens.
 *
 * The same items, order and "available" numbers as the desktop's category
 * dropdown (both come from renderer/lib/category-picker.ts): the Plan's
 * groups as headings, a group's direct items and its subsections in the
 * Plan's order, and on the right what each envelope has left this month —
 * mint, rose when overspent, grey at zero. A group is one card under its
 * name; a subsection inside it is the Plan's block with the violet rail.
 *
 * Not offered here, unlike the desktop's dropdown: "Ready to Assign" (the
 * form's Inflow switch is that choice) and transfers (not made on the phone).
 *
 * The bank inbox's Assign screen opens the same list (one picker, one set of
 * numbers, wherever a transaction gets its Plan item — the desktop's rule).
 * For money coming IN it passes `income`, which puts "Income (a paycheck)" in
 * front of the Plan's items, as the desktop's Assign dialog does.
 */
import { Box, ButtonBase, Dialog, IconButton, Typography } from "@mui/material";
import CheckIcon from "@mui/icons-material/CheckOutlined";
import CloseIcon from "@mui/icons-material/CloseOutlined";
import { INCOME_CHOICE_LABEL } from "../../../../renderer/lib/bank-inbox";
import { formatMoney } from "../../../../renderer/lib/cents";
import { SUBSECTION_HEADER_TINT, SUBSECTION_ITEMS_TINT, SUBSECTION_RAIL } from "../../../../renderer/lib/constants";
import { HAIRLINE_BORDER, UI, overlineSx } from "../../../../renderer/lib/ui";
import { SkeletonRows } from "../../components/ConnectionGate";
import { useCategoryPicker, type CategoryItemRow } from "../../data/cash";
import { amountSx, nameSx, oneLineSx, phoneCardSx, subSx } from "../../ui";

interface CategoryPickerProps {
  open: boolean;
  selectedId: string | null;
  onPick: (itemId: string) => void;
  onClose: () => void;
  /** The heading; "Category" unless the caller has its own word for the field. */
  title?: string;
  /** Offer "Income (a paycheck)" as the first row (the bank inbox, money coming in). */
  income?: { selected: boolean; onPick: () => void };
}

/** What an envelope has left: mint when money is there, rose when overspent, grey at zero. */
const availableColor = (cents: number): string => {
  if (cents < 0) return UI.negative;
  if (cents > 0) return UI.accentText;
  return UI.textMuted;
};

export function CategoryPicker({ open, selectedId, onPick, onClose, title = "Category", income }: CategoryPickerProps) {
  const picker = useCategoryPicker();

  const itemRow = (item: CategoryItemRow, inSubsection: boolean) => {
    const available = picker.available.get(item.id) ?? 0;
    const selected = item.id === selectedId;
    return (
      <ButtonBase
        key={item.id}
        data-testid="category-option"
        onClick={() => onPick(item.id)}
        sx={{
          width: "100%",
          minHeight: 52,
          pl: inSubsection ? 1.75 : 2,
          pr: 2,
          py: 1.25,
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          textAlign: "left",
          bgcolor: selected ? UI.neutral : "transparent",
          borderTop: HAIRLINE_BORDER,
        }}
      >
        <Typography sx={{ ...nameSx, ...oneLineSx, flex: 1, fontWeight: selected ? 600 : 500 }}>{picker.labelOf(item)}</Typography>
        <Typography sx={{ ...amountSx, fontSize: "0.875rem", fontWeight: 600, color: availableColor(available) }}>{formatMoney(available)}</Typography>
        {selected && <CheckIcon sx={{ fontSize: 20, color: UI.text, flexShrink: 0 }} />}
      </ButtonBase>
    );
  };

  return (
    <Dialog open={open} onClose={onClose} fullScreen slotProps={{ paper: { sx: { bgcolor: UI.canvas, backgroundImage: "none" } } }}>
      {/* Its own title row, padded below the phone's status bar like the app's top bar. */}
      <Box sx={{ flexShrink: 0, pt: "env(safe-area-inset-top)" }}>
        <Box sx={{ height: 64, display: "flex", alignItems: "center", gap: 0.5, pl: 1, pr: 2.5 }}>
          <IconButton aria-label="Close" onClick={onClose} sx={{ width: 44, height: 44, color: UI.text }}>
            <CloseIcon sx={{ fontSize: 22 }} />
          </IconButton>
          <Typography component="h2" sx={{ flex: 1, fontSize: "1.25rem", fontWeight: 700, letterSpacing: "-0.02em" }}>
            {title}
          </Typography>
          {/* The heading of the column of amounts. */}
          <Typography sx={overlineSx}>Available</Typography>
        </Box>
      </Box>

      <Box sx={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", px: 2, pb: "calc(16px + env(safe-area-inset-bottom))" }}>
        {/* A paycheck is no Plan item, so it does not wait for the Plan's lists: it is offered at once. */}
        {income && (
          <ButtonBase
            data-testid="category-income"
            onClick={income.onPick}
            sx={{
              ...phoneCardSx,
              width: "100%",
              minHeight: 60,
              px: 2,
              py: 1.25,
              mt: 0.5,
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              textAlign: "left",
              // Picked: the lifted ground, and the tick at its right end.
              ...(income.selected ? { bgcolor: UI.pickedGround, borderColor: UI.pickedBorder } : null),
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ ...nameSx, fontWeight: 600, color: UI.accentText }}>{INCOME_CHOICE_LABEL}</Typography>
              <Typography sx={subSx}>No Plan item. It adds to Ready to Assign.</Typography>
            </Box>
            {income.selected && <CheckIcon sx={{ fontSize: 20, color: UI.text, flexShrink: 0 }} />}
          </ButtonBase>
        )}
        {picker.failed ? (
          <Typography sx={{ p: 3, fontSize: "0.875rem", color: UI.textSecondary, textAlign: "center" }}>
            Could not read the plan&apos;s categories. Close this and try again.
          </Typography>
        ) : !picker.ready ? (
          <Box sx={{ pt: 1 }}>
            <SkeletonRows />
          </Box>
        ) : picker.sections.length === 0 ? (
          <Typography sx={{ p: 3, fontSize: "0.875rem", color: UI.textSecondary, textAlign: "center" }}>
            The plan has no categories yet. Add them on the Plan page of the desktop app.
          </Typography>
        ) : (
          picker.sections.map((section) => (
            <Box key={section.groupId}>
              {/* The group's name stays at the top while its envelopes scroll under it. */}
              <Typography sx={{ ...overlineSx, position: "sticky", top: 0, zIndex: 2, bgcolor: UI.canvas, px: 0.5, pt: 2, pb: 1 }}>{section.groupName}</Typography>
              {/* The first row's hairline would double the card's own edge. */}
              <Box sx={{ ...phoneCardSx, "& > :first-of-type": { borderTop: "none" } }}>
                {section.rows.map((row) => {
                  if (row.kind === "item") return itemRow(row.item, false);
                  if (row.items.length === 0) return null;
                  return (
                    // A subsection as the Plan draws it: one block beside the violet rail.
                    <Box key={row.subsection.id} sx={{ borderTop: HAIRLINE_BORDER }}>
                      <Box sx={{ borderLeft: `2px solid ${SUBSECTION_RAIL}`, bgcolor: SUBSECTION_ITEMS_TINT }}>
                        <Typography sx={{ pl: 1.75, pr: 2, py: 1, fontSize: "0.8125rem", fontWeight: 600, color: UI.personalTextSoft, bgcolor: SUBSECTION_HEADER_TINT }}>
                          {row.subsection.name}
                        </Typography>
                        {row.items.map((item: CategoryItemRow) => itemRow(item, true))}
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            </Box>
          ))
        )}
      </Box>
    </Dialog>
  );
}
