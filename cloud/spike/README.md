# Bank import spike

Throwaway code for the three go / no-go checks of `plans/bank-import.md`.
Nothing here is part of the app, and nothing here writes to the app's
database.

**Taken down on 2026-12-23.** The spike's bank connection was removed at the
connector (`bank-check.mjs disconnect`) and its cloud job deleted (the
`wrangler delete` line further down). The real import is `cloud/job/`. This
folder stays as the record of how each check was made. One thing learned at
the take-down: the connector's free plan counts connections ever created,
so the removed one did not give its place back.

| File | What it is |
|---|---|
| `bank-check.mjs` | The PC's side of every check. `node cloud/spike/bank-check.mjs` lists its commands. |
| `worker/index.ts` | Check 2: the cloud job (a Cloudflare Worker, free plan). |
| `worker/wrangler.template.jsonc` | Its config. Copied into `.secrets/` before use, see below. |
| `fake-plaid.mjs` | A stand-in connector (and, for check 3, a stand-in for Google's push service) with made-up data, for testing the two above on this PC. |
| `phone/src/data/bank-notifications.ts` + the "Bank notifications" section of the phone's Settings | Check 3: the phone's side. |
| `plaid.example.json` | The shape of the keys file. |
| `.secrets/` | **Gitignored.** Keys, the read-only bank token, downloaded transactions, the job's config copy. |

## Rules

- The repo is public. Keys, tokens and real transactions live in `.secrets/`
  only. Never paste a key into a chat, a commit or an issue.
- `check` and the `worker-*` commands print counts and times only.
  `check --show` prints real names and amounts: for your own eyes.
- Wrangler is run pinned and without installing it:
  `npx wrangler@4.172.0 …`, always with `-c cloud/spike/.secrets/wrangler.jsonc`.
  On the first deploy it writes your account's storage id into that copy,
  which is why the copy is not the committed template.

## Check 1: the bank

```
node cloud/spike/bank-check.mjs connect
node cloud/spike/bank-check.mjs check
node cloud/spike/bank-check.mjs report
```

When the "last read the bank" time stands still (added Dec 9 2026, after a
day in which the connector read the bank once):

```
node cloud/spike/bank-check.mjs status
node cloud/spike/bank-check.mjs refresh
```

`status` prints what the connector says about the connection itself — last
successful read, last FAILED try, the connection's error code, whether the
bank can be read in the background or only while you are logged in, the last
webhook it says it sent. It downloads nothing. `refresh` asks the connector
ONCE to read the bank now (`/transactions/refresh`) and watches for three
minutes what happens: refused (the plan does not include it), read, or tried
and failed. It never repeats by itself: whether such a request is free on
the free plan is not clear from the connector's price list. When the read
finds something, the connector calls the cloud job and the phone gets its
notification — the whole chain. The cloud job logs the same facts on every
run, so `worker-report` shows them too.

**The job asks by itself** (the same evening, after `refresh` worked on the
free plan): every 10 minutes, day and night, the scheduled run first asks
the connector to read the bank (144 requests a day since Dec 11 2026; hourly
for the first day, every 30 minutes for the second; the phone's do-not-disturb is what keeps a night-time
notification quiet); what the read finds comes back through the
webhook, which counts it and sends the notification. The hours and this PC's
time zone are written into the secrets file by `worker-setup`, not into the
code (a time zone says where someone lives). The schedule itself is one line
of the job's config; `worker-setup` rewrites that line in the copy in
`.secrets/` (the copy was made once, so a change of the template never
reaches it) and says so. So after pulling this change:

```
node cloud/spike/bank-check.mjs worker-setup
npx wrangler@4.172.0 deploy -c cloud/spike/.secrets/wrangler.jsonc --secrets-file cloud/spike/.secrets/worker-secrets.json
```

**One notification per transaction** (user, Dec 10 2026): a transaction is
announced when it is first seen, usually while pending. Its posted version
at the same amount is silent — the log line then ends in "no notification:
already announced" — and only a different amount on posting is worth a
second word ("1 posted at a different amount"). A posted transaction is
recognised by the connector's own pointer to the pending one it replaces,
and by nothing else; for that the job keeps, per pending transaction, its
amount and the connector's id of its account, in the user's own storage.
Each line with a posting or a removal says what the connector gave to go
on: "pointers 2 of 2 posted · removals known 2 of 2 · 3 pending remembered".

Between Dec 10 and 12 the job also guessed — by amount, by amount and day,
for half a day by "whichever pending one is left" — because some postings
were announced although the user had heard of them. Reading the bank's own
page with the user settled it: the connector's pointers had been right
every time. Purchases at that bank post about two days after they are
made; the first nights' unknown pointers named purchases that were pending
before the job began to watch; the later ones named entries the job itself
had thrown away as "leftovers". The guessing is gone (with the same small
amount every day it used up the entry of the wrong day), and so is the
throwing away.

**The notification names the purchase** (Dec 12 2026, user: "Yes, add
it"): one line per transaction with the merchant (the connector's tidy
name when it has one, else the bank's line) and the amount, money in with
a plus sign; at most three lines, then "and N more". The text goes to the
push service and the phone only — it is not logged and not stored, so the
log stays counts-only. Two wordings, chosen by `worker-setup`:

- **test wording** (the default while the spike runs): every line starts
  with "Pending:" or "Posted:", and a posting the user has already been
  told of is announced too ("Posted: Bakery $12.00 (already announced)"),
  so both stages can be watched. A changed amount reads "Posted: Diner
  $36.00 (was $30.00 pending)".
- **final wording** (`worker-setup --final-pings`, then deploy): one
  notification per purchase and no such words — "Bakery $12.00" when first
  seen, nothing when it posts, "Diner $36.00 (was $30.00)" when the amount
  changed.

Tested Dec 12 2026 against the stand-in in both wordings (11 runs each: 9
notifications in test wording, 6 in final), and the log checked for names
and amounts: none.

**The alerts a bank's own app sends** (Dec 13 2026; the user had switched
their bank app's notifications off in favour of this one):

- **Balance.** A checking account at or under a limit is announced once
  ("Low balance: Everyday $90.00"), and again at nothing ("Balance at
  zero") and below it ("Overdrawn: Everyday -$232.50"). Once per crossing:
  not again while it stays there, again after it has been back above the
  limit. The balance is the one that comes with each read's transactions
  ("available" when the bank gives it), so it is as fresh as the last read.
  The limit is the user's own number and lives in the secrets file:
  `worker-setup --low-balance 250` (or `off`); it is kept from one setup
  to the next and starts at 100. Savings accounts never alert.
- **Deposit, bank fee, overdraft fee, returned item.** These are
  transactions, so they arrive as such, with what they are in front of the
  name ("Deposit: ACME PAYROLL +$700.00"). The connector's category
  decides; a returned item is read from the bank's line. Checked on the
  real connection: the change feed carries balances for checking and
  savings and a category on every transaction, and deposits are told apart
  from transfers in. **No bank fee and no returned item had occurred there,
  so those two are untested on real data.**

They can only speak after the bank shows the thing. The log gains counts
only ("balance read for 1, 1 balance alert", "2 named as deposit / fee /
returned"). Tested against the stand-in in both wordings; the stand-in's
balance falls under the limit, recovers, falls again, stays, and goes
below zero, and its savings account sits at $5 throughout.

`worker-setup --no-asking` (and a deploy) switches the asking off again.
`worker-run --ask` makes the job ask right now. `worker-report` shows each
request and its answer ("asked for a read: accepted", or the connector's
refusal code) and a total. The connector's published limit is 2 requests a
minute, 120 an hour and 2,880 a day per connection (its page on rate-limit
errors, read Dec 9 2026), far above 24 a day; a refusal that still appears
there would be a limit of the free plan that no page names.

## Check 2: the cloud job

Optional first step, to let the job also read the cloud database: make a
**read-only** token for the database in Turso and save it as
`cloud/spike/.secrets/turso.json`:

```json
{ "url": "libsql://your-database.turso.io", "token": "…" }
```

Then:

```
node cloud/spike/bank-check.mjs worker-setup
npx wrangler@4.172.0 login
npx wrangler@4.172.0 deploy -c cloud/spike/.secrets/wrangler.jsonc --secrets-file cloud/spike/.secrets/worker-secrets.json
node cloud/spike/bank-check.mjs worker-webhook ADDRESS
node cloud/spike/bank-check.mjs worker-run
node cloud/spike/bank-check.mjs worker-report
```

`ADDRESS` is the `https://….workers.dev` line that `wrangler deploy` printed.
`worker-webhook` asks that address to prove it is this job (it signs a random
number with the status key) before any key goes there and before the
connector is pointed at it; a wrong or example address is refused. That check
exists because on the first try an example address was used as it stood, and
both random keys were sent to a host that was not the user's.

If a key ever does go somewhere it should not:
`worker-setup --new-keys`, deploy again, `worker-webhook` again.

`worker-run --heavy` makes the job read the whole ledger once: the worst
case for the free plan's 10 ms of CPU per run. CPU time is not in the job's
own log; read it in the Cloudflare dashboard (the Worker → Logs, the fields
`$workers.cpuTimeMs` and `$workers.outcome`).

## Check 3: the notification

The job tells Google's push service (Firebase Cloud Messaging, free) to wake
the phone; the phone app needs the plugin that receives it. Text of a real
notification: `2 new transactions at your bank (1 pending)` — counts only,
never a name or an amount, because the text travels through Google.

What only you can do, once:

1. Create a Firebase project at <https://console.firebase.google.com>
   (Google Analytics is not needed).
2. In it, add an **Android app** with the package name
   `app.financesos.phone`. Download its `google-services.json` and save it
   as `phone/android/app/google-services.json` (gitignored).
3. Project settings → Service accounts → **Generate new private key**. Save
   the downloaded file, under the name Firebase gave it, in
   `cloud/spike/.secrets/`. It is a key: it stays there.

Then:

```
node cloud/spike/bank-check.mjs worker-setup
npx wrangler@4.172.0 deploy -c cloud/spike/.secrets/wrangler.jsonc --secrets-file cloud/spike/.secrets/worker-secrets.json
npm run phone:build
```

`worker-setup` must say "The Firebase key is included". `phone:build` stops
when `google-services.json` is missing or belongs to another package name.
Install the new APK, then:

```
node cloud/spike/bank-check.mjs worker-pair
```

It prints a six-digit code (good once, for 10 minutes, five wrong tries at
most). In the phone app: Settings → Bank notifications → type the code →
"Turn on notifications" → allow notifications. The phone hands its push
address to the job together with the code; nothing else leaves the phone.

```
node cloud/spike/bank-check.mjs worker-push
```

sends "Test from your cloud job". Try it with the app open, in the
background, and swiped away. From then on every run that finds something new
at the bank sends the counts line, and `worker-report` shows how many
notifications were sent.

The "Bank notifications" section existed only in an APK built on a PC that
had `cloud/spike/.secrets/worker.json` (the job's address was built in from
there). **It is gone since phone app 0.23.0**, which has the real
Notifications part instead (the real job in `cloud/job` sends them, and the
phone tells it where through the database — no code to type). The pairing
steps above only work with a phone build up to 0.22.x.

To take the job down again:

```
npx wrangler@4.172.0 delete -c cloud/spike/.secrets/wrangler.jsonc
```

## Testing without any account

`fake-plaid.mjs --port 18090` plays the connector,
`tests/helpers/libsql-sync-server-child.ts --port 18082` (filled by
`scripts/phone-fill-mock.ts --cash --url http://127.0.0.1:18082`) plays the
cloud database, and `wrangler dev` runs the job. Point the scripts at them
with `PLAID_BASE_URL=http://127.0.0.1:18090` and a `BANK_SPIKE_DIR` outside
the repo, so the real `.secrets/` is never touched. Stop `wrangler dev`
afterwards: its `workerd.exe` outlives the shell that started it.

For check 3 the same stand-in also plays Google: put a throwaway RSA key in
the test folder as `x-firebase-adminsdk-x.json` (`project_id`,
`client_email`, `private_key`), give the job `FCM_BASE_URL=http://127.0.0.1:18090`
and `GOOGLE_TOKEN_URL=http://127.0.0.1:18090/token` (the job accepts those
two only for this machine), and start the stand-in with `--key <that file>`
so it also verifies the signature of the job's sign-in. `GET /_pushes` lists
what was "sent"; a phone paired with the token `gone-token-0000000000000` is
one the push service no longer knows. Tested this way on Dec 8 2026: pair
(right code, wrong code, a used code, five wrong tries), the test ping, the
counts ping after a run with new transactions, no ping after an empty run.

For `status` / `refresh` the stand-in keeps a "last read" time that only
moves when it is asked to read: by default a `refresh` is accepted and two
seconds later the webhook address gets "something changed";
`--no-refresh` refuses the request the way a plan without it would
(`INVALID_PRODUCT`); `--stuck` is a connection that cannot be read without
the user (the read fails, the connection carries `ITEM_LOGIN_REQUIRED`).
Tested this way on Dec 9 2026: all three, and the job's log line and
`worker-report` after each. The job's own asking was tested the same way
with `wrangler dev --test-scheduled` (`GET /__scheduled?cron=*/10+*+*+*+*`
fires the scheduled run) and `REFRESH_HOURS` in `.dev.vars` set to every hour,
then to `off`: accepted (the asking run counts nothing, the webhook's run
counts once), refused (the run carries on as the net), and off.

The stand-in's story has eleven steps (listed at the top of
`fake-plaid.mjs`), and with the stand-in push service (`--key`) it shows
which runs notify. Postings that point at a remembered pending one are
silent; a changed amount adds "1 posted at a different amount"; two posted
ones that name pending ids from before the job was watching are announced
as new and leave two remembered pending ones of the same amount alone; a
hold that is released is taken away in silence. Tested Dec 12 2026: 6
notifications for 11 runs, also with a made-up amount-only entry put into
the job's memory midway (it is kept).
