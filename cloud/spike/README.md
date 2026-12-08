# Bank import spike

Throwaway code for the three go / no-go checks of `plans/bank-import.md`.
Nothing here is part of the app, and nothing here writes to the app's
database.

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

The "Bank notifications" section exists only in an APK built on a PC that
has `cloud/spike/.secrets/worker.json` (the job's address is built in from
there); the browser check shows it switched off.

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
