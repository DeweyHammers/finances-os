# Plan: the phone app (second attempt, Nov 2026)

Agreed with the user on 2026-11-02 after the first attempt (Phase C of
`plans/phone-app-and-sync.md`, branch `android-app`, PR 20) was closed and
deleted: it wrapped the whole desktop renderer in Capacitor and the result
was "the desktop smashed onto a phone" — tables cut off at 412 px, a drawer
as the only navigation, desktop modals. This plan replaces Phase C and the
phone half of Phase D. The desktop renderer is NOT touched by it (one small
main-process change aside, see "Desktop change").

**What the phone writes grew with the bank import (Dec 19 2026).** This
plan's "read-only except transactions" was widened twice, each time on the
user's word in `plans/bank-import.md`: the phone's own `PushDevice` row
(its Notifications switch, 0.23.0), and — since 0.24.0 — the answer to a
bank transaction that waits in the inbox: the transaction, the payee it
names and the `BankRule` the answer teaches, written as one transaction.
The inbox is a block on the Cash tab and in a ledger, and a full-screen
Assign page (`/assign/<id>`); see that plan's "The phone's inbox". Still
desktop only: bank connections, which account is which, and the rules list.

**Revised 2026-11-09** against the desktop work of Nov 6 2026 (version
0.5.0: `DataStore.batch` + `POST /api/batch`, Optimize running by itself
after every input change, the sync timer standing down while writes land,
and the version-bump rule). Nothing in the user's decisions moved. What
changed here: the spike gained a second go/no-go check (see step 1 — it is
now the most important line in this plan), "Data freshness" was rewritten
for the automatic Optimize, the APK follows the version rule, and two risks
were added.

**Resumed and revised 2026-12-05** (the plan was on hold from Nov 10 while
the desktop gained per-week paychecks, the work week, "not charged" payments
and temporary bill amounts — versions 0.6.0 to 0.8.2, schema 2 → 4). The
user's decisions did not move. What changed here:

- **The phone's screens must read three more tables**, or they will show
  different numbers than the desktop. They are read-only inputs to the same
  shared functions:
  - `IncomeOverride` → Overview. Passed as the last argument of
    `computeIncomePerPeriodCents` / `getIncomePaymentsForPeriod`; the pay-week
    card shows the hours label in amber like the desktop's.
  - `BillOverride` → Overview, Plan and Costs. **Every call of
    `getBillAllocationsForBill` / `getBillAllocationCentsForPeriod` must pass
    the rows** (a $0 month has no `BillSplit` rows, so without them the phone
    would show the regular amount); the Bills total sums each bill at the
    viewed month's amount (`billAmountForMonth`); the Plan's envelope label
    uses `billAmountInView`; the Costs page shows the amber "temporary amount"
    line under a bill.
  - `BillNoCharge` → Plan. Feeds `creditBillOccurrenceCents`, so the ⚠ badge
    agrees with the desktop's for a payment marked not charged.
  The parity tests of pieces 5 and 6 get one case each with these rows.
- **Plan screen details from 0.8.1 / 0.8.2:** a group's top-level rows (items
  and subsections) are one list ordered by `sortOrder`
  (`components/budget/group-row-order.ts` is pure and importable); a Bill /
  Personal item shows its source's live name, not `BudgetCategoryItem.name`.
- **Schema gate in practice.** The phone must match the cloud's
  `SchemaVersion` exactly (4 today). So a desktop update that carries a
  migration turns the phone to "Update needed" until a new APK is installed —
  build and install the APK in the same sitting as such a `deploy:prod`.
- **Toolchain, read from Capacitor 9.1.0's own project template** (the
  version current on Dec 5 2026; the docs name no JDK): **JDK 21**, Android
  SDK **platform 37** (compile + target), minimum Android 8 (API 26), Android
  Gradle Plugin 9.4.1, Gradle 9.8.2 (downloaded by the wrapper), Node ≥ 24 for
  the CLI (this PC: 25.6). Release builds run R8; the template's
  `MainActivity` enables edge-to-edge, so the shell pads itself with
  `env(safe-area-inset-*)`.
- **Three deviations from "Architecture" / "Building and installing" below,
  decided while scaffolding piece 2** (the text there is updated):
  1. `phone/` has **no package.json of its own and is not a workspace**. It
     uses the root `node_modules` (same React, MUI, date-fns, `@libsql/client`
     — one copy, so the shared theme and maths cannot split into two module
     instances). Capacitor's packages are root **devDependencies**: Vite
     bundles what the page needs, and devDependencies never enter the
     desktop's `app.asar` nor `deploy:prod`'s dependency check. Hence
     `capacitor.config.ts` sits in the repo ROOT (the CLI reads the
     `package.json` beside its config to find plugins) and points at
     `phone/dist` + `phone/android`. Run `npx cap …` from the root.
  2. APKs land in **`phone/apk/`**, not `dist/`: `nextron build` empties
     `dist/` on every `deploy:prod`, which would delete the APKs and defeat
     the "this version was already built" check.
  3. The key's certificate fingerprint is recorded in
     **`phone/signing-fingerprint.txt`, which is committed** (a fingerprint is
     public — anyone with the APK can read it), instead of a file inside the
     gitignored keystore folder. If the keystore folder is lost, the script
     then cannot quietly make a new key: it stops and says to restore the
     backup. The script also asks `apksigner` who signed the finished APK.
- **New risk: Smart App Control vs. the Android build tools.** Gradle runs
  native programs it downloads itself (`aapt2.exe` from Google's Maven
  repository, extracted into `~/.gradle`). The JDK and the SDK's own tools
  are signed; whether Smart App Control lets `aapt2.exe` run on this PC is
  unknown until the first `npm run phone:build`. If it is blocked, the
  fallback to discuss is building the APK somewhere else (the plan forbids
  only PUBLISHING on GitHub; a build that leaves nothing public is a separate
  question for the user). Piece 2 exists to find this out before any UI.

**Piece 2 status (2026-12-05, branch `phone-toolchain`):** done up to the
toolchain — `capacitor.config.ts`, `phone/` (hello page: version, "Running
as", the page's origin, the WebView's engine), `phone/android/` generated by
`npx cap add android` with version + signing wired into `app/build.gradle`,
`scripts/phone-build.mjs` (`npm run phone:build`, `-- --check` for the
toolchain only), `npm run phone:dev`. The hello page was checked in the
browser at 412×915. **The first APK was built the same day:**
`phone/apk/Finances-OS-phone-0.9.0.apk` — 1.1 MB, package
`app.financesos.phone`, versionCode 9000, target SDK 37, the only permission
INTERNET, signed with the new key (fingerprint `bf8213c9…`, checked by
`apksigner`). The Gradle build took 1 min 51 s including its downloads.
**Smart App Control did not interfere** — the risk above did not happen:
Gradle's own `aapt2.exe` ran. One script bug on the way: under `npm run` the
shell did not find `gradlew.bat` by its bare name in the current folder; the
script now calls it by its full path.

**Installed and opened on the user's phone the same day — piece 2 is done.**
The page showed: Version 0.9.0 · Running as "Installed app (android)" · Page
address **`https://localhost`** (the origin the cloud database will see; the
spike only proved `http://localhost:8890`, so piece 3's first connect on the
phone is still the proof for Turso's CORS from this origin, with
`CapacitorHttp` as the fallback) · Web engine Chrome 158. The page sat clear
of the status bar and the navigation bar with the `env(safe-area-inset-*)`
padding. Text rendered in the phone's own font (Roboto): "Inter" is not
installed on Android, so piece 3 either bundles it or accepts Roboto.
**Samsung's Auto Blocker had to be turned off to install** (Settings →
Security and privacy → Auto Blocker; it refuses every app that does not come
from the Play Store or Galaxy Store). Expect the same for each update unless
the user leaves it off — to be confirmed with the next APK whether it can be
switched back on in between. Still to confirm with the user: the private
backup of `phone/keystore/`.

