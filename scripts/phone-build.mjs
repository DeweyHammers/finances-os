// phone-build.mjs — build the phone app's APK on this PC (plans/phone-app.md).
//
//   npm run phone:build              # build the page, wrap it, sign it → phone/apk/
//   npm run phone:build -- --check   # only check the toolchain; builds nothing
//
// What it does, in order:
//   1. Checks the toolchain: a JDK of the major version Capacitor's Android
//      project asks for, and an Android SDK with the platform it compiles
//      against. Says exactly what is missing and stops.
//   2. Refuses when phone/apk/ already holds an APK with this version: two
//      different APKs with one version cannot be told apart on the phone, and
//      Android would not install the second over the first. Bump the version
//      first (`npm version X.Y.Z --no-git-tag-version`) — the phone and the
//      desktop share the root package.json's number.
//   3. `vite build` (phone/ → phone/dist) and `npx cap sync android` (copies
//      the page into the Android project).
//   4. Makes sure the signing key exists (phone/keystore/, gitignored). The
//      FIRST run creates it; every later run checks it is still the same key.
//   5. `gradlew assembleRelease`, checks the APK is signed with that key, and
//      copies it to phone/apk/Finances-OS-phone-<version>.apk.
//
// The APK goes to the phone by hand (Google Drive → open → Install). Nothing
// is uploaded anywhere by this script, and nothing is published on GitHub.
//
// ── The signing key ──
// Android only installs an update over an app when both are signed with the
// same key. So the key in phone/keystore/ must outlive this PC: back that
// folder up somewhere private. Its certificate's SHA-256 fingerprint is
// recorded in phone/signing-fingerprint.txt, which IS committed (a fingerprint
// is public — anyone holding the APK can read it; the key and its password are
// not, and never leave phone/keystore/). That file is what makes the check
// real: if the keystore folder is ever lost, the script cannot quietly create
// a new key, because a new key would not match the committed fingerprint.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const args = new Set(process.argv.slice(2));
const CHECK_ONLY = args.has("--check");

const PHONE_DIR = path.join(ROOT, "phone");
const ANDROID_DIR = path.join(PHONE_DIR, "android");
const APK_DIR = path.join(PHONE_DIR, "apk");
const KEYSTORE_DIR = path.join(PHONE_DIR, "keystore");
const KEYSTORE_FILE = "finances-os-phone.jks";
const KEYSTORE_PROPS = path.join(KEYSTORE_DIR, "keystore.properties");
const KEY_ALIAS = "finances-os";
const FINGERPRINT_FILE = path.join(PHONE_DIR, "signing-fingerprint.txt");
const IS_WINDOWS = process.platform === "win32";
// Google's SDK tool since command-line tools 24 (Dec 2026): `android sdk …`
// replaced `sdkmanager`, and package names use "/" where they had ";".
const ANDROID_CLI_HINT = "cmdline-tools\\latest\\bin\\android.exe";

const log = (m = "") => console.log(m);
const fail = (m) => {
  console.error(`\n✖ ${m}`);
  process.exit(1);
};

/** Run a shell command line with the output on screen; stop on failure. */
function run(label, commandLine, options = {}) {
  log(`\n▶ ${label}`);
  // One command string: npx and gradlew are .cmd/.bat shims on Windows, so a
  // shell is needed, and Node warns when args are passed separately with it.
  const r = spawnSync(commandLine, { stdio: "inherit", shell: true, ...options, env: { ...process.env, ...options.env } });
  if (r.status !== 0) fail(`${label} failed (exit ${r.status}).`);
}

