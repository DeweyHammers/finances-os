# The bank import's cloud job

A small program for Cloudflare's free plan that reads your bank through a
bank connector while your PC is off and writes what it finds into your own
cloud database (`plans/bank-import.md`) — and, if you want, tells your phone
about each new transaction. The desktop app's Bank page and Settings → Bank
are its only controls.

It is a **generic program**. Nothing of anyone's is in this folder: no key, no
address, no time zone. There is no secrets file. Everything the job needs is
handed to it by the app and kept in the job's own storage, in your own
Cloudflare account.

| File | What it is |
|---|---|
| `src/job.ts` | Everything the job does: its doors, the import, the schedule. |
| `src/connector.ts` | The one file that knows the bank connector (Plaid). |
| `src/database.ts` | Its three requests to the cloud database. |
| `src/push.ts` | The one file that knows the push service (Firebase Cloud Messaging): how a notification is sent. |
| `src/auth.ts` | Who may knock: the app (a shared key that is never sent) and the connector (signed reports). |
| `src/index.ts` | The Cloudflare Worker: only wiring. |
| `wrangler.template.jsonc` | Its deploy config. Copied to `.local/` (gitignored) before use. |
| `test/` | Stand-ins for everything outside the job, and a way to run it all on one PC. |

## What you need (all free)

1. A **cloud database** the app already syncs with (Settings → Phone & sync).
   The job writes there, so sync has to be on first.
2. A **Cloudflare account**, for the job itself.
3. A **bank connector account** (Plaid), for its two keys.
4. Only for notifications on your phone: a **push project** (Firebase), for
   its key file — and a phone app built with that project's config file.

## Putting the job into your Cloudflare account

Once, to let the deploy tool act on your account (it opens Cloudflare's own
login page in your browser):

```
npx wrangler@4.172.0 login
```

Then, and again after every update of the app that changes the job:

```
npm run bank-job:deploy
```

It prints the job's address (`https://finances-os-bank.your-name.workers.dev`, with your own account's name in it). The
first deploy also creates the job's storage and notes its id in
`cloud/job/.local/wrangler.jsonc`, which stays on your PC.

## Setting it up

1. **Open the job's address in your browser** and press **Show my key**. The
   key is made by the job and shown once. (Lost it? Delete the entry
   `job-key` in the job's storage — Cloudflare dashboard → Storage &
   Databases → KV — and open the page again.)
2. **Finances OS → Settings → Bank → Your cloud job**: paste the address
   and the key. The app first makes the address prove it is your job, and
   only then talks to it. It also hands the job your cloud database's address
   and token (the ones it syncs with), so the job can write there.
3. **Your bank connector's keys** (the next row): the connector's client id and secret.
   They go to the job, which checks them with the connector before keeping
   them. The app does not store them.
