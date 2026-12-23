# Plan: bank import ("assign once, never again"), Dec 2026

Started with the user on 2026-12-08. **Status, 2026-12-20: built, merged
and in use. All six steps of the "Order of work" are on `main` (0.25.0) and
deployed: the cloud job, the desktop and the phone build. The choices made
while building steps 5 and 6, and parts 3 and 4 of step 3, were put to the
user and confirmed; the Bank page's three (step 3 part 2, under "The Bank
page" → Built) were never put to him as a list and stand as built. What is
left is watching it on the real bank (see the end of "Order of work") and
taking the spike's job down.**

**Status, 2026-12-23: the spike is down.** After a few days of use (the real
job's notifications arrived on the phone for a purchase and for a paycheck,
and both were answered there) the user ran the two take-down commands: the
spike's bank connection is removed at the connector and its cloud job is
deleted. `cloud/spike/` stays in the repo as the record. The same day's
fixes are 0.25.1. One thing this file had left "not verified" is now known,
see "The free plan counts connections" below: a removed connection does NOT
give its place back.

How to read this file now. It began as a draft for discussion and grew into
the record of the build. The status notes below this line are in the order
things happened, oldest first. "Decided" is what the user agreed to. The
sections called "Proposed" are the assistant's original design, kept as
written; wherever a piece was built, a "Built" part under it says what was
made and what differs. Each built step also lists the choices the assistant
made on the way, and whether the user has confirmed them.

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

**The first day of the job's log — 2026-12-09: the job is fine, the
connector is not reading the bank.** Read 27 hours after the deploy:

- The job ran every hour, 27 times, with no run missing and none in error,
  and its database read worked every time. The PC was off for most of it.
  So the hourly net holds, and no run was stopped for CPU.
- The connector's "last read the bank" time never moved from the moment of
  connecting. No "something changed" webhook, nothing new reported, no
  automatic notification — while the user's bank did show new transactions
  in those hours (user, the same day). The connector's own pages promise one
  to four reads a day. **One read in 27 hours fails requirement 1 ("more than
  once a day") if it stays like this.**
- The log could not say why: it kept only the last SUCCESSFUL read, so "the
  connector did not try" and "it tried and the bank refused" looked the same.

Two additions the same evening (spike code only):

1. The job and the PC script now also keep what the connector says about the
   connection itself: the last FAILED try, the connection's error code,
   whether the bank can be read in the background at all or only while the
   user is logged in (`update_type`), and the last webhook the connector says
   it sent. Codes and times only. New PC command: `status` (downloads
   nothing).
2. `refresh`: ONE request to the connector to read the bank now
   (`/transactions/refresh`), then a few minutes of watching what happens.
   If the free plan allows it, the job can ask for a read every few hours
   itself and the connector's own schedule stops mattering. Not clear from
   the connector's pages: its price list names the call inside the free
   plan's bundle AND among the calls charged per request, and gives no limit
   on how often it may be made. So: one call, by hand, and read the answer.

First `status` against the real connection (2026-12-09, 28 hours after
connecting): last successful read and last failed try both at the minute of
connecting, no error on the connection, `update_type` "background". So the
connector does not think anything is wrong — it has simply **not tried
once** since the login. Whether that is this bank, the free plan, or a slow
start is what `refresh` and a few more days of the log have to show.
**Freshness is therefore red until shown otherwise**; the other connector
(the fallback of "Order of work", step 1) stays the alternative.

**`refresh` on the real connection — 2026-12-09, minutes later: the whole
chain works when the job asks.** The user deployed the job with the new
logging and ran `refresh` once:

- The connector ACCEPTED the request on the free plan (answer after 3.5 s)
  and read the bank in the same minute: "last read" moved for the first time
  since connecting.
- It then called the job's door by itself (two calls: the older
  `DEFAULT_UPDATE` and `SYNC_UPDATES_AVAILABLE`; the job acts on the second
  only), the job counted the new transactions — all of them still pending —
  read the database, and sent the notification. The whole run took under 3
  seconds, and the phone showed the counts line (user: "my phone just got a
  ping").
- So this was the first notification the job sent BY ITSELF after a real
  bank change: the part of check 3 that was still open.

What this changes: the connector's own schedule no longer has to be good.
**The job can ask for a read itself** every few hours, and "within hours"
(decided, point 12) is reachable on the free plan — freshness goes from red
to amber. Amber, not green, because three things are still unknown:
whether a request is charged (the price list is unclear; the connector's
dashboard will show it), how often one may be made (no limit is published),
and whether the connector ever reads on its own (the hourly log keeps
watching). Still unseen: the pending → posted hand-over, which the next read
of these same transactions will show.

*Correction, the same evening:* a limit IS published, on the connector's
page about rate-limit errors and not with the call itself: per connection 2
requests a minute, 120 an hour, 2,880 a day (production; refusal code
`TRANSACTIONS_REFRESH_LIMIT`, plus a separate per-bank limit,
`INSTITUTION_RATE_LIMIT`, with no number). The page names no different
numbers for the free plan and says the numbers can change. Six requests a
day, or one an hour, are nowhere near it — so of the three unknowns only
the charge and the connector's own reading remain.

**The job asks by itself — built the same evening (user: "Yes, add it").**
Every hour, day and night (24 requests a day; it began as every 3 hours and
the user raised it the same evening, once the published limit was known)
the hourly run first asks the connector for a read. Nights are included on
the user's word: their day does not follow the clock, and the phone's
do-not-disturb keeps a notification quiet while they sleep. An accepted
request ends that run there: what the read finds arrives through the
webhook, and that run counts it and sends the notification — counting in
both would mean every transaction twice and two pings. A refused request is
logged with the connector's code and the run carries on as the hourly net.
The hours and the time zone travel in the job's secrets, not in the code.
`worker-report` totals the requests and the refusals, so a limit or a
change of mind on the connector's side shows up there. Tested on the PC
against the stand-in (accepted, refused, switched off); on the real job it
starts with the user's next deploy.

For the real build this settles the shape of step 3: **the job's schedule
is the clock, the webhook is the messenger** — the opposite of the first
draft, which waited for the connector to call.

**The first days of asking — 2026-12-10 to 12-12.** (Counts of the job's
own work only; nothing here says what was bought.)

- **Asking works and is needed.** Every request for a read was accepted:
  162 of 162 over three days, hourly at first, every 30 minutes from the
  10th, every 10 minutes from the 11th (user: "No card, go to 10" — with
  no card on file at the connector a charge is not possible; what is left
  to watch is a refusal, the connector's own or the unnumbered per-bank
  limit, `INSTITUTION_RATE_LIMIT`). No run in error, none missing, the
  database read worked every time. The connector did not read the bank on
  its own once: every read in the log is at one of the job's times.
- **Ten minutes** makes 6 requests an hour (published limit 120), 144 a
  day (2,880), and about 150 log writes a day in the job's storage (free
  plan: 1,000). At 30 minutes a purchase waited up to half an hour for its
  notification. The real build should make the interval a setting with a
  safe default: another person's bank may draw the line elsewhere.
  `worker-setup` rewrites the schedule line in the job's config copy,
  which never follows the template.
