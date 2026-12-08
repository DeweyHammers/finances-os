# Plan: bank import ("assign once, never again"), Dec 2026

Started with the user on 2026-12-08. **Status: a first draft for discussion.
Nothing here is built, and only the section "Decided" is agreed.** Everything
under "Proposed" is the assistant's design and waits for a yes or a change.

The repo is public: this file names no bank, employer, person or amount of
the user's. Examples are made up ("Corner Market", "Alex"). The user's bank is
one of the large US banks that connect through OAuth (a login on the bank's
own page); which one is in the session notes, not here.

**Spike, check 1 — status 2026-12-08 (branch `bank-import`):** the user said
yes to the spike. `cloud/spike/bank-check.mjs` is written (plain Node, no
dependencies, Plaid only): `connect` gets a link to the connector's own
hosted page and saves the read-only token, `check` asks what changed and
prints **counts only** (names and amounts only with `--show`), `watch`
repeats it, `report` says how often the connector read the bank and what the
pending → posted hand-over looked like, `disconnect` ends it. Keys, token and
downloaded transactions live in `cloud/spike/.secrets/` (gitignored). The
request and response shapes were read from Plaid's own docs that day; the
script was run through every command against `cloud/spike/fake-plaid.mjs`
(made-up data — it proves the script's plumbing, not Plaid's behaviour).
**Not yet done: the real run**, which needs the user's connector account.
Still open from the reading: Plaid's help-centre pages on the Trial plan
refused an automated read, so its terms are confirmed at sign-up; and the
docs do not say whether a bank with its own login page needs a registered
redirect address when the hosted page is used (the script takes an optional
`redirectUri` for that case).

## Why

The user never connected a bank to a budgeting app again after YNAB: every
imported transaction had to be given a category by hand, which defeated the
purpose. The goal here is the opposite. **A transaction is assigned by hand
the first time its merchant shows up, and never again.** The app then keeps
itself up to date while the PC is off, and the phone says so.

## Decided (user, 2026-12-08)

1. **Free.** No paid connector, no paid hosting.
2. **Checked more than once a day.**
3. **The phone notifies when a transaction reaches the app**, the same day the
   purchase shows up in the bank's own site. The bank's own alerts arrive in
   one batch around 4–5 am; that is exactly what is NOT wanted.
4. **Learned assignment.** The first time a bank item appears the user picks a
   Plan item for it; the same bank item is assigned by itself from then on.
5. **The paycheck is labelled Income by itself.**
6. **Person-to-person payments** (sent from the bank's app) go to the Plan
   item of the person they were sent to.
7. **A small free cloud job is acceptable**, as is the phone checking in the
   background.
8. **Rows the import added are marked as such** ("use your best judgment" on
   how).
9. Edge cases the user named: the bank changing a merchant's name (match as
   close as possible), and a transaction that was already typed in by hand
   being added a second time.

## What "as soon as" can mean (checked 2026-12-08)

No free connector is real time. The two candidates:

| | Plaid, Trial plan | Teller, developer tier |
|---|---|---|
| Cost | Free, real data, up to 10 connections | Free, reportedly up to 100 connections |
| Checks the bank | About 1–4 times a day, by bank | Several times a day, no fixed schedule, at least once per 24 h |
| Tells us about new data | Webhook `SYNC_UPDATES_AVAILABLE` | Webhook `transactions.processed` |
| Pending → posted | The pending one is removed and a new one added that points back at it | Same id, or a new one when it changed a lot |
| The user's bank | Reachable on Trial per Plaid's help centre | Listed on Teller's home page |

So a purchase reaches the app **within hours, not seconds**. Plaid's
on-demand refresh is a paid add-on and is not counted on. How often the
user's bank really updates is unknown until a live connection has run for a
few days: that is the first thing the spike measures.

Because the bank finalises ("posts") purchases overnight, the import takes a
transaction **when it first appears as pending** and updates the same row when
it posts. Waiting for "posted" would reproduce the 4 am batch.