4. **Bank page → Add a bank.** The login happens on the connector's and your
   bank's own pages. The bank then appears on the page; say for each of its
   accounts where it goes (one of your accounts, a new one, or "don't
   import"). **Nothing is imported until every account has its answer.**

### Notifications on your phone (optional)

5. **Settings → Bank → Phone notifications → Choose the key file.** The
   file comes from your own push project: Firebase console → Project settings
   → Service accounts → **Generate new private key**. The app hands it to the
   job, which signs in to the push service with it once before keeping it.
   The app does not store it. (Not the same file as `google-services.json`,
   which the phone app is built with — the form says so if you pick that one.)
6. **In the phone app: Settings → Notifications**, and switch them on. The
   phone asks Android for permission, gets its push address and writes it
   into your cloud database, where the job reads it. Under the switch: one
   switch per kind of alert (purchases, deposits, bank fees, returned items,
   low balance, and the bank connection itself) and the limit of the balance
   alert. Each phone has its own.
7. Back in Settings → Bank: **Send a test.** A notification should show on
   the phone within a few seconds.

The phone app has to be built with your push project's config file
(`phone/android/app/google-services.json`, gitignored; Firebase console →
Project settings → Your apps → the Android app, package
`app.financesos.phone`). A build without it still works, and says in its
Settings that it cannot receive notifications.

## How it works, in short

- **Every 10 minutes** the job wakes up. At the interval you choose in
  Settings (10 minutes to 3 hours) it asks the connector to read your bank
  now; what the read finds is reported back to the job, and that is when it
  imports. Once an hour it imports without waiting to be told.
- **A fresh job is careful**: it asks every 30 minutes, and learned rules only
  *suggest* (every imported transaction waits in the inbox, with the rule's
  answer as one click). Settings → Bank → "Rules assign by themselves" turns
  that on.
- **The phone is told once per transaction**, when it is first seen — which
  is the same day it shows on your bank's site, while it is still pending.
  One notification per import, a line per transaction ("Corner Market
  $42.10", with "→ Groceries" when a rule put it there), at most three lines
  and then "and 2 more". Its posting is silent, unless the amount changed
  ("Diner $24.00 (was $20.00)"). Nothing is said about a purchase you typed
  in yourself or a move between your own accounts. A checking account going
  under your limit, to zero or below is said once per crossing.
- **A notification that brings something to assign ends with "Tap to
  assign"**, and a tap opens the phone app where the answer is given: the
  account the notification is about, or its Cash tab when it is about more
  than one. For that the job sends, beside the text, the app's own id of
  that account — an opaque id of your own account, nothing else.
- **When the import itself is in trouble, the phone is told once**: your
  bank wants you to log in again (or will soon), or nothing could be checked
  for a day — the connector keeps refusing, the app was updated and the job
  was not deployed again, or an account lost its answer. It is said one time
  and not again until the connection has worked in between. A job that is
  not running at all can say nothing, so the apps say that part themselves:
  the bank's card on the Bank page and its line in the phone's Settings turn
  to **Not checked** when a day has gone by since the last check.
- **The bank's balance is noted with each import**, on the account it belongs
  to, in the same request as the transactions. The app holds its own balance
  of that account against it: the tile on the Bank page says "Balance matches
  your bank" or by how much the two differ, and the account's ledger shows a
  note while they do. (A transaction you typed in that your bank has not
  shown yet counts as a difference until it does.)
- **Nothing before the day you connected is imported**, so what you typed in
  earlier is not doubled. Pending purchases are taken when they first appear
  and become the same row when they post.
- **The job never changes the database's structure.** If the database is of
  another version than the job (after an app update with a migration), it
  imports nothing until it is deployed again: `npm run bank-job:deploy`.

## What it keeps, and where

| What | Where |
|---|---|
| Its key, the connector's keys, the push project's key, the cloud database's address and token, the read-only bank tokens | The job's storage (Workers KV) in your Cloudflare account |
| Imported transactions, rules, connections, the import's place (cursor), each bank account's balance as the bank last gave it, each phone's push address and what it wants to hear | Your cloud database |
| Its log | The job's storage, for 30 days. **Counts, times and codes only** — never a merchant, an amount, an account number or a key, and never a word of a notification ("sent 1") |

A notification's text names the merchant and the amount. It is handed to the
push service, which delivers it to your phone, and is kept nowhere else. The
same goes for the note of where a tap should open the app (see above).

Your bank login is typed only on the bank's own page. The job, the app and
this repository never see it.

## Looking at it

```
node scripts/bank-job.mjs tail
```

shows each run live, with its CPU time. The free plan documents 10 ms of CPU
per run; the spike's job ran over that for weeks without being stopped, but
nothing promises that. A run that is stopped writes no log line.

## Taking it down

Remove your banks on the Bank page first (that tells the connector to forget
them). Then:

```
npx wrangler@4.172.0 delete -c cloud/job/.local/wrangler.jsonc
```

## Trying it on one PC, with nothing real

```
npx tsx tests/helpers/libsql-sync-server-child.ts --port 18081
npx tsx cloud/job/test/serve-local.ts --port 18095
npx tsx scripts/demo/serve.ts --port 5859 --bank-job
```

plus the demo UI (`demo-ui-5859` in `.claude/launch.json`). The first is a
stand-in cloud database, the second is this job with a made-up connector, the
third is the demo app talking to that job over the real transport. In the
demo app: connect sync to `http://127.0.0.1:18081` (any token), then
Settings → Bank with `http://127.0.0.1:18095`. What a bank and a user would
do is done by hand through `http://127.0.0.1:18096/_test/…` — `key`, `keys`,
`login`, `buy`, `post`, `relogin`, `tick`, `log` (listed at the top of
`test/serve-local.ts`). For notifications: `pushkey?file=<path>` writes a
made-up push project's key file to pick in Settings → Bank, the phone page
with a made-up push plugin is `phone-dev-mock-push` in `.claude/launch.json`
(`PHONE_PUSH_STANDIN=1` at the phone's dev server; connect it to
`http://127.0.0.1:18081` and switch notifications on), and `pushes` lists
what the made-up push service was asked to deliver. Afterwards delete `sync.json`, `bank-job.json` and
`replica.db*` from `prisma/demo/` to get the demo database back as it was.

The tests (`src/job.test.ts`, and `main/bank-job-transport.test.ts` for the
app's side) run the same job on the same stand-ins.

## Not yet proven on the real thing

Tested against stand-ins only, until the first real deploy: the connector's
report of a finished login (`SESSION_FINISHED`) and its signature, the account
list, "log in again", removing a bank, and the guard that keeps two runs from
writing at once (it relies on SQLite's `changes()` behaving in the cloud
database as it does locally). What the spike proved on a real connection:
reading the bank on request, the change feed, and pending → posted.

*(All of the above ran on the real thing on Dec 19 2026, except "log in
again" and removing a bank.)* Added on Dec 20 2026 and tested against the
stand-ins only: the notice for a bank that wants a new login, the notice for
a day without a check, and the balances noted with an import (whether your
bank's two numbers line up with the app's the way the stand-in's do is the
part only a real import can show). The notifications' sending code is the spike's,
which delivered to a real phone for two weeks; what has NOT yet run for real
is this job's use of it: the key handed over through Settings, the phone's
own switch writing its address, the two notification channels, and a bank fee
or a returned item actually occurring.
