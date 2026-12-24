import path from "path";
import fs from "fs";
import { execSync } from "child_process";
import { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } from "electron";
import serve from "electron-serve";
import { createWindow } from "./helpers/create-window";
import { startServer, API_HOST, API_PORT } from "./api-server";
import { cleanupStaleSandbox } from "./sandbox";
import { initSync, hasUnpushedChanges, syncBeforeQuit } from "./sync";

const isProd = process.env.NODE_ENV === "production";

// One copy of the installed app at a time: two would sync the same local copy
// of the cloud database and answer on the same port. A second start brings the
// open window to the front instead. Not in dev, which shares the app's data
// folder (Electron keeps the lock there) and must start beside it.
const isOnlyCopy = !isProd || app.requestSingleInstanceLock();
if (!isOnlyCopy) app.quit();
app.on("second-instance", () => {
  const [open] = BrowserWindow.getAllWindows();
  if (!open) return;
  if (open.isMinimized()) open.restore();
  open.show();
  open.focus();
});

// 1. MUST register schemes at the very top
if (isProd) {
  protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true, allowServiceWorkers: true, supportFetchAPI: true, corsEnabled: true } }
  ]);
  // 2. MUST call serve at top level
  serve({ directory: "app" });
}

// Global cleanup function
const cleanup = () => {
  console.log("Cleanup triggered");
  if (!isProd) {
    try {
      // Clean up ports only in dev
      execSync(`powershell -Command "Get-NetTCPConnection -LocalPort 8888 -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"`);
    } catch (e) {}
  }
};

/**
 * The window's icon. The installed app's exe still carries the icon it was
 * installed with (electron-builder.yml → win.icon), and `resources/` is not
 * part of the bundle, so the current icon is read from the renderer's export
 * INSIDE the bundle (`renderer/public/images/logo.png` → `app/images/`),
 * which `npm run deploy:prod` does ship. `npm run dev` has no export yet on a
 * fresh checkout and falls back to the repo's own file.
 */
function windowIconPath(): string {
  const bundled = path.join(__dirname, "images", "logo.png");
  return fs.existsSync(bundled) ? bundled : path.join(__dirname, "../resources/icon.png");
}

(async () => {
  if (!isOnlyCopy) return;
  console.log("App starting...");
  await app.whenReady();

  // A sandbox copy left by a crash is never resumed — the app always opens
  // on the real database (see main/sandbox.ts).
  cleanupStaleSandbox();

  // Sync (plans/phone-app-and-sync.md Phase B): when this device is synced,
  // open the embedded replica of the cloud database BEFORE the API serves a
  // single request — the renderer must never see the stale local file. Needs
  // app.whenReady() (safeStorage decrypts the token). Local-only installs:
  // nothing happens here.
  try {
    await initSync();
  } catch (e: any) {
    // initSync falls back to a read-only view by itself; writes stay refused.
    console.error("[Sync] startup failed:", e?.message ?? e);
  }

  // 3. Start API server after ready
  startServer(API_PORT, API_HOST, (error) => {
    // Without its own API the window would show nothing, or talk to whatever
    // else answers on that port.
    dialog.showErrorBox(
      "Finances OS could not start",
      `Another program is using port ${API_PORT}, which the app needs. Close it (it may be a second copy of Finances OS) and start the app again.\n\n${error.message}`,
    );
    app.quit();
  });

  if (isProd) {
    // Setup logging
    const logFile = path.join(app.getPath("userData"), "app.log");
    const logStream = fs.createWriteStream(logFile, { flags: "a" });
    process.stdout.write = logStream.write.bind(logStream) as any;
    process.stderr.write = logStream.write.bind(logStream) as any;
    console.log("--- App started ---");

    // 4. Handle index.html redirection
    session.defaultSession.webRequest.onBeforeRequest({ urls: ["app://./*"] }, (details, callback) => {
      let { url } = details;
      if (url.endsWith("/")) {
        url += "index.html";
        callback({ redirectURL: url });
      } else {
        callback({});
      }
    });
  }

  const mainWindow = createWindow({
    width: 1000,
    height: 600,
    // Floor for manual resizing. The renderer reflows down to phone widths,
    // but below ~720px the desktop window is just a worse phone, and a
    // too-short window hides the Statistics chart behind a scroll.
    minWidth: 720,
    minHeight: 480,
    show: false,
    // The page's own canvas colour (renderer/lib/ui.ts), shown for the moment
    // before the page has drawn.
    backgroundColor: "#15161a",
    icon: windowIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
    },
  });

  mainWindow.maximize();
  mainWindow.setBackgroundColor("#15161a"); // the canvas again: maximising must not bring another colour back

  // Links the renderer opens with target="_blank" (Settings → Help, GitHub
  // issues) go to the user's browser instead of a bare
  // Electron window. Anything that isn't http(s) is dropped.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  if (isProd) {
    await mainWindow.loadURL("app://./");
    mainWindow.show();
    mainWindow.focus();
  } else {
    const port = process.argv[2] || "8888";
    const url = `http://localhost:${port}/`;
    console.log(`Loading URL: ${url}`);

    const loadURLWithRetry = async (retries = 40) => {
      for (let i = 0; i < retries; i++) {
        try {
          await new Promise((resolve, reject) => {
            const http = require("http");
            const req = http.get(url, (res: any) => {
              if (res.statusCode === 200) resolve(true);
              else reject();
            });
            req.on("error", reject);
            req.setTimeout(500, reject);
            req.end();
          });

          console.log("Dev server is up, loading...");
          await mainWindow.loadURL(url);
          mainWindow.show();
          mainWindow.focus();
          return;
        } catch (e) {
          console.log(`Dev server not ready, retry ${i + 1}...`);
          await new Promise((resolve) => setTimeout(resolve, 800));
        }
      }
      mainWindow.show();
      mainWindow.focus();
    };
    await loadURLWithRetry();
  }
})();

app.on("window-all-closed", () => {
  cleanup();
  app.quit();
});

// Sync on quit (Dec 2026): when this PC still holds changes the cloud has
// not seen — a save in the last few seconds, or the automatic Optimize that
// followed an edit — hold the quit, push once (at most 5 s), then quit for
// real. Without it the frames wait for the next start, and a transaction the
// phone app logs in between turns that start's push into a sync conflict
// (see syncBeforeQuit in main/sync.ts). `quitSyncStarted` lets the second
// app.quit() through; a local-only install never enters the branch.
let quitSyncStarted = false;
app.on("before-quit", (event) => {
  if (!quitSyncStarted && hasUnpushedChanges()) {
    quitSyncStarted = true;
    event.preventDefault();
    console.log("[Sync] pushing unsent changes before quitting…");
    void syncBeforeQuit()
      .then((result) => console.log(`[Sync] before quit: ${result.pushed ? "pushed" : "not pushed — the next start sends them"}`))
      .catch((e) => console.error("[Sync] before quit failed:", e?.message ?? e))
      .finally(() => app.quit());
    return;
  }
  cleanup();
});
process.on("exit", cleanup);

ipcMain.on("message", (event, arg) => {
  event.reply("message", `${arg} World!`);
});