These facts come from web searches on 2026-12-08, partly from third-party
pages. Prices and limits are confirmed on the official pages in the spike.

## Proposed: how it fits together

```
bank ──▶ connector ──webhook──▶ cloud job (the user's own free account)
                                  1. ask the connector what changed
                                  2. match: already here? → a rule? → inbox
                                  3. write the rows to the user's Turso database
                                  4. push a notification to the phone
                                        │
        desktop ◀── ordinary sync ── Turso ── read on open ──▶ phone
```

- **One importer: the cloud job.** Not the desktop, not the phone. It runs
  while the PC is off and the phone is in a pocket, and two importers would
  have to be kept from importing the same thing twice.
- **The job is woken by the connector's webhook** and by a timer (hourly) as
  the net for a webhook that never arrived. The webhook's content is never
  trusted: it only means "go and ask the connector now".
- **Bring your own, like Turso.** The connector account, the cloud job's
  account and the push project belong to the user. Nothing account-specific
  is committed.
- **The job runs the app's own code.** `shared/data/` (`DataStore` on a
  `SqlExecutor` over `@libsql/client/web`, as the phone does) plus a new pure
  module for the matching rules, so the desktop, the phone and the job cannot
  disagree about what a row looks like.
- **The job never creates or migrates the database** (the phone's rule,
  `inspectDatabase` + `refuseStructureChanges`). On a schema mismatch it
  imports nothing and says so. A desktop release with a migration therefore
  needs a new APK **and** a new deploy of the job in the same sitting.
- **Why not the phone checking in the background:** Android allows it every
  15 minutes at best and Samsung stretches that; the connector's secret and
  the bank token would have to live on the phone; and nothing would be
  imported on a day the phone app is never opened. It stays the fallback if
  the cloud job cannot be made to work for free.

### Where things live

| What | Where | Why |
|---|---|---|
| Bank login | Only ever typed on the bank's own page | The app, the job and the assistant never see it |
| Bank access token (read-only), connector secret, Turso token, push key | The cloud job's secret store | Never in the repo, the database, the PC or the phone |
| Imported rows, rules, the import cursor, "last checked" | The Turso database | Shared by all three; see "The cursor lives with the rows" |
| The phone's push address | The Turso database | The job reads where to send |

### The notification

- One per transaction, when it is first seen:
  "Corner Market $42.10 → Groceries" (a rule matched) or
  "New: Corner Market $42.10. Tap to assign." (no rule yet).
- Several at once become one summary ("4 new transactions").
- When a pending amount changes on posting (a tip, a fuel hold) there is a
  second, quiet one. Posting at the same amount is silent.
- A tap opens the transaction in the phone app.
- Proposed transport: Firebase Cloud Messaging (free, no billing account).
  It adds the notification permission to the APK and a config file that is
  gitignored like the signing key.

## Proposed: matching

Every transaction the connector reports goes through these steps in order.
The first that applies wins.

1. **Gone.** A pending transaction the bank dropped (a cancelled order, a
   released hold): its row is deleted if the user never touched it, flagged
   otherwise.
2. **Known bank id.** Update amount, date and pending / posted. Never touch
   the payee, category or memo the user set.
3. **Posted version of a known pending one.** The same row: new id, final
   amount, now posted.
4. **Typed in by hand already.** Same account, same direction, same amount,
   dated within 3 days, and not yet linked to a bank id: link it, add
   nothing, keep everything the user typed. Two identical purchases on one
   day link one to one.
5. **A transfer between two connected accounts.** Both sides arrive
   separately; they become the app's existing transfer pair (memos
   "Transfer to …" / "Transfer from …", no category), not spending plus
   income.
6. **A rule.** Looked up by the merchant key **and the direction** (money in
   or out). The rule says what happens:
   - *category*: payee + Plan item (the normal case);
   - *income*: no category, memo "Income";
   - *always ask*: straight to the inbox (stores where one name covers many
     envelopes).
