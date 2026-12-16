/**
 * scripts/secret-scan.mjs — the check that stops a commit or a push carrying
 * something private (run by .githooks/pre-commit and .githooks/pre-push).
 *
 * These tests pin the RULES: which paths are refused, which shapes of text
 * are caught, what is deliberately let through, and that a finding never
 * prints the secret itself.
 *
 * Every "secret" below is MADE UP and built from pieces at run time, so this
 * file holds nothing that looks like one — otherwise the check would stop
 * the commit of its own tests (the last test makes sure of that).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script without type declarations
import { ALLOW_MARKER, addedLines, forbiddenPath, mask, privateWordPatterns, scanChange, scanLine } from "../scripts/secret-scan.mjs";

type Finding = { rule: string; shown: string };
const rulesOf = (file: string, text: string, words: unknown[] = []): string[] => (scanLine(file, text, words) as Finding[]).map((f) => f.rule);

// Pieces, never the whole thing.
const hex = (n: number) => "0123456789abcdef".repeat(8).slice(0, n);
const letters = (n: number) => "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789".repeat(4).slice(0, n);
const PEM_HEAD = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
const GOOGLE_KEY = "AI" + "za" + letters(35);
const JWT = ["ey" + "J" + letters(20), "ey" + "J" + letters(30), letters(40)].join(".");
const CONNECTOR_TOKEN = ["access", "production", hex(8), hex(4), hex(4)].join("-");
const DB_HOST = ["budget-dewey", "turso", "io"].join(".");
const JOB_HOST = ["my-job", "someone", "workers", "dev"].join(".");

describe("secret-scan: paths that never belong in a commit", () => {
  it.each([
    "cloud/spike/.secrets/plaid.json",
    "anything/.secrets/x.txt",
    "phone/android/app/google-services.json",
    "cloud/x-firebase-adminsdk-abc12-0011223344.json",
    "firebase-service-account.json",
    "cloud/spike/worker-secrets.json",
    "cloud/spike/.dev.vars",
    "prisma/sync.json",
    "prisma/bank-job.json",
    ".private-words.txt",
    "phone/keystore/release.jks",
    "phone/keystore/keystore.properties",
    "certs/server.pem",
    ".env.local",
    "phone/apk/Finances-OS-phone-0.16.0.apk",
    "prisma/dev.db",
    "prisma/replica.db-wal",
    "prisma/dev.db.before-test.bak",
    "renderer/components/budget/BudgetPage.lockin.test.tsx",
    "tests/fixtures/finance-snapshot.json",
    "tests/helpers/refine-fixture-mock.ts",
  ])("refuses %s", (file) => {
    expect(forbiddenPath(file)).toBeTruthy();
  });

  it.each([
    ".env", // tracked: holds only the dev database's local path (its lines are still read)
    ".env.example",
    ".private-words.example.txt",
    "cloud/spike/plaid.example.json",
    "cloud/spike/worker/wrangler.template.jsonc",
    "shared/data/schema.sql",
    "shared/data/test-fixtures/schema-v1.sql",
    "phone/signing-fingerprint.txt",
    "tests/helpers/libsql-sync-server.ts",
    "scripts/secret-scan.mjs",
    "package.json",
  ])("lets %s through", (file) => {
    expect(forbiddenPath(file)).toBeNull();
  });

  it("reads Windows paths the same way", () => {
    expect(forbiddenPath("cloud\\spike\\.secrets\\item.json")).toBeTruthy();
  });
});

describe("secret-scan: text that looks like a secret", () => {
  it("catches a private key, in a key file or inside a service-account JSON", () => {
    expect(rulesOf("notes.md", PEM_HEAD)).toEqual(["private key"]);
    expect(rulesOf("x.json", `  "private_key": "${PEM_HEAD}\\nMIIEvQ..."`)).toContain("private key");
  });

  it("catches Google keys, signed tokens and the bank connector's tokens", () => {
    expect(rulesOf("a.ts", `const k = "${GOOGLE_KEY}";`)).toEqual(["Google API key"]);
    expect(rulesOf("a.ts", `fetch(url, { headers: { Authorization: "Bearer ${JWT}" } })`)).toEqual(["signed token (JWT)"]);
    expect(rulesOf("a.md", `the token was ${CONNECTOR_TOKEN}${hex(20)}`)).toEqual(["bank connector token"]);
  });

  it("catches a real cloud database's or cloud job's address, but not the examples", () => {
    expect(rulesOf("a.md", `libsql://${DB_HOST}`)).toEqual(["a cloud database's address"]);
    expect(rulesOf("a.md", `https://${JOB_HOST}/hook`)).toEqual(["a cloud job's address"]);

    // What forms, docs, the demo tour and the tests show on purpose.
    for (const example of ["your-db-name.turso.io", "your-database.turso.io", "my-budget.turso.io", "my-db.turso.io", "finances-alex.turso.io"]) {
      expect(rulesOf("a.md", `libsql://${example}`)).toEqual([]);
    }
    expect(rulesOf("a.test.ts", 'const URL = "https://job.example.workers.dev";')).toEqual([]);
    expect(rulesOf("a.md", "the `https://….workers.dev` line that deploy printed")).toEqual([]);
  });

  it("catches a 64-character hex key, except the public signing fingerprint", () => {
    expect(rulesOf("notes.md", `STATUS_KEY ${hex(64)}`)).toEqual(["64-character hex key"]);
    expect(rulesOf("phone/signing-fingerprint.txt", hex(64))).toEqual([]);
    // A longer or shorter run is something else (a sha512, a git hash).
    expect(rulesOf("notes.md", hex(40))).toEqual([]);
    expect(rulesOf("notes.md", hex(64) + hex(64))).toEqual([]);
  });

  it("catches a long random value assigned to a secret-like name, not a placeholder", () => {
    expect(rulesOf("config.ts", `const apiKey = "${letters(40)}";`)).toEqual(["a value assigned to a secret-like name"]);
    expect(rulesOf("config.json", `  "token": "${letters(36)}",`)).toEqual(["a value assigned to a secret-like name"]);
    expect(rulesOf("config.ts", `const token = "${"x".repeat(40)}";`)).toEqual([]); // a row of x's
    expect(rulesOf("a.test.ts", 'const token = "fake-google-token";')).toEqual([]); // short
    expect(rulesOf("a.ts", "const token = await readToken();")).toEqual([]); // not a literal
  });

  it("reads an environment file line by line: a local file path is fine, anything else is not", () => {
    expect(rulesOf(".env", 'DATABASE_URL="file:./dev.db"')).toEqual([]);
    expect(rulesOf(".env", "# a comment")).toEqual([]);
    expect(rulesOf(".env", 'EMPTY=""')).toEqual([]);
    expect(rulesOf(".env", "SOME_SERVICE_PASSWORD=hunter2hunter2")).toEqual(["a value in an environment file"]);
    // The same line in an ordinary file is not an environment value.
    expect(rulesOf("README.md", "SOME_SERVICE_PASSWORD=hunter2hunter2")).toEqual([]);
  });

  it("finds nothing in ordinary code and prose", () => {
    for (const text of [
      "const total = bills.reduce((sum, b) => sum + b.amount, 0);",
      "PLAID_ACCESS_TOKEN: item.accessToken,",
      'if (!secrets?.STATUS_KEY) fail("The cloud job is not set up yet.");',
      "Signed with the key bf8213c94a73694d… (verified by apksigner)",
      "sha512-" + letters(60) + "==",
      "The connector's keys stay in the cloud job's secret store.",
    ]) {
      expect(rulesOf("anything.ts", text)).toEqual([]);
    }
  });

  it("skips a line that carries the allow marker", () => {
    expect(rulesOf("docs.md", `${GOOGLE_KEY} <!-- ${ALLOW_MARKER} -->`)).toEqual([]);
  });
});

describe("secret-scan: private words (.private-words.txt)", () => {
  const words = privateWordPatterns(["# a comment", "", "Acme Bank", "Example Employer Inc"]);

  it("finds a listed name whatever the case, spacing or dashes", () => {
    for (const text of ["paid at Acme Bank today", "ACME BANK", "the acme-bank login", "acme_bank.json", "AcmeBank"]) {
      expect(rulesOf("notes.md", text, words)).toEqual(["a private word"]);
    }
  });

  it("counts whole words only", () => {
    expect(rulesOf("notes.md", "acmebanking is a made-up word", words)).toEqual([]);
    expect(rulesOf("notes.md", "the bank's name stays out of this file", words)).toEqual([]);
  });

  it("does not print the word itself", () => {
    const [finding] = scanLine("notes.md", "Example Employer Inc pays on Fridays", words) as Finding[];
    expect(finding.shown).not.toMatch(/Employer/i);
    expect(finding.shown).toMatch(/^E…/);
  });

  it("ignores comments and blank lines in the list", () => {
    expect(words).toHaveLength(2);
  });
});

describe("secret-scan: a finding never repeats the secret", () => {
  it("shows a few leading characters and the length", () => {
    expect(mask(GOOGLE_KEY)).toBe(`${GOOGLE_KEY.slice(0, 4)}…(39 characters)`);
    expect(mask("abc")).toBe("a…(3 characters)");
    const [finding] = scanLine("a.ts", `key = "${GOOGLE_KEY}"`) as Finding[];
    expect(finding.shown).not.toContain(GOOGLE_KEY.slice(6));
  });
});

describe("secret-scan: reading a diff", () => {
  const patch = [
    "diff --git a/notes.md b/notes.md",
    "index 1111111..2222222 100644",
    "--- a/notes.md",
    "+++ b/notes.md",
    "@@ -3,0 +4,2 @@ a heading",
    "+first added line",
    "+second added line",
    "@@ -10 +12 @@",
    "-a removed line with " + GOOGLE_KEY,
    "+its replacement",
    "diff --git a/old.txt b/old.txt",
    "deleted file mode 100644",
    "--- a/old.txt",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-gone",
    "diff --git a/new file.ts b/new file.ts",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/new file.ts",
    "@@ -0,0 +1,2 @@",
    "+++ not a header: an added line that starts with two plus signs",
    "+const k = 1;\r",
  ].join("\n");

  it("returns only the added lines, with their file and line number", () => {
    expect(addedLines(patch)).toEqual([
      { file: "notes.md", line: 4, text: "first added line" },
      { file: "notes.md", line: 5, text: "second added line" },
      { file: "notes.md", line: 12, text: "its replacement" },
      { file: "new file.ts", line: 1, text: "++ not a header: an added line that starts with two plus signs" },
      { file: "new file.ts", line: 2, text: "const k = 1;" },
    ]);
  });

  it("a secret on a REMOVED line does not stop the commit that removes it", () => {
    expect(scanChange(["notes.md", "new file.ts"], addedLines(patch))).toEqual([]);
  });

  it("reports a forbidden file and a secret line together", () => {
    const lines = addedLines(["+++ b/src/config.ts", "@@ -0,0 +7 @@", `+const key = "${GOOGLE_KEY}";`].join("\n"));
    const findings = scanChange(["src/config.ts", "cloud/spike/.secrets/item.json"], lines) as Array<{ file: string; line?: number; rule: string }>;
    expect(findings.map((f) => [f.file, f.line ?? null, f.rule.split(":")[0]])).toEqual([
      ["cloud/spike/.secrets/item.json", null, "this file must never be committed"],
      ["src/config.ts", 7, "Google API key"],
    ]);
  });
});

describe("secret-scan: its own files pass", () => {
  it.each(["tests/secret-scan.test.ts", "scripts/secret-scan.mjs", ".private-words.example.txt", ".githooks/pre-commit", ".githooks/pre-push"])(
    "%s holds nothing the check would stop",
    (file) => {
      const lines = readFileSync(file, "utf8")
        .split(/\r?\n/)
        .map((text, i) => ({ file, line: i + 1, text }));
      expect(scanChange([file], lines)).toEqual([]);
    },
  );
});
