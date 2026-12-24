"use client";

/**
 * CancelButton — the Cancel button of every dialog.
 *
 * The quiet second choice beside a dialog's filled button: the theme's
 * outlined button (neutral edge, light text, 40px). Until the graphite
 * redesign (Dec 23 2026) it was a rose text button, which put the colour of
 * "delete" on the one button that changes nothing. `color` is left out of the
 * props because it is fixed; `sx` and every other Button prop pass through
 * (a caller can still say `size="small"` or `variant="text"`).
 */

import { Button, ButtonProps } from "@mui/material";
import { ReactNode } from "react";

interface CancelButtonProps extends Omit<ButtonProps, "color"> {
  children?: ReactNode;
}

export const CancelButton = ({ children = "Cancel", ...rest }: CancelButtonProps) => (
  <Button variant="outlined" {...rest}>
    {children}
  </Button>
);
