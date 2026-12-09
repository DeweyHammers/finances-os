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

**Check 1, first real run — 2026-12-08, the same afternoon.** The user made
the connector account (free plan), connected the bank through the hosted
page and ran `check` twice, with no error and no redirect address needed.
Read from the counts-only log and from field counts over the downloaded
file (no name or amount was looked at):

- **The free plan reaches the user's bank.** Go.
- **Pending transactions come through**, each with a cleaned merchant name.
- **Every transaction has the bank's own description and a purchase date.
  None has a time of day**, so a notification can say the day, not the hour,
  and the order within a day is not known.
- About **three in four** carry a cleaned merchant name and nearly **nine in
  ten** a named counterparty; roughly **one in eight** has neither, so the
  description clean-up of "The merchant key" is needed, not optional.
- The connector labels counterparties by kind (merchant, payment app,
  financial institution, marketplace): person-to-person payments and
  transfers can be told apart without guessing from the text. Where the
  recipient's name sits is still to be looked at together with the user.
- **About three in four transactions repeated a merchant already seen** in
  the same window (rough: keyed on the uncleaned name where no merchant name
  exists, so the real share is probably higher). That is the share "assign
  once" would have handled alone.
- **Connecting delivers 90 days of history at once.** The import must step
  over it (the plan imports nothing from before the connect day).

Still open for check 1: **how often the connector reads the bank** (one read
seen so far, the one at connecting) and **what the pending → posted
hand-over looks like for this bank** (none seen yet). Both need a few days.
The PC only sees the latest read per check and is off during the day, so
the cloud job of check 2, which logs every webhook, is the better
instrument for the first of the two.

*Proposed from this run, not agreed:* use those 90 days to **seed the
rules** on the first day. One list of the merchants seen, each assigned a
Plan item once, no rows imported. The first weeks would then start with
most rules already in place.

**Spike, check 2 — built and tested on this PC, 2026-12-08.**
`cloud/spike/worker/index.ts` is the cloud job as a Cloudflare Worker for
the free plan: the connector's webhook (`POST /hook/<key>`), an hourly cron
as the net, `POST /run` and `GET /status` behind a key. A run asks the
connector what changed, reads the cloud database through the app's own
`DataStore` (reusing the phone's `openTurso`, `inspectDatabase` and
`refuseStructureChanges` unchanged) and logs **counts and times only**. It
writes nothing to the database. `bank-check.mjs` gained `worker-setup`,
`worker-webhook`, `worker-run` and `worker-report`; `cloud/spike/README.md`
has the steps. Run end to end with `wrangler dev` against the fake connector
and the sync mock filled with the demo's rows: the webhook door, the keys
(401 / 404 without them), a "something changed" webhook, the pending →
posted hand-over with a changed amount, the cron, the whole-ledger read, and
a database of another schema version (refused, nothing read).
**Not yet done: the deploy**, which needs the user's Cloudflare account, and
with it the two answers this check exists for: how often the webhook fires,
and whether a run stays inside 10 ms of CPU.

Found while building it, for the real job:

- **A small read through `DataStore` is 9 statements, and every statement
  is one outgoing request** (the version check and the store's first-use
  bookkeeping come before the first row). The free plan allows 50 requests
  per run, and an interactive transaction spends one per statement. The real
  job must send its writes as ONE batch request and cap the rows per run.
- **The spike's webhook key sits in the address**, so it shows in request
  logs. The real job checks the connector's signature instead.
- **The connector sends more than one webhook per change.** Only one starts
  a run; two runs at once would read from the same cursor. The real job's
  cursor lives in the database, updated in the same transaction as the rows.
- Wrangler's local runtime (`workerd.exe`) runs on this PC: Smart App
  Control did not block it. It outlives the shell that started it and has to
  be stopped by hand.

**Check 2, deployed — 2026-12-08, the same afternoon.** The user made the
Cloudflare account and deployed the job (free plan; the bundle is 200 KiB,
start-up 4 ms). What the real thing showed:

- **The webhook door works.** The connector's acknowledgement of the new
  webhook address arrived at the deployed job within the minute.
- **The job reads the user's cloud database through `DataStore`**, with a
  read-only token: 9 statements, about half a second to a second of waiting;
  a whole run is about two seconds of wall clock.
- **CPU, measured with `wrangler tail` over four runs: 22 ms and 11 ms for
  an ordinary run, 58 ms and 21 ms with the whole ledger read. Every one is
  over the free plan's documented 10 ms, and every one finished with outcome
  `ok`.** So the limit is not applied run by run today, but nothing promises
  that it stays so: this check is **amber, not green.** The first run after
  a deploy costs about double (the code is loaded then).
