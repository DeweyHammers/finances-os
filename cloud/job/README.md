# The bank import's cloud job

A small program for Cloudflare's free plan that reads your bank through a
bank connector while your PC is off and writes what it finds into your own
cloud database (`plans/bank-import.md`). The desktop app's Bank page and
Settings → Bank are its only controls.

It is a **generic program**. Nothing of anyone's is in this folder: no key, no
address, no time zone. There is no secrets file. Everything the job needs is
handed to it by the app and kept in the job's own storage, in your own
Cloudflare account.

| File | What it is |
|---|---|
| `src/job.ts` | Everything the job does: its doors, the import, the schedule. |
| `src/connector.ts` | The one file that knows the bank connector (Plaid). |
| `src/database.ts` | Its three requests to the cloud database. |
| `src/auth.ts` | Who may knock: the app (a shared key that is never sent) and the connector (signed reports). |
| `src/index.ts` | The Cloudflare Worker: only wiring. |
| `wrangler.template.jsonc` | Its deploy config. Copied to `.local/` (gitignored) before use. |
| `test/` | Stand-ins for everything outside the job, and a way to run it all on one PC. |

## What you need (all free)

1. A **cloud database** the app already syncs with (Settings → Phone & sync).
   The job writes there, so sync has to be on first.
2. A **Cloudflare account**, for the job itself.
3. A **bank connector account** (Plaid), for its two keys.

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
2. **Finances OS → Settings → Bank → 1 · Your cloud job**: paste the address
   and the key. The app first makes the address prove it is your job, and
   only then talks to it. It also hands the job your cloud database's address
   and token (the ones it syncs with), so the job can write there.
3. **2 · Your bank connector's keys**: the connector's client id and secret.
   They go to the job, which checks them with the connector before keeping
   them. The app does not store them.
4. **Bank page → Add a bank.** The login happens on the connector's and your
   bank's own pages. The bank then appears on the page; say for each of its
   accounts where it goes (one of your accounts, a new one, or "don't
   import"). **Nothing is imported until every account has its answer.**

## How it works, in short

- **Every 10 minutes** the job wakes up. At the interval you choose in
  Settings (10 minutes to 3 hours) it asks the connector to read your bank
  now; what the read finds is reported back to the job, and that is when it
  imports. Once an hour it imports without waiting to be told.
- **A fresh job is careful**: it asks every 30 minutes, and learned rules only
  *suggest* (every imported transaction waits in the inbox, with the rule's
  answer as one click). Settings → Bank → "Rules assign by themselves" turns
  that on.
- **Nothing before the day you connected is imported**, so what you typed in
  earlier is not doubled. Pending purchases are taken when they first appear
  and become the same row when they post.
- **The job never changes the database's structure.** If the database is of
  another version than the job (after an app update with a migration), it
  imports nothing until it is deployed again: `npm run bank-job:deploy`.

## What it keeps, and where

| What | Where |
|---|---|
| Its key, the connector's keys, the cloud database's address and token, the read-only bank tokens | The job's storage (Workers KV) in your Cloudflare account |
| Imported transactions, rules, connections, the import's place (cursor) | Your cloud database |
| Its log | The job's storage, for 30 days. **Counts, times and codes only** — never a merchant, an amount, an account number or a key |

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
`test/serve-local.ts`). Afterwards delete `sync.json`, `bank-job.json` and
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