/** Run a program directly (no shell) and return its combined output. */
function capture(program, programArgs, options = {}) {
  const r = spawnSync(program, programArgs, { encoding: "utf8", ...options });
  return { status: r.status, output: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

const quote = (p) => `"${p}"`;

// ── Versions ────────────────────────────────────────────────────────────────

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const versionMatch = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
if (!versionMatch) fail(`package.json's version "${version}" is not X.Y.Z.`);
// Android compares this whole number to decide what is newer: 0.8.2 → 8002,
// 0.10.0 → 10000, 1.0.0 → 1000000. Minor and patch must stay below 1000.
const versionCode = Number(versionMatch[1]) * 1_000_000 + Number(versionMatch[2]) * 1_000 + Number(versionMatch[3]);
const APK_NAME = `Finances-OS-phone-${version}.apk`;
const APK_PATH = path.join(APK_DIR, APK_NAME);

/** A number out of the Android project's own files, so this script follows them. */
function readFromProject(file, pattern, what) {
  const full = path.join(ANDROID_DIR, file);
  if (!fs.existsSync(full)) fail(`${path.relative(ROOT, full)} is missing — the Android project is incomplete (npx cap add android).`);
  const match = pattern.exec(fs.readFileSync(full, "utf8"));
  if (!match) fail(`Could not read ${what} from ${path.relative(ROOT, full)}.`);
  return match[1];
}

// ── Toolchain ───────────────────────────────────────────────────────────────

/**
 * The JDK's folder. JAVA_HOME first; then the folders the Temurin installer
 * uses, because a terminal that was open during the install does not see the
 * new variable yet.
 */
function findJavaHome(wantedMajor) {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  for (const base of [process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean)) {
    const adoptium = path.join(base, "Eclipse Adoptium");
    if (!fs.existsSync(adoptium)) continue;
    for (const name of fs.readdirSync(adoptium).sort().reverse()) {
      if (name.startsWith(`jdk-${wantedMajor}`)) candidates.push(path.join(adoptium, name));
    }
  }
  const exe = IS_WINDOWS ? "java.exe" : "java";
  for (const home of candidates) {
    const java = path.join(home, "bin", exe);
    if (!fs.existsSync(java)) continue;
    const { output } = capture(java, ["-version"]);
    const major = /version "(\d+)/.exec(output)?.[1];
    if (major === String(wantedMajor)) return { home, found: major };
    if (home === process.env.JAVA_HOME) return { home: null, found: major ?? "unknown", at: home };
  }
  return { home: null, found: null };
}

/**
 * Where the Android SDK may be: ANDROID_HOME, or where this script's setup
 * notes put it. The home folder is asked for as well as LOCALAPPDATA: on
 * Dec 8 2026 a build started from a fresh terminal tab reported "No Android
 * SDK found" although the SDK was in its usual place, and the message did not
 * say where it had looked.
 */
function androidHomeCandidates() {
  return [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Android", "Sdk"),
    path.join(os.homedir(), "AppData", "Local", "Android", "Sdk"),
  ].filter(Boolean);
}

/** The Android SDK's folder, or null. */
function findAndroidHome() {
  return androidHomeCandidates().find((dir) => fs.existsSync(dir)) ?? null;
}

function checkToolchain() {
  const javaMajor = readFromProject("app/capacitor.build.gradle", /JavaVersion\.VERSION_(\d+)/, "the Java version");
  const compileSdk = readFromProject("variables.gradle", /compileSdkVersion\s*=\s*(\d+)/, "compileSdkVersion");
  const problems = [];

  const java = findJavaHome(javaMajor);
  if (!java.home) {
    problems.push(
      java.at
        ? `JAVA_HOME points at Java ${java.found} (${java.at}); the Android project needs JDK ${javaMajor}.`
        : `No JDK ${javaMajor} found. Install Eclipse Temurin ${javaMajor} (JDK) and let its installer set JAVA_HOME.`,
    );
  }

  const sdk = findAndroidHome();
  if (!sdk) {
    problems.push(
      `No Android SDK found (looked in: ${[...new Set(androidHomeCandidates())].join(", ")}). Unpack Android's command-line tools to %LOCALAPPDATA%\\Android\\Sdk\\cmdline-tools\\latest ` +
        `and run:  ${ANDROID_CLI_HINT} sdk install "platform-tools" "platforms/android-${compileSdk}.0" "build-tools/${compileSdk}.0.0"`,
    );
  } else {
    // Since API 36 a platform's folder carries a minor number
    // ("android-37.0"); older ones are plain ("android-35"). Either counts.
    const platformsDir = path.join(sdk, "platforms");
    const platforms = fs.existsSync(platformsDir) ? fs.readdirSync(platformsDir) : [];
    const hasPlatform = platforms.some((name) => name === `android-${compileSdk}` || name.startsWith(`android-${compileSdk}.`));
    if (!hasPlatform) {
      problems.push(`The Android SDK at ${sdk} has no platform ${compileSdk}. Run:  ${ANDROID_CLI_HINT} sdk install "platforms/android-${compileSdk}.0"`);
    }
    if (!fs.existsSync(path.join(sdk, "licenses"))) {
      problems.push("The Android SDK licences are not accepted yet (installing a package asks for them).");
    }
  }

  log(`Phone app ${version} (versionCode ${versionCode})`);
  log(`  JDK ${javaMajor}:              ${java.home ?? "MISSING"}`);
  log(`  Android SDK (platform ${compileSdk}): ${sdk ?? "MISSING"}`);

  if (problems.length > 0) fail(`The toolchain is not ready:\n  - ${problems.join("\n  - ")}`);
  return { javaHome: java.home, androidHome: sdk };
}

// ── Signing key ─────────────────────────────────────────────────────────────

const normalizeFingerprint = (text) => text.replace(/[^0-9a-f]/gi, "").toLowerCase();

/** The SHA-256 fingerprint of the key's certificate, as 64 lowercase hex digits. */
function keystoreFingerprint(keytool, password) {
  const { status, output } = capture(keytool, [
    "-list", "-v",
    "-keystore", path.join(KEYSTORE_DIR, KEYSTORE_FILE),
    "-alias", KEY_ALIAS,
    "-storepass", password,
  ]);
  const match = /SHA-?256:\s*([0-9A-F:]+)/i.exec(output);
  if (status !== 0 || !match) fail("Could not read the signing key (phone/keystore/). Is keystore.properties the one that belongs to it?");
  return normalizeFingerprint(match[1]);
}

function readKeystorePassword() {
  const match = /^storePassword=(.+)$/m.exec(fs.readFileSync(KEYSTORE_PROPS, "utf8"));
  if (!match) fail("phone/keystore/keystore.properties has no storePassword line.");
  return match[1].trim();
}

/** Make sure the signing key exists and is THE key; returns its fingerprint. */
function ensureSigningKey(javaHome) {
  const keytool = path.join(javaHome, "bin", IS_WINDOWS ? "keytool.exe" : "keytool");
  const keystorePath = path.join(KEYSTORE_DIR, KEYSTORE_FILE);
  const haveKey = fs.existsSync(keystorePath) && fs.existsSync(KEYSTORE_PROPS);
  const recorded = fs.existsSync(FINGERPRINT_FILE) ? normalizeFingerprint(fs.readFileSync(FINGERPRINT_FILE, "utf8")) : null;

  if (!haveKey) {
    if (recorded) {
      fail(
        "The signing key is missing (phone/keystore/), but phone/signing-fingerprint.txt says one was made before.\n" +
          "  Restore phone/keystore/ from your private backup. A NEW key cannot update the app that is on the phone:\n" +
          "  the app would have to be uninstalled first. If that is really what you want, delete\n" +
          "  phone/signing-fingerprint.txt and run this again.",
      );
    }
    log("\n▶ Creating the signing key (first build only)");
    fs.mkdirSync(KEYSTORE_DIR, { recursive: true });
    // Hex only: no character that a command line or a .properties file could
    // read as something else.
    const password = crypto.randomBytes(24).toString("hex");
    const made = capture(keytool, [
      "-genkeypair",
      "-keystore", keystorePath,
      "-storetype", "PKCS12",
      "-alias", KEY_ALIAS,
      "-keyalg", "RSA",
      "-keysize", "4096",
      "-validity", "36500", // 100 years: the key must never expire under the app
      "-storepass", password,
      "-keypass", password,
      "-dname", "CN=Finances OS phone app",
    ]);
    if (made.status !== 0) fail(`keytool could not create the key:\n${made.output}`);
    fs.writeFileSync(
      KEYSTORE_PROPS,
      [
        "# The phone app's signing key. NEVER commit or share this folder.",
        `storeFile=${KEYSTORE_FILE}`,
        `storePassword=${password}`,
        `keyAlias=${KEY_ALIAS}`,
        `keyPassword=${password}`,
        "",
      ].join("\n"),
    );
    const fingerprint = keystoreFingerprint(keytool, password);
    fs.writeFileSync(FINGERPRINT_FILE, `${fingerprint}\n`);
    log("");
    log("  ┌──────────────────────────────────────────────────────────────────────┐");
    log("  │  A signing key was created in  phone/keystore/                         │");
    log("  │  BACK THAT FOLDER UP somewhere private (a USB stick, your own Drive).  │");
    log("  │  Without it, the next APK cannot update the app on the phone — the    │");
    log("  │  app would have to be uninstalled first. It is never committed.       │");
    log("  │  Commit phone/signing-fingerprint.txt (public, safe to share).        │");
    log("  └──────────────────────────────────────────────────────────────────────┘");
    return fingerprint;
  }

  const fingerprint = keystoreFingerprint(keytool, readKeystorePassword());
  if (!recorded) {
    fail("phone/keystore/ holds a key, but phone/signing-fingerprint.txt is missing. Restore that file from git (git checkout -- phone/signing-fingerprint.txt).");
  }
  if (fingerprint !== recorded) {
    fail(
      "The key in phone/keystore/ is NOT the one the app on the phone was signed with\n" +
        `  (its fingerprint ${fingerprint.slice(0, 16)}… differs from phone/signing-fingerprint.txt ${recorded.slice(0, 16)}…).\n` +
        "  Restore phone/keystore/ from your private backup.",
    );
  }
  return fingerprint;
}

/** The newest build-tools folder's apksigner, or null. */
function findApksigner(androidHome) {
  const buildTools = path.join(androidHome, "build-tools");
  if (!fs.existsSync(buildTools)) return null;
  const versions = fs.readdirSync(buildTools).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    const candidate = path.join(buildTools, v, IS_WINDOWS ? "apksigner.bat" : "apksigner");
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// ── Main ────────────────────────────────────────────────────────────────────

if (!fs.existsSync(ANDROID_DIR)) fail("phone/android is missing. Create it once with:  npx cap add android");

const { javaHome, androidHome } = checkToolchain();
if (CHECK_ONLY) {
  log("\n✔ The toolchain is ready. Nothing was built (--check).");
  process.exit(0);
}

if (fs.existsSync(APK_PATH)) {
  fail(
    `phone/apk/${APK_NAME} already exists. Two different APKs must never carry the same version:\n` +
      "  bump it first (npm version X.Y.Z --no-git-tag-version), or delete that file if it never reached the phone.",
  );
}

// Bank notifications (the spike's check 3, plans/bank-import.md). The
// "Bank notifications" section is built into the app exactly when the cloud
// job's address is known (phone/vite.config.ts reads the same file). Its
// button asks Firebase for this phone's push address, and without the Firebase
// config in the Android project that call takes the whole app down. So such a
// build needs the file, and the file has to be for THIS app.
const BANK_SPIKE_WORKER = path.join(ROOT, "cloud", "spike", ".secrets", "worker.json");
const GOOGLE_SERVICES = path.join(ANDROID_DIR, "app", "google-services.json");
if (fs.existsSync(BANK_SPIKE_WORKER)) {
  if (!fs.existsSync(GOOGLE_SERVICES)) {
    fail(
      "phone/android/app/google-services.json is missing. This build includes the bank-notification test,\n" +
        "  which needs it: download it from your Firebase project (Project settings → Your apps → the Android app)\n" +
        "  and save it there. It is gitignored. Steps: cloud/spike/README.md → Check 3.",
    );
  }
  let packages = [];
  try {
    const services = JSON.parse(fs.readFileSync(GOOGLE_SERVICES, "utf8"));
    packages = (services.client ?? []).map((c) => c.client_info?.android_client_info?.package_name).filter(Boolean);
  } catch {
    fail("phone/android/app/google-services.json is not readable JSON. Download it again from Firebase.");
  }
  const appId = readFromProject("app/build.gradle", /applicationId\s+"([^"]+)"/, "the app's package name");
  if (!packages.includes(appId)) {
    fail(
      `phone/android/app/google-services.json is for ${packages.join(", ") || "no Android app"}, not for ${appId}.\n` +
        `  In Firebase, add an Android app with the package name ${appId} and download its file.`,
    );
  }
}

// Gradle reads these two; set them for this run even when the terminal that
// started it is older than the installs.
const toolEnv = { JAVA_HOME: javaHome, ANDROID_HOME: androidHome };

run("Building the phone page (vite build)", "npx vite build --config phone/vite.config.ts");
run("Copying it into the Android project (cap sync)", "npx cap sync android");

const fingerprint = ensureSigningKey(javaHome);

// The wrapper by its full path: under `npm run` on Windows the shell does not
// look in the current folder for a program ("'gradlew.bat' is not recognized").
const gradlew = quote(path.join(ANDROID_DIR, IS_WINDOWS ? "gradlew.bat" : "gradlew"));
run(
  "Building the APK (gradlew assembleRelease) — the first run downloads Gradle and the Android libraries",
  `${gradlew} assembleRelease -PappVersionName=${version} -PappVersionCode=${versionCode}`,
  { cwd: ANDROID_DIR, env: toolEnv },
);

const builtApk = path.join(ANDROID_DIR, "app", "build", "outputs", "apk", "release", "app-release.apk");
if (!fs.existsSync(builtApk)) {
  fail("Gradle finished, but app-release.apk is not there. An app-release-unsigned.apk beside it means the signing key was not picked up.");
}

// Ask Android's own tool who signed the APK — the phone will ask the same.
const apksigner = findApksigner(androidHome);
if (apksigner) {
  const r = spawnSync(`${quote(apksigner)} verify --print-certs ${quote(builtApk)}`, {
    encoding: "utf8",
    shell: true,
    env: { ...process.env, ...toolEnv },
  });
  const signedBy = /certificate SHA-256 digest:\s*([0-9a-f]+)/i.exec(`${r.stdout ?? ""}${r.stderr ?? ""}`)?.[1]?.toLowerCase();
  if (r.status !== 0 || !signedBy) fail(`apksigner could not verify the APK:\n${r.stdout ?? ""}${r.stderr ?? ""}`);
  if (signedBy !== fingerprint) fail("The APK is signed with a different key than phone/keystore/. Not handing it over.");
  log(`\n  Signed with the key ${fingerprint.slice(0, 16)}… (verified by apksigner)`);
} else {
  log("\n  Note: no apksigner in the SDK's build-tools, so the signature was not double-checked.");
}

fs.mkdirSync(APK_DIR, { recursive: true });
fs.copyFileSync(builtApk, APK_PATH);
const megabytes = (fs.statSync(APK_PATH).size / (1024 * 1024)).toFixed(1);

log(`\n✔ phone/apk/${APK_NAME}  (${megabytes} MB, version ${version}, versionCode ${versionCode})`);
log("  Next: upload it to your Google Drive, open it on the phone and tap Install.");