- A run that is stopped for CPU writes no log line, so over the coming days
  a missing hourly line in `worker-report` is how a stopped run shows.

What the amber means for the real job (proposed): do no database work on a
run where the connector reports nothing new (most hourly runs), which leaves
one small request to the connector; and on a run with changes, talk to the
database with a few hand-written batch requests instead of opening a
`DataStore` (the version check, the store's first-use bookkeeping and one
request per statement are where the 9 requests and much of the CPU go). If
runs do start being stopped, the fallbacks of "Order of work" apply: another
free host, then the phone checking in the background.

Still open: **how often the webhook fires for this bank** and the pending →
posted hand-over. The job now logs both by itself, hourly and on every
webhook; `worker-report` after a few days answers them.

One mistake on the way, fixed the same hour: the first `worker-webhook` was
run with the instructions' example address as it stood, which pointed the
connector's webhooks at a host that was not the user's and sent the job's
two random keys there. Both keys were replaced, and `worker-webhook` now
makes the address prove it is the job (it signs a random number with the
status key) before anything is sent to it. **For the real set-up: the user
never copies an address by hand unverified.**

**Check 3 (the notification), built and tested on the PC — 2026-12-08.
Not yet on the phone: it needs a Firebase project only the user can make,
and a new APK (0.16.0).** What exists:

- **The job can push.** It signs in to Google's push service with the
  Firebase service-account key (an RS256 token made with WebCrypto, traded
  for an access token that is kept for under an hour, so at most one
  signature an hour) and sends one message to one phone. No library: two
  `fetch` calls. After a run that found new transactions it sends
  `N new transactions at your bank (M pending)` — counts only. A run with
  nothing new sends nothing.
- **Pairing, so the phone's push address reaches the job without the user
  copying anything:** `worker-pair` on the PC makes a six-digit code (once,
  10 minutes, five wrong tries); the phone app's Settings has a "Bank
  notifications · test" section where it is typed; the app asks for the
  notification permission, gets its push address from Firebase and posts
  code + address to the job. `worker-push` sends a test message.
- **The phone app** got `@capacitor/push-notifications` and that section,
  which is built in only when the job's address is known on the build PC.
  `phone:build` stops when the Firebase config file is missing or made for
  another package name (the button would otherwise take the app down).
- Tested against stand-ins for Google on the PC (the stand-in verifies the
  job's signature): pairing with a right, wrong, used and five-times-wrong
  code; the test message; the counts message after runs with new
  transactions; nothing after an empty run; a phone the push service no
  longer knows is reported as such.

What the phone has to show (the actual go / no-go): the message arrives with
the app open, in the background and swiped away; how long it takes; whether
the phone's battery saving delays it; and what the extra sign-in costs in
CPU on a run (to read in the Cloudflare log, as in check 2).

**Check 3 on the phone — 2026-12-08, the same afternoon: it works.** The
user made the Firebase project, the job was deployed with its key, the
0.16.0 APK was installed and the phone paired with the code on the first
try. Three test messages, one each with the app open, in the background and
swiped away: all three arrived (the job's log shows three sent within about
a minute of each other). **Check 3 is green** for the path job → Google →
phone. Not yet seen: a message that the job sends by itself after a real
bank change (it needs the connector to report one), a message while the
phone has been idle for hours (battery saving), and the CPU cost of the
sign-in on a run.

So of the spike's three checks: 1 green on reach (freshness still being
measured), 2 amber (CPU over the documented free limit, never stopped so
far), 3 green. What remains is waiting: a few days of the job's log answer
how often the bank is read and how the pending → posted hand-over looks.

For the real build, already visible: the phone's push address can change
(reinstall, cleared data), so the app must hand it over again by itself at
start-up, and the job must drop an address the push service reports as gone;
with the address in the database (`PushDevice`, see the data model) the code
step disappears, because the phone already has a way to write there.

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

Added the same evening, after the spike's three checks:

10. **Accounts: checking and savings.** No credit card. A move between the
    two is one transfer, not a purchase and a deposit (the matching's
    transfer step), and never a notification that asks for a Plan item.
11. **The notification shows the merchant and the amount.** The user chose
    this knowing the text passes through Google's push service. (The
    spike's job still sends counts only.)
