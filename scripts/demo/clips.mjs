// clips.mjs — what each of the tour's moving clips shows.
//
// Seven of the tour's seventeen steps are shown as a short clip of ONE action
// (the user picked the seven on Dec 20 2026; the other steps are stills
// because a filled form or a finished page says it all). Each entry below is
// one clip:
//
//   route    the page the clip opens on (a function of the tour's context
//            where the address needs an id).
//   action   what happens in the clip, with the recorder's pointer
//            (scripts/demo/record.mjs): real clicks, typing at a person's
//            pace, and pauses long enough to read what changed.
//   restore  false only for the sandbox clip, which puts the data back
//            itself (that is what the clip shows).
//
// A clip is named after its step's id in docs/index.html, and is written to
// docs/img/tour/clips/<name>.webp. In the page it takes the place of one of
// the step's stills, which stays as the picture for people who have asked
// their system to reduce motion.
//
// WHEN in the story each clip is recorded, and how the data is put back
// afterwards, is scripts/demo/tour.mjs → clip(). This file only moves the
// pointer. `story` is the tour's made-up data (its constants), handed in so a
// name or an amount is written down once.
//
// When a step's screen changes: change the tour's own lines for that step as
// before, then the clip's lines here — they press the same things, found by
// the same texts and labels — and record again (CLAUDE.md → "Demo tour").
import { byLabel, bySelector, byText, clickOn, pointAt, typeInto } from "./record.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Poll the page until its text matches (or, with `gone`, no longer matches).
 * A page that is reloading has no text to read for a moment (the sandbox clip
 * reloads the window in its middle, and reading it then throws): that is
 * neither a match nor "gone", so the next look decides.
 */
async function waitForText(page, re, { gone = false, maxMs = 30000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    let text = null;
    try {
      text = await page.text();
    } catch {}
    if (text !== null && re.test(text) !== gone) return;
    await sleep(150);
  }
  throw new Error(`clip: timed out waiting for ${re}${gone ? " to disappear" : ""}`);
}

// The button that saves a form dialog (its last button), as the tour presses it.
const SAVE = bySelector(".MuiDialogActions-root button:last-child");
// The Overview's "next month" arrow.
const NEXT_MONTH = bySelector('button:has(svg[data-testid="NavigateNextIcon"])');

/** The line of a Plan row that carries this envelope's name. */
const planRowName = (name) =>
  `[...document.querySelectorAll("main p")].find(e => e.children.length === 0 && e.textContent.trim().startsWith(${JSON.stringify(name)}))`;