**Piece 3 status (2026-12-05, branch `phone-shell`, version 0.10.0):** the
shell is built, checked in the browser and **proven on the user's phone the
same day — piece 3 is done.** The trial APK
(`phone/apk/Finances-OS-phone-0.10.0.apk`, 1.2 MB, versionCode 10000)
installed over 0.9.0 as an update (Auto Blocker off again), the user pasted
the URL and token on the phone, and the status line went green: **Turso
answers a page whose origin is `https://localhost`**, so the `CapacitorHttp`
fallback is not needed, and `@capacitor/preferences` and the R8-shrunk
plugins work in the installed app. Not reported either way by the user, so
still to watch with the next APK: the hardware back button, the safe-area
padding, and the saved values surviving an app restart.

- **What exists.** `renderer/app/theme.ts` (the desktop's `createTheme`
  block moved out of `providers.tsx` verbatim; both apps import it).
  `phone/src/data/`: `turso-executor.ts` (moved from the spike),
  `connection.ts` (the whole connection as one plain class, no React, its
  storage and its `open` injected), `settings-storage.ts`
  (`@capacitor/preferences`), `status-words.ts` (the status line's words,
  pure), `ConnectionProvider.tsx` (the 30 s check while the page is visible,
  on `online` and on coming back to the app), `queries.ts` (`useList` on
  TanStack Query). `components/`: `TopBar`, `BottomTabs` (Overview, Plan,
  Cash, Costs), `StatusLine`, `ConnectionGate`. `screens/`: Settings
  (connect form / connection card with Check now and Forget this device, the
  version) and, for the four tabs, a placeholder that says what is coming and
  shows row counts READ THROUGH THE DATA LAYER — the proof on the phone that
  WebView → cloud → `DataStore` works. `use-android-back.ts` gives the
  hardware back button its meaning (Capacitor's core does nothing with it).
- **The schema gate, as built.** `inspectDatabase` reads `SchemaVersion`
  and `sqlite_master` on the BARE connection (SELECTs only). Only an exact
  match builds a `DataStore`, and that store's connection is wrapped by
  `refuseStructureChanges`, which throws on `CREATE` / `ALTER` / `DROP` and
  on a write to `SchemaVersion` — so even a bug cannot make the phone create
  or migrate a database. Every 30 s check re-reads the version, so a desktop
  migration turns an open phone app to "Update needed" by itself. An EMPTY
  database is refused at Connect ("connect the desktop app first") and nothing
  is saved; one that becomes empty later reads "No data".
- **Connect saves nothing unless it worked**: a bad URL, a refused token, an
  unreachable host or an empty database leave the phone as it was, with a
  sentence that never contains the token. A newer / older schema IS saved
  (the values are right; the app just has to be updated).
- **Tests** (generic data, in the root suite): `connection.test.ts` against
  an in-memory `node:sqlite` cloud (start, Connect, every schema case, the
  guard, CRUD through the store with no structure change, a failed request
  vs. an answer from the database, forget, the words) and
  `turso-executor.test.ts` over real Hrana against the sync mock in its child
  process (connect + create / update / delete, the empty cloud left empty,
  offline and back). 604 tests in the whole suite.
- **Browser check at 412×915 against the mock** (`sync-mock` on 18081,
  filled by the new `scripts/phone-fill-mock.ts` from the demo database — it
  refuses any host but 127.0.0.1 / localhost; `--stamp 5` fakes a newer
  schema): Not set up → Connect to an empty mock refused, nothing stored →
  filled → Connected with the counts on all four tabs → reload reconnects →
  mock stopped: Offline with Try again → mock back but empty: No data →
  filled as schema 5: Update needed / Update the phone app → schema 4:
  Connected again → Forget this device (confirm) → Not set up, both stored
  values gone. Tab taps replace the history entry; Settings is the only
  pushed screen and its arrow goes back.
- **Decided on the way.** `react-router` **7** (8 needs React ≥ 19.2.7; the
  repo has 19.2.5 and a React bump would touch the desktop). The four new
  packages (`@capacitor/app`, `@capacitor/preferences`, `react-router`,
  `@tanstack/react-query`) are root devDependencies like Capacitor itself.
  The font stays the phone's own (Roboto). The release build runs R8
  (`minifyEnabled true` in the template); Capacitor's own keep rules protect
  the plugins — both plugin classes and their methods were found in the
  0.10.0 APK. MUI 9 ignores `<Typography color="text.secondary">`; the phone
  uses `sx`. (The desktop has that prop in `BillsOverview.tsx` and
  `PersonalOverview.tsx`, where it likely does nothing — reported, not
  changed.)
- **The user also connected the browser check to the real database** before
  the phone (their own doing, in the Browser pane: Connected, counts shown).
  It proved the schema match early, but it leaves the real token in that
  page's local storage — "Forget this device" there removes it. The rule
  stands for Claude: only the mock in the browser.

**Piece 4 status (2026-12-05, branch `phone-cash`, version 0.12.0):** the Cash
tab and the transaction form are built and checked in the browser against the
mock; the trial APK (`phone/apk/Finances-OS-phone-0.12.0.apk`, versionCode
12000) went to the user's phone, one finding was fixed as 0.12.1 (below), and
the piece merged as PR 44. The desktop half (sync on quit) merged first as
PR 43 (0.11.0).

- **Screens.** `screens/cash/AccountsScreen.tsx` (open accounts with their
  balances and a total; a closed account is hidden) → `LedgerScreen.tsx`
  (`/cash/:accountId`: balance, rows newest first, 60 at a time with "Show
  older") → `TransactionScreen.tsx` (`/transaction/new[?account=…]` and
  `/transaction/:id`, full screen with no tabs or status line under it) with
  `CategoryPicker.tsx` (full-screen list: the Plan's groups, subsections and
  items with what each has available, the desktop's colours).
  `components/AddFab.tsx` is the "+" on every tab and in a ledger, shown only
  while connected; from a ledger the form starts on that account, otherwise
  on the account named "Checking" (else the first open one).
- **The phone writes the desktop's row.** The pure parts of the desktop's
  form moved out of `TransactionFormFields.tsx` unchanged, into
  `renderer/lib/transaction-form.ts` (`stateToValues`, the date rule) and
  `renderer/lib/category-picker.ts` (available per item, the grouped list);
  the desktop component re-exports them. `phone/src/data/transaction-form.ts`
  builds its row through `stateToValues`, and
  `transaction-form.test.ts` pins phone row == desktop row field for field
  (outflow, inflow "Income", an edit that keeps the time of day, a moved
  date, a moved account) on a real `DataStore` over `node:sqlite`.
- **Rows the desktop reads as ISO text.** `DataStore` hands back `Date`
  objects; the desktop's maths gets ISO strings through its HTTP API. The
  phone's `useList` therefore passes every row through JSON (`asApiRows`), so
  `computeAccountBalance`, `computeAvailableByItemId` and the rest see exactly
  the shape they see on the desktop.
- **Different from the desktop on purpose.** (1) A new payee is created on
  SAVE, not when the field loses focus: an abandoned form leaves no stray
  payee. Suggestions are chips under the field (most recently used first
  while it is empty, matches while typing). (2) A failed save keeps the form
  open with the reason and can be tried again; the form is NOT behind the
  connection gate, so a dropped connection never throws away what was typed.
  (3) **No transfers and no balance adjustments**: both are shown in the
  ledger ("Transfer", "Manual Balance Adjustment", no category line) and a
  tap explains that they are changed in the desktop app — a transfer is two
  rows that must stay in step. (4) An inflow has no category field (it goes
  to Ready to Assign) and offers the memo "Income" as a chip, the memo the
  Plan recognises a paycheck by.
- **Back button.** `use-android-back.ts` now has a stack of open layers
  (`useBackHandler(open, close)`): back closes the category picker or a
  confirm dialog before it leaves the screen.
- **Browser check at 412×915** against the mock on its own page,
  **`phone-dev-mock` (port 8891)** — a second Vite server on another origin,
  because the page on 8890 still held the user's real connection and the new
  code can write. `scripts/phone-fill-mock.ts --cash` adds made-up rows for
  everything the Cash tab draws (a second and a closed account, payees, a
  group with a subsection, 84 purchases, a transfer pair, an adjustment, a
  row whose category was deleted). Walked: accounts and totals; ledger paging
  (60 + 33); the transfer and adjustment explanations; the "(deleted)"
  category; Add from a ledger and from a tab (messages for a missing amount /
  category, `1x2.3.456` typed → `12.34`, a new payee, the picker); the saved
  row on top and the balance moved; Edit; Delete behind its confirm; an
  inflow with the Income chip; the mock stopped mid-form → "Not saved. Can't
  reach the database…" with the form intact → mock back → the same Save went
  through. 626 tests in the whole suite.
- **First phone check (0.12.0, same day): installed, one finding** — a gap
  between the Save bar and the keyboard with the form showing through it.
  A sticky element stops at the scrolling area's PADDING, not at its edge,
  so `bottom: 0` left the page's 16px bottom padding under the bar; it only
  shows once the form is taller than the screen, which the keyboard causes
  (reproduced in the browser at 412×500). The bar's `bottom` is now minus
  that padding. Rebuilt as **0.12.1** (versionCode 12001). Check a pinned
  bar in a SHORT viewport from now on, not only at 412×915.
- **For the phone check:** log a purchase, see it in the desktop ledger after
  the desktop's next sync (focus the window, or within a minute); edit and
  delete one; the back button on the picker and the form; the keyboard not
  covering Save. The desktop needs 0.11.0+ installed (`npm run deploy:prod`)
  for sync on quit — without it a phone write made while the PC holds
  unpushed changes is still the conflict the dialog explains.

**Piece 5 status (2026-12-05, branch `phone-overview`, version 0.13.0):** the
Overview tab is built and checked in the browser against the mock; the trial
APK (`phone/apk/Finances-OS-phone-0.13.0.apk`, versionCode 13000) was
installed on the user's phone and confirmed the same day ("Looks right").

- **One copy of the arithmetic.** The desktop Overview's calculations sat
  inside its components. They moved out UNCHANGED into
  `renderer/lib/overview-model.ts` (`computeCashFlow`, `resolvePeriodBills`,
  `describeAllocatedBill` — a bill card's "Due 5th" / "Split · Oct 4th" /
  "Saved $74.60" / "Usually $65.00" lines and the split badge's sentence —
  `computePersonalWeeks`, the three summary totals,
  `effectiveOverviewSettings`); `CashFlowOverview`, `BillsOverview`,
  `PersonalOverview` and `OverviewPage` call them and only draw. No desktop
  behaviour changed: the local lock-in snapshots of the Overview did not
  move. It reaches the installed app with the next `deploy:prod`.
- **The phone's plumbing**, `phone/src/data/overview.ts`: `useOverview(picked,
  today)` reads Bill, BillOverride, Personal, YearlyCost, AppSettings, Income
  and IncomeOverride whole, and the BillSplit rows of only TWO months — the
  viewed one and the one before (which may have saved ahead for this month's
  first pay week); the desktop loads all 36 planned months. `buildOverview`
  hands them to the shared functions and regroups the answers by pay week.
  Nine separate list reads, no batch (the one stall seen in the spike was
  after a batch of reads).
- **It opens on the month of today's pay week, not the calendar month**
  (`monthOfCurrentPayWeek`). A pay week belongs to its payday's month, so on
  the first days of a month, before that month's first payday, today's week
  is the LAST one of the previous month's view. The desktop opens on the
  calendar month and then shows no "NOW" week; the phone's promise is "the
  current pay week first". The picker's line under the month says "Current
  month", "Current pay week" (that case) or "Tap for today".
- **Screen**, `screens/overview/OverviewScreen.tsx` + `WeekCard.tsx`: month
  picker (‹ November 2026 ›, a tap on the name goes back to today); the three
  summary numbers in one row with "Surplus this month" under them; "THIS PAY
  WEEK" = the current week, open; "OTHER PAY WEEKS" in calendar order, each
  one line (dates, "Income $780 · Expenses $405" in whole dollars as on the
  desktop's cards, the surplus), a tap opens one. Open, a week lists its
  paychecks (amber "32 hrs" / "Custom" for a per-week override, also beside
  the dates), expenses by kind, the bill rows with the desktop's lines
  (skipped and not-charged ones dimmed) and the personal rows. A tap on a
  SPLIT bill shows the sentence the desktop keeps in the split badge's
  tooltip. No Optimize, no stale alert, no surplus-target editor. No primary
  income → a message pointing to the desktop's Income page.
- **Parity, pay week by pay week** (`data/overview.parity.test.tsx`, 22
  tests): the desktop's three sections are RENDERED with every BillSplit row
  and read back as text; for each pay week of Oct, Nov and Dec 2026 that
  text must be exactly what the phone's model says (income, expenses,
  surplus; every bill card word for word; every personal card). The fixture
  (`data/overview.fixture.ts`, a made-up household) has an IncomeOverride and
  a BillOverride case, a split, a slice saved ahead, a skipped bill, a
  temporary $0, a second income and a week with a negative surplus. Breaking
  the plumbing on purpose (dropping `occurrenceCoord`, not passing the
  override rows) fails it. `screens/overview/OverviewScreen.test.tsx` (17)
  then pins that the screen prints that model and behaves as described.
  665 tests in the whole suite.
- **Browser check at 412×915, 360×640** on `phone-dev-mock` with
  `npx tsx scripts/phone-fill-mock.ts --cash --overview` (`--overview` swaps
  the tour's bills and incomes for the fixture household, so every case is
  on screen on the real clock): December (current, pay week 1 open, a split
  with last month's savings, a "Custom" paycheck, a temporary amount, a red
  shortfall week), November (the 32-hour week, skipped, not charged, three
  split slices), January; no sideways scroll, no console errors. First look
  found the closed line wrapping ("… · 32 / hrs"): it now shows whole
  dollars and the hours label sits beside the dates.
- **For the phone check:** the numbers of this pay week against the desktop's
  Overview (income, expenses, surplus, each bill); another month through the
  arrows and back with a tap on the month's name; open and close a week; a
  split bill's explanation; the "+" not hiding the last row once scrolled.

**Piece 6 status (2026-12-05, branch `phone-plan`, version 0.14.0):** the
Plan tab is built and checked in the browser against the mock; the trial APK
(`phone/apk/Finances-OS-phone-0.14.0.apk`, versionCode 14000) was installed
on the user's phone and confirmed the same day ("Looks right"). (Piece 5
merged that day as PR 45.)

- **One copy of the arithmetic, again.** The Plan page's calculations sat in
  `BudgetPage.tsx` (the group tree with assigned / activity / the
  rolled-forward Available, the auto-assign inputs, the current pay week,
  "payday pending", the payment windows, the paid / not-charged credit, the
  expected funding, the Sync Plan totals) and in `BudgetTable.tsx` (the ⚠
  badge and its tooltip sentence, the row types). They moved out UNCHANGED
  into `renderer/lib/plan-model.ts`; the page calls them from the same memos
  with the same dependencies and only draws and writes. `buildPlan(rows,
  today)` runs them in the page's order — that is what the phone calls.
  `usePaymentCycle`'s rule is `resolvePayCadence` there, and
  `unifiedGroupRows` moved there too (`group-row-order.ts` imports @dnd-kit,
  which the phone must not bundle; it re-exports it). No desktop behaviour
  changed: the local `BudgetPage.lockin` snapshots (amounts, badges, Sync
  Plan state, the exact Auto-assign writes) did not move. It reaches the
  installed app with the next `deploy:prod`.
- **The phone's plumbing**, `phone/src/data/plan.ts`: `usePlan(today)` reads
  the Plan's groups, subsections and items, EVERY BudgetMonth row and EVERY
  transaction (Available rolls forward from an envelope's first month, and
  Ready to Assign counts them all), Bill, Personal, Income, IncomeOverride,
  BillOverride, BillNoCharge, AppSettings — and the BillSplit rows of two
  months only, the current one and the one before. Most of those lists are
  the ones the Cash tab and the Overview already hold (same resource, same
  query → one cached read). `buildPlanView` then arranges the answer for the
  screen: per group ONE list of rows (items and subsections in the desktop's
  order), each envelope with its label, badge and "not charged" note.
- **The Plan is the current calendar month**, as on the desktop (no picker).
- **Screen**, `screens/plan/PlanScreen.tsx`: Ready to Assign pinned to the
  top (the desktop pill's three states and words; beside it the month and
  the pay week the badges are judged against); one card per group — name,
  what its envelopes hold together, a ⚠ count while any is out of sync —
  that opens and closes; inside, one row per envelope: the desktop row's
  label ("Streaming (
5.00 - 4th)") and Available as the desktop's coloured
  pill (until 0.15.6 also "Assigned $…" for this month; removed on the
  user's request, Dec 6 2026); a subsection is a small heading
  with its own total between the rows where the desktop has it. A row with a
  ⚠ is a button: a tap shows "Out of sync with plan" and the sentence the
  desktop keeps in the badge's tooltip. A payment marked not charged says
  "Not charged · Nov 10" in teal (a tap explains it). No Assign, Auto, Sync
  Plan, Move money, not-charged switch, reorder or add; no groups → "Build
  your Plan", pointing to the desktop app.
- **Parity, envelope by envelope** (`data/plan.parity.test.tsx`, 12 tests):
  the desktop's real Plan page is RENDERED on a fake Refine that returns
  every row, and read back from the screen — each row's label, its Available
  pill, whether it carries the ⚠, the tooltip's sentence (hovered), the
  "not charged" mark, every group's and subsection's total, Ready to Assign.
  All of it must equal the phone's view, in the same order, on seven days /
  households: payday with the paycheck recorded, payday morning without it,
  the BillNoCharge mark taken away, the BillOverride rows taken away, the
  month's last pay week, before the first payday, and the next month (which
  needs the month before's BillSplit rows). The fixture
  (`data/plan.fixture.ts`, the Overview's made-up household plus a Plan) has
  one envelope per case. Breaking the plumbing on purpose fails it: no
  month-before BillSplit rows (1 test), no BillOverride rows (6), no
  BillNoCharge rows (5), only this month's BudgetMonth rows (7).
  `screens/plan/PlanScreen.test.tsx` (16) then pins that the screen prints
  that view and behaves as described. 693 tests in the whole suite.
- **Browser check at 412×915 and 360×640** on `phone-dev-mock` with
  `npx tsx scripts/phone-fill-mock.ts --plan` (the fixture household INSTEAD
  of the tour's Plan, accounts and transactions, carried into December so
  the real clock shows a short envelope, one with extra, a not-charged
  payment and an overspent one): the pinned bar stays put with the rows
  passing under it, both explanations open, no sideways scroll, no console
  errors.
- **For the phone check:** Ready to Assign and a few envelopes' Available
  against the desktop's Plan page; the same envelopes carrying the ⚠, and a
  tap on one against the desktop's tooltip; the order inside a group with a
  subsection; closing and opening a group; scrolling with the bar staying at
  the top.

**Piece 7 status (2026-12-05, branch `phone-costs`, version 0.15.0):** the
Costs tab, the app's own icon and splash screen and the dark status bar are
built; the Costs tab is checked in the browser against the mock, and the
trial APK (`phone/apk/Finances-OS-phone-0.15.0.apk`, 1.7 MB, versionCode
15000) was installed on the user's phone and **confirmed the same day**
("Looks right" — the icon, the splash and the status bar can only be seen
there), with one change asked for, see the end of this block. (Piece 6
merged that day as PR 46.)

- **Costs tab**, `screens/costs/CostsScreen.tsx` + `data/costs.ts`: one card
  per list, each with its count and total in the head, which opens and
  closes it. **Bills** (per month): name, regular amount, "Due 15th", by due
  day; a bill with a temporary amount from this month on carries the
  desktop's amber line under the amount ("$40.00 · Dec 2026 – Feb 2027").
  **Personal** (per month): name, amount and its cadence — "Every Week",
  "Week 2", "Split Monthly" as indigo chips, a plain day as "Due 5th".
  **Yearly costs** (per YEAR): name, amount, "Mar 15", in calendar order.
  Nothing to add, edit or delete; an empty list shows the desktop page's own
  empty-state words; loading = skeleton rows.
- **The totals are the Overview's three summary numbers for THIS calendar
  month** (`billsMonthlyTotal`, `personalMonthlyTotal` with
  `viewPayWeekCount`, `yearlyCostsTotal` from `overview-model.ts`). So the
  Bills total counts a temporary amount, and says so when that makes it
  differ ("Usually $1,180.00 — a temporary amount counts in Dec 2026."); the
  Personal total counts an Every Week amount once per pay week of the month
  and says how many it has. No month picker: the lists do not depend on a
  month, only those two sentences do.
- **One copy of the words.** What the three desktop list pages wrote inline
  (the due day with its ordinal, the temporary-amount line, the cadence and
  whether it is a chip, the yearly date and its sort order, the empty-state
  texts) moved UNCHANGED into `renderer/lib/costs-model.ts`; the pages'
  cells call it and the phone calls it. Checked on the demo app: the three
  pages read as before. No parity test renders the desktop here — the pages
  are a DataGrid, which draws no rows in jsdom — so the chain is:
  `renderer/lib/costs-model.test.ts` (14) pins the words both apps print,
  `phone/src/data/costs.test.ts` (18) pins the lists, their order and the
  totals (required to equal `buildOverview(...).totals` for the same month,
  on three months), `screens/costs/CostsScreen.test.tsx` (16) pins the
  screen. 741 tests in the whole suite.
- **The last placeholder is gone**: `screens/tabs.tsx` and `ComingScreen.tsx`
  are deleted.
- **Icon and splash**, from the logo (`resources/icon.svg` without its
  rounded tile) on the canvas colour `#0f172a`. Sources:
  `phone/assets/*.svg` (README beside them). `npm run phone:assets`
  (`scripts/phone-assets.mjs`) runs `@capacitor/assets` 4.0.0 (a root
  devDependency) and then fixes two things the tool does: it insets the
  adaptive icon's BACKGROUND picture like the foreground, leaving the outer
  sixth of that layer transparent, so the icon XML is rewritten to a solid
  `@color/ic_launcher_background` and the background PNGs are removed; and
  it re-saves `AndroidManifest.xml` reformatted, which is put back. No
  `splash-dark` source (one look; a second identical set would double the
  pictures). The generated files under `phone/android/app/src/main/res/` are
  committed; the build only packs them. The APK grew from 1.3 to 1.7 MB —
  the splash pictures Android 8–11 use.
- **What Android 12+ shows at start** (the user's phone): the system's own
  splash, an icon on one colour. `styles.xml` → `AppTheme.NoActionBarLaunch`
  sets `windowSplashScreenBackground` = `@color/canvas` and
  `windowSplashScreenAnimatedIcon` = `@drawable/splash_icon` (the icon's
  foreground with the same 16.7% inset, or the system's round cut would clip
  the shield). Read from core-splashscreen 1.2.0's own resources: on API 31+
  its `Theme.SplashScreen` hands exactly those two values to the system, and
  the default icon is otherwise Android's generic one. Confirmed in the
  built APK with `aapt2 dump resources`.
- **Status bar = canvas.** The page already drew under the status bar
  (edge-to-edge, the top bar's own colour), so the bar's COLOUR was right;
  what was wrong is what Capacitor's SystemBars plugin does by default
  (read in its source, `@capacitor/android` 9.1.0): the clock and icons
  follow the PHONE's light / dark mode — dark icons on the app's dark bar
  while the phone is in light mode — and the window behind the WebView is
  the theme's default, white in light mode. Now `capacitor.config.ts` →
  `plugins.SystemBars.style: "DARK"` (light icons, always),
  `initialViewportFitValueHint: "cover"` (no padded first frames) and
  `android.backgroundColor: "#0f172a"`; `AppTheme.NoActionBar` has
  `android:windowBackground` = `@color/canvas`. The colour is written in
  four places that must agree (listed in `phone/assets/README.md`).
- **Browser check at 412×915 and 360×640** on `phone-dev-mock` with the
  `--plan` household (its bills include a temporary amount for December):
  the three cards with their totals, both sentences, a card closing and
  opening, no sideways scroll, no console errors.
- **For the phone check:** the new icon on the home screen and in the app
  drawer; the splash (logo on dark, no white flash before the page); the
  clock and status icons light and readable on every tab, also with the
  phone in LIGHT mode; the Costs tab's totals against the desktop Overview's
  three tiles for this month, and a bill with a temporary amount if there
  is one.

**Piece 7, after the phone check (2026-12-05, version 0.15.1):** the user
confirmed 0.15.0 on the phone ("Looks right") and asked for one change: **the
Plan is the home page, and Plan and Overview swap places.** The tabs are now
Plan · Overview · Cash · Costs; the app opens on the Plan (`#/`), the Overview
is `#/overview` (the old `#/plan` falls through to the start page), and
Android's back button on any other tab goes to the Plan, on the Plan it sends
the app to the background. Checked in the browser; shipped as 0.15.1 with the
rest of piece 7. "Screens" below still numbers the Overview first — its
descriptions are unchanged, only the order and the start page moved.

**After piece 7: the field being typed in stays above Save (2026-12-05,
branch `phone-memo-keyboard`, version 0.15.2).** User report from the phone
with 0.15.1: tapping Memo in the transaction form opens the keyboard, and the
keyboard plus the Save bar cover the field until the page is scrolled by
hand. Cause: the WebView scrolls a focused field into the scrolling area, but
the Save bar is sticky ON TOP of that area's bottom edge, so a field low on
the form lands exactly behind it. Fix: `screens/cash/use-keep-field-visible.ts`
— while a text field of the form has the focus, on the focus itself and on
every change of the page's size (window, visual viewport, and the scrolling
area's own height through a ResizeObserver: the keyboard opening is one of
those), it scrolls `main` just far enough for the field's whole box to sit
12px clear of the bar. A field that is already clear is not moved; date
fields and the bar's own button are left alone. 11 tests
(`use-keep-field-visible.test.tsx`); checked in the browser by typing in Memo
and then shrinking the page to 412×500, ×380 and ×360 (the field ends 12px
above the bar each time) and by moving the focus to Memo in the short page.
The keyboard itself can only be checked on the phone: **the user confirmed
it there with the 0.15.2 APK the same day ("Works").**

## Spike results (step 1)

**Against the mock — done 2026-11-09, branch `phone-spike`.**

- **(b) Cloud → desktop.** Two tests in `main/sync.routes.test.ts` ("a phone
  that writes straight to the cloud"): a row written by `@libsql/client/web`
  over Hrana is pulled by `POST /api/sync/now` with no conflict, no
  `GET /export` (the copy is not fetched again) and no `.bak`; an interactive
  transaction commits and a rolled-back one leaves nothing; this PC's next
  save then pushes cleanly and the phone reads it back. The same phone write
  while this PC holds an unpushed row is `SYNC_CONFLICT`, and `keep: "cloud"`
  keeps the phone's row (the PC's goes to the `.bak`).
- **(a) Phone → cloud, in a real browser.** `phone/spike/` (page on
  `http://localhost:8890`, `.claude/launch.json` → `phone-spike`; the mock is
  `sync-mock` on 18081) runs the shared `DataStore` unchanged on
  `turso-executor.ts`: list, create (one INSERT … RETURNING), update (one
  UPDATE … RETURNING) and remove (BEGIN, DELETE … RETURNING, COMMIT as one
  Hrana interactive transaction) all work cross-origin; 22 counts in one
  `client.batch` is one request.
- **The mock had to learn two things** (`tests/helpers/libsql-sync-server.ts`):
  CORS (a browser page is another origin; the plan's first draft assumed it
  already answered preflights — it did not) and Hrana **streams with a
  baton** (an interactive transaction spans several HTTP requests; the mock
  used to close the session after every request).
- **Found: the schema gate must run BEFORE the data layer sees the
  connection.** `DataStore` calls `prepareDatabase` on first use, which
  creates the whole schema in an empty database and stamps a newer
  `SchemaVersion` into an older one. Right for the desktop's own file; on a
  phone it would build tables in a mistyped database or "migrate" the cloud
  behind the desktop's back. The spike page checks on the bare connection —
  no tables, or a version other than `SCHEMA_VERSION` → stop, nothing written
  — and only then constructs the store (the check is then a no-op). The
  phone's `connection.ts` must do the same; verified in the browser with the
  mock stamped as version 2 (writes stayed disabled).

**Against the user's Turso database — PASSED 2026-11-09** (the user pasted
the URL and token into the spike page; the installed desktop app, 0.5.0, was
open and "Synced"; the test row was a **payee** "Phone spike test …" — a
payee touches no balance, plan or bill, so it replaced the test transaction
this plan first named):

| Step | Result |
| --- | --- |
| Browser → Turso, cross-origin (page origin `http://localhost:8890`) | Works. Turso answers the preflight; no CapacitorHttp route needed for a browser origin (the WebView's `https://localhost` is still to be seen on the phone). |
| Speed | ~50 ms per request once connected (first request ~300 ms); 22 statements in one `client.batch` = one ~57 ms request; create 94 ms, update 122 ms, remove (interactive transaction, 3 round trips) 388 ms. |
| Schema gate | Cloud 1 = build 1; the store's first use wrote nothing. |
| Phone add → desktop | The desktop's next timed sync pulled the row: state `synced`, no conflict, no copy fetched again (its API listed the payee, count 39 → 40). **The go/no-go holds on real Turso.** |
| Desktop write on top | The user renamed the payee on the desktop; its push went through, `pendingChanges` 0, no conflict. |
| Desktop → phone | The page then read the desktop's new name and renamed it again (update), then removed it (transaction). |
| Phone delete → desktop | Gone from the desktop's copy after its next sync (count back to 39), still `synced`. |

Two things the live run turned up:

- **The desktop does not show what a sync pulled.** The row was in the
  desktop's database within a minute, but the open page kept its old list
  (the user looked and did not see it): nothing invalidates Refine's caches
  when a background sync brings frames in — until now only this PC ever
  wrote. With a phone this is a real gap. **FIXED the same day (0.5.1,
  ahead of piece 4):** the sync status carries `remoteChanges`, which the
  main process raises only when a sync brought in rows this PC did not
  write (`PRAGMA data_version` differs across the sync); `SyncPullRefresh`
  in the renderer invalidates every active query when it rises; and the
  window regaining focus now asks for a sync at once (at most every 10 s).
  Pull cadence is otherwise unchanged: 60 s while idle, 3 s after a local
  save, a click of the sync dot. Checked in the browser against the mock: a
  row added by "another device" showed 116 ms after focus, and a delete
  with no focus at all showed after 36 s (worst case ~90 s: the 60 s timer
  plus the 30 s status poll). See CLAUDE.md → Sync → Renderer.
- **One 20-second stall, cause unknown.** The first request after the
  bundled `client.batch(…, "read")` took 20.05 s (the same step took 45 ms
  on the mock); everything before and after was ~50 ms. It may be Turso
  holding the read batch's stream, or a one-off. To repeat before the
  Overview's bundled read is built on `client.batch` (piece 3): run the read
  checks several times, with and without the batch first.

## Decisions (user, 2026-11-02)

| Decision | Choice |
| --- | --- |
| How the app reaches the phone | **APK built on the dev PC**, uploaded to the user's Google Drive, downloaded and installed on the phone. **Nothing on GitHub**: no Pages, no Releases, no workflow artifacts (the releases were removed on 2026-10-30 and stay removed). |
| Where the code lives | `phone/` in this repo (public; it holds UI and the shared maths, never data). |
| What it does | **Transactions are the one writable thing** (add, edit, delete). Everything else is **read-only**: Overview, Plan, account balances, and one Costs page with Bills / Personal / Yearly costs. Purpose: pull out the phone at work or at home to check the plan or show the weekly allowance, and log purchases. |
| Connectivity | **Online only.** The phone reads and writes the user's Turso database directly; no local database, no sync engine, no conflict handling on the phone. Follows from the scope: a read-only app with nothing to show offline. |
| Look | Dark theme and the desktop's palette, fonts and section colours, but a **phone-native UI** (bottom tabs, lists, full-screen forms, 44 px targets). Layout details are Claude's call; keep it plain. |
| Status line | The same bottom status line as the desktop sider, with phone words (see "Connection status"). |
| Start page | **Overview.** |
| Add button | One floating "+" on every tab. Defaults to the Checking account; inside an account's ledger it defaults to that account. |

## Screens

Four bottom tabs + a top bar (title, gear → Settings). MUI `BottomNavigation`,
safe-area aware. Android's back button pops the in-app history.
**Since 0.15.1 (user decision, Dec 5 2026) the tab order is Plan · Overview ·
Cash · Costs and the app starts on the Plan**, not on the Overview as written
below.

1. **Overview** (start, read-only). The current pay week first and expanded:
   income, bills due (with the desktop's split/skip subtitles), personal
   allowances, surplus. The other weeks of the month collapsed to one line
   each (income · expenses · surplus), tap to expand. Month picker in the
   title row. The three summary numbers (Bills / Personal / Yearly) as one
   compact row. **No Optimize, no stale alert, no surplus-target editor.**
   (Since Nov 6 2026 the desktop re-plans by itself ~1 s after any bill /
   personal / income / settings change, so the `BillSplit` rows the phone
   reads are normally current; the phone never writes one of those inputs,
   so it can never make the plan stale itself.)
2. **Plan** (read-only). Ready to Assign sticky at the top. Groups as
   collapsible sections; each item one row: name, assigned, available, the
   same ⚠ badge via the shared `evaluatePlanSync`. **No assign, no Auto,
   no Sync Plan, no reorder, no add.**
3. **Cash** (the writable tab). Account list with balances (Checking,
   Savings…; closed accounts hidden). Tap → the ledger as a list, newest
   first: payee + category on the left, amount on the right (outflow red,
   inflow green), memo + date as the secondary line. Tap a row → Edit
   (full-screen form) with Delete behind a confirm. The "+" opens Add as a
   full-screen form: amount with an **outflow / inflow toggle**, payee
   (autocomplete over existing payees; a new name creates a Payee like the
   desktop does), category (the Plan items grouped), memo, date (today),
   account (preselected). **No add/edit/close account, no adjustments UI**
   (`isAdjustment` rows display, are never created here).
4. **Costs** (read-only). Three sections — Bills (name, amount, "Due 15th"),
   Personal (name, amount, cadence), Yearly costs (name, amount, month) —
   each with its total. **No editing.**
5. **Settings** (gear). Connection: paste the Turso URL + token (same two
   values as the desktop), Connect / Forget; app version; link to nothing
   public. That is all of Settings.

Loading = skeleton rows, never half a toolbar. Empty states reuse the
desktop's words.

## Architecture

```
capacitor.config.ts     # repo ROOT (see the Dec 5 revision): webDir phone/dist, android phone/android
scripts/phone-build.mjs # npm run phone:build
phone/
  index.html, vite.config.ts, tsconfig.json   # no package.json: the root's node_modules
  signing-fingerprint.txt                     # committed; written by the first build
  src/
    main.tsx            # React root, MUI ThemeProvider (theme from renderer/app/theme)
    App.tsx             # tabs + routes (react-router, hash history)
    use-android-back.ts # the hardware back button (@capacitor/app)
    data/
      turso-executor.ts # SqlExecutor over @libsql/client/web (Hrana over HTTPS)
      connection.ts     # connect / forget / check, the schema gate, the DataStore (no React)
      settings-storage.ts, status-words.ts   # @capacitor/preferences; the status line's words
      ConnectionProvider.tsx, queries.ts     # the React side: status polling, useList
    screens/            # Overview, Plan, Cash (Accounts, Ledger), Costs, Settings
    components/         # BottomTabs, TopBar, StatusLine, ConnectionGate, AddFab, TransactionForm, …
  android/              # Capacitor project (generated once, committed)
  keystore/             # GITIGNORED — the release key lives only on the dev PC
  dist/, apk/           # GITIGNORED — Vite's output, the finished APKs
```

- **Stack.** Vite + React 19 + MUI 9 (same major versions as the renderer),
  react-router (hash history — Capacitor serves files), TanStack Query for
  caching/refetch (Refine is not used: its hooks and simple-rest add weight
  the phone does not need). Capacitor (current major) wraps the `dist/`.
- **Shared code, imported directly, never copied:** `renderer/lib/`
  (`pay-period-utils`, `budget-utils`, `budget-display`, `cycle-utils`,
  `cents`, `date-utils`, `constants` — all pure TypeScript, only `date-fns`
  outside), `shared/data/` (`DataStore`, `schema`, `coerce`, `transfer`'s
  `schemaVersionGate`). The MUI theme object moves from `renderer/app/
  providers.tsx` into `renderer/app/theme.ts` (an extraction, no change) so
  both apps import the same palette. Phone screens do their own layout; the
  numbers come from the same functions the desktop calls.
- **Data path.** `turso-executor.ts` implements `SqlExecutor.exec(sql,
  params)` with `@libsql/client/web`'s `createClient({ url, authToken })`.
  The store's `BEGIN` / `COMMIT` / `ROLLBACK` cannot be sent as statements
  over stateless HTTP, so the executor maps them to a Hrana **interactive
  transaction** (`client.transaction("write")` → `tx.execute` → `tx.commit()`
  / `tx.rollback()`); statements outside a transaction go through
  `client.execute`. `RETURNING` works on Turso as it does on libsql. The
  `DataStore` then runs unchanged: same validation, same cuids, same
  millisecond dates, same Income/Category rules (unused by the phone but
  present). The store's write rules are now `applyCreate` / `applyUpdate` /
  `applyRemove`, shared by the single calls and `DataStore.batch`: a plain
  create or update is ONE autocommitted statement (`client.execute`), while
  `remove`, `batch`, an Income write and the AppSettings upsert run inside
  `BEGIN … COMMIT` — so on the phone, Add and Edit are one round trip and
  Delete is the interactive-transaction path (the spike must exercise both).
  The phone has no bulk write, so it does not need `batch`; if one ever
  appears it goes through `store.batch`, never a loop.
  Reads for a screen are bundled into one `client.batch` where it
  matters (the Overview needs settings, incomes, bills, splits, personals,
  yearly costs, budget items, assignments and the month's transactions).
- **CORS.** The Capacitor WebView's origin is `https://localhost`; a fetch
  to `*.turso.io` is cross-origin. If Turso's Hrana endpoint does not send
  permissive CORS headers (unverified — step 1 checks), route the client's
  `fetch` through `@capacitor/core`'s `CapacitorHttp`, which performs the
  request natively and is not subject to CORS. The browser dev check
  (below) runs against the sync mock on `127.0.0.1`, which does send them.
- **Settings storage.** URL + token in `@capacitor/preferences` (app-private
  storage on the phone; the user's own device). The token never appears in
  logs or screens. Forget deletes both and clears the query cache.
- **Schema gate — before the store exists** (see "Spike results": the
  store's first use would otherwise create or stamp the schema). On connect and once per app start the phone reads
  `SchemaVersion` and compares it with its own `SCHEMA_VERSION`. Cloud
  newer → read-only with "Update the phone app" (the desktop was updated
  first); cloud older → "Update the desktop" and read-only too. Same rule
  and words as the desktop's `schemaGate`.

## Data freshness, and the one desktop change

The phone shows what the cloud holds, i.e. what the desktop last **pushed**.
The desktop pushes 3 s after the LAST write of a burst (`noteLocalWrite`;
the 60 s timer stands down while writes are landing) and every 60 s while it
is idle (`main/sync.ts`).

**The rule that makes a phone safe (and the one way it breaks).** libsql
refuses a push when the cloud moved on while this PC had unpushed frames —
that is the desktop's "Needs your choice" conflict, and neither answer
merges: "Use the cloud's copy" drops the PC's unpushed rows into a `.bak`,
"Keep this PC's changes" REPLACES the cloud's rows, which would erase the
transactions the phone logged (they survive only in the `.bak` it names).
So: a phone write is harmless whenever the desktop has nothing unpushed (its
next sync just pulls the row), and a conflict whenever it does. The phone
cannot avoid it from its side; the desktop must not leave unpushed frames
behind. Since Nov 6 2026 there are more of those than "a save in the last
3 s":

- An edit to a bill / personal / income / setting is followed ~1 s later by
  the automatic Optimize (one batch, ~2 s), then the 3 s pause, then the
  push — the PC is "dirty" for roughly 6 s after such an edit, not 3.
- The runner's start-up check (1.5 s after the window opens) may write a
  re-plan nobody asked for: an edit whose run did not finish last time, or
  the horizon's new last month at a month rollover. It runs AFTER
  `initSync()`'s first sync, so it never conflicts with what the phone
  wrote while the PC was off — only with a phone write in the few seconds
  between that re-plan and its push.
- Closing the app inside either window, or working offline, leaves the
  frames unpushed until the next start, whose first sync pushes them — the
  conflict, if the phone wrote in between.

**Built 2026-12-05 as desktop 0.11.0 (branch `sync-on-quit`), ahead of the
phone's first transaction:** `hasUnpushedChanges()` + `syncBeforeQuit()` in
`main/sync.ts`, the `before-quit` hold in `main/main.ts`, four tests, and the
phone sentence in the conflict row and both confirm dialogs. It takes effect
on the PC with the next `npm run deploy:prod`.

**Desktop change (small, in `main/main.ts` + `main/sync.ts`; its own PR with
piece 4):** on `before-quit`, when sync is configured and
`pendingChanges > 0`, hold the quit (`event.preventDefault()`), run one
`syncNow()` bounded by ~5 s, then quit. Pinned by a test in
`main/sync.routes.test.ts`. A re-plan the runner had not started yet is not
lost: the next start's check finds the baseline differs and plans it, after
the pull. Until then the phone shows the edited bill with the previous plan
— stale by one re-plan, never wrong data. What remains is "the PC was
offline when it closed and the phone wrote before it came back": the
existing conflict screen, where **"Use the cloud's copy" is the answer that
keeps the phone's transactions** (piece 4 adds that sentence to the dialog
once a phone exists).

Not assumed, to be PROVEN in step 1: that a row the phone writes over Hrana
(plain SQL to the cloud) reaches the desktop's synced copy through an
ordinary pull. Every Hrana write the desktop makes today (first upload,
Keep, Import, settling a conflict) is followed by throwing the copy away and
bootstrapping it again, and the tests' "second device" is another
frame-pushing libsql copy — so "SQL write on the cloud, then an incremental
pull on the PC" has never run against Turso. The mock harvests a Hrana
write's WAL frames into its frame log, so it will pass there; the Nov 6
single-device conflict is the reminder that Turso's server is not the mock.

## Connection status

Same place (bottom of the screen, above the tabs), same dot, same colour
language as `components/layout/ConnectionStatus.tsx`, but the phone has no
local copy, so the states are about the connection, not a sync:

| Phone state | Colour | When |
| --- | --- | --- |
| Not set up | grey | no URL saved (the line is hidden on the desktop; on the phone it is the hint to open Settings) |
| Connecting… | amber | a request is in flight after a cold start or a failure |
| Connected | green | the last request succeeded; detail line: "Checked 12 s ago" |
| Offline | red | the last request failed; writes are disabled, the Add button greys out; retried every 30 s and on `online` |
| Update needed | red | schema gate |

Mechanics: `connection.ts` keeps `lastOkAt` / `lastError` from every query and
checks every 30 s while the page is visible (`visibilitychange`, which the
WebView fires when the app goes to the background and comes back; the check
runs at once on return and on `online`). The check is not a bare `SELECT 1`:
it re-reads `SchemaVersion`, so it is also what notices a migrated cloud. An
emptied database shows as a sixth wording of the gate, "No data". `GET /api/sync` has no counterpart; the phone
asks the cloud, not a server.

## Building and installing (user + script)

One-time, on the dev PC (both installers are signed, so Smart App Control
allows them; the versions are what Capacitor 9.1.0's project asks for —
`npm run phone:build -- --check` reads them from `phone/android` and says
what is missing):

1. **JDK 21** (Eclipse Temurin; its installer can set `JAVA_HOME`).
2. Android **command-line tools** (not Android Studio — Capacitor's docs ask
   for Studio, but only to edit and run the project; the build is plain
   Gradle), unpacked to `%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest`,
   then `cmdline-tools\latest\bin\android.exe sdk install "platform-tools"
   "platforms/android-37.0" "build-tools/37.0.0"`, which asks for the
   licences. (Command-line tools 24, Dec 2026: `android sdk` replaced
   `sdkmanager`, package names use `/` instead of `;`, and platform 37's
   folder is `android-37.0`.) No environment variable is needed: the script
   finds the JDK under `C:\Program Files\Eclipse Adoptium` and the SDK in
   that default folder, and passes both to Gradle.

**Installed on the dev PC on 2026-12-05** (by Claude, on the user's OK):
Temurin JDK 21.0.13 through `winget`; command-line tools 24.0
(`commandlinetools-win_latest.zip` from `dl.google.com`, 141.5 MB);
platform-tools 37.0.3, platform 37.0 r2, build-tools 37.0.0.

By the script (`npm run phone:build` → `scripts/phone-build.mjs`):

1. `vite build` → `phone/dist`; `npx cap sync android`.
2. First run: create `phone/keystore/finances-os-phone.jks` with a generated
   password stored beside it (both gitignored; `.gitignore` extended FIRST)
   and print a loud note: back this folder up privately — a lost key means
   the next APK cannot update the installed one (uninstall = the phone's
   settings are lost; no data lives on the phone).
   (The launcher icon and the splash pictures are NOT made here: they are
   committed under `phone/android/app/src/main/res/` and come from
   `npm run phone:assets`, run only when the logo changes — piece 7.)
3. `gradlew assembleRelease` signed with that key →
   `phone/apk/Finances-OS-phone-<version>.apk` (the version from the root
   `package.json`; `versionCode` derived from it so Android accepts it as an
   update). The desktop and the phone share that ONE version, and the
   version rule of Nov 6 2026 applies to the APK too: bump it
   (`npm version X.Y.Z --no-git-tag-version`) in the same commit as the
   change, before building. The script refuses to build when an APK with
   this version already exists in `phone/apk/` — two different APKs with one
   version cannot be told apart on the phone, and Android would not install
   the second over the first as an update.
4. Refuse if the keystore fingerprint differs from the one recorded in
   `phone/signing-fingerprint.txt` (committed), or if that file exists and
   the keystore does not (a rebuilt key would not install over the existing
   app). `apksigner verify` then confirms the finished APK carries that key.

By the user, each time: upload the APK to Google Drive, open it on the phone,
Install. First time only: allow installs from Drive ("Install unknown apps"),
and Play Protect may ask once ("Install anyway"). Later builds install as
updates with one tap. `adb` is NOT needed; it is only useful for reading the
app's logs over USB if something crashes (`adb logcat`), and Claude walks the
user through it if that day comes.

## Checking it without a phone

- **`npm run phone:dev`** — Vite on port 8890 at 412×915 in the browser,
  connected to the sync mock (`npx tsx tests/helpers/libsql-sync-server-child.ts
  --port 18081`; since the spike it answers CORS preflights and keeps Hrana
  streams open, which a browser page needs) filled with the demo tour's FAKE data
  (`scripts/demo/`). dev.db and PROD are never opened. Every screen is
  walked here before an APK is built. **Never type the user's real Turso URL
  or token into the browser check**; the real database is for the phone.
  Since piece 4 the page can WRITE, so the check runs on `phone-dev-mock`
  (port 8891, its own origin and therefore its own saved connection) and the
  mock is filled with `npx tsx scripts/phone-fill-mock.ts --cash` (add
  `--overview` for the Overview tab's made-up household — one of every case
  it draws — instead of the tour's bills and incomes; `--plan` for the Plan
  tab's — that household plus envelopes, assignments and a ledger, instead
  of the tour's Plan, accounts and transactions).
- **Parity tests** (`phone/src/**/*.test.tsx`, Vitest, generic data): for a
  fixture month the Overview screen shows the same income / bills / surplus
  per week as `OverviewPage`'s numbers from the same functions; the Plan
  screen the same available per item and the same ⚠ set as
  `evaluatePlanSync`; Add writes exactly the row `AddTransactionModal` would
  (same keys, same cents, same date encoding). Run in the root suite and the
  pre-push hook. The desktop's existing tests and the local lock-ins guard
  that the desktop is unchanged (the theme extraction is the only shared
  edit).
- A trial APK on the user's phone before each PR merges, from the first PR
  on, since the Gradle build and the WebView are the two things the browser
  cannot prove.

## Order of work

| # | Piece | Done when |
| --- | --- | --- |
| 1 | **Spike** (½–1 day, throwaway except the test). **(a) Phone → cloud:** `@libsql/client/web` from a Vite page against the sync mock and, once, against the user's own Turso database (the user pastes the values into the running page, never into a file): `SELECT count(*)` works, a single `INSERT … RETURNING` works, an interactive transaction (`DELETE … RETURNING` inside BEGIN/COMMIT) works, CORS headers observed and recorded here. **(b) Cloud → desktop, the go/no-go:** a new test in `main/sync.routes.test.ts` — a row written to the mock by `@libsql/client` (Hrana) is pulled by `POST /api/sync/now` with no conflict and no re-bootstrap, and the same write while this PC has an unpushed row IS the conflict. Then the same thing live: with the installed desktop app open and showing "Synced", the spike page adds one test transaction to the user's Turso database; the desktop's next sync must show it, stay "Synced", and a save on the desktop afterwards must push cleanly. The test transaction is deleted from the desktop at the end. | (a) proven, or the CapacitorHttp route chosen. (b) proven on Turso — **if the desktop conflicts or cannot pull a Hrana write, stop**: the fallback to discuss is a desktop rule "the cloud moved and this PC has nothing unpushed → fetch the copy again by itself", before any phone UI is built. |
| 2 | Toolchain: the user installs JDK + command-line tools; `phone/` created with Capacitor; `npm run phone:build` produces a signed APK of a hello-world page; installed from Drive on the phone. | An app icon on the phone that opens. Keystore backed up by the user. |
| 3 | Shell: theme extraction (`renderer/app/theme.ts`, desktop unchanged), bottom tabs, top bar, status line, Settings (connect / forget), schema gate, the executor + store + hooks. | Connected to the mock in the browser check and to Turso on the phone; status line green. |
| 4 | Cash: accounts with balances, ledger list, Add / Edit / Delete transaction (full-screen forms), the FAB on every tab. **Desktop change: sync on quit** (own small PR, with the "Use the cloud's copy keeps the phone's transactions" line in the conflict dialog). | A purchase logged on the phone appears in the desktop ledger after its next sync; parity test for the written row; closing the desktop right after an edit leaves `pendingChanges` at 0. |
| 5 | Overview (read-only), month picker. | Parity test per pay week. |
| 6 | Plan (read-only) with ⚠. | Parity test for available + badges. |
| 7 | Costs page; icon + splash from the logo (`@capacitor/assets`); status-bar colour = canvas. | First "real" APK the user keeps. |

Each piece is its own PR, checked in the browser at 412×915 and with a trial
APK on the phone before it merges. CLAUDE.md gets a "Phone app" section with
piece 3; `docs/index.html`'s "phone app coming soon" note stays until the
user decides what, if anything, to say publicly.

## Not in this plan

Offline use or a local database on the phone; editing bills, personals,
yearly costs, income, settings or the plan from the phone; Optimize;
Statistics; Sandbox; backups/export; a Play Store listing; an iOS build;
distributing the APK to anyone else.

## Risks

- **A Hrana write pulled by the desktop's synced copy** — unverified against
  Turso until the spike, and the assumption the whole design rests on.
- **Conflicts on the desktop cost phone data if answered wrong.** A conflict
  already happened with ONE device (Nov 6 2026, after a long multi-push
  Optimize; the batch write made pushes small since). With a phone, "Keep
  this PC's changes" erases what the phone logged since the last pull.
  Mitigations: sync on quit, small pushes, the dialog's wording, and the
  `.bak` every resolution writes.
- **Turso CORS / Hrana from a WebView** — unverified until the spike.
- **Capacitor + JDK + SDK versions** — fixed by the Capacitor major chosen in
  step 2; Gradle downloads ~1 GB on the first build.
- **Read volume** — the Overview reads ~9 tables per month; one `batch`
  round trip (~100–300 ms on mobile data) is the target, not nine.
- **Turso free tier** — the same database the desktop uses; the phone adds a
  handful of requests per open. Well inside the free row-read allowance.
- **Lost keystore** — covered by the fingerprint check and the backup note.