12. **"Within hours" is good enough**, if that is what the connector gives.
13. **Rules proposed from the 90 days of history: yes, as proposals** (the
    user asked for a recommendation and this is it; see "How a rule is
    learned"). Nothing from history is assigned without the user's one-time
    yes.
14. **The bank connections are visible in Settings, and the user can add
    and remove one there** — no script, no terminal. (Design proposed under
    "Connections in Settings".)
15. **Connections are managed on the desktop only.** Adding, removing and
    mapping accounts never come to the phone: it stays simple and keeps to
    the few things it is for. (User, in answer to the question whether the
    phone should add and remove too.)
16. **The phone's Settings gets a Notifications part: the switch that turns
    them on, and beside it the connections as read-only status.** (User,
    right after point 15: the switch has to live in the phone's Settings
    anyway, so the connections may as well be visible there. Nothing to
    tap on a connection.)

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
| Connector secret, Turso token, push key | The cloud job's secret store | Never in the repo, the database, the PC or the phone |
| Bank access tokens (read-only), one per connection | The cloud job's private storage | The same, but written by the job itself when a connection is added in Settings |
| The job's address and the key the app uses to ask it things | The desktop's own settings (safeStorage) | Like the cloud database's token |
| Imported rows, rules, the import cursor, "last checked" | The Turso database | Shared by all three; see "The cursor lives with the rows" |
| The phone's push address | The Turso database | The job reads where to send |

### Connections in Settings (decided: point 14; the design is proposed)

Settings gets a **Bank** section. What it shows per connection: the bank's
name, its accounts (name and the last four digits) with the app account
each one feeds, when the bank was last read, when something last came in,
and its state — working, or "the bank wants you to log in again".

- **Add** = a button. The app asks the cloud job to start a connection; the
  job asks the connector for a hosted page and hands back its address; the
  app opens it in the system browser. The login happens on the connector's
  and the bank's pages only (as in the spike). When the page is done the
  job receives the result, keeps the read-only token, and writes the
  connection and its accounts into the database. Back in Settings the user
  says for each bank account: feeds an existing app account, a new one, or
  "don't import" — which is where "checking and savings, no credit card"
  is chosen. Then comes the one-time list of proposed rules (point 13).
- **Remove** = a button behind a confirm. The job tells the connector to
  forget the connection (the token stops working there) and deletes its
  copy. **Everything already imported stays**: the rows are the ledger, and
  the rules stay for a later reconnect. The app accounts simply stop being
  fed; the confirm says exactly that.
- **Log in again** = the same hosted page in its "update" form, on the
  existing connection, so nothing is imported twice and no rule is lost.
- **The app never talks to the connector itself.** It talks to the job,
  which is the only holder of the connector's secret; the app needs the
  job's address and one key, typed once into Settings and kept the way the
  cloud database's token is (Electron safeStorage on the desktop).
- **Consequence for "Where things live":** a connection added from a button
  cannot land in the job's secret store (a job cannot write its own
  secrets), so bank tokens move to the job's private storage in the user's
  own cloud account. Still never in the repo, the database, the PC or the
  phone. The connector's secret and the push key stay real secrets.
- **Managed on the desktop only (decided, point 15).** Adding, removing and
  mapping accounts live in the desktop's Settings and nowhere else, so the
  phone never holds the job's key.
- **On the phone: a Notifications part in Settings (decided, point 16).**
  - One switch, "Notify me about new bank transactions". Turning it on asks
    Android for the permission, gets the phone's push address and writes it
    to the database (`PushDevice`), where the job reads it; turning it off
    removes it. No code to type — the spike's six-digit code existed only
    because the spike's job had no way to be told by the database. The app
    hands the address over again by itself at start-up, since it can change.
    This row is the second thing the phone writes, after transactions.
  - Under the switch, one read-only line per connection, straight from the
    database: the bank's name, "last checked 2:10 pm", and its state. A
    connection that wants a new login says "Log in again in the desktop
    app". Nothing to tap. The same state also arrives as a notification.
  - With no connection yet: "Connect your bank in the desktop app", and the
    switch is off and disabled.
