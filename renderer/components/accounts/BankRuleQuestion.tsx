"use client";

/**
 * BankRuleQuestion — "Use this from now on?" after the ledger's ordinary edit
 * form changed the Plan item of a transaction that came from the bank
 * (plans/bank-import.md → "How a rule is learned").
 *
 * A rule sent a Corner Market purchase to Groceries; the user opens the row
 * and makes it Dining Out. Was that this one purchase, or was the rule wrong?
 * Only the user knows, so the app asks once, right after the save:
 *
 *   Use this from now on?
 *   A payment to Corner Market goes to Groceries by rule. Send it to Dining
 *   Out from now on?
 *                                   [Just this one]  [Yes, from now on]
 *
 * "Yes" changes the rule (or makes one, when the name had none); "Just this
 * one" leaves everything as it is. The row itself is already saved either way.
 *
 * The ledger mounts this only after such a save, with the row as it was
 * BEFORE and the values that were saved. Whether there is anything to ask —
 * and what "yes" writes — is decided by lib/bank-inbox.ts →
 * ruleQuestionAfterEdit; when there is nothing to ask, this renders nothing
 * and reports that it is done.
 */
import { useEffect, useMemo, useState } from "react";
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from "@mui/material";
import { useInvalidate, useList } from "@refinedev/core";
import { applyBatch } from "../../lib/batch-api";
import { notifyLocalWrite } from "../../lib/use-connection-status";
import { resolveItemDisplay } from "../../lib/budget-display";
import { ruleQuestionAfterEdit, type EditedValues } from "../../lib/bank-inbox";
import type { BankRuleRow, LedgerRow } from "../../lib/bank-matching";
import { UI } from "../../lib/ui";

interface BankRuleQuestionProps {
  /** The row as it was before the edit form saved it. */
  before: LedgerRow;
  /** What the form saved. */
  saved: EditedValues;
  onToast: (message: string) => void;
  /** Answered, or nothing to ask: the ledger unmounts this. */
  onDone: () => void;
}

// Shared with the page's own lists (CLAUDE.md → "Refine notifications").
const quietList = { pagination: { mode: "off" as const }, successNotification: false as const, errorNotification: false as const };

export const BankRuleQuestion = ({ before, saved, onToast, onDone }: BankRuleQuestionProps) => {
  const invalidate = useInvalidate();
  const { query: rulesQuery } = useList({ resource: "BankRule", ...quietList });
  const { query: itemsQuery } = useList({ resource: "BudgetCategoryItem", ...quietList });
  const { query: billsQuery } = useList({ resource: "Bill", ...quietList });
  const { query: personalsQuery } = useList({ resource: "Personal", ...quietList });
  const [saving, setSaving] = useState(false);

  // The question can only be decided once the rules and the Plan's names are here.
  const loaded = [rulesQuery, itemsQuery, billsQuery, personalsQuery].every((q) => q.data !== undefined);
  const question = useMemo(() => {
    if (!loaded) return null;
    const rules = (rulesQuery.data?.data as BankRuleRow[] | undefined) ?? [];
    const items = (itemsQuery.data?.data as any[] | undefined) ?? [];
    const bills = (billsQuery.data?.data as any[] | undefined) ?? [];
    const personals = (personalsQuery.data?.data as any[] | undefined) ?? [];
    const itemName = (id: string): string | null => {
      const item = items.find((i) => i.id === id);
      return item ? resolveItemDisplay(item, bills, personals).liveName : null;
    };
    return ruleQuestionAfterEdit({ before, saved, rules, itemName });
    // Decided once per saved edit: later refetches must not change a question that is on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, before, saved]);

  // Nothing to ask (the usual case for most edits): step aside.
  useEffect(() => {
    if (loaded && !question) onDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, question]);

  if (!question) return null;

  const yes = async () => {
    setSaving(true);
    try {
      await applyBatch(question.operations);
      // A batch goes around Refine: the sync indicator and the rules list.
      notifyLocalWrite();
      await invalidate({ resource: "BankRule", invalidates: ["list", "many", "detail"] });
      onToast(question.message);
    } catch (e: any) {
      onToast(`Could not change the rule for ${question.merchantName}: ${e?.message || e}`);
    } finally {
      setSaving(false);
      onDone();
    }
  };

  return (
    // A small question, drawn like the app's confirm boxes
    // (shared/ConfirmDeleteDialog.tsx): the question and its sentence stand
    // together on the dialog's own surface and only the buttons have a band.
    // So the title undoes the theme's band ("&&&": the theme forces the
    // band's vertical paddings with "&&").
    <Dialog open onClose={saving ? undefined : onDone} maxWidth="xs" fullWidth transitionDuration={{ enter: 225, exit: 0 }}>
      <DialogTitle sx={{ bgcolor: "transparent", borderBottom: "none", fontSize: "1rem", fontWeight: 600, px: 3, "&&&": { pt: 3, pb: 0 } }}>
        Use this from now on?
      </DialogTitle>
      <DialogContent sx={{ px: 3, "&&&": { pt: 1, pb: 3 } }}>
        <DialogContentText sx={{ color: UI.textSecondary, fontSize: "0.875rem", lineHeight: 1.5 }}>{question.body}</DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, gap: 0.25 }}>
        {/* The quiet outlined button, like Cancel: "just this one" is an ordinary answer. */}
        <Button variant="outlined" onClick={onDone} disabled={saving}>
          Just this one
        </Button>
        <Button variant="contained" onClick={yes} disabled={saving}>
          Yes, from now on
        </Button>
      </DialogActions>
    </Dialog>
  );
};