- **One notification per transaction** (user, 2026-12-10, after getting
  one for a purchase while pending and another when it posted: "if I get
  the Pre update - there really is no point on getting the Post one …
  unless it has some issue"). The job announces a transaction when it is
  first seen; its posted version at the same amount is silent; a different
  amount on posting adds "N posted at a different amount".

**How pending becomes posted at this bank — settled 2026-12-12 with the
bank's own page beside the job's log.** Three nights running, a posting
was announced that looked like a repeat, and each time the job was changed
on an inference from its counts: first to match by amount when a pending
one had been taken away, then by amount alone, then by amount and day, and
for half a day to pair a posted one with "whichever pending one is left".
All of it was wrong, and is removed. What is true:

- **The connector's pointer was right every time.** Every posted
  transaction names the pending one it replaces, that one is taken away in
  the same answer, and nothing still pending is named by a posted one.
- **Purchases post about two days after they are made.** So the posting
  that arrives in the night is not the previous day's pending purchase,
  and with the same small amount bought every day, "a posted one and a
  pending one of the same amount" is the normal state, not a duplicate.
- The posted record carries the POSTING day in both of the connector's
  date fields; the day of the purchase survives only in the bank's
  description text. The pending record carries the purchase day.
- **Why the pointers were unknown to the job:** on the first two nights
  they named purchases that were already pending before the job began to
  watch (its cursor starts at the moment the bank was connected); on the
  third they named entries the job had itself thrown away the day before
  as "stored before the update", which were purchases still pending.
- Matching by amount did harm: it silenced the posting of one day's
  purchase by using up the entry of another day's.

The job is back to the pointer alone, forgets nothing early, and logs
what the connector gave to go on ("pointers 2 of 2 posted · removals known
2 of 2"). Tested against the stand-in, whose story now follows this
pattern (11 runs, 6 notifications).

**Confirmed on the real connection, 2026-12-15.** The first postings since
the job went back to the pointer alone: three pending purchases posted in
one answer, all three were recognised through their pointers (none by any
other means, none with a changed amount), and the user got one
notification naming the three as already announced. Two of the three were
entries put back into the job's memory by hand on the 12th, so a pointer
finds an entry however it got there. New pending purchases on the 14th and
15th were announced as they appeared. Over a week: 648 requests for a
read, 648 accepted, no run in error.

**For the real build:**

- Join pending and posted by the connector's pointer. Keep a second rule
  (account, amount, merchant key) only for a transaction that was pending
  before the import began, and never let it touch a row that is still
  pending.
- The cursor's start matters: begin by reading what is pending NOW, so the
  first postings find their rows.
- **Keep the pending row's date as the purchase date** when the posted
  version replaces it; the posted record's own dates are two days late.
- Never drop remembered pending rows wholesale.
- The notification must name the purchase (merchant and amount, as "The
  notification" proposes): with counts only, neither the user nor the
  person debugging can tell what a ping is for — three wrong fixes in two
  days came from exactly that.

**The notification names the purchase — 2026-12-12** (user: "Yes, add
it", and: no word "pending" in the end, since there will be one
notification per purchase; while testing, Pending and Posted both, to
watch the two stages). The job now sends one line per transaction with
merchant and amount. Test wording (on now): "Pending: …" when first seen,
"Posted: … (already announced)" when it posts. Final wording
(`worker-setup --final-pings`): the purchase once, by name and amount,
nothing when it posts, "(was $X)" when the amount changed. No phone
update was needed: the phone shows whatever text the job sends. The text
travels through the push service and shows on the lock screen; it is not
logged and not stored. **Switch to the final wording before the spike is
called done.**

**Lesson about the method:** each wrong rule came from reasoning over
counts when the fact itself was one look away — the connector's own list,
or the bank's page. Ask for the fact before building on an inference.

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
    "Connections in Settings".) *Changed by the user on 2026-12-14: the
    connections get their own Bank page in the sider, under Income; only
    the keys stay in Settings. See "The Bank page".*
15. **Connections are managed on the desktop only.** Adding, removing and
    mapping accounts never come to the phone: it stays simple and keeps to
    the few things it is for. (User, in answer to the question whether the
    phone should add and remove too.)
16. **The phone's Settings gets a Notifications part: the switch that turns
    them on, and beside it the connections as read-only status.** (User,
    right after point 15: the switch has to live in the phone's Settings
    anyway, so the connections may as well be visible there. Nothing to
    tap on a connection.)
17. **The connector's keys are typed into the desktop's Settings, like the
    cloud database's address and token** — not put into a secrets file and
    not deployed from a terminal. (User, 2026-12-09: "Yes, mark it", after
    an evening of the spike's terminal steps. The steps are under "For
    other people"; the user's own set-up goes the same way, so there is one
    path and not a private one beside a public one.)
18. **The app sends the alerts a bank's own app sends, so that one can be
    switched off:** an account's balance at or near zero, a deposit, an
    overdraft or other bank fee, and a deposited item that is returned.
    (User, 2026-12-13: "Thoses are all the notifactions my bank app can do
    and I turned them all off since this app will do them for me - no
    reason to have two apps push them".) Each gets its own switch in the
    phone's Notifications part (point 16), and the balance alert its limit.
    They can only speak after the bank shows the thing, as fresh as the
    last check. A first version runs in the spike's job from that day.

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
- **The job is woken by the connector's webhook** and by a timer (every 30
  minutes in the spike since 2026-12-10, hourly before) as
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

### The Bank page (user, 2026-12-14 — replaces "a section in Settings")

Shown a sketch of the section below, the user liked its content and asked
for it as **its own page in the sider, under Income, in the Income page's
style: each bank in its own card.** So:

- **A "Bank" page** (`/Bank`, sider entry under Income), built on the shared
  page panel like every full page: the title on the left, the filled
  "Add a bank" button on the right.
- **One card per connected bank**, the way the Income page has one per
  income: the bank's name, a state chip where an income has PRIMARY
  ("WORKING" / "LOG IN AGAIN"), one line under it ("Last checked 2:10 pm ·
  last new transaction 1:52 pm"), and Remove at the right end. **Under the
  card, where an income has its paycheck tiles, the bank's accounts as
  tiles**: name and last four digits, and the app account it feeds or "Not
  imported"; a click on a tile changes that.
- **The learned rules** are a list on the same page under the banks
  (merchant → Plan item / Income / Always ask), since a rule belongs to the
  app and not to one bank.
- **The keys stay in Settings, and the Bank page leads there** (point 17;
  user, 2026-12-14: "Yes, write it"). The connector's keys and the cloud
  job's address and key are typed once and never touched again, so they
  would only be clutter on a page visited to look at banks and rules; and
  everything secret then lives in one place, beside the cloud database's
  address and token, stored the same way (typed, kept encrypted, never
  shown again).
  - *Before set-up* the Bank page is not empty: it shows the steps in
    order — set up the connection, then add a bank — with a button that
    opens Settings on the right tab and a link to the step-by-step guide.
    "Add a bank" is not offered until the connection is set up.
  - *After set-up* it carries one quiet line ("Connection set up · change
    in Settings").
  So nobody has to know where the keys live: the page sends them there the
  one time they are needed.
- Everything else under "Connections in Settings" below (what Add, Remove
  and Log in again do, desktop only, the phone's read-only lines) stands;
  read "Settings" there as "the Bank page" except for the keys.

**Built 2026-12-16 (0.19.0, step 3 part 2) — the page, the keys in
Settings, and the app's side of Add / Remove / Log in again. Nothing real
is connected by it yet: the cloud job's doors are part 4.**

- **The page** as described: `/Bank` in the sider under Income, the shared
  page panel, "Add a bank" at the right of the title; one card per bank
  (name, WORKING / LOG IN AGAIN, "Last checked … · last new transaction …",
  Remove behind a confirm that names the accounts that stop being fed);
  under it the accounts as tiles; under the banks the rules (merchant, money
  in / out, Plan item / Income / Always ask, edit and delete).
- **A tile's dialog** has the plan's three answers: one of the user's
  accounts, a new account (named after the bank account, starts empty), or
  "don't import". An account that another bank account already feeds is
  shown and cannot be picked. A bank that was just added shows its tiles in
  amber, "Choose where it goes", until each has an answer.
- **Rules are not typed here.** They are learned from a transaction (part
  3), so the list has edit and delete and no "add". Editing changes what a
  rule does — another Plan item, Income (money coming in only), Always ask —
  never the merchant.
- **Settings got a fifth tab, "Bank"**, with the two things typed once:
  1 · the cloud job's address and key, saved only after the job at that
  address answered as the job and accepted the key (a typo leaves nothing
  behind); 2 · the connector's two keys.
- **Where the keys end up.** The job's key is kept like the cloud database's
  token: encrypted with the system's key store in a file beside the
  database (`bank-job.json`), never in the database, never sent back to the
  page. **The connector's keys are not kept on the PC at all** — they are
  handed to the job, as point 17 says ("the app does not need to keep them
  afterwards"), and the PC only remembers the day it was done. A job that
  already holds them (a reinstall, a second PC) does not ask again.
- **Add a bank does not get a bank back.** The app asks the job for the
  login page, opens it in the system browser, and then watches the list:
  the job writes the connection into the database and it arrives like any
  other device's change. The page says "Waiting for your bank…" meanwhile
  and can be closed; the bank simply appears.
- **One client module, one stand-in.** Everything the desktop asks the job
  goes through five calls in `main/bank-job.ts`, built on one function that
  sends a request to one of the job's doors. Part 4 writes that function for
  the real job (and the job's side of the five doors); no screen or test
  changes. Until then a made-up stand-in answers — invented banks, no
  network — only in the demo app and the tests; the installed app would say
  plainly that this version cannot reach a job yet.
- **Decided while building, to confirm:**
  - Removing a bank also empties which accounts it fed (so a later reconnect
    starts clean). What was imported and the rules stay, as decided.
  - "Don't import" is remembered on the connection (the `skip` flag in its
    account list), written by the desktop. **For part 4: when the job
    rewrites that list it must keep the flags.**
  - "Forget this job" in Settings removes the address and key from the PC
    only. Connected banks keep importing and stay on the page, greyed for
    Remove and Log in again until the set-up is back.
  - A bank the job no longer knows is taken off the list by the desktop
    when the user removes it.
  - Adding, removing and re-logging a bank wait while a sandbox is open (the
    job writes to the real database; the app shows a copy). Account choices
    and rules can still be changed there — they are rows, and follow the
    sandbox.
  - The form has no example address in the job's field: a made-up one could
    be somebody's real host, and the next thing typed beside it is a key.
- **Not built here:** the proposed rules from the 90 days of history (the
  one-time list at set-up needs the job), the count of used connections, the
  phone's read-only lines, and the guide the page links to (the tour's bank
  step is written at the end — the link has nothing to land on yet).

**The inbox** (same conversation): imported transactions that no rule
covers are a short "Needs a category" block ABOVE the account's
transaction table, not rows inside it — the table is paged, searchable
and sortable, so rows pinned inside it would move or vanish with every
sort and search, and each needs room for its Assign button. The block is
there only while something waits and is gone when nothing does. A count
badge sits on the account in the sider. (Proposed to the user as the
recommendation; the phone's side — the Notifications part with a switch
per alert, and assigning from a notification — was shown and found fine.)

**Built 2026-12-16 (0.20.0, step 3 part 3) — the inbox, the badges and
rule learning, on the desktop. Tried with made-up rows only: nothing real
is imported until part 4.**

- **The block.** "Needs a category", with a count, above the account's
  table; it is not there at all while nothing waits. Each row shows the
  name (the specific one, "Corner Market Fuel", when the bank's line said
  more), the Bank / Pending badges, the date and the bank's own line small
  underneath, the amount, and "Assign". The list is capped in height and
  scrolls, and the table under it keeps room for a few rows, so a long
  inbox never pushes the table off the page.
- **Assign** opens a small dialog: the same Plan item picker as the
  transaction form (the same groups, order and Available amounts — it is
  one piece of code now), the payee, and a card "From now on" whose switch
  is ON. Saving writes the row and the rule together, as one change that
  either happens completely or not at all, and a line at the bottom of the
  page says what was learned ("From now on: Corner Market Fuel → Gas").
  Switch off = "just this once". Only with the switch off, a tick box
  offers the third kind of rule: "Always ask about <name>".
- **Money coming in** has "Income (a paycheck)" as the first choice: no
  Plan item, memo "Income", and an Income rule. A Plan item is allowed too
  (money back into an envelope) and gets its own rule for money coming in.
- **The suggestion** is one button beside Assign — "Same as Corner Market
  → Groceries" — for another spelling of a merchant, and for a line that
  says more than its merchant's rule knows. One click assigns the row and
  stores the second rule under the row's own name, so it is asked once.
  The other answer is Assign with another Plan item: a separate rule under
  the specific name ("Corner Market Fuel → Gas").
- **Changing a rule-assigned row** in the ledger's ordinary edit form asks
  "Use this from now on?" right after the save: "A payment to City Diner
  goes to Dining Out by rule. Send it to Groceries from now on?" — "Yes,
  from now on" changes the rule, "Just this one" changes nothing more.
- **Badges.** "Bank" on every row the import made or linked, "Pending" on
  one the bank has not posted yet — in the table (under the name) and in
  the inbox. In the table a waiting row says "Needs a category" where a
  typed row says "Ready to Assign", and shows the bank's name, dimmed,
  until it has a payee.
- **A row the bank dropped** after the user had edited it reads as such
  ("Your bank dropped this purchase … You had edited it, so it was kept
  for you to decide") with Delete and Keep instead of Assign.
- **The count** sits on the account in the sider's Cash list while that
  account has rows waiting, and is gone with the last one.
- **To look at it without a bank:** `npx tsx scripts/demo/bank-rows.ts`
  loads made-up imported rows into the DEMO database only (it asks the
  server which database it has before every write). The rows come out of
  the real matching, fed a made-up answer of the connector, so they are
  exactly what the import will write.

**Decided while building — confirmed by the user on 2026-12-16 ("Keep
them", shown all seven):**

1. **A new rule also answers the other waiting rows of that name.** Two
   purchases at a new shop are one question: the second is assigned in
   the same save, in whichever account it sits, and the line at the bottom
   says so ("· 1 more waiting transaction assigned"). Only rows that still
   wait exactly as imported — one the user wrote on is left alone. (Part 1
   had left this open. The import already does the same when the bank
   reports such a row again; this only does not make the user wait.)
2. **The payee.** With the Payee field left empty, the merchant's name
   becomes the payee (the user's existing payee of that name when there is
   one, a new one otherwise) — so assigning is "pick the Plan item, save".
   The one-click suggestion uses the payee of the rule it copies.
3. **"Always ask" is offered only with the switch off**, and a name that
   already always asks opens with the switch off (it is one more choice by
   hand; turning the switch on replaces "always ask" with the rule).
4. **"Use this from now on?" is also asked when the name has no rule yet**
   (a row assigned "just this once" and changed later, or given its Plan
   item in the edit form straight from the inbox) — then "yes" makes the
   rule. It is never asked for a name that always asks, nor for a row the
   bank gave no name.
5. **Keep on a dropped row also stops it counting as "not posted yet".**
   The import leaves such a row marked as pending, and with its link to
   the bank gone nothing would ever change that.
6. **The edit form on a row from the bank** keeps a pending row pending
   and keeps its amount (the form was written for typed rows, where
   picking a category empties the money-in field — on a refund the import
   had put into an envelope that would have saved the row with no amount).
   A waiting row that gets its Plan item there leaves the inbox.
7. A row the import found no name for (neither from the connector nor
   from the bank's line) can be assigned but has no "From now on" card:
   there is nothing to recognise it by again.

**Not built here, and what it means:**

- **The phone knows nothing of this yet** (its inbox is step 5). Its edit
  form still marks every row it saves as posted, so once rows are
  imported (part 4), editing a still-pending row on the phone shows it as
  posted until the bank reports it again. To settle in part 4: build that
  small part into the new APK, or accept it until step 5.
- The "is this your paycheck?" hint: the dialog offers Income for any
  money coming in, without the connector's hint (it is not stored on the
  row).
- Making a transfer out of a waiting row: through the pencil in the table,
  as for any row; the inbox has no button for it.
- Still open from part 1: an imported row the user deletes comes back
  when the bank reports that transaction again.

Checked in the browser on the demo app: the block and its rows, both
answers to the suggestion, Assign with the switch on and off, Income, two
waiting rows answered by one rule, Keep, the block and the count
disappearing with the last row, the learned rules on the Bank page, the
"Use this from now on?" question, and a phone-wide window. Not checked in
a browser (tests only): "Always ask", Delete on a dropped row. Not
checked at all: the installed app's window, a synced install, the Plan
page reacting to an imported paycheck.

### The cloud job, for real — built 2026-12-19 (0.21.0, step 3 part 4), deployed the same day

The job that imports (`cloud/job/`), the desktop's real way to reach it,
and the two settings the user decides. **Tried on this PC only, with a
made-up connector and a stand-in cloud database. Nothing real is connected
until the three things go out together: the job's deploy, the desktop's
update and a new phone build** (schema 5).

**What the job is.** A Cloudflare Worker, deployed with one command and no
secrets file (`npm run bank-job:deploy`). Nothing of the user's is in its
code or config. `cloud/job/README.md` is the guide.

- **Its key** is made by the job and shown once, on its own page, behind a
  "Show my key" button (so a link preview or a crawler cannot take it).
- **The key is never sent.** The app sends a random number; the job answers
  with a signature only the key's holder can make; the app checks it with
  its own copy. Only then does the app send anything — and every request is
  signed and carries its time, so a recorded one cannot be replayed later.
  An address that is not the job gets exactly one harmless question.
- **The connector's reports are checked by the connector's signature**
  (the spike kept strangers out with a secret in the address).
- **Its doors:** verify, the connector's keys (kept only once the connector
  accepted them), the cloud database, the two settings, add a bank, log in
  again, remove, "look now", and its log.

**How an import runs.** Three requests to the database, however many rows:
what the job needs to know (the schema version, the connections, the
accounts, the rules), the ledger rows this answer needs, and one write. The
matching is the app's own module and the rows are written with the app's own
statements (`shared/data/statements.ts`, now also what the data store
itself runs), so the job cannot write a row the app would have written
differently.

- **The cursor moves in the same transaction as the rows**, and only if it
  is still where the run started from: of two runs at once, one writes and
  the other writes nothing.
- **A database of another version is not touched.** The job reads the
  version first and stops.
- **Nothing is imported until every account of a bank has its answer**
  (one of the user's accounts, a new one, or "don't import"). The
  connector's cursor only moves forward, so what passed while an account was
  undecided would be lost for it. The Bank page asks the job to look a few
  seconds after an answer is saved, so the first import starts at once.
- **The first day** is the app's calendar day at "Add a bank", not the
  job's (its clock is UTC: already tomorrow on an American evening).
- **If the database loses a bank's row** (a sandbox kept, a backup
  restored), the job puts it back, with the user's "don't import" answers,
  and reads again from the first day; rows that are still there are
  recognised by their bank id.

**The schedule.** Every ten minutes the job wakes. At the interval the user
picks it asks the connector to read the bank; what the read finds is
reported back, and that run imports. Once an hour it imports without being
told (the net), and only then refreshes "last checked" — every write to the
database is a change the desktop pulls, so the job does not write on every
run. A refused request makes that run the net.

**Two settings, in Settings → Bank, kept by the job:**

- **Rules assign by themselves** — OFF on a fresh job. Off is the plan's
  suggest-only week: every imported transaction waits in the inbox, and
  where a rule knows the answer it is offered as one click. Nothing new on
  the screen was needed: the inbox already offers a rule of the row's own
  name.
- **Check the bank every** 10 min · 30 min · 1 hour · 3 hours · don't ask
  (the last one was first labelled "hourly only", which read like a second
  "1 hour"; it is the off position — renamed 2026-12-19, 0.22.2)
  — 30 minutes on a fresh job (another person's bank may draw the line
  elsewhere; the user's has taken 10 for a week).

**The desktop.** `main/bank-job-transport.ts` is the real transport; the
made-up stand-in stays for the demo app and the tests. The Bank page asks
the job to look while it waits for a login, which is also how a re-login is
noticed at once (the connector sends no report of its own for it).

**The phone.** One small thing in the next build, settled as the plan asked:
editing a purchase the bank still shows as pending keeps it pending, and a
waiting row that gets its Plan item there leaves the inbox — the same
function the desktop's edit form uses. The phone's own inbox is still
step 5.

**Decided while building — confirmed by the user on 2026-12-19 ("Yes to
all"): points 1 to 4 below and the wait for every account's answer, as they
were put to him. Points 5 and 6 were not put to him in chat and stand as
built until he says otherwise.**

1. **The job gets the cloud database's address and token from the app**, by
   itself, at set-up and whenever they change. Nothing new is typed; the
   job needs a token that can write, and the app already holds one. The
   Settings form says so. The alternative — a second token made in the
   database's dashboard and typed in — is more steps for the same access
   (the database's tokens are "read" or "everything"). The PC keeps only a
   fingerprint of what it handed over, to notice a change.
2. **So the bank import needs sync to be on.** Without a cloud database
   there is nowhere the job could write while the PC is off. The Bank page
   and Settings say which step is missing.
3. **The job starts careful**: rules only suggest, and it asks every 30
   minutes. Both are one click in Settings.
4. **No notification from the real job yet** (the plan's order: the phone
   is step 5 — *built since, as 0.23.0: see "The phone's notifications"*).
   The spike's job is untouched by all this and keeps sending
   its notifications from its own connection — at the price of the bank
   being read on two connections until the spike is taken down. It can no
   longer read the database once that is schema 5 (it only ever counted
   rows there), which does not affect its notifications.
5. **Removing a bank needs the connector to answer.** If the connector
   cannot be reached the job keeps the bank's token, so the bank can still
   be disconnected later.
6. **A bank whose every account is "don't import"** stays connected and
   imports nothing.

**Tested** (made-up data only): the job's own functions on stand-ins for
the connector, its storage and the database (28 tests: the key shown once,
the doors closed to a wrong or old signature, a forged or altered report
refused, a login finished by the report, by the app's check, and by both;
the wait for account answers; an import in three requests; the same report
twice; two runs from one cursor; suggest-only; pending → posted on one row;
the history stepped over and a typed purchase linked; another schema
version; a lost row put back; the schedule; log in again; remove; the log
searched for names, amounts and keys). The app's side against that same job
over HTTP (10 tests, among them: the key appears in nothing that is sent; a
stranger's address gets one question and no secret). Then the whole path in
the demo app with the job run on this PC and a stand-in cloud: set-up with
a wrong key and a wrong address refused, Add a bank, the account tiles,
purchases arriving in the inbox, a transfer pair, a rule assigning, a
pending purchase posting, the desktop saving a rule while the job wrote —
no conflict. And the job bundled for Cloudflare (249 KiB) and run in its
local runtime.

**Not proven until the first real deploy:** the connector's report of a
finished login and its signature; its account list; log in again; remove;
the guard that lets only one of two runs write (it relies on the cloud
database counting changed rows as SQLite does locally — if it did not, every
import would be refused and the log would say "raced": nothing would be
harmed); CPU time per run on the free plan.

**The first real run — 2026-12-19, the same day.** The user deployed the job
to their own Cloudflare account, the desktop went to 0.21.0, and they set it
up through Settings and added their bank on the Bank page, with no terminal
after the deploy command. Read from the installed app as yes / no and counts
of the job's own work (no name or amount was looked at):

- The login on the connector's page came back as a bank on the Bank page
  with both accounts, each was given its app account, and the first import
  ran. So the connector's report of a finished login, its signature and the
  account list work on the real thing.
- **The write guard works on the real cloud database**: the import's rows and
  its cursor were written in one request, and it was not refused as "raced".
- Every transaction the first import found was a purchase still pending at
  the bank that the user had ALREADY typed in: each was linked to its typed
  row (step 4 of the matching) and nothing was added. Those rows now carry
  the Bank and Pending badges until they post.
- The desktop was synced with nothing waiting and no conflict afterwards.

Still unseen on the real connection: a purchase the import itself creates
(and with it the inbox on real data), a posting, log in again, remove, and
CPU time per run. The connector now counts two connections for this bank —
the spike's and this one — until the spike is taken down. *(2026-12-23: the
spike is down and the connector still counts two of ten. Its count is of
connections created, not of those that exist.)*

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
  **Read on 2026-12-23: it does not.** The connector's billing docs and its
  help article on the Trial plan both say that removing a connection made
  on that plan does not allow another to be made; the ten are connections
  ever created. Seen on the real account the same day: the spike's
  connection was removed and the dashboard stayed at two of ten. So each
  "Add a bank" uses a place for good, and Remove followed by Add uses a
  second one. Neither built nor decided: a warning on the Remove button,
  and showing how many places are used (the job cannot read that number
  from the connector; it could only count what it has made itself). Not
  checked on the real account: that "Log in again" leaves the count alone.

### The notification

- One per transaction, when it is first seen:
  "Corner Market $42.10 → Groceries" (a rule matched) or
  "New: Corner Market $42.10. Tap to assign." (no rule yet).
  *As built:* one notification per import with a line per transaction
  (part 1), and since part 2 (0.24.0) a last line "Tap to assign" when
  something in it waits — see "The phone's inbox".
- Several at once become one summary ("4 new transactions").
- When a pending amount changes on posting (a tip, a fuel hold) there is a
  second, quiet one. Posting at the same amount is silent. (Confirmed by
  the user on 2026-12-10, after the spike sent both: "if I get the Pre
  update - there really is no point on getting the Post one … unless it has
  some issue". The spike's job follows it since that day.)
- The posted version is found through the connector's pointer to the
  pending one, which proved reliable (see "How pending becomes posted at
  this bank"). The row keeps the pending one's date: that is the day of
  the purchase.
- Alerts beside the plain transaction line (point 18): "Low balance:
  Everyday $42.10" when an account goes under the user's limit, "Balance
  at zero" / "Overdrawn" at and below nothing — once per crossing, not at
  every check; and a transaction that is a deposit, a bank fee, an
  overdraft fee or a returned item says so in front of its name. What a
  transaction is comes from the connector's own category first (checked on
  the real connection, 2026-12-13: every transaction carries one, and
  deposits are told apart from transfers in), then from the bank's line
  for a returned item. No bank fee or returned item has occurred on the
  real connection yet, so those two are untested on real data.
- A tap opens the transaction in the phone app.
  *As built (part 2, 0.24.0):* a tap opens the account the notification is
  about, or the Cash tab when it is about more than one — the inbox is on
  top of both. Not the single transaction: one notification can hold
  several.
- Proposed transport: Firebase Cloud Messaging (free, no billing account).
  It adds the notification permission to the APK and a config file that is
  gitignored like the signing key.

### The phone's notifications — built 2026-12-19 (0.23.0, step 5 part 1), deployed the same night

The real job now tells the phone, so the spike's job can be taken down once
this has run for real. **Deployed and live since the night of 2026-12-19**
(PR 54 merged into `main`): the job deployed again (job version 2, holding
the push project's key), the installed desktop app at 0.23.0, the new phone
build installed and one phone switched on. **Not seen yet: a real purchase
announced by the real job**; until it has been, the spike's job stays up
(and a purchase is announced twice, once by each). *(Seen since: the user
reported on 2026-12-23 that notifications for a purchase and for a paycheck
had arrived and been answered on the phone, and took the spike down that
day.)*

*As it was built:* tried on this PC only — the job with a made-up
connector and a made-up push service, the demo desktop app, and the phone's
page in a browser with a made-up push plugin. No real phone, no real push
project and no deploy were involved in the build itself.

**How the three programs meet.** No address or code is typed anywhere:

```
desktop  Settings → Bank → Phone notifications
         "Choose the key file" (the push project's key) ──▶ the job keeps it
phone    Settings → Notifications → the switch
         Android's permission → its push address ──▶ a PushDevice row in the database
job      after an import's rows are written:
         reads the PushDevice rows ──▶ one notification per phone, through the push service
```

- **The desktop** (`components/settings/BankSection.tsx`, the last row): the key
  is a file (a Firebase "service account" key), so it is picked, not typed.
  The app sends three of its values to the job, which signs in to the push
  service with them once and only then keeps them. Nothing of the key stays
  on the PC — only the date, like the connector's keys. "Send a test" sends
  one notification to every phone that is switched on and says how many it
  reached. A job deployed before this is recognised (it does not say whether
  it holds a push key) and the row says to deploy it again.
- **The phone** (`phone/src/screens/NotificationsSection.tsx`,
  `data/bank-notifications.ts`): one switch, "Notify me about new bank
  transactions". On = permission, address, the row; off = the row is
  removed. While on, a switch per kind of alert and the balance alert's
  limit, stored in the phone's own row. Below, the bank connections as
  read-only lines (name, WORKING or LOG IN AGAIN, last checked). With no
  bank connected the switch is off and disabled. At every start the app
  hands its address over again if it changed or its row is gone. "Forget
  this device" also switches notifications off.
- **The job** (`cloud/job/src/job.ts → announce`, `push.ts`): after the
  write, and only by the run that wrote — of two runs at once one writes and
  that one notifies, so a purchase is announced once. A notification that
  cannot be sent never fails or undoes the import. A phone the push service
  no longer knows is removed from the database (the app puts itself back at
  its next start).

**What is said** (`renderer/lib/bank-notify.ts`, shared by the job and the
phone; the choice of what to announce was already the matching module's):

- A transaction once, when first seen: "Corner Market $42.10". With "→
  Groceries" (or "→ Income") only when a rule really assigned it; while
  rules only suggest, no envelope is named.
- One notification per import, a line per transaction, the most urgent
  first; at most three lines, then "and 2 more".
- A posting at the same amount: nothing. At another amount: "Diner $24.00
  (was $20.00)", on a second, silent notification channel.
- Never: a purchase the user typed in themselves, a move between their own
  accounts, the word "pending".
- "Deposit: ", "Bank fee: ", "Overdraft fee: ", "Returned item: " in front
  of a transaction that is one (the connector's category; the bank's line
  for a returned item).
- "Low balance: Checking $42.10", "Balance at zero", "Overdrawn": a
  checking account that feeds an app account, against each phone's own
  limit, once per crossing (kept by the job per phone and account; a
  recovery is not announced and makes the next dip news again). An alert
  that could not be sent is tried again at the next read.

**The log** keeps what became of a notification ("sent 1", "gone 1", "no
phone", "not set up", or the push service's code) and never a word of it.

**Decided while building — confirmed by the user on 2026-12-19** ("Keep
them", in answer to "Keep all eight choices as built?"):

1. **The wording is the spike's final one** (one notification with a line
   per transaction), not the "New: … Tap to assign." of the first proposal
   above: there is nothing to tap to until the phone has its inbox (part 2).
2. **Five switches**, all on for a phone that was just switched on:
   purchases and payments · deposits · bank fees (overdraft fees among
   them) · returned items · low balance, with its limit ($100 to start
   from). Point 18 named the alerts; how they are grouped is this build's.
3. **The balance alert is for checking accounts only** (the spike's rule),
   and only for one that feeds an app account — its name is what the alert
   calls it.
4. **Two notification channels on the phone**: transactions and alerts show
   on screen with a sound; a changed amount is silent. Android lets the user
   change either afterwards.
5. **The job removes a phone the push service calls gone.**
6. **"Forget this device" switches the phone's notifications off first.**
7. **A phone build without a push project still builds** and says in its
   Settings that it cannot receive notifications (the spike's build stopped
   without the file). Nothing of the user's push project is in the repo.
8. **Not in part 1:** a tap opening the transaction (part 2), and the
   "log in again" notice as a notification (the plan's last step; the
   phone's Settings line and the desktop's card say it meanwhile).

*Since then (part 2, 0.24.0, see "The phone's inbox"):* point 1's wording
gained a last line, "Tap to assign", now that there is something to tap to;
and of point 8, the tap is built (it opens the account, not the single
transaction), while "log in again" as a notification is still open.

**Tested** (made-up data only): the job on stand-ins, with a made-up push
service that checks the job's signature with the key's public half (15 new
tests: the key kept only once accepted, announced once and by one run, a
rule's envelope, silent and changed postings, typed-in and transfers left
out, each phone's switches, the balance alert per crossing and per limit, a
failed notification, a gone phone, no phone / no key, one sign-in an hour,
the log searched for the notification's words); the desktop's routes on the
stand-in job and over the real transport against the real job; the row in
Settings; the shared wording; the phone's switching on and off, its
start-up check, and its section as drawn. Then the whole path by hand in
the demo app and the phone page: the key file through the real file field,
the phone's switch writing its row, purchases, a low balance, a silent
posting, a changed choice, "Send a test", switching off.

**Not proven until it runs for real** (written before the deploy; since
then the job's deploy, a real push project's key through Settings and a
phone switching on have happened — a real purchase's notification has not
been seen yet): everything on a real phone with the
new build (the permission question, the address, the two channels, the
start-up check); a real push project's key through Settings; the job's
deploy; a bank fee or a returned item actually occurring. That a message
naming a channel the phone does not have falls back to Android's default
one is the push service's documented behaviour, not something tried here.

### The phone's inbox — built 2026-12-19 (0.24.0, step 5 part 2), deployed the same night

A bank transaction that waits for its Plan item can now be answered on the
phone, and the answer teaches the rule exactly as on the desktop. **Tried on
the PC before it went out**: the phone's page in a browser at 412×915
against the local mock, filled with made-up imported rows (`npx tsx
scripts/phone-fill-mock.ts --inbox`), and the job on its stand-ins.
**Deployed 2026-12-19** (PR 56 merged; the job deployed again as version
"3", the desktop at 0.24.0, the new phone build installed by the user). Not
yet reported from the real phone: a tap on a real notification, and the
keyboard over the Assign screen.

**Where it lives, and why there.**

- **A block at the top of the Cash tab**, for every open account — the
  inbox's home. The Cash tab carries the number that waits (an amber count
  on its icon, seen from every tab, the Plan start page included), and a
  tap on a notification lands there.
- **The same block at the top of an account's ledger**, for that account —
  where the desktop has it. An account's row on the Cash tab carries its
  own count.
- **Not a tab or a screen of its own**: on most days it holds one or two
  rows, so the user opens Cash, answers, and it is gone. With nothing
  waiting the block is not there at all (and the rules are not even read).
  While rules only suggest, everything waits: the block then shows its
  first four rows and "Show all N", so the accounts stay one thumb away.
- **In the ledger's list** a waiting row says "Needs a category" (or
  "Dropped by your bank") where its category would stand, and a tap on it
  opens the Assign screen instead of the edit form — the form would give
  it a category without teaching the rule. Rows from the bank carry the
  desktop's BANK and PENDING marks.

**Answering.**

- **A tap on a row opens the Assign screen** (full screen, like the
  transaction form): the Plan item through the form's own picker, the
  payee, and the "FROM NOW ON" card whose switch is ON by default. Off is
  "just this once", and only then a checkbox offers "Always ask about …".
  Money coming in has "Income (a paycheck)" as the picker's first row.
- **The one-tap suggestion** ("Same as Corner Market → Groceries") is a
  button under the row and on the Assign screen.
- **A row the bank dropped** has Delete (behind a confirm) and Keep.
- **Every answer writes exactly what the desktop writes**, as one
  transaction: the phone calls the desktop's own `planAssign` /
  `planAcceptSuggestion` / dropped-row operations
  (`renderer/lib/bank-inbox.ts`) and sends the planned operations through
  `DataStore.batch` — one transaction over the phone's connection, all or
  nothing (`phone/src/data/inbox.ts`, `queries.ts → Writer.batch`). The
  sentences of the "FROM NOW ON" card moved from the desktop's dialog into
  that shared file, so both apps say the same thing about a choice.
- **So the phone now writes a third thing**: beside transactions (with the
  payees they name) and its own `PushDevice` row, the `BankRule` an answer
  teaches. It still has no rules LIST, no connections and no account
  mapping (point 15): a rule is changed or deleted on the desktop.

**A tap on a notification.** The job puts a small note beside a
notification's text (`renderer/lib/bank-notify.ts → NotificationTap`, sent
as the push message's `data`): open the Cash tab — or, when every line of
the notification is about ONE of the user's accounts, that account. It
holds the app's own id of that account and nothing else: no name, no
amount, no bank id, no transaction. The phone reads it trusting none of it
(an id that does not look like one is dropped), refreshes its lists, and
goes there; a tap never leaves an open form (a half-typed transaction, a
half-made choice). A notification arriving while the app is open only
refreshes the lists, so the count and the new row appear by themselves.

**The wording's open point — settled this way.** A notification that
brings something to assign ends with one more line, **"Tap to assign"**
(after "and N more" when there is one). It is there when at least one of
the transactions this phone is told about waits in the inbox; never for a
transaction a rule assigned, a changed amount or a balance alert. While
rules only suggest, every notification of a purchase ends with it — which
is true: everything waits.

**This part needs the job deployed again and a new APK** (both, for the
tap; the inbox itself only needs the APK). The desktop only gets the
shared wording moved — nothing it shows changes — so it can follow at any
time. No schema change.

**Decided while building — confirmed by the user on 2026-12-20** ("Keep all
nine", after the nine were listed to him in plain words):

1. **Where the inbox lives**: the block on the Cash tab (all accounts) AND
   in each ledger (that account), with counts on the Cash tab and on the
   account — not a tab or a screen of its own.
2. **A tap on a waiting row in the ledger opens Assign, not the edit
   form.** So a waiting row's amount, date or memo cannot be edited on the
   phone until it is answered (the desktop can).
3. **A row of the block is one big button** ("Assign ›" at its right end)
   instead of the desktop's small Assign button; the one-tap suggestion is
   a button of its own under the row, full width, so the Plan item it
   names is never cut off.
4. **The payee on the Assign screen is a text field**, filled with the
   payee the desktop would start with (the row's, one of the user's with
   the merchant's name, or the merchant's name as a new payee). Typed text
   names an existing payee or makes a new one; an emptied field means what
   it means on the desktop (the starting payee).
5. **"Tap to assign"** as the last line of a notification that brings
   something to assign (see above).
6. **A tap opens the account (or the Cash tab), not the single
   transaction**, and never leaves an open form.
7. **Closed accounts are left out** of the phone's inbox and counts (the
   phone lists no closed accounts; such a row still waits on the desktop).
8. **The answer's toast is at the top of the screen**, under the title bar
   (the bottom holds the tabs and the "+").
9. **"Use this from now on?"** — the desktop's question after its edit
   form changed the Plan item of a row from the bank — is NOT on the
   phone: its edit form saves as before. A rule is taught on the phone
   only from the inbox.

**Tested** (made-up data only): every kind of answer given the desktop's
way and the phone's way into two real databases that start alike, the
tables compared afterwards (with and without "from now on", "always ask",
the suggestion, another Plan item for the fuel, a paycheck, a name that
always asks, a line without a name, Keep, Delete); a batch that cannot
finish leaving nothing; the same batch over real Hrana against the sync
mock; the block, the Assign screen, the ledger's marks and the counts as
drawn; the tap's route and the app's listening; the notification's last
line and its tap in the shared wording and from the job (an id and nothing
more; not in the log). Then walked in the browser at 412×915: the
suggestion, Assign with "from now on" (the second waiting purchase of the
same shop answered with it), a paycheck, "just this once", a dropped row
kept and another deleted, the count going away from the block, the
accounts and the tab, a faked tap opening the account, and the Assign
screen in a 412×500 viewport (the keyboard's size) with the payee field
above the pinned button.

**Not proven until it runs for real:** anything on a real phone — the tap
on a real notification with the app open, in the background and closed
(read from the push plugin's Android source: the note travels on the
intent that opens the app, and the plugin keeps the event until the page
listens; not tried), the keyboard over the Assign screen, the toast under
the real status bar; the job's deploy; what the status line says after the
database refuses a batch (the mock gives its errors no SQLite code).

### The finish — built 2026-12-20 (0.25.0, step 6), deployed the same day

Four pieces, kept apart so that each can be committed by itself.

**1. The README**, rewritten as what the repo is for now: a showcase of a
personal project, with no download yet. What it does in a short list that
links into the tour, a "Bank import (optional)" part (what it is, the four
things it needs, where the step-by-step is), how it is built (one data
layer, one set of rules shared by the desktop, the phone and the cloud job),
how to run it yourself, the status. The Prisma-era description is gone.

**2. The tour** has a 17th step, "Connect your bank" (`docs/index.html#bank`,
the target the Bank page's and Settings' guide links already pointed at), with
six pictures made by `tour.mjs`: Settings → Bank set up, the Bank page, the
inbox above the ledger, the Assign dialog with "From now on", the ledger after
the answer, and the learned rule. The story: Alex connected "Example Bank" two
days before the story's last day; the paycheck and one purchase that were
typed in already are recognised and only gain the BANK mark; two purchases at
Corner Market and a meal at City Diner wait; one answer assigns both Corner
Market purchases and teaches the rule. It is made with the stand-in job of
`main/bank-job-standin.ts` and `scripts/demo/bank-rows.ts --tour`, which hands
a made-up answer (`bank-answer.ts → tourAnswer`) to the real matching code.
The page's hero and footer now say that this is a showcase with no download,
and the "Phone app: coming soon" line became what the phone app is.

**3. Three notices.** Each changes the cloud job, so the job has to be
deployed again (`npm run bank-job:deploy`, the user's); the desktop shows its
part after `deploy:prod`, the phone its new switch and line with a new APK.
No schema change.

- *The balance check.* The connector's change answer already carries the
  balances of the accounts that have something new. The job now notes both
  of the bank's numbers ("current" = what has posted, "available" = less the
  pending purchases) and the time on the account in the connection's account
  list (`BankSync.accounts`, JSON — so no migration), in the same request as
  the rows. The app compares (`renderer/lib/bank-balance.ts`, pure): an
  account is in step when its posted rows equal "current", OR all its rows
  equal "available", OR all its rows equal "current"; only when no pair is
  equal does it say by how much the two differ. Shown on the Bank page's
  account tile ("Balance matches your bank" / "$12.50 more here than at your
  bank") and, only while it differs, as an amber note under the ledger's
  header with both numbers. Because the desktop writes into the same list
  (the "don't import" flags), the import's write is guarded: a list that
  changed since the run read it makes the run write nothing, and the next
  run starts from what is there.
- *"Your bank wants a new login" as a notification.* Wherever the job marks a
  connection as needing a login (an import the bank refuses, the connector's
  own report), the phones are told: "Example Bank wants you to log in again.
  Nothing is imported from it until you do. On your PC: Bank → Log in
  again." The connector's warning that a login WILL lapse is said as "will
  want a new login soon". Once per trouble: what was said is kept with the
  connection in the job's storage and forgotten when the connection works
  again. It counts as said only when the push service took it for at least
  one phone, so with no phone or no push key the next run tries again.
- *Nothing checked for a day.* Two halves, because a job that is not running
  cannot report itself. (a) The job, when it is alive but its imports keep
  failing for 24 hours (the connector refuses for a reason that is not a
  login, the database is of another version because the app was updated and
  the job was not, an account lost its answer), tells the phones once. (b)
  The apps work it out from the row's own "last checked" time, which the job
  refreshes hourly: the bank's card on the Bank page and its line in the
  phone's Settings turn to "NOT CHECKED" with a sentence. That half needs no
  job at all.

The phone's Notifications part gets one new switch, "Bank connection", for
both of the last two; a phone row from before it reads as on, so a phone
that still has the older app hears the notices and merely lacks the switch.

**4. A proof of one tour step as a moving clip** (the user's ask of
2026-12-19): `scripts/demo/record.mjs` records the page with Chrome's own
screencast, draws a pointer into the page (headless Chrome has none), clicks
with real mouse events and types at a person's pace, and writes an animated
WebP with `sharp`. `scripts/demo/clip-proof.mjs` records the "A lower price
for a while" step with it, into a gitignored folder. The tour itself is
unchanged. The user looked at it and said yes to clips for the other steps
(2026-12-20). **Built the same day, in its own session:** seven steps of the
tour are moving clips now, recorded by the tour itself (`TOUR_CLIPS=1`), and
`clip-proof.mjs` is gone. See `CLAUDE.md` → "Demo tour" → "Moving clips".

**Decided while building — CONFIRMED by the user on 2026-12-20 ("Yes to all
three decisions", after the twelve were put to him as one of three open
decisions):**

1. *The bank's balance lives in the account list's JSON, not in a column.* No
   migration, so the desktop, the phone and the job do not have to go out
   together. The cost: the list is written by two programs, hence the guard.
2. *"In step" is any one of three equal pairs.* Banks differ in what
   "available" counts, and a warning that fires on an ordinary day would be
   ignored on the day it matters.
3. *A transaction typed in by hand that the bank has not shown yet counts as
   a difference.* The app cannot tell it from a mistake (a row has no
   "created at"). The note says so in words.
4. *The check is on the desktop only*, on the Bank page (always) and in the
   ledger (only while it differs). No phone screen and no notification for it.
5. *Only accounts that hold money are compared* (checking, savings and their
   kind): a card's balance is what is owed.
6. *One new phone switch, "Bank connection", covers both notices*, on by
   default.
7. *A connection notice carries no place to land:* the fix is on the desktop,
   so a tap just opens the phone app.
8. *"A day" is 24 hours since the last check, and a bank that was only just
   added and still waits for its accounts' answers is not nagged.*
9. *A job that cannot reach the database cannot notify* (the phones'
   addresses are in the database). Only the apps' own "NOT CHECKED" covers
   that case, and a job that is gone altogether.
10. *The tour's bank step uses the stand-in job, not the real job run
    locally*, so Settings → Bank shows the demo's blue note ("a made-up cloud
    job answers here") in the picture, and the address in it is a made-up
    example. The alternative would have put a loopback address in the picture.
11. *No pictures of the cloud provider's, the connector's or the push
    service's own sites.* Those are theirs; the job's README has the steps in
    words.
12. *The README lost its long feature lists and its emoji headings*, and
    gained a text diagram of how the parts fit.

**Answered by the user on 2026-12-20, in the same "Yes to all three
decisions":**

- *`cloud/spike/` stays in the repo* once the spike's job is taken down. It
  remains what its README calls it, the throwaway code of the first trial,
  kept as the record of how each check was made.
- *The tour's other steps become moving clips.* The proof was the go-ahead.
  Not built yet: it is a piece of work of its own (which action each step
  shows, a recording mode in `tour.mjs`, the page's markup with the still as
  the fallback, the weight of the page), to be started in a fresh session.
  *(Built 2026-12-20 in that session: the user picked seven steps; see
  `CLAUDE.md` → "Demo tour" → "Moving clips".)*

**Still the user's to decide:** unchanged from "For other people", whether an
APK is ever published.

**Not proven until it runs for real:** the three notices on a real phone and
a real connection, and above all whether the user's bank reports its two
balances the way the comparison expects.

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

**Built: the matching module — 2026-12-15 (0.18.0, step 3 part 1).**
`renderer/lib/bank-matching.ts` and `bank-merchant-key.ts`: pure code with
no database, network or clock in it, so the cloud job, the desktop and the
phone all run the same file. It takes the connector's transaction and the
rows the app has, and returns what to write; a whole answer of the
connector comes back as one batch. The eight steps are as listed above.
What the list left open, and how it was settled:

- **Pending → posted is the connector's pointer and nothing else.** The
  "second rule" of "For the real build" (account, amount, merchant) turned
  out to be step 4 itself: a posted transaction whose pointer names a
  pending one the app never had is new to the app, and from there it can
  only meet rows that have NO bank id. Every pending row has one, so a row
  that is still pending can never be paired by amount. Tested with two
  pending rows of the same amount on consecutive days: a third purchase of
  that amount uses up neither, and each posting finds its own day whatever
  order they arrive in.
- **Order inside one answer.** Added and modified first (pending before
  posted), the removed ones last. The connector takes the pending one away
  in the same answer that adds the posted one; the other order would
  delete the row a moment before its posted version looks for it.
- **Dates.** The row keeps the pending record's date. A date moves only
  while the transaction is still pending and the import made the row. A
  transaction first seen already posted gets the connector's purchase date
  when it gives one, else the posting day — the purchase day is NOT fished
  out of the bank's line (its wording was never looked at).
- **Gone (step 1), "never touched" defined:** the row is as the import
  wrote it — nothing chosen, or exactly what a rule gives that merchant —
  and the memo is still the bank's line. Such a row is deleted. Anything
  else the import made is kept, loses its bank id and goes to the inbox as
  "the bank dropped this"; without the id, a later report of the same
  purchase finds it again through step 4 and what the user set survives. A
  row the user TYPED is never deleted: it only loses the link.
- **Typed in already (step 4):** the nearest date wins, then the earlier
  row. A typed row linked to a pending purchase shows as pending until it
  posts; nothing the user typed changes, the date included.
- **Transfers (step 5):** the connector has to file this side under
  transfers, and the other side has to be in the app, in the other
  connected account, the opposite direction, the same amount, within three
  days and still unassigned. Both sides in one answer become the pair at
  once. When the second side comes in a later answer, the first waits in
  the inbox until then (and may be announced as new once — the one case
  where a transfer can ask for a Plan item; not seen on real data). A side
  the user already gave a Plan item stays as they decided.
- **Rules (step 6):** a rule whose Plan item was deleted sends its
  transactions to the inbox with its payee. An Income rule only ever
  applies to money coming in.
- **A refund is assigned by itself:** money IN from a merchant that has
  only a rule for money going OUT goes back into that rule's Plan item (an
  "always ask" store asks). A rule for money coming in from that merchant,
  when the user makes one, wins.
- **A row still waiting untouched in the inbox** is given to a rule that
  exists by the time the bank reports it again (the posted version often
  carries a clearer name than the pending one).
- **The paycheck needs its rule once.** A deposit the connector files under
  income, from a name with no rule, is NOT made Income silently: it goes to
  the inbox with a hint, so the inbox can ask "is this your paycheck?".
- **Close to a rule (step 7)** is decided on the keys: the same letters
  without spaces, one name opening the other, word-for-word abbreviations
  ("mkt" for "market"), or a small typo. It is only ever a suggestion.
- **What is not imported:** a bank account the user did not map, a $0
  entry, and anything that POSTED before the connection's first day. A
  pending transaction is always taken, whatever its date.

Not verified — written against invented data: a transfer whose sides come
in different answers, a refund, a bank fee, a returned item, and all of
the description clean-up below.

Known and left for later: an imported row the user DELETES comes back when
the bank reports that transaction again (its posted version, or a
re-read). Whether deleting should be remembered is a question for the
inbox's design.

### The merchant key

*Built 2026-12-15 (`bank-merchant-key.ts`).* The order is: a
person-to-person payment's recipient → the connector's merchant name → a
party the connector calls a merchant or marketplace → the bank's line,
cleaned. A payment is person-to-person when the CONNECTOR calls one of its
parties a payment app (the labels the spike saw); the app's name is taken
from that label, so no list of apps has to name the user's — a few widely
used ones are also recognised by wording, as the fallback for a connector
that labels nothing. A payment-app line that names nobody gets NO key (it
can never match or make a rule), so a rule can never be learned on the
app's name.
The clean-up was written against invented lines in the usual shapes of US
bank lines; **no real line was looked at**, and where the recipient's name
sits in the user's bank's lines is still unknown. A line it cleans badly
still gives a stable key for that merchant, so the cost of a miss is one
extra question.

The connector's cleaned merchant name when it gives one; otherwise the bank's
description with the noise removed (dates, card digits, reference and store
numbers, the city at the end). A person-to-person payment is keyed on the
**recipient**, so money sent to one person never lands in another person's
item, and a first payment to someone new asks once.

### One merchant, several envelopes (user, 2026-12-16 — to build at the start of part 2)

Raised by the user before part 2, from the spike's notifications: the same
chain sells groceries and fuel, the connector gives both the SAME merchant
name, and the bank's lines differ only by a word ("… MARKET #2409" against
"… MARKET FUEL2409"). A rule on the merchant alone would send fuel to
wherever the small daily purchase goes.

**Checked against the module as built (made-up lines of those shapes):**
both lines get the same key today, with and without the connector's name —
the clean-up throws "FUEL2409" away whole, as a store number. So the
concern is real and part 1's key is too coarse here.

**What changes:**

- The clean-up keeps a word that is glued to a number ("FUEL2409" → "fuel"),
  so the bank's line can tell the two apart.
- A transaction has TWO keys: the general one (the merchant, as now) and a
  specific one from the bank's line when that says more ("corner market
  fuel"). A rule can be stored under either.
- Lookup: the specific key first. If it has no rule and it differs from
  the general key, a rule on the general key is NOT applied silently — the
  transaction goes to the inbox as a suggestion ("Same as Corner Market?"),
  exactly like the plan's "close to a rule" step. "Yes" keeps one rule for
  both; another Plan item saves a rule under the specific key ("Corner
  Market Fuel → Gas"), and from then on each goes its own way.
- The notification names the specific one too ("Corner Market Fuel"), so
  the user can tell them apart on the phone.
- The plain "always ask" rule stays for a shop where even the line does not
  say what was bought.

**Built 2026-12-16 (0.19.0, step 3 part 2), in `bank-merchant-key.ts` and
`bank-matching.ts`.** As described above. What the description left open,
and how it was settled:

- **When does the line "say more"?** The merchant's name has to be FOUND in
  the cleaned line (word for word; a word may be abbreviated, "MKT" for
  "market", or written together), and only the words right AFTER it count —
  words in front are the card processor's tags. Words that say nothing about
  the purchase are skipped (web endings, "inc", "store", "bill pay",
  "payment" …), at most three are taken, and the specific name is built on
  the MERCHANT's spelling ("Corner Market Fuel" however the bank abbreviates
  the chain). When the name cannot be found in the line there is no specific
  key and everything is as before.
- **The glued word is kept narrowly:** at least three letters, then three to
  six digits ("FUEL2409" → "fuel"). One letter and a long number, letters and
  digits mixed, a label glued to its number ("REF123456", "CARD1234") are
  still references; a word with one or two digits ("STUDIO54") is still a
  name, kept whole.
- **Without the connector's merchant name** the cleaned line IS the name, so
  the pumps get "corner market fuel" and the shop "corner market": two keys,
  and it is the existing "close to a rule" step that asks.
- **The row stores the specific name** (`bankMerchant` = "Corner Market
  Fuel"), and the notification's name is the same. So everything that works
  from a row — the inbox's suggestion, learning a rule — uses the specific
  key without any new code.
- **"Yes, same as Corner Market" is stored as a second rule row** under the
  specific key with the merchant rule's target — the way step 7 already
  saves another spelling. For the user it is one envelope for both, asked
  once; in the rules list it is two lines ("Corner Market → Groceries",
  "Corner Market Fuel → Groceries"), which is also where the pumps can later
  be sent somewhere else. Without a stored answer the next fuel purchase
  would be asked about again.
- **An "always ask" rule on the merchant still applies to a line that says
  more** (it asks anyway, and carries the payee). A merchant rule whose Plan
  item was deleted behaves as for the merchant. Only a rule that would
  ASSIGN (a Plan item, Income) is held back and offered as the suggestion.
- **A refund from the pumps** goes to the pumps' envelope when they have
  their own rule; with only the shop's rule it asks.

Not verified, as for the rest of the clean-up: no real line was looked at.
The shapes are the two the user described. A line whose extra word is not
about the purchase (a town with no state behind it) costs one question,
answered once.

**Found on the way, and corrected — money FROM a person:** the paragraph
below said that money from someone never shares a rule with money sent to
them. Part 1's code did not do that: its refund rule ("money IN from a
merchant that only has a rule for money OUT goes back into that envelope")
also applied to people, so money FROM Alex landed in the envelope the
payments TO Alex come out of. The refund rule is now switched off for
person-to-person payments: the first payment FROM a person asks once, and a
rule for it is its own row. A merchant's refund is unchanged.

**Person-to-person payments (the same conversation):** a payment-app line
of the shape "<APP> TO <LAST FIRST> ON <date> REF # <code>" was run through
the module with made-up names: two payments to the same person on
different days get the same key (the date and the reference are dropped),
keyed on the person when the connector labels the app and on "app to
person" when it does not — stable either way, so one rule sends every
payment to that person to their Plan item (decided point 6). Money FROM
someone is keyed on the sender and is a different direction, so it never
shares a rule with money sent TO them.

**Moves between the user's own accounts (same conversation):** they are
imported as one transfer in both ledgers (decided point 10) and change
nothing in the Plan: the total is the same, and which envelope the money
belongs to is still the user's move in the Plan, as today.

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
  (Confirmed 2026-12-15: the only reader is the account ledger's header,
  which totals Cleared and Uncleared; no Plan or Overview calculation reads
  it. A pending import therefore counts in the account's balance and shows
  under Uncleared, which is right.)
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

**Built: replay (2026-12-15, 0.17.0).** As proposed, with one change of
order that makes it safe: the replay is done on a SECOND local copy of the
cloud, and this PC's own copy is replaced only after the cloud has accepted
the result. So a replay that fails for any reason — the cloud gone, a
write that no longer fits, the app closed in the middle — leaves this PC
exactly as it was. What was built:

- a journal of this PC's unpushed writes (the stored row for a create, the
  body for an update), kept in memory and in a file beside the copy, so it
  survives the app closing with changes waiting;
- on a refused push: a safety copy of this PC's rows, the cloud's copy
  fetched beside the real one, the journal made again on it by the data
  layer's own batch in a replay mode (same id for a create; an edit of a
  row the other device deleted is left out and reported), the push, and
  only then the swap;
- for the seconds of the swap the data routes wait instead of failing, so
  a save made in that moment is neither lost nor refused;
- the user is still asked — with the reason, and with both old answers —
  when the journal does not cover everything unpushed or a write no longer
  fits the cloud's data.

Proven against the sync mock with the real libsql client: both sides'
rows survive with their ids, on this PC, in the cloud and on the other
device; so does a phone's write over Hrana. Not proven: the live run
against Turso (the mock is faithful to libsql's client, not to Turso's
servers) — the first real conflict on the installed app is that run, and
its safety copy is there if anything looks wrong.

For the import this means: the job may write to the cloud while the user
works at the PC, and nothing has to be asked.

### The cursor lives with the rows

The connector hands out changes from a cursor. **The cursor is stored in the
database it filled**, not in the job. Whenever the cloud's rows are replaced
by an older set (Sandbox → Keep, Import, "keep this PC's changes", a restored
backup) the cursor goes back with them, the job fetches the gap again, and
step 2 of the matching keeps the overlap from doubling. A cursor kept in the
job would silently lose every transaction imported during a sandbox.

## Data model (schema 5) — built 2026-12-15 (0.18.0), not deployed

A migration like the four before it: the desktop changes its own copy on
first use and the next sync gives the cloud the new shape. **It must not
reach the installed app before the new APK and the job's new deploy
exist** — the phone and the job refuse a database of another version.

New columns are last in their table and nullable.

**`AccountTransaction`** (pending uses the existing `cleared`: `false` =
still pending at the bank, which only the import writes)

| Column | Type | What it is |
|---|---|---|
| `bankTransactionId` | text, unique | The connector's id of the bank transaction the row mirrors: the pending id, then the posted id on the same row. Empty = not linked. |
| `bankDescription` | text | The bank's own line, as last reported. The user cannot edit it (the memo they can). |
| `bankMerchant` | text | The other party's name as the import settled it ("Corner Market"). Shown in the inbox; its key form is what a rule is found by. **Added to the proposal:** without it the desktop could not learn a rule for a row, because the connector's merchant name is not in the bank's line. |
| `importedAt` | date-time | When the import CREATED the row. Empty = typed by hand (also when a typed row was later linked). |
| `needsReview` | yes/no, default no | The inbox. May be empty on a row loaded from an older export: read as no. |

**`Account`**: `bankAccountId` (text, unique) — the connector's id of the
bank account it mirrors.

**`BankRule`** — unique on `merchantKey` + `direction`; another spelling of
the same merchant is another row.

| Column | Type | What it is |
|---|---|---|
| `merchantKey` | text | The key form of the name ("corner market"). |
| `direction` | text | `OUT` (money leaves the account) or `IN`. |
| `kind` | text, default `CATEGORY` | `CATEGORY` (payee + Plan item), `INCOME` (no category, memo "Income"), `ASK` (always the inbox). |
| `merchantName` | text | The name as first seen, for the rules list. |
| `payeeId` | text | The payee; emptied if the payee is deleted. |
| `categoryItemId` | text | The Plan item; emptied if it is deleted (the rule then sends to the inbox). |
| `createdAt` | date-time | When it was learned. |

**`BankSync`** — one row per connection; what the Bank page lists. No key
or token is ever stored here.

| Column | Type | What it is |
|---|---|---|
| `connectionId` | text, unique | The connector's id of the connection (not a secret). |
| `bankName` | text | |
| `importFromDay` | number YYYYMMDD | Nothing posted before this day is imported. |
| `cursor` | text | The connector's place; lives here so it goes back with the rows. |
| `accounts` | text (JSON) | The connection's bank accounts: id, name, last four digits, kind, and `skip` for "don't import". Written by the job. |
| `lastCheckedAt` | date-time | |
| `lastTransactionAt` | date-time | The last check that brought something new. |
| `lastError` | text | The connector's error code (never its message). |
| `needsReconnect` | yes/no | The bank wants a new login. |
| `removedAt` | date-time | Set when the user removes the connection. |
| `createdAt` | date-time | |

**`PushDevice`** — one row per install of the phone app.

| Column | Type | What it is |
|---|---|---|
| `address` | text, unique | The push service's address for this install. |
| `platform` | text, default `android` | |
| `name` | text | A label for the device. |
| `settings` | text (JSON) | Which alerts this device wants (point 18), and the low-balance limit: `{ purchases, deposits, fees, returned, balance, lowBalanceCents }` (fixed with the phone piece, 0.23.0; read by `parsePushSettings`, where anything missing is "on"). A JSON column, so that piece needed no migration. |
| `updatedAt` | date-time | The last time the phone confirmed the address. |

None of these is an Optimize input, so no signature changes and no re-plan
(pinned by a test).

Two things the migration itself taught, now rules in `migrations.ts`: a
column added to an existing table must be nullable even with a default
(an export made by the older build has no such column, and loading it
into a "must not be empty" column failed), and a unique column is added
plain with its index as a separate step.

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
   **Built 2026-12-15 as 0.17.0** (see "Built: replay" under "what has
   to change first"); not yet deployed to the installed app.
3. **Schema 5, the matching module, the desktop's side:** the Bank section in
   Settings (the connections with add / remove / log in again, which account
   is which, rules, last checked), the inbox, the badge, pending rows. Tested
   with a fake connector and made-up data. Add and remove need the job's
   small "connections" doors, so those are built here, ahead of the job's
   importing in step 4. The same section takes the job's address and key
   and then the connector's keys, which it hands to the job (point 17) —
   so the job is deployed as a generic program from here on, with no
   secrets file.
   **Part 1 of four built 2026-12-15 as 0.18.0: schema 5 and the matching
   module** (see "Built: the matching module" and "Data model"). No
   screen, nothing imports yet, and it is NOT deployed: the migration goes
   out together with the new APK in part 4.
   **Part 2 built 2026-12-16 as 0.19.0: the rule-key fix ("One merchant,
   several envelopes") and the Bank page with the keys in Settings** (see
   "The Bank page" → Built). Tested with a made-up stand-in for the job;
   not deployed, for the same reason as part 1.
   **Part 3 built 2026-12-16 as 0.20.0: the inbox above the ledger, the
   Bank / Pending badges and rule learning** (see "The Bank page" → the
   inbox, Built). Tried with made-up rows in the demo database; not
   deployed, for the same reason.
   **Part 4 built 2026-12-19 as 0.21.0: the cloud job and the real
   transport** (see "The cloud job, for real"). Tried on the PC with a
   made-up connector. Still to do, with the user present: deploy the job,
   update the desktop, install the new phone build — in one sitting — and
   connect the bank.
4. **The cloud job for real**, writing rows, no push yet. First week in
   **suggest-only** mode: everything lands in the inbox with what a rule
   would have done, so wrong matches cost nothing.
   **Built with part 4 of step 3 (0.21.0); suggest-only is the job's
   starting setting.** What is left of this step is the deploy and the week
   of watching.
5. **The phone:** the Notifications part of Settings (the switch and the
   read-only connection lines), the notification, the inbox, assigning
   (which creates the rule). New APK.
   **Part 1 of two built 2026-12-19 as 0.23.0: notifications from the real
   job** — the job sends them, the phone's Settings has its Notifications
   part, the desktop hands the push project's key to the job (see "The
   phone's notifications"). Tried on the PC with a made-up bank and a
   made-up push service, then **deployed the same night** (PR 54 merged;
   the job deployed again, the desktop at 0.23.0, the new phone build
   installed, the key file picked, one phone switched on) and its eight
   choices confirmed by the user. Still to see: a real purchase announced
   by the real job — then the spike can come down. No schema change.
   **Part 2 built 2026-12-19 as 0.24.0: the phone's inbox, assigning from
   the phone (which creates the rule), and a tap on a notification opening
   the account it is about** (see "The phone's inbox"). Tried on the PC in
   the browser check against the local mock, then **deployed the same
   night** (PR 56 merged; the job deployed again, the desktop at 0.24.0,
   the new phone build installed) and its nine choices confirmed by the
   user on 2026-12-20. No schema change. Not built in this part: the "log
   in again" notice as a notification (it came with step 6), and "Use this
   from now on?" after an edit on the phone (left out on purpose).
   **Built 2026-12-20 as 0.25.0 on branch `bank-import-finish`** (see "The
   finish"): the README and the tour page rewritten, the tour's bank step
   with six pictures and the `#bank` target of the app's guide links, the
   balance check, the "log in again" notification and the notice for a day
   without a check. Merged as PR 57 and **deployed 2026-12-20** (the job as
   version "4", the desktop at 0.25.0, the new phone build installed by the
   user); its twelve choices are confirmed. No schema change.
   **What is still to be seen on the real bank:** a real purchase announced
   by the real job (then the spike's job comes down — the user's to run;
   `cloud/spike/` stays in the repo by his decision), a real tap on a
   notification, whether the bank reports its two balances the way the
   balance check expects, and a bank fee or a returned item actually
   occurring. Rules still only suggest until the user switches that on. Also made: a proof of ONE tour step as a moving clip, for
   the user to look at before anything is decided for the other steps (he
   said yes to them on 2026-12-20; built the same day in a session of its
   own, seven clips, see `CLAUDE.md` → "Demo tour").
6. **Finish:** the README and the public tour page rewritten as what the
   repo is for now — a showcase of a personal project, with no download yet
   (user, 2026-12-09: keep it a showcase for now, and do this rewrite at the
   end of the bank-import work, not before; the README is badly out of date
   by then anyway: it still describes the Prisma-era data layer and knows
   nothing of sync or the phone app). With it: the README part and the
   picture-tour step for other people (see "For other people"), the balance check (the app's account balance against the
   bank's, with a warning when they differ), the "reconnect your bank"
   notice, a notice when nothing was checked for a day.

## For other people (the repo is public) — raised by the user, 2026-12-08

Someone else who uses this app has no bank import until they have what the
user set up by hand in the spike: a connector account, a cloud job, and for
the phone a push project and the phone app itself. The first part below is
decided (point 17); the phone part is still what to settle before the
feature is called finished.

**Why this part is not an afterthought (user, 2026-12-09):** the repo is a
showcase today, and the user wants the app to be something other people can
download later, once it is in a really good state. Nothing is being
published now. But what is built from here on is built so that it would
work for a stranger: set up through the app's own Settings, with nothing of
the user's compiled or written into it — no key, no address, no time zone,
no push project.

**Decided (point 17): the keys are typed into the desktop's Settings, like
the cloud database's.** The connector's keys still have to end up in the cloud job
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

What the step-by-step has to walk through, in this order (user, 2026-12-09:
it has to explain the cloud account too — typing keys into Settings is only
the last third of the set-up):

1. **The cloud account and the job.** Make a free Cloudflare account, put
   the job there, copy its address. This is the step with the most to get
   wrong, so it gets the most pictures. To settle when it is built: whether
   Cloudflare's "deploy this repository" button makes it a click, or it
   stays one command; and how the job's own key comes to exist without a
   terminal (for example: the job shows it once, the first time its address
   is opened, and never again).
2. **The connector account.** Sign up for the free plan, and where its two
   keys are found.
3. **Settings → Bank.** The job's address and key, then the connector's two
   keys (point 17).
4. **Add the bank,** and say which bank account feeds which app account.
5. **Phone notifications,** for whoever wants them: the push project and
   the phone build (see below — the hard part).

The guide also says what each account is for and that all three are free,
so nobody signs up for something without knowing why.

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

Answered 2026-12-09: keys go through Settings (point 17), not a documented
script. Still open: does the phone app stay build-it-yourself for others,
or is publishing an APK back on the table? It does not block the user's own
use.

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

Create the connector, cloud and push accounts; log in at the bank; hand
the keys over — in the spike by pasting them into the cloud job's secret
store, in the real build by typing them into Settings (point 17). The
assistant does none of these.

## Open questions

Answered on 2026-12-08 and moved to "Decided" (points 10–16): which
accounts, the notification's text, "within hours", rules from history,
connections in Settings, managed on the desktop only, the phone's
notification switch with read-only status. Answered on 2026-12-09
(point 17): the connector's keys are typed into Settings.

1. Keep the bank's name out of this public file, as drafted?

## Sources (2026-12-08)

- Plaid help centre: "Can I use Plaid for free?", "What is the Plaid Trial
  plan?", "Do the transactions endpoints provide real-time data?"
- Plaid docs: Transactions, Transactions webhooks
- Teller docs: Transactions, Webhooks
- Cloudflare docs: Workers limits and pricing
- Firebase pricing page (Cloud Messaging)