- **The free plan counts connections** (ten on the plan the spike uses).
  Whether a removed one gives its place back is not verified — to read in
  the connector's terms before the button exists, and the section shows
  how many are used.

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
- **Rules from history, once, at set-up (decided 2026-12-08, point 13).**
  The connector hands over about 90 days at connect, and the app already
  holds what the user typed for those days. Where a bank transaction lines
  up with a typed one (the typed-by-hand match of the pipeline: account,
  amount, date within a few days), the typed row's Plan item is what that
  merchant has meant so far. The set-up shows ONE list — merchant, how many
  times it appeared, the Plan item it would get — with everything ticked
  that pointed at the same Plan item every time, and unticked where it did
  not (a store that was sometimes groceries and sometimes something else
  stays "always ask"). The user unticks or changes what is wrong and
  confirms once. Nothing becomes a rule without that confirmation, and no
  past row is rewritten: the history only teaches the rules.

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
- `BankSync`: one row per connection: the bank's name, cursor, last
  checked, last new transaction, last error, "needs reconnecting", removed
  at. It is what Settings lists. Each bank account of a connection that
  feeds an app account is that `Account`'s `bankAccountId`; the choice
  "don't import" is kept on the connection's row.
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
   Settings (the connections with add / remove / log in again, which account
   is which, rules, last checked), the inbox, the badge, pending rows. Tested
   with a fake connector and made-up data. Add and remove need the job's
   small "connections" doors, so those are built here, ahead of the job's
   importing in step 4.
4. **The cloud job for real**, writing rows, no push yet. First week in
   **suggest-only** mode: everything lands in the inbox with what a rule
   would have done, so wrong matches cost nothing.
5. **The phone:** the Notifications part of Settings (the switch and the
   read-only connection lines), the notification, the inbox, assigning
   (which creates the rule). New APK.
6. **Finish:** the README part and the picture-tour step for other people
   (see "For other people"), the balance check (the app's account balance against the
   bank's, with a warning when they differ), the "reconnect your bank"
   notice, a notice when nothing was checked for a day.

## For other people (the repo is public) — raised by the user, 2026-12-08

Someone else who uses this app has no bank import until they have what the
user set up by hand in the spike: a connector account, a cloud job, and for
the phone a push project and the phone app itself. Nothing below is decided;
it is what to settle before the feature is called finished.

**Proposed: the keys are typed into the desktop's Settings, like the cloud
database's.** The connector's keys still have to end up in the cloud job
(it works while the PC is off), but they do not have to get there through a
terminal:

1. The job is deployed once as a generic program with nothing of the user's
   in it. (To check: Cloudflare's "deploy this repository" button, which
   would make this a click in the guide instead of a command.)
2. Settings → Bank takes the job's address and its key — two values, the
   same shape as the cloud database's URL and token.
3. Settings then takes the connector's two keys (and, for phone
   notifications, the push project's key file) and hands them to the job,
   which keeps them in its private storage. The app does not need to keep
   them afterwards.
4. "Add bank" works from there (see "Connections in Settings").

So a new person never edits a secrets file or runs a deploy with one, and
the address check of the spike (the job proves it is the job before a key
is sent) becomes part of the Settings form. Cost: the connector's keys sit
in the job's storage instead of its secret settings — the same account,
readable only by the job and its owner.

**The guide.** The README gets a short "Bank import (optional)" part that
says what it is and what it needs; the step-by-step with pictures is a new
step of the picture tour, like "Sync across devices" (made with the fake
connector and made-up data, never a real bank or account). Both are written
when the feature works — the last piece of the order of work — not before.

**The phone app is the hard part for anyone else, for two reasons:**

- *There is no phone app to download.* By the user's earlier decision
  nothing phone-related is published; the APK is built on the user's PC and
  signed with the user's key. Someone else has to build their own
  (`npm run phone:build` makes their own signing key on the first run) and
  needs the Android toolchain for it. That can be written up as a guide;
  whether to publish an APK instead is the user's decision to reopen or not.
- *The push project is compiled into the APK.* The config file of the
  user's Firebase project is inside the user's build, and only the holder
  of that project's key can send to it. So another person needs their own
  Firebase project **and** their own build — a published APK could not
  receive their notifications as things stand. Ways out, to look at when
  the phone piece is built: hand the app its push project at run time
  instead of at build time (needs native code), or a push service that
  needs no project compiled in.

Open: (a) keys through Settings as proposed, or a documented script?
(b) Does the phone app stay build-it-yourself for others, or is publishing
an APK back on the table? Neither blocks the user's own use.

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

Answered on 2026-12-08 and moved to "Decided" (points 10–16): which
accounts, the notification's text, "within hours", rules from history,
connections in Settings, managed on the desktop only, the phone's
notification switch with read-only status.

1. Keep the bank's name out of this public file, as drafted?

## Sources (2026-12-08)

- Plaid help centre: "Can I use Plaid for free?", "What is the Plaid Trial
  plan?", "Do the transactions endpoints provide real-time data?"
- Plaid docs: Transactions, Transactions webhooks
- Teller docs: Transactions, Webhooks
- Cloudflare docs: Workers limits and pricing
- Firebase pricing page (Cloud Messaging)
