/**
 * CategoryPicker — the full-screen list the form's Category field opens.
 *
 * The same items, order and "available" numbers as the desktop's category
 * dropdown (both come from renderer/lib/category-picker.ts): the Plan's
 * groups as headings, a group's direct items and its subsections in the
 * Plan's order, and on the right what each envelope has left this month —
 * green, red when overspent, grey at zero.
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
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import { INCOME_CHOICE_LABEL } from "../../../../renderer/lib/bank-inbox";
import { formatMoney } from "../../../../renderer/lib/cents";
import { SkeletonRows } from "../../components/ConnectionGate";
import { useCategoryPicker, type CategoryItemRow } from "../../data/cash";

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

/** The desktop dropdown's colours for the available amount. */
const availableColor = (cents: number): string => {
  if (cents < 0) return "#f43f5e";
  if (cents > 0) return "#3DBC83";
  return "rgba(255,255,255,0.45)";
};

export function CategoryPicker({ open, selectedId, onPick, onClose, title = "Category", income }: CategoryPickerProps) {
  const picker = useCategoryPicker();

  const itemRow = (item: CategoryItemRow, indent: boolean) => {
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
          pl: indent ? 4 : 2,
          pr: 2,
          py: 1,
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          textAlign: "left",
          bgcolor: selected ? "rgba(129, 140, 248, 0.12)" : "transparent",
          borderTop: "1px solid rgba(148, 163, 184, 0.1)",
        }}
      >
        <Typography sx={{ flex: 1, minWidth: 0, fontSize: "0.95rem", fontWeight: selected ? 700 : 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {picker.labelOf(item)}
        </Typography>
        <Typography sx={{ fontSize: "0.88rem", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: availableColor(available), flexShrink: 0 }}>
          {formatMoney(available)}
        </Typography>
        {selected && <CheckIcon sx={{ fontSize: 20, color: "primary.main", flexShrink: 0 }} />}
      </ButtonBase>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullScreen
      slotProps={{ paper: { sx: { bgcolor: "background.default", backgroundImage: "none" } } }}
    >
      {/* Its own title row, padded below the phone's status bar like the app's top bar. */}
      <Box sx={{ flexShrink: 0, pt: "env(safe-area-inset-top)", borderBottom: "1px solid rgba(148, 163, 184, 0.14)" }}>
        <Box sx={{ height: 56, display: "flex", alignItems: "center", gap: 0.5, pl: 0.5, pr: 2 }}>
          <IconButton aria-label="Close" onClick={onClose} sx={{ width: 44, height: 44, color: "text.primary" }}>
            <CloseIcon />
          </IconButton>
          <Typography component="h2" sx={{ flex: 1, fontSize: "1.25rem", fontWeight: 800 }}>
            {title}
          </Typography>
          <Typography sx={{ fontSize: "0.72rem", fontWeight: 700, letterSpacing: "0.06em", color: "text.secondary" }}>
            AVAILABLE
          </Typography>
        </Box>
      </Box>

      <Box sx={{ flex: 1, overflowY: "auto", pb: "calc(16px + env(safe-area-inset-bottom))" }}>
        {/* A paycheck is no Plan item, so it does not wait for the Plan's lists: it is offered at once. */}
        {income && (
          <ButtonBase
            data-testid="category-income"
            onClick={income.onPick}
            sx={{
              width: "100%",
              minHeight: 56,
              px: 2,
              py: 1,
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              textAlign: "left",
              bgcolor: income.selected ? "rgba(61, 188, 131, 0.12)" : "background.paper",
              borderBottom: "1px solid rgba(148, 163, 184, 0.14)",
            }}
          >
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: "0.95rem", fontWeight: 700, color: "#3DBC83" }}>{INCOME_CHOICE_LABEL}</Typography>
              <Typography sx={{ fontSize: "0.78rem", color: "text.secondary" }}>No Plan item. It adds to Ready to Assign.</Typography>
            </Box>
            {income.selected && <CheckIcon sx={{ fontSize: 20, color: "#3DBC83", flexShrink: 0 }} />}
          </ButtonBase>
        )}
        {picker.failed ? (
          <Typography sx={{ p: 3, color: "text.secondary", textAlign: "center" }}>
            Could not read the plan&apos;s categories. Close this and try again.
          </Typography>
        ) : !picker.ready ? (
          <Box sx={{ p: 2 }}>
            <SkeletonRows />
          </Box>
        ) : picker.sections.length === 0 ? (
          <Typography sx={{ p: 3, color: "text.secondary", textAlign: "center" }}>
            The plan has no categories yet. Add them on the Plan page of the desktop app.
          </Typography>
        ) : (
          picker.sections.map((section) => (
            <Box key={section.groupId}>
              <Typography
                sx={{
                  position: "sticky",
                  top: 0,
                  zIndex: 2,
                  bgcolor: "background.default",
                  px: 2,
                  pt: 2,
                  pb: 0.75,
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: "text.secondary",
                }}
              >
                {section.groupName}
              </Typography>
              <Box sx={{ bgcolor: "background.paper" }}>
                {section.rows.map((row) => {
                  if (row.kind === "item") return itemRow(row.item, false);
                  if (row.items.length === 0) return null;
                  return (
                    <Box key={row.subsection.id}>
                      <Typography
                        sx={{
                          pl: 3,
                          pr: 2,
                          pt: 1.25,
                          pb: 0.5,
                          fontSize: "0.7rem",
                          fontWeight: 700,
                          letterSpacing: "0.06em",
                          textTransform: "uppercase",
                          color: "primary.light",
                          borderTop: "1px solid rgba(148, 163, 184, 0.1)",
                        }}
                      >
                        {row.subsection.name}
                      </Typography>
                      {row.items.map((item: CategoryItemRow) => itemRow(item, true))}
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
