#!/usr/bin/env node
// secret-scan — stops a commit or a push that carries something private.
//
//   node scripts/secret-scan.mjs --staged          what `git commit` is about to record   (.githooks/pre-commit)
//   node scripts/secret-scan.mjs --push <remote>   the commits `git push` is about to send (.githooks/pre-push; reads git's lines on stdin)
//   node scripts/secret-scan.mjs --range A..B      the commits in a range
//   node scripts/secret-scan.mjs --all             every tracked file as it is now (an audit; slow)
//
// Why it exists (Dec 8 2026): the repo is PUBLIC, and by now three private
// things sit right beside it on the dev PC — the phone's signing key, the
// cloud database's token (sync.json) and the bank spike's keys and real
// transactions (cloud/spike/.secrets/). .gitignore keeps them out as long as
// nobody runs `git add -f`, renames a folder or pastes a key into a note.
// This is the second lock: it looks at what is actually about to leave.
//
// Two kinds of rule:
//   1. PATHS that never belong in a commit, whatever is in them.
//   2. CONTENT of ADDED lines that looks like a key, a token or one of the
//      user's own cloud addresses — plus the words listed in .private-words.txt
//      (gitignored; names that must not appear in a public file).
//
// Only added lines are read, so old history never blocks today's commit. A
// finding prints the file, the line and the rule, with the matched text
// MASKED: this output lands in terminals and chat logs, and must not become
// the leak it is reporting.
//
// A line that is meant to look like a secret (a test's sample, a doc's
// example) carries the marker  secret-scan:allow  and is skipped. Emergency
// way around the whole check: `git commit --no-verify` / `git push --no-verify`.
//
// Not a substitute for care: it knows shapes, not meaning. A real bill name
// or amount in a test has no shape — that rule is still the reader's.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// ── Rule 1: paths ───────────────────────────────────────────────────────────

