/**
 * main.tsx — the phone app's entry point.
 *
 * PIECE 2 of plans/phone-app.md: this is only the "does it build, install and
 * open" page. It proves the toolchain (Vite → Capacitor → Gradle → a signed
 * APK → the phone) with the same React + MUI the real screens will use, and
 * shows the three facts worth reading off the phone on the first install:
 * the version, whether it runs as the installed app, and the page's address
 * (the WebView's origin — what the cloud database sees as the request's
 * origin). The real shell (tabs, status line, Settings) replaces it in piece 3.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import { Capacitor } from "@capacitor/core";
import { Box, CssBaseline, ThemeProvider, Typography, createTheme } from "@mui/material";
import { COLORS } from "../../renderer/lib/constants";

// The desktop's palette, by hand for now. Piece 3 moves the desktop's theme
// object into renderer/app/theme.ts and both apps import that one.
const theme = createTheme({
  palette: {
    mode: "dark",
    primary: { main: COLORS.gross },
    background: { default: "#0f172a", paper: "#1e293b" },
    text: { primary: "#f8fafc", secondary: "#94a3b8" },
  },
  typography: { fontFamily: '"Inter", "Segoe UI", "Roboto", sans-serif' },
  shape: { borderRadius: 8 },
});

/** "Chrome 131" out of the user agent — the WebView's engine version. */
function browserEngine(): string {
  const match = /Chrome\/(\d+)/.exec(navigator.userAgent);
  return match ? `Chrome ${match[1]}` : "unknown";
}

/** One label / value line of the facts card. */
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, py: 1.25 }}>
      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, textAlign: "right", wordBreak: "break-word" }}>
        {value}
      </Typography>
    </Box>
  );
}

function BuildCheck() {
  const native = Capacitor.isNativePlatform();
  return (
    <Box
      sx={{
        minHeight: "100dvh",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        px: 3,
        // Keep clear of the status bar and the gesture bar.
        pt: "calc(env(safe-area-inset-top) + 24px)",
        pb: "calc(env(safe-area-inset-bottom) + 24px)",
      }}
    >
      <Typography variant="h4" sx={{ fontWeight: 800 }}>
        Finances OS
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 3 }}>
        The phone app builds and opens. The real screens come next.
      </Typography>

      <Box
        sx={{
          bgcolor: "background.paper",
          borderRadius: 2,
          px: 2,
          "& > * + *": { borderTop: "1px solid rgba(148, 163, 184, 0.14)" },
        }}
      >
        <Fact label="Version" value={__APP_VERSION__} />
        <Fact label="Running as" value={native ? `Installed app (${Capacitor.getPlatform()})` : "Browser check"} />
        <Fact label="Page address" value={window.location.origin} />
        <Fact label="Web engine" value={browserEngine()} />
      </Box>
    </Box>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <BuildCheck />
    </ThemeProvider>
  </React.StrictMode>,
);
