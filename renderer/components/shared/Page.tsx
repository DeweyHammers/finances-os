"use client";

/**
 * Page — the frame every full page of the desktop app is drawn in (graphite
 * redesign, Dec 23 2026): the padding around it, its title row and the gap
 * between its blocks. One component so the pages cannot drift apart again:
 * the title is the same size in the same place on every page, and what a page
 * can do (Add bill, Optimize, the month) is always at the right end of that row.
 *
 *   <Page title="Bills" note="8 · $2,104.00 a month" actions={<Button …/>}>
 *     …cards…
 *   </Page>
 *
 * `fill` makes the page exactly as tall as the window, for a page whose own
 * card scrolls (a list, the Overview's week lists) so the page itself stays
 * put. Without it the page grows with its content and the window scrolls.
 * Below the sidebar's breakpoint a page never fills: on a phone-sized window
 * everything scrolls as one column.
 */
import type { ReactNode } from "react";
import { Box } from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { pageSx, pageTitleNoteSx, pageTitleTextSx } from "../../lib/ui";

export interface PageProps {
  /** The page's name, as the sidebar says it. */
  title: ReactNode;
  /** Grey words beside the title: a count, a total ("8 · $2,104.00 a month"). */
  note?: ReactNode;
  /** Buttons at the right end of the title row. */
  actions?: ReactNode;
  /** The widest the page's content gets. 1280 by default; `false` = no limit. */
  maxWidth?: number | false;
  /**
   * As tall as the window, so a card inside can scroll instead of the page.
   * `true` = from the sidebar's breakpoint up (900px). A media query string
   * ("@media (min-width: 1200px) and (min-height: 760px)") = only then, for a
   * page whose layout needs more room before it can stand still.
   */
  fill?: boolean | string;
  /** Extra styles for the column that holds the title row and the children. */
  sx?: SxProps<Theme>;
  children?: ReactNode;
}

export const Page = ({ title, note, actions, maxWidth = 1280, fill = false, sx, children }: PageProps) => (
  <Box
    sx={{
      ...pageSx,
      boxSizing: "border-box",
      minHeight: "100%",
      ...(fill ? { [typeof fill === "string" ? fill : "@media (min-width: 900px)"]: { height: "100%" } } : {}),
    }}
  >
    <Box
      sx={[
        {
          width: "100%",
          maxWidth: maxWidth === false ? "none" : maxWidth,
          mx: "auto",
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          gap: 2.5,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box
        component="header"
        sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1.5, flexShrink: 0 }}
      >
        <Box component="h1" sx={pageTitleTextSx}>
          {title}
          {note != null && note !== "" && (
            <Box component="span" sx={{ ...pageTitleNoteSx, ml: 1.25 }}>
              {note}
            </Box>
          )}
        </Box>
        {actions && <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1.25 }}>{actions}</Box>}
      </Box>
      {children}
    </Box>
  </Box>
);
