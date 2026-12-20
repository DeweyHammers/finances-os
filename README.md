# Finances OS

<p align="center">
  <a href="https://deweyhammers.github.io/finances-os/">
    <img src="docs/img/tour/10-overview-optimized.png" alt="Finances OS Overview: five pay weeks with income, expenses and surplus" width="900">
  </a>
</p>

<p align="center">
  <a href="https://deweyhammers.github.io/finances-os/"><b>Take the picture tour</b></a><br>
  <sub>From an empty install to a planned month, a synced phone and a connected bank, step by step. All sample data is made up.</sub>
</p>

Finances OS is a personal budgeting app that plans every paycheck against every bill. It splits each month into the weeks between paydays, decides which paycheck pays for which bill, and keeps a zero-based budget in step with that plan. It runs on a Windows PC, with an Android app for the phone and an optional import from the bank.

I built it for my own household and use it every day. This repository is a **showcase of that project**. There is no download yet: no installer, no release and no published phone app. The [picture tour](https://deweyhammers.github.io/finances-os/) is the best way to see what it does, and the code is here to read. If you want to run it, you can build it yourself (see [Run it yourself](#run-it-yourself)).

## What it does

Each item links to its step in the tour.

- **A pay-week Overview that plans itself.** Every month is shown as its pay weeks, with income, bills and what is left over in each. Large bills are spread across earlier paychecks so no week falls under the surplus target, and bills due in the first days of next month are saved for ahead of time. The plan covers the next three years and is rebuilt after every change. Weeks that have already started are never rewritten. ([tour](https://deweyhammers.github.io/finances-os/#optimize))
- **A zero-based Plan.** Every dollar is assigned to an envelope. On payday, Auto-assign gives each bill and allowance exactly what the Overview's schedule says that paycheck owes it. A warning appears beside any envelope that drifts from the schedule, and Sync Plan puts it right. ([tour](https://deweyhammers.github.io/finances-os/#payday))
- **Paychecks and bills that change.** A short week is entered by its hours and worked out like a pay stub. A single payment can be marked as not charged, and a bill can cost a different amount for a few months and then go back by itself. ([hours](https://deweyhammers.github.io/finances-os/#hours), [free month](https://deweyhammers.github.io/finances-os/#freemonth), [temporary amount](https://deweyhammers.github.io/finances-os/#lowerprice))
- **Cash accounts and statistics.** Ledgers per account with payees and search, balances that are always calculated from the transactions, and spending and income by item, by month and by year. ([tour](https://deweyhammers.github.io/finances-os/#stats))
- **A sandbox.** The whole app switches to a copy of the data so a decision can be tried first, then kept or thrown away. ([tour](https://deweyhammers.github.io/finances-os/#sandbox))
- **Sync with a database you own.** The app is local by default. With a free cloud database of your own it keeps working at local speed and syncs in the background, offline included. When two devices change things at the same time, the app combines both sides itself and asks only when it cannot. ([tour](https://deweyhammers.github.io/finances-os/#sync))
- **A phone app.** A separate Android app for the same data: the Plan, the Overview, costs and accounts to read, transactions to add, and the bank inbox to answer.
- **Bank import.** Optional, described below. ([tour](https://deweyhammers.github.io/finances-os/#bank))

## Bank import (optional)

The app can pull transactions from your bank by itself. The idea is **assign once, never again**: the first time a merchant shows up you pick its Plan item, and from then on that merchant is assigned without asking. A purchase you already typed in is recognised and not added twice. A paycheck is labelled as income. Anything the app cannot place waits in a short inbox above the account's ledger, on the PC and on the phone. If you want, the phone gets a notification when a transaction first shows at the bank, which is usually the same day and well before it posts.

Nothing runs on a server of mine. A small program, the cloud job in [`cloud/job`](cloud/job), runs in **your own** free cloud account, reads your bank through a bank connector and writes into your own database. It is a generic program with no key, address or name in it. Everything it needs is typed into the app's Settings and handed to it from there.

What it needs, all on free plans:

1. **A cloud database** that the app syncs with (Settings → Phone & sync). The job writes there, so sync has to be on first.
2. **A Cloudflare account** for the job itself. It is deployed with one command.
3. **A bank connector account** (Plaid) for its two keys. The login at your bank happens on the connector's and the bank's own pages. The app never sees your bank password.
4. **For phone notifications only:** a push project (Firebase) and a phone app that you build yourself with that project's config file. No phone app is published, so this part takes the Android toolchain.

The step-by-step is in [`cloud/job/README.md`](cloud/job/README.md), and the tour's [bank step](https://deweyhammers.github.io/finances-os/#bank) shows the screens with a made-up bank. The design and what each test run showed are written down in [`plans/bank-import.md`](plans/bank-import.md).

## Status

- **Alpha (0.x), one user.** I run it on one PC and one phone. The version is shown in Settings.
- **No installer and no releases.** A free code-signing certificate was declined, and Windows Smart App Control blocks unsigned installers on my own PC. Paying for a certificate makes no sense while nobody else uses the app. The installed copy on my PC is updated by swapping its JavaScript bundle in place (`npm run deploy:prod`).
- **No published phone app.** The APK is built on my PC and signed with my own key.
- I would like other people to be able to download it later, once it is in a really good state. New features are built with that in mind: set up through the app's own Settings, with nothing of mine compiled in.

## How it is built

```
 Desktop (Electron)                         Phone (Android, Capacitor)
 ┌───────────────────────────────┐          ┌──────────────────────────┐
 │ renderer: Next.js + Refine    │          │ phone/: Vite + React     │
 │           + Material UI       │          │         + Material UI    │
 │        │ HTTP, loopback only  │          │        │                 │
 │ main:  Express API            │          │        │                 │
 │        │                      │          │        │                 │
 │ shared/data: one data layer ──┼── same ──┼─ shared/data             │
 │        │        (DataStore)   │   code   │        │                 │
 │ SQLite file, or a local copy  │          │ straight to the cloud    │
 │ of the cloud database         │          │ database, online only    │
 └───────────────┬───────────────┘          └────────────┬─────────────┘
                 │ background sync                        │
                 ▼                                        ▼
          ┌────────────────────────────────────────────────────┐
          │ Your own cloud database (Turso, hosted SQLite)     │
          └────────────────────────▲───────────────────────────┘
                                   │ writes imported transactions
                    ┌──────────────┴───────────────┐
                    │ cloud/job: Cloudflare Worker │◀── bank connector ◀── bank
                    │ (optional, your own account) │──▶ push service ──▶ phone
                    └──────────────────────────────┘
```

- **Desktop:** [Nextron](https://github.com/saltyshiomix/nextron) (Electron 41 + Next.js 15, static export), [Refine](https://refine.dev) for data operations, Material UI 9 with a custom dark theme. The renderer talks to an Express API inside the Electron main process, which listens on the loopback address only.
- **One data layer** ([`shared/data`](shared/data)). Every read and write goes through a `DataStore` that needs nothing from its backend except "run this SQL". The desktop runs it on [libsql](https://github.com/tursodatabase/libsql) (a local SQLite file, or a synced local copy of the cloud database). The phone runs the same code over HTTPS. The schema's source of truth is `prisma/schema.prisma`; the app itself does not load Prisma at run time. Schema changes ship as small migrations that run on first use.
- **One set of rules, three programs.** The arithmetic and wording of the Overview, the Plan and the cost lists, and the bank import's matching and notification text, are pure modules in [`renderer/lib`](renderer/lib). The desktop, the phone and the cloud job all import them, so they cannot disagree. Parity tests render the desktop's real pages and require the phone's numbers to be the same.
- **Sync** is local-first. Writes are plain local database writes, and a background sync pushes and pulls. A refused push (another device wrote first) is settled by replaying this PC's unpushed changes on a fresh copy of the cloud, with a safety copy written first.
- **The phone app** ([`phone/`](phone)) is its own small UI built for a phone, packaged with Capacitor. It never creates or changes a database's structure, and it refuses a database of another schema version.
- **The cloud job** ([`cloud/job`](cloud/job)) is a Cloudflare Worker for the free plan. An import is three batched requests to the database. Its log holds counts, times and codes only, never a merchant or an amount.

## Things in the code that may be worth a look

- **The pay-week balancer and the three-year planner**: [`renderer/lib/pay-period-utils.ts`](renderer/lib/pay-period-utils.ts) and [`renderer/lib/optimize-plan.ts`](renderer/lib/optimize-plan.ts). Planning is a pure function that runs to the end before anything is written, and the result goes to the database as one transaction.
- **The bank matching**: [`renderer/lib/bank-matching.ts`](renderer/lib/bank-matching.ts). Eight steps, first match wins, each rule pinned by a test and most of them learned from a real week of bank data.
- **Conflict replay**: [`main/sync.ts`](main/sync.ts) and [`main/sync-journal.ts`](main/sync-journal.ts).
- **A stand-in for the cloud protocol**: [`tests/helpers/libsql-sync-server.ts`](tests/helpers/libsql-sync-server.ts) speaks the sync and query protocols well enough that the tests run the real client against it, with nothing inside the app faked.
- **The picture tour is generated.** [`scripts/demo/tour.mjs`](scripts/demo/tour.mjs) starts from an empty database, fills the app with a made-up person's finances through the real UI and API on a frozen clock, and takes every screenshot. It also works as a smoke test.
- **A public repo beside private data.** A pre-commit and pre-push check ([`scripts/secret-scan.mjs`](scripts/secret-scan.mjs)) refuses files and lines that look like keys, tokens or my own cloud addresses. Everything committed uses made-up data.

## Tests

```bash
npm test            # run the suite once
npm run test:watch  # watch mode
```

Vitest, Testing Library and Supertest. The suite has about 1,500 tests: the budget and pay-period maths, the planner, the data layer and its migrations over real HTTP against a throwaway database, sync against the protocol stand-in, the bank matching and the cloud job with made-up connectors, and the phone's screens and data path. Every `git push` runs the whole suite first, and GitHub Actions runs it again on every pull request.

A further set of lock-in tests pins the Overview, Plan and planner output on a frozen copy of real data. Those are kept out of the repository because it is public, so a fresh clone runs a little fewer.

## Run it yourself

You need Windows, Node.js and npm. Other platforms are untested.

```bash
npm install
npm run dev
```

`npm run dev` starts the app with hot reload on a development database (`prisma/dev.db`, created empty on first start).

To build the app as it is installed on my PC:

```bash
npm run build
```

This writes the runnable app to `dist\win-unpacked\` and then tries to make an installer. On a PC with Windows Smart App Control that last step fails, because it refuses the unsigned installer stub. `win-unpacked` is complete by then, so the failure can be ignored. The build ships an empty database, never the development one.

Other commands:

| Command | What it does |
|---|---|
| `npm run deploy:prod` | Updates the installed copy in place by swapping its JavaScript bundle. It checks first that no binary changed, backs up the old bundle and never touches the database. |
| `npm run phone:dev` | The phone app's page in a browser, for development. |
| `npm run phone:build` | Builds and signs the Android APK. Needs JDK 21 and the Android SDK. Creates your own signing key on the first run. |
| `npm run bank-job:deploy` | Deploys the bank import's cloud job to your own Cloudflare account. |

The demo behind the tour runs without Electron on its own database, and is the quickest way to click through the app with sample data. The commands are at the top of [`scripts/demo/tour.mjs`](scripts/demo/tour.mjs).

## Project layout

| Folder | What is in it |
|---|---|
| `main/` | Electron main process: the API server, sync, the sandbox, the desktop's side of the bank import. |
| `renderer/` | The desktop UI (Next.js), and in `renderer/lib` the shared rules. |
| `shared/` | The data layer used by the desktop, the phone and the cloud job. |
| `phone/` | The Android app: its UI, its connection to the cloud database, the Capacitor project. |
| `cloud/job/` | The bank import's cloud job. `cloud/spike/` is the throwaway code of the first trial. |
| `prisma/` | The schema. Databases in this folder are local and ignored by git. |
| `scripts/` | Build, deploy, demo and tour scripts, and the secret scan. |
| `tests/` | Shared test helpers, among them the sync stand-in. |
| `docs/` | The picture tour, served by GitHub Pages. |
| `plans/` | The written plans for sync, the phone app and the bank import. |
| `_archived/` | Snapshots of removed features, kept for reference. |

## Privacy

The app has no account, no telemetry and no crash reporting. Everything stays in a SQLite file on your device. Data leaves the PC only if you turn on sync, and then it goes to a database you own. The bank import adds a cloud job and a bank connector account, both yours. A phone notification's text, which names the merchant and the amount, passes through the push service.

## License

[MIT](LICENSE) © 2026 Richard Dewey Hammers. Use it, change it, share it; no warranty.
