/**
 * main.tsx — the phone app's entry point: the providers, then App.tsx.
 *
 *   ThemeProvider        the desktop's theme (renderer/app/theme.ts: one
 *                        palette for both apps) with the phone's few own
 *                        sizes laid over it (theme.ts)
 *   QueryClientProvider  TanStack Query: caching and refetching of what the
 *                        screens read
 *   ConnectionProvider   the one connection to the cloud database + its status
 *   ToastProvider        the one line that says what just happened, over any screen
 *   HashRouter           the routes (`#/plan`), see App.tsx
 */
// The app's font, bundled (no network): Inter, every weight in one file.
import "@fontsource-variable/inter/wght.css";
import React from "react";
import { createRoot } from "react-dom/client";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter } from "react-router";
import { App } from "./App";
import { ToastProvider } from "./components/Toast";
import { ConnectionProvider } from "./data/ConnectionProvider";
import { theme } from "./theme";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // What a screen read stays fresh for 30 seconds: switching tabs back and
      // forth does not ask the cloud again each time, coming back later does.
      staleTime: 30_000,
      // One retry is enough: the status line already says when the database
      // cannot be reached, and it retries on its own every 30 seconds.
      retry: 1,
      // The phone has no window to focus; the app coming back to the
      // foreground is handled by ConnectionProvider's status check.
      refetchOnWindowFocus: false,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <QueryClientProvider client={queryClient}>
        <ConnectionProvider>
          <HashRouter>
            <ToastProvider>
              <App />
            </ToastProvider>
          </HashRouter>
        </ConnectionProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
