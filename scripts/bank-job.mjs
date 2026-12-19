#!/usr/bin/env node
// bank-job.mjs — put the bank import's cloud job (cloud/job) into the user's
// own Cloudflare account, and look at it.
//
//   npm run bank-job:deploy      deploy (or update) the job
//   node scripts/bank-job.mjs tail      watch its runs live (CPU time, outcome)
//   node scripts/bank-job.mjs dev       run it on this PC (see cloud/job/README.md)
//
// THERE IS NO SECRETS FILE. The job is a generic program: its own key is made
// by the job and shown once on its page; the connector's keys and the cloud
// database are handed to it by the app (Settings → Bank). So this script only
// ever sends CODE to Cloudflare.
//
// It works on a COPY of the config (cloud/job/.local/wrangler.jsonc,
// gitignored): the first deploy writes the id of the job's storage into the
// config, and that id belongs to one person's cloud account.
//
// Wrangler is run pinned and never installed (`npx wrangler@<version>`), as
// in the spike. Logging in to Cloudflare (`npx wrangler@<version> login`) and
// running this are the user's to do: it acts on their account.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WRANGLER = "wrangler@4.172.0";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const template = path.join(root, "cloud", "job", "wrangler.template.jsonc");
const localDir = path.join(root, "cloud", "job", ".local");
const config = path.join(localDir, "wrangler.jsonc");

function ensureConfig() {
  if (existsSync(config)) return;
  mkdirSync(localDir, { recursive: true });
  copyFileSync(template, config);
  console.log(`Made ${path.relative(root, config)} from the template (it stays on this PC).`);
}

function wrangler(args) {
  const result = spawnSync("npx", ["--yes", WRANGLER, ...args, "-c", config], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  process.exit(result.status ?? 1);
}

const command = process.argv[2];
switch (command) {
  case "deploy":
    ensureConfig();
    console.log("Deploying the bank job to your Cloudflare account. When it is done, open the address it prints");
    console.log('in your browser and press "Show my key". The address and the key go into Settings → Bank.\n');
    wrangler(["deploy"]);
    break;
  case "tail":
    ensureConfig();
    wrangler(["tail"]);
    break;
  case "dev":
    // A local run for trying things: the storage is a folder under .local/,
    // and extra arguments are passed on (e.g. --port 8787 --var NAME:value).
    ensureConfig();
    wrangler(["dev", "--persist-to", path.join(localDir, "state"), ...process.argv.slice(3)]);
    break;
  default:
    console.log("Usage: node scripts/bank-job.mjs deploy | tail | dev [wrangler dev arguments]");
    process.exit(command ? 1 : 0);
}