7. **Close to a rule, not equal.** Never assigned silently. It goes to the
   inbox with the suggestion "Same as Corner Market?"; a yes saves the new
   spelling as another name for the same rule.
8. **Nothing.** The inbox, uncategorised.

### The merchant key

The connector's cleaned merchant name when it gives one; otherwise the bank's
description with the noise removed (dates, card digits, reference and store
numbers, the city at the end). A person-to-person payment is keyed on the
**recipient**, so money sent to one person never lands in another person's
item, and a first payment to someone new asks once.

### How a rule is learned

- Assigning a Plan item to an imported row that has no rule **creates the
  rule** and says so ("From now on: Corner Market → Groceries"), with
  "just this once" as the way out.
- Changing the Plan item of a row a rule assigned asks "Use this from now
  on?".
- Settings gets a list of the rules, to change or delete one.

### How an imported row is marked

**Not through the memo.** The Plan decides that the paycheck has arrived by
finding an uncategorised inflow whose memo is exactly "Income"
(`hasPaycheckForPeriod`), and a transfer is recognised by its memo too. So:

- a new column says where the row came from; the ledger shows a small
  "Bank" badge on it;
- the memo of an imported purchase is the bank's own description, which is
  useful when a rule guessed wrong;
- a paycheck gets the memo "Income". Side effect, and wanted: the Plan leaves
  "waiting for payday" by itself the moment the paycheck is imported.

### Rules the import must respect

- **Dates.** Bill payment windows and pay weeks go by the transaction's date,
  so a row carries the purchase date, not the posting date.
- **Pending.** `AccountTransaction.cleared` exists and every form writes
  `true`; a pending import is `false` and the ledger shows it as pending.
  (That no calculation reads `cleared` today is to be confirmed in piece 3.)
- **A refund** is an inflow from a merchant: back into that merchant's
  envelope, never Income. This is why rules carry the direction.
- **Bills need nothing new.** A payment assigned to a bill's envelope settles
  that payment through the existing payment-window logic.

## Proposed: what has to change first — sync conflicts

Today the cloud database changes only when the user saves something on the
phone, and a conflict needs this PC to hold unpushed changes at that moment.
That is rare, and the user is asked to pick a side.

**With the import, the cloud changes by itself several times a day, also
while the user is working at the PC.** The PC pulls every 60 seconds; a save
on the PC between an import and the next pull is a conflict. The "pick a
side" dialog would become a regular event, and one of its two answers throws
the imported rows away.

Proposed fix, before any import exists: **replay instead of ask.** The
desktop keeps a small journal of its own writes that have not reached the
cloud yet (resource, operation, id, values: the same shape `DataStore.batch`
takes). On a conflict it backs up, fetches the cloud's copy, replays the
journal on top as one batch and pushes. The dialog stays for what replay
cannot settle. This is worth having without any bank: it also ends the
phone's conflicts. It must be proven against the sync mock, which implements
the conflict rule.

Rejected: pulling before every save. It puts the network back in front of
each write, which is what the user threw out on Oct 29 2026.

### The cursor lives with the rows

The connector hands out changes from a cursor. **The cursor is stored in the
database it filled**, not in the job. Whenever the cloud's rows are replaced
by an older set (Sandbox → Keep, Import, "keep this PC's changes", a restored
backup) the cursor goes back with them, the job fetches the gap again, and
step 2 of the matching keeps the overlap from doubling. A cursor kept in the
job would silently lose every transaction imported during a sandbox.

## Proposed: data model (schema 5)

New columns go last and are nullable or defaulted, per the migration rules.

- `AccountTransaction`: `bankTransactionId`, `bankDescription`, `importedAt`,
  `needsReview` (the inbox). Pending uses the existing `cleared`.
