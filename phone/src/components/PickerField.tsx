/**
 * PickerField — a field that is filled by PICKING, not by typing: the
 * transaction form's Category and the Assign screen's Plan item. A tap opens
 * the full-screen list (CategoryPicker).
 *
 * It is a button drawn as one of the form's text fields — the same height,
 * corners and edge, its label notched into the top edge — so a form of typed
 * and picked fields reads as one column. The arrow at its right end is what
 * says "this opens something".
 */
import { Box, ButtonBase, Typography } from "@mui/material";
import ArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import { UI } from "../../../renderer/lib/ui";
import { chevronSx, oneLineSx } from "../ui";

interface PickerFieldProps {
  /** The field's name, in the notch and for a screen reader. */
  label: string;
  /** What is picked; null = nothing yet. */
  value: string | null;
  /** What it says while nothing is picked ("Pick a category"). */
  placeholder: string;
  /** The picked value in a colour of its own (mint for "Income (a paycheck)"). */
  valueColor?: string;
  /** Rose edge: Save was tapped and this is what is missing. */
  error?: boolean;
  onClick: () => void;
  testId?: string;
}

export function PickerField({ label, value, placeholder, valueColor, error = false, onClick, testId }: PickerFieldProps) {
  return (
    <ButtonBase
      onClick={onClick}
      aria-label={label}
      data-testid={testId}
      sx={{
        position: "relative",
        width: "100%",
        minHeight: 56,
        pl: 1.75,
        pr: 1,
        display: "flex",
        alignItems: "center",
        gap: 1,
        textAlign: "left",
        borderRadius: UI.radius.card,
        border: `1px solid ${error ? UI.negative : UI.hairlineStrong}`,
      }}
    >
      {/* The label in the notch: it lies on the edge with the page's ground behind it, as a text field's does. */}
      <Box component="span" sx={{ position: "absolute", top: -9, left: 9, px: "5px", bgcolor: UI.canvas, fontSize: "0.75rem", lineHeight: "18px", color: error ? UI.negative : UI.textSecondary }}>
        {label}
      </Box>
      {/* Nothing picked yet reads amber: the form cannot be saved without it. */}
      <Typography sx={{ flex: 1, ...oneLineSx, fontSize: "1rem", color: value ? (valueColor ?? UI.text) : UI.warning }}>{value ?? placeholder}</Typography>
      <ArrowRightIcon sx={chevronSx} />
    </ButtonBase>
  );
}