/** `[pattern, why]` — tested against the repo-relative path with forward slashes. */
export const FORBIDDEN_PATHS = [
  [/(^|\/)\.secrets\//, "a .secrets/ folder holds keys and real bank data"],
  [/(^|\/)google-services\.json$/, "the Firebase config of one account's phone app"],
  [/firebase-adminsdk[^/]*\.json$|(^|\/)firebase-service-account\.json$/, "a Firebase service-account key"],
  [/(^|\/)worker-secrets\.json$|(^|\/)\.dev\.vars$/, "the cloud job's secrets"],
  [/(^|\/)cloud\/job\/\.local\//, "the cloud job's local config holds one account's storage id"],
  [/(^|\/)sync\.json$/, "the app's sync settings hold the cloud database's token"],
  [/(^|\/)bank-job\.json$/, "the app's bank settings hold the cloud job's key"],
  [/(^|\/)\.private-words\.txt$/, "the list of words that must stay out of the repo"],
  [/\.(jks|keystore|p12|pfx|pem|key)$|(^|\/)keystore\.properties$/, "a signing key or its password"],
  [/(^|\/)\.env\.(?!example$)[^/]+$/, "a local environment file"],
  [/\.(apk|aab)$/, "a built phone app (nothing phone-related is published)"],
  [/\.(db|sqlite)(-wal|-shm|-info|-mode)?$|\.bak$/, "a database or a backup of one"],
  [/\.lockin\.test\.tsx?(\.snap)?$|^tests\/fixtures\/|^tests\/helpers\/refine-fixture-mock\.ts$/, "the local-only tests on real personal data"],
];

/** Why this path may not be committed, or null. */
export function forbiddenPath(file) {
  const normal = file.split("\\").join("/");
  for (const [pattern, why] of FORBIDDEN_PATHS) if (pattern.test(normal)) return why;
  return null;
}

// ── Rule 2: content ─────────────────────────────────────────────────────────

// Addresses that are examples on purpose: the placeholders in forms and
// docs, the made-up demo's database, the tests' made-up job. EXACT names
// (plus anything that says "your-" or "example"), so that a real address
// which merely starts like one is still caught.
const EXAMPLE_DATABASE = /^(your-[a-z0-9-]+|example[a-z0-9-]*|my-budget|my-db|finances-alex)$/;
const EXAMPLE_JOB = /(^|\.)(example[a-z0-9-]*|your-[a-z0-9-]+)(\.|$)/;

/**
 * `name` is what the finding is called; `pattern` must be global; `ok(match,
 * file)` may wave a match through.
 */
export const CONTENT_RULES = [
  { name: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: "Google API key", pattern: /AIza[0-9A-Za-z_-]{35}/g },
  { name: "Google access token", pattern: /ya29\.[0-9A-Za-z_-]{20,}/g },
  {
    // The cloud database's token is one of these.
    name: "signed token (JWT)",
    pattern: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  },
  { name: "bank connector token", pattern: /(access|public|link|processor)-(sandbox|development|production)-[0-9a-f]{8}-[0-9a-f]{4}-/g },
  { name: "GitHub token", pattern: /gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{30,}/g },
  {
    name: "a cloud database's address",
    pattern: /([a-z0-9][a-z0-9-]*)\.turso\.io/g,
    ok: (m) => EXAMPLE_DATABASE.test(m[1]),
  },
  {
    name: "a cloud job's address",
    pattern: /([a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*)\.workers\.dev/g,
    ok: (m) => EXAMPLE_JOB.test(m[1]),
  },
  {
    name: "a service account's address",
    pattern: /[a-z0-9-]+@([a-z0-9-]+)\.iam\.gserviceaccount\.com/g,
    ok: (m) => /^(fake|example|test)/.test(m[1]),
  },
  {
    // The cloud job's two random keys have this shape. The APK signing
    // certificate's fingerprint has it too and is public on purpose.
    name: "64-character hex key",
    pattern: /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g,
    ok: (_m, file) => file === "phone/signing-fingerprint.txt" || file === "package-lock.json",
  },
  {
    // secret = "…", "token": "…", apiKey: '…' with a long random-looking value.
    name: "a value assigned to a secret-like name",
    pattern: /(secret|token|passw(or)?d|api[_-]?key|private[_-]?key)["']?\s*[:=]\s*["']([A-Za-z0-9+/_=-]{32,})["']/gi,
    // All one character class (a row of x's, a dashed placeholder) is not a secret.
    ok: (m) => new Set(m[3].toLowerCase()).size < 8,
  },
];

/** In a .env file every value is suspect except a local file path. */
const ENV_FILE = /(^|\/)\.env(\.[^/]*)?$/;
const ENV_ASSIGNMENT = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=\s*(?!["']?file:)(?!["']{0,2}\s*$)["']?(\S+)/;

export const ALLOW_MARKER = "secret-scan:allow";

/** Shown instead of the match: enough to find it, not enough to use it. */
export function mask(text) {
  const shown = text.slice(0, Math.min(4, Math.floor(text.length / 3)));
  return `${shown}…(${text.length} characters)`;
}

/** One pattern per private word: case-insensitive, any run of spaces or dashes between its parts, whole words only. */
export function privateWordPatterns(words) {
  return words
    .map((w) => w.trim())
    .filter((w) => w && !w.startsWith("#"))
    .map((word) => {
      const body = word
        .split(/[\s-]+/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("[\\s_-]*");
      return { word, pattern: new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, "gi") };
    });
}

/**
 * The findings in one added line: `[{ rule, shown }]`.
 * `words` is the result of privateWordPatterns().
 */
export function scanLine(file, text, words = []) {
  if (text.includes(ALLOW_MARKER)) return [];
  const normal = file.split("\\").join("/");
  const found = [];
  for (const rule of CONTENT_RULES) {
    rule.pattern.lastIndex = 0;
    for (const m of text.matchAll(rule.pattern)) {
      if (rule.ok?.(m, normal)) continue;
      found.push({ rule: rule.name, shown: mask(m[0]) });
    }
  }
  if (ENV_FILE.test(normal)) {
    const m = ENV_ASSIGNMENT.exec(text);
    if (m) found.push({ rule: "a value in an environment file", shown: mask(m[1]) });
  }
  for (const { word, pattern } of words) {
    pattern.lastIndex = 0;
    // The word itself is private: name its first letter only.
    if (pattern.test(text)) found.push({ rule: "a private word", shown: `${word[0]}…(${word.length} characters, from .private-words.txt)` });
  }
  return found;
}

/**
 * The added lines of a unified diff (`git diff` / `git log -p`):
 * `[{ file, line, text }]`. Removed and unchanged lines are not returned.
 */
export function addedLines(patch) {
  const out = [];
  let file = null;
  let line = 0;
  let inHunk = false;
  for (const raw of patch.split("\n")) {
    const row = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (row.startsWith("diff --git ")) {
      inHunk = false;
      file = null;
    } else if (!inHunk && row.startsWith("+++ ")) {
      const name = row.slice(4);
      file = name === "/dev/null" ? null : name.replace(/^b\//, "");
    } else if (row.startsWith("@@")) {
      const m = /\+(\d+)/.exec(row);
      line = m ? Number(m[1]) : 0;
      inHunk = true;
    } else if (inHunk && row.startsWith("+")) {
      if (file) out.push({ file, line, text: row.slice(1) });
      line += 1;
    } else if (inHunk && row.startsWith(" ")) {
      line += 1;
    }
  }
  return out;
}

/**
 * Everything wrong with a change: `[{ file, line?, rule, shown? }]`.
 * `files` = the paths it adds or changes; `lines` = addedLines() of it.
 */
export function scanChange(files, lines, words = []) {
  const findings = [];
  for (const file of files) {
    const why = forbiddenPath(file);
    if (why) findings.push({ file, rule: `this file must never be committed: ${why}` });
  }
  for (const { file, line, text } of lines) {
    for (const f of scanLine(file, text, words)) findings.push({ file, line, ...f });
  }
  return findings;
}

// ── The command line ────────────────────────────────────────────────────────

const ROOT = process.cwd();
const WORDS_FILE = path.join(ROOT, ".private-words.txt");

function git(args, input) {
  const result = spawnSync("git", ["-c", "core.quotepath=off", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 1024 * 1024 * 1024,
    input,
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.error?.message}`);
  return result.stdout;
}

const names = (text) => text.split("\0").filter(Boolean);

function loadWords() {
  if (!fs.existsSync(WORDS_FILE)) return [];
  return privateWordPatterns(fs.readFileSync(WORDS_FILE, "utf8").split(/\r?\n/));
}

/** What `git commit` would record now. */
function staged() {
  return {
    files: names(git(["diff", "--cached", "--name-only", "-z", "--diff-filter=ACMR"])),
    lines: addedLines(git(["diff", "--cached", "--unified=0", "--no-color", "--no-ext-diff", "--diff-filter=ACMR"])),
  };
}

/** Every commit `revs` selects, each read on its own: a key added in one commit and removed in the next is still in the history. */
function commits(revs) {
  const list = git(["rev-list", ...revs]).split("\n").filter(Boolean);
  if (!list.length) return { files: [], lines: [], count: 0 };
  const log = ["log", "--no-color", "--no-ext-diff", "--format=", "--diff-filter=ACMR", ...revs];
  return {
    files: [...new Set(names(git([...log, "--name-only", "-z"])))],
    lines: addedLines(git([...log, "-p", "--unified=0"])),
    count: list.length,
  };
}

const ZERO = /^0+$/;

/** The commits a push is about to send, from the lines git gives a pre-push hook on stdin. */
function pushed(stdin) {
  const all = { files: [], lines: [], count: 0 };
  for (const row of stdin.split("\n")) {
    const [, localSha, , remoteSha] = row.trim().split(/\s+/);
    if (!localSha || ZERO.test(localSha)) continue; // nothing, or a branch being deleted
    // Known on the other side: just what is new since then. A new branch:
    // everything no remote has yet.
    const known = remoteSha && !ZERO.test(remoteSha) && spawnSync("git", ["cat-file", "-e", remoteSha], { cwd: ROOT }).status === 0;
    const part = commits(known ? [`${remoteSha}..${localSha}`] : [localSha, "--not", "--remotes"]);
    all.files.push(...part.files);
    all.lines.push(...part.lines);
    all.count += part.count;
  }
  return all;
}

/** Every tracked file as it stands: each line counts as added. */
function everything() {
  const files = names(git(["ls-files", "-z"]));
  const lines = [];
  for (const file of files) {
    let buffer;
    try {
      buffer = fs.readFileSync(path.join(ROOT, file));
    } catch {
      continue; // deleted in the working tree
    }
    if (buffer.length > 5 * 1024 * 1024 || buffer.subarray(0, 8000).includes(0)) continue; // huge or binary
    buffer
      .toString("utf8")
      .split(/\r?\n/)
      .forEach((text, i) => lines.push({ file, line: i + 1, text }));
  }
  return { files, lines };
}

function main(argv) {
  const mode = argv[0];
  let change;
  let what;
  if (mode === "--staged") {
    change = staged();
    what = "commit";
  } else if (mode === "--push") {
    change = pushed(fs.readFileSync(0, "utf8"));
    what = "push";
  } else if (mode === "--range" && argv[1]) {
    change = commits([argv[1]]);
    what = "range";
  } else if (mode === "--all") {
    change = everything();
    what = "audit";
  } else {
    console.error("Usage: node scripts/secret-scan.mjs --staged | --push <remote> | --range A..B | --all");
    return 2;
  }

  const findings = scanChange(change.files, change.lines, loadWords());
  if (!findings.length) return 0;

  // One line per file + rule + line, however often a commit range repeats it.
  const seen = new Set();
  console.error(`\nsecret-scan: this ${what} was stopped. It carries something that looks private:\n`);
  for (const f of findings) {
    const row = `  ${f.file}${f.line ? `:${f.line}` : ""} — ${f.rule}${f.shown ? ` [${f.shown}]` : ""}`;
    if (seen.has(row)) continue;
    seen.add(row);
    console.error(row);
  }
  console.error("\nTake it out (git restore --staged <file>, or edit the line) and try again.");
  if (what === "push") console.error("It is in a COMMIT already: a new commit that deletes the line does not remove it from the history being pushed.");
  console.error(`A line that only looks like a secret on purpose: add the marker ${ALLOW_MARKER} to it.`);
  console.error("Rules and the reasons for them: scripts/secret-scan.mjs.\n");
  return 1;
}

// Run only as a command, not when the tests import the rules.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    // A check that cannot run must not wave the change through.
    console.error(`\nsecret-scan could not run: ${error.message}\n`);
    process.exitCode = 1;
  }
}