- `Account`: `bankAccountId` (which bank account it mirrors).
- `BankRule`: merchant key, direction, kind (category / income / always ask),
  payee, Plan item. Unique on key + direction; another spelling of the same
  merchant is another row.
- `BankSync`: one row per connection: cursor, last checked, last error,
  "needs reconnecting".
- `PushDevice`: the phone's push address.

None of these is an Optimize input, so no signature changes and no re-plan.

## Order of work

Each piece ends in something the user can check. Version bumps follow the
usual rule.

1. **Spike: three go / no-go checks, throwaway code, no schema change.**
   - *The bank:* a free connector account, the real bank connected through
     the connector's hosted page, real transactions back including pending
     ones. Left running three days to record how often it updates and
     whether the webhook fires. Fallback: the other connector.
   - *The job:* a free cloud function that receives the webhook, asks the
     connector, and reads the Turso database through `DataStore`, inside the
     free plan's limits (Cloudflare Workers' free plan reportedly allows
     10 ms of CPU and 50 outgoing requests per run; waiting on the network
     does not count). Fallback: another free host, then the phone checking
     in the background.
   - *The ping:* a push from that function arriving on the user's phone with
     the sideloaded app closed.
   - Also read: the connector's terms for long-term personal use of a free
     plan.
2. **Conflict replay on the desktop.** Independent of the bank.
3. **Schema 5, the matching module, the desktop's side:** the Bank section in
   Settings (connect, which account is which, rules, last checked), the
   inbox, the badge, pending rows. Tested with a fake connector and made-up
   data.
4. **The cloud job for real**, writing rows, no push yet. First week in
   **suggest-only** mode: everything lands in the inbox with what a rule
   would have done, so wrong matches cost nothing.
5. **The phone:** push registration, the notification, the inbox, assigning
   (which creates the rule). New APK.
6. **Finish:** the balance check (the app's account balance against the
   bank's, with a warning when they differ), the "reconnect your bank"
   notice, a notice when nothing was checked for a day.

## Not in the first version

- Splitting one purchase across two Plan items (the app has no splits).
- Writing a week's real paycheck back as an `IncomeOverride`. Tempting, but
  it changes the plan, so it would ask and never do it silently.
- History from before the day of connecting. Import starts that day, so
  nothing typed in earlier is doubled.
- Buttons inside the notification.

## Risks

- **Free plans change.** The connector sits behind one small interface so
  that swapping it is a day's work, not a rewrite.
- **The free plan's terms** may not cover indefinite personal use. Read in
  the spike, before anything is built on it.
- **The free cloud job's CPU limit** may be too tight for the shared data
  layer plus signing a push. The spike measures it.
- **Push to a sideloaded app** is unproven on the user's phone.
- **Bank connections lapse** and need the login repeated. The app must say
  so instead of going quiet.
- **A wrong rule repeats its mistake.** Hence suggest-only first, the rule
  shown in every notification, and one tap to correct it for good.
- **Three things to release together** after a migration: the desktop, the
  APK, the job.
- **Tests and fixtures:** made-up data only; a real connector response must
  never be committed.

## Only the user can do

Create the connector, cloud and push accounts; log in at the bank; paste
secrets into the cloud job's secret store. The assistant does none of these.

## Open questions

1. Which accounts connect: only the spending account, or savings and a
   credit card too?
2. The notification's text (merchant and amount) passes through Google's
   push service. Acceptable, or should the push only say "something new"?
3. Is "within hours" good enough if that is what the spike measures?
4. Keep the bank's name out of this public file, as drafted?

## Sources (2026-12-08)

- Plaid help centre: "Can I use Plaid for free?", "What is the Plaid Trial
  plan?", "Do the transactions endpoints provide real-time data?"
- Plaid docs: Transactions, Transactions webhooks
- Teller docs: Transactions, Webhooks
- Cloudflare docs: Workers limits and pricing
- Firebase pricing page (Cloud Messaging)