export const CLIPS = {
  // ── Step 2 · Add your income ──────────────────────────────────────────────
  // The whole first form, then the income with its upcoming paychecks.
  income: {
    route: () => "/Income",
    async action(page, { story }) {
      await clickOn(page, byText("Add Your First Income"));
      await typeInto(page, byLabel("Name"), story.INCOME.name);
      await typeInto(page, byLabel("Amount per period"), story.INCOME.amount);
      await clickOn(page, byText("Weekly", "[role=dialog] button"));
      await clickOn(page, byText("Fri", "[role=dialog] button"));
      // The pay-stub numbers further down the form (the short-week clip uses them).
      await typeInto(page, byLabel("Regular hours"), story.PAY_STUB.hours);
      await typeInto(page, byLabel("Taxes taken out"), story.PAY_STUB.taxes);
      await typeInto(page, byLabel("Dues & fixed deductions"), story.PAY_STUB.dues);
      await sleep(700);
      await clickOn(page, SAVE);
      await waitForText(page, /UPCOMING PAYCHECKS/);
      // Off the button, onto the first paycheck: that is what the form made.
      await pointAt(page, bySelector('[aria-label^="Change the paycheck for"]'));
      await sleep(2000);
    },
  },

  // ── Step 9 · Payday: Auto-assign ──────────────────────────────────────────
  // The paycheck is in Ready to Assign; Assign → Auto → this pay week, and
  // every envelope gets what this payday owes it.
  payday: {
    route: () => "/Plan",
    async action(page) {
      await pointAt(page, byText("Ready to Assign", "main p, main span"));
      await sleep(900);
      await clickOn(page, byText("Assign"));
      await sleep(500);
      await clickOn(page, byText("Auto", ".MuiPopover-paper div"));
      await sleep(900);
      // The pay-week button under the popover's "Auto-Assign for Pay Week" line.
      await clickOn(
        page,
        `[...document.querySelectorAll(".MuiPopover-paper span, .MuiPopover-paper p")]
          .find(e => e.textContent.trim().toLowerCase() === "auto-assign for pay week")?.parentElement.querySelector("button")`,
      );
      await waitForText(page, /Assigned \$[\d,.]+ across/);
      // What is left to assign, now that the week is funded.
      await pointAt(page, byText("Ready to Assign", "main p, main span"));
      await sleep(2400);
    },
  },

  // ── Step 11 · A short week ────────────────────────────────────────────────
  // One paycheck, set by its hours: the pay-stub breakdown works itself out.
  hours: {
    route: () => "/Income",
    async action(page, { story }) {
      const tile = byText(`Change the paycheck for ${story.SHORT_WEEK.paycheck}`);
      await clickOn(page, tile);
      await waitForText(page, /Hours worked/);
      await sleep(900);
      await typeInto(page, byLabel("Hours worked"), story.SHORT_WEEK.hours);
      await sleep(2600); // gross, taxes, dues, take-home: time to read them
      await clickOn(page, SAVE);
      await waitForText(page, /CUSTOM/);
      await pointAt(page, tile);
      await sleep(2400);
    },
  },

  // ── Step 12 · A free month ────────────────────────────────────────────────
  // The warning beside the gym, the row's crossed-out dollar button, and the
  // payment that is not charged: the warning goes.
  freemonth: {
    route: () => "/Plan",
    async action(page, { story }) {
      const name = planRowName(story.FREE_MONTH.bill);
      // The amber warning first; hovering it says what is wrong.
      await pointAt(page, `${name}?.parentElement.querySelector('svg[data-testid="WarningAmberIcon"]')`);
      await sleep(2400);
      // The button shows while the row is hovered.
      await clickOn(page, bySelector(`button[aria-label^="Payments of ${story.FREE_MONTH.bill}"]`));
      await waitForText(page, /Not charged/);
      await sleep(1400);
      await clickOn(page, byText(story.FREE_MONTH.payment));
      await waitForText(page, /marked as not charged/);
      await sleep(600);
      await pointAt(page, name);
      await sleep(2200);
    },
  },

  // ── Step 13 · A lower price for a while ───────────────────────────────────
  // Edit Bill → the Temporary amount card → Add; then the list behind it.
  lowerprice: {
    route: () => "/Bill",
    async action(page, { story }) {
      const row = `[...document.querySelectorAll(".MuiDataGrid-row")].find(r => r.innerText.includes(${JSON.stringify(story.TEMPORARY_AMOUNT.bill)}))`;
      await clickOn(page, `${row}?.querySelector('button:has(svg[data-testid="EditIcon"])')`);
      await waitForText(page, /TEMPORARY AMOUNT/);
      await sleep(900);
      await typeInto(page, bySelector('input[aria-label="Temporary amount"]'), story.TEMPORARY_AMOUNT.amount);
      await sleep(1700); // the sentence that spells the change out
      await clickOn(page, byText("Add", "[role=dialog] button"));
      await waitForText(page, story.TEMPORARY_AMOUNT.saved); // the amber card
      await sleep(2000);
      await clickOn(page, byText("Cancel", "[role=dialog] button")); // nothing else to save
      await pointAt(page, row); // the list now carries the amount and its months
      await sleep(1800);
    },
  },

  // ── Step 14 · What if? Try a sandbox ──────────────────────────────────────
  // The clip opens INSIDE the sandbox, on November without the gym (the tour
  // brings the page there, see tour.mjs → enterWhatIf). Discard, confirm: the
  // app reloads on the real data, and November's bills are what they were.
  sandbox: {
    restore: false,
    async action(page) {
      await pointAt(page, byText("BILLS", "main p, main span"));
      await sleep(1600);
      await clickOn(page, byText("Discard"));
      await waitForText(page, /Discard the sandbox\?/);
      await sleep(1300);
      await clickOn(page, byText("Discard changes"));
      // The window reloads on the real data. The reloaded Overview opens on
      // the story's own month again (the clip began on November), which is
      // the sign that the NEW page is drawn — the old one loses its banner a
      // moment before it goes.
      await waitForText(page, /You're working on a copy/, { gone: true });
      await waitForText(page, /October 2026/);
      await page.settle();
      await sleep(900);
      await clickOn(page, NEXT_MONTH);
      await waitForText(page, /November 2026/);
      await pointAt(page, byText("BILLS", "main p, main span"));
      await sleep(2400);
    },
  },

  // ── Step 17 · Connect your bank ───────────────────────────────────────────
  // One answer in the inbox: Assign → Groceries → Assign. Both purchases at
  // that shop leave the list and the message names the rule.
  bank: {
    route: ({ checkingId }) => `/Cash?id=${checkingId}`,
    async action(page, { story }) {
      await waitForText(page, /Needs a category/i);
      await sleep(900);
      await clickOn(page, bySelector(`button[aria-label^="Assign ${story.BANK_ASSIGN.merchant} "]`));
      await waitForText(page, /FROM NOW ON/);
      await sleep(900);
      // The Plan item picker: a real press opens it (an MUI Select opens on mouse-down).
      await clickOn(page, bySelector("[role=dialog] [role=combobox]"));
      await sleep(700);
      await clickOn(page, byText(story.BANK_ASSIGN.item, "li[role=option], li.MuiMenuItem-root"));
      await sleep(600);
      // "From now on" is on already; the pointer rests on it for a moment.
      await pointAt(page, bySelector("[role=dialog] input[role=switch]"));
      await sleep(1800);
      await clickOn(page, byText("Assign", ".MuiDialogActions-root button"));
      await waitForText(page, new RegExp(`From now on: ${story.BANK_ASSIGN.merchant} → ${story.BANK_ASSIGN.item}`));
      // The inbox's count: three waited, one is left.
      await pointAt(page, bySelector('[data-testid="bank-inbox-count"]'));
      await sleep(2600);
    },
  },
};
