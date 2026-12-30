"use client";

/**
 * Page — the frame every full page of the desktop app is drawn in (graphite
 * redesign, Dec 23 2026): the panel it lies on, its title row and the gap
 * between its blocks. One component so the pages cannot drift apart again:
 * the title is the same size in the same place on every page, and what a page
 * can do (Add bill, Optimize, the month) is always at the right end of that row.
 *
 * The PANEL (pagePanelSx, user request of Dec 29 2026) is one large ground
 * behind the title and everything under it. From the sidebar's breakpoint up
 * it is a fixed frame, as large as the main area on every page: going from
 * page to page only changes what is on it, and a page that is longer than the
 * window scrolls INSIDE it, so its round corners are always in sight. A page
 * that is still loading draws its spinner in here too, or the panel would
 * blink.
 *
 *   <Page title="Bills" note="8 · $2,104.00 a month" actions={<Button …/>}>
 *     …cards…
 *   </Page>
 *
 * `fill` makes the content exactly as tall as the panel, for a page whose own
 * card scrolls (a list, the Overview's week lists) so the page itself stays
 * put. Without it the content is as tall as it needs to be and the panel
 * scrolls. Below the sidebar's breakpoint nothing is fixed and a page never
 * fills: on a phone-sized window the panel grows with its content and
 * everything scrolls as one column.
 */
import type { ReactNode } from "react";
import { Box } from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { pagePanelSx, pageSx, pageTitleNoteSx, pageTitleTextSx } from "../../lib/ui";

export interface PageProps {
  /** The page's name, as the sidebar says it. */
  title: ReactNode;
  /** Grey words beside the title: a count, a total ("8 · $2,104.00 a month"). */
  note?: ReactNode;
  /** Buttons at the right end of the title row. */
  actions?: ReactNode;
  /**
   * As tall as the panel, so a card inside can scroll instead of the page.
   * `true` = from the sidebar's breakpoint up (900px). A media query string
   * ("@media (min-width: 1200px) and (min-height: 760px)") = only then, for a
   * page whose layout needs more room before it can stand still.
   */
  fill?: boolean | string;
  /** Extra styles for the column on the panel that holds the title row and the children. */
  sx?: SxProps<Theme>;
  children?: ReactNode;
}

/**
 * The widest a page's content gets; it stands in the middle of a wider panel.
 * One width for all pages, so the title stays where it is from page to page.
 * 1600 is what a full-HD window has room for: up to there the space around the
 * content is the same on all four sides.
 */
const CONTENT_MAX_WIDTH = 1600;

/** From here up the sidebar is a column of its own (SIDER_BREAKPOINT) and the panel is a fixed frame. */
const WIDE = "@media (min-width: 900px)";

export const Page = ({ title, note, actions, fill = false, sx, children }: PageProps) => (
  <Box
    sx={{
      ...pageSx,
      boxSizing: "border-box",
      // The layout's main area is a column (app/providers.tsx): the sandbox
      // strip, when there is one, and this, which takes the rest of it.
      flex: "1 0 auto",
      [WIDE]: { flex: "1 1 0", minHeight: 0 },
    }}
  >
    <Box data-testid="page-panel" sx={{ ...pagePanelSx, flex: "1 0 auto", [WIDE]: { flex: "1 1 0", minHeight: 0, overflowY: "auto" } }}>
      <Box
        sx={[
          {
            width: "100%",
            maxWidth: CONTENT_MAX_WIDTH,
            mx: "auto",
            // At least down to the panel's foot; with `fill` exactly that.
            flex: "1 0 auto",
            ...(fill ? { [typeof fill === "string" ? fill : WIDE]: { flex: "1 1 0", minHeight: 0 } } : {}),
            display: "flex",
            flexDirection: "column",
            gap: 2.5,
            // The space under the last block: the gap (20px) and these 8px,
            // together the panel's 28px. An item of the column and not the
            // panel's padding, so it is also there at the end of a `fill`
            // page whose blocks need more height than a short window has.
            "&::after": { content: '""', flexShrink: 0, height: { xs: 0, md: 8 } },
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
  </Box>
);
