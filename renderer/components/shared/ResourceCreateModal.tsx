"use client";

/**
 * ResourceCreateModal — generic "New <Resource>" modal wired to Refine's useModalForm.
 *
 * Renders a titled Dialog with a form body (supplied by the caller either as
 * static JSX or as a render function receiving `register`) and a Cancel/Save
 * button pair. Used by ResourceList and other CRUD hosts — the caller wires
 * `useModalForm({ action: "create" })` and passes the return value in as
 * `modalProps`. Zero-exit-duration keeps the modal snappy on close.
 *
 * The dialog's surface, bands, fields and buttons are the theme's; its width,
 * paddings and the gap between fields are shared with ResourceEditModal
 * (./form-dialog). `title` is the thing's name ("Bill"); it is shown in
 * sentence case: "New bill", "Save bill".
 */

import { FC, FormEvent, ReactNode } from "react";
import { UseModalFormReturnType } from "@refinedev/react-hook-form";
import { BaseRecord, HttpError } from "@refinedev/core";
import {
  Dialog,
  DialogContent,
  DialogActions,
  Box,
  Button,
} from "@mui/material";
import { FieldValues, UseFormRegister } from "react-hook-form";
import { CancelButton } from "./CancelButton";
import { DialogHeader } from "./DialogHeader";
import { FORM_DIALOG_ACTIONS_SX, FORM_DIALOG_BODY_SX, FORM_DIALOG_WIDTH, formNoun } from "./form-dialog";

interface ResourceCreateModalProps {
  modalProps: UseModalFormReturnType<BaseRecord, HttpError, FieldValues>;
  title: string;
  children: ReactNode | ((register: UseFormRegister<any>) => ReactNode);
  maxWidth?: "xs" | "sm" | "md" | "lg" | "xl";
}

export const ResourceCreateModal: FC<ResourceCreateModalProps> = ({
  modalProps,
  title,
  children,
  maxWidth = "sm",
}) => {
  // Destructure the pieces of Refine's useModalForm we actually need:
  //  - modal.{close,visible}: open state + programmatic close
  //  - register: react-hook-form field binder passed to children
  //  - saveButtonProps: pre-wired onClick/disabled for the submit button
  const {
    modal: { close, visible },
    register,
    saveButtonProps,
  } = modalProps;

  return (
    <Dialog
      open={visible}
      onClose={close}
      fullWidth
      maxWidth={maxWidth}
      transitionDuration={{ enter: 225, exit: 0 }}
      slotProps={{ paper: { sx: maxWidth === "sm" ? { maxWidth: FORM_DIALOG_WIDTH } : undefined } }}
    >
      <DialogHeader onClose={close}>New {formNoun(title)}</DialogHeader>
      <DialogContent sx={{ px: 3 }}>
        {/* Children can be static JSX (already wired to their own register)
            or a render function that receives our `register` — the latter
            keeps callers from having to thread useModalForm's return value
            through their JSX manually. */}
        <Box
          component="form"
          // Enter in a field saves, like the button. Without this the browser
          // sends the form itself, which reloads the page and saves nothing.
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!saveButtonProps.disabled) saveButtonProps.onClick(e as any);
          }}
          sx={FORM_DIALOG_BODY_SX}
        >
          {typeof children === "function" ? children(register) : children}
        </Box>
      </DialogContent>
      <DialogActions sx={FORM_DIALOG_ACTIONS_SX}>
        <CancelButton onClick={close} />
        <Button {...saveButtonProps} variant="contained">
          Save {formNoun(title)}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
