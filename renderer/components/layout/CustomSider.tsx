"use client";

/**
 * CustomSider — app-wide left navigation (replaces Refine.dev's default Sider).
 *
 * Hosts the logo, the nav leaves in two blocks, and the expandable Cash
 * section which lists every open Account with its live balance. The first
 * block is the plan and everything it is made of: Plan, Overview, Bills,
 * Personal, Yearly costs, Income. The second is the money itself: Cash with
 * its accounts, Statistics, Bank, Payees. So the pages one goes back and forth
 * between stand next to each other, and the accounts list, which grows and
 * folds, never pushes them around (user report, Jan 2 2027: with Cash and its
 * accounts between the Overview and Bills / Income, the app was "a little
 * harder to navigate"; before the redesign the Overview stood right above
 * them too). Also owns
 * the AddAccount / EditAccount modals so account CRUD flows can be triggered
 * from any page via the sider.
 *
 * Responsive behaviour (Oct 2026):
 *  - At `SIDER_BREAKPOINT` (md, 900px) and wider the sider is a permanent
 *    260px column pinned to the viewport, exactly as before.
 *  - Below that it leaves the flow and becomes a temporary MUI Drawer that
 *    slides in over the page. `MobileTopBar` (the ThemedLayout Header slot)
 *    shows the hamburger that opens it; both talk through Refine's
 *    ThemedLayout context (`mobileSiderOpen`). The drawer closes itself on
 *    any route change so tapping a leaf never leaves it open.
 *  The nav content itself (`SiderContent`) is shared by both modes, so the
 *  two can never drift apart.
 */

import { useState, useMemo, useEffect } from "react";
import {
  Box,
  Typography,
  Button,
  Collapse,
  Drawer,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { useThemedLayoutContext } from "@refinedev/mui";
import SpaceDashboardIcon from "@mui/icons-material/SpaceDashboardOutlined";
import PieChartIcon from "@mui/icons-material/DonutLargeOutlined";
import InsightsIcon from "@mui/icons-material/InsightsOutlined";
import AccountBalanceIcon from "@mui/icons-material/AccountBalanceWalletOutlined";
import StorefrontIcon from "@mui/icons-material/StorefrontOutlined";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLongOutlined";
import PersonIcon from "@mui/icons-material/PersonOutlineOutlined";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonthOutlined";
import SavingsIcon from "@mui/icons-material/PaymentsOutlined";
import AssuredWorkloadIcon from "@mui/icons-material/AccountBalanceOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import AddIcon from "@mui/icons-material/Add";
import SettingsIcon from "@mui/icons-material/TuneOutlined";
import { UI } from "../../lib/ui";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { ConnectionStatus } from "./ConnectionStatus";
import { useSettingsDialog } from "../settings/SettingsDialogContext";
import { SIDER_BREAKPOINT } from "../../lib/constants";
import { useList } from "@refinedev/core";
import { computeAccountBalance } from "../../lib/budget-utils";
import { inboxCounts } from "../../lib/bank-inbox";
import { formatMoney } from "../../lib/cents";
import { SiderAccountRow } from "./SiderAccountRow";
import { AddAccountModal } from "../accounts/AddAccountModal";
import { EditAccountModal } from "../accounts/EditAccountModal";

/** Width of the permanent sider column AND of the narrow-window drawer. */
// 232px: the labelled column of the graphite redesign (it was 260px).
export const SIDER_WIDTH = 232;

/**
 * A nav row of the sidebar: 38px high, an 18px icon and a 14px label. At
 * rest it is grey; under the pointer it lifts a shade; the current page has
 * the lifted ground, bright text and a bright icon.
 */
const navRowSx = (active: boolean) =>
  ({
    display: "flex",
    alignItems: "center",
    gap: 1.5,
    height: 38,
    px: 1.25,
    borderRadius: "8px",
    cursor: "pointer",
    userSelect: "none",
    fontSize: "0.875rem",
    fontWeight: active ? 600 : 500,
    bgcolor: active ? UI.hover : "transparent",
    color: active ? UI.text : UI.textSecondary,
    "&:hover": { bgcolor: UI.hover, color: UI.text },
    "&:focus-visible": { outline: `2px solid ${UI.textMuted}`, outlineOffset: -2 },
    "& > svg": { color: active ? UI.text : UI.textMuted, fontSize: 18, flexShrink: 0 },
  }) as const;

/** MUI breakpoint key below which the sider becomes a drawer. `md` = 900px.
 *  Shared with MobileTopBar so the hamburger appears exactly when the column
 *  disappears — never both, never neither. Defined in lib/constants.ts and
 *  re-exported here for the existing importers. */
export { SIDER_BREAKPOINT };

// ── NavLeaf ──
// Single clickable nav row. Handles the "am I the active route?" highlight and
// keyboard activation (Enter). Kept private to this file — the sider is the
// only place that renders them.
interface NavLeafProps {
  href: string;
  label: string;
  icon: React.ReactNode;
}

const NavLeaf = ({ href, label, icon }: NavLeafProps) => {
  const router = useRouter();
  const pathname = usePathname();
  // Nextron static export produces URLs ending in /index.html — strip that so
  // "/Overview/index.html" matches href="/Overview".
  const normalized = (pathname || "/").replace(/\/index\.html$/, "") || "/";
  // For non-root leaves, treat any path starting with `${href}/` as active so
  // nested routes (e.g. /Cash?id=…) keep the parent leaf highlighted.
  const active =
    href === "/"
      ? normalized === "/"
      : normalized === href || normalized.startsWith(`${href}/`);
  return (
    <Box
      role="button"
      tabIndex={0}
      onClick={() => router.push(href)}
      onKeyDown={(e) => {
        if (e.key === "Enter") router.push(href);
      }}
      aria-current={active ? "page" : undefined}
      sx={navRowSx(active)}
    >
      {icon}
      {label}
    </Box>
  );
};

// ── GroupHeader ──
// Small grey caption above the second block of the nav.
const GroupHeader = ({ label }: { label: string }) => (
  <Typography sx={{ px: 1.25, pt: 1.5, pb: 0.75, fontSize: "0.75rem", color: UI.textMuted }}>{label}</Typography>
);

/** The quiet buttons under the account rows ("Add account", "Closed accounts"). */
const quietSiderButtonSx = {
  alignSelf: "flex-start",
  ml: 3,
  mb: 0.75,
  minHeight: 34,
  px: 1.25,
  color: UI.textSecondary,
  fontWeight: 600,
  fontSize: "0.8125rem",
  borderRadius: "8px",
  "&:hover": { bgcolor: UI.hover, color: UI.text },
} as const;

interface SiderContentProps {
  onAddAccount: () => void;
  onEditAccount: (id: string) => void;
}

const SiderContent = ({ onAddAccount, onEditAccount }: SiderContentProps) => {
  // Cash section defaults to open so the user always sees their live balances
  // without an extra click on app launch.
  const [cashOpen, setCashOpen] = useState(true);

  // ── Data ──
  // Sorted by sortOrder so the user can drag-reorder accounts elsewhere and see
  // the ordering respected in the sider.
  const { query: accountsQuery } = useList({
    resource: "Account",
    pagination: { mode: "off" },
    sorters: [{ field: "sortOrder", order: "asc" }],
    // The sider is mounted on every route, so these queries always share their
    // resource with the page's own queries — silence notifications here to
    // avoid duplicate notification keys (see CLAUDE.md → "Refine
    // notifications"). Page-level queries still surface errors.
    successNotification: false,
    errorNotification: false,
  });
  // Pull ALL transactions once and bucket per-account in memory below. Cheaper
  // than N per-account queries for typical account counts (<20).
  const { query: txnsQuery } = useList({
    resource: "AccountTransaction",
    pagination: { mode: "off" },
    successNotification: false,
    errorNotification: false,
  });

  const accounts = (accountsQuery.data?.data as any[]) || [];
  const allTxns = (txnsQuery.data?.data as any[]) || [];

  // ── Derived: per-account balances ──
  // Closed accounts keep their history but do not clutter the list: they stand
  // under "Closed accounts" below it and are not part of the Cash total.
  const balances = useMemo(() => {
    const map = new Map<string, number>();
    accounts.forEach((a) => {
      const txns = allTxns.filter((t) => t.accountId === a.id);
      map.set(a.id, computeAccountBalance(txns));
    });
    return map;
  }, [accounts, allTxns]);
  const openAccounts = accounts.filter((a) => !a.closed);
  const closedAccounts = accounts.filter((a) => a.closed);
  const [closedShown, setClosedShown] = useState(false);

  // ── Derived: the bank inbox's count per account ──
  // Imported transactions that still wait for a category (plans/bank-import.md
  // → the inbox above an account's ledger). Shown as a small count on the
  // account's row; an account with nothing waiting has no entry and no badge.
  const waitingCounts = useMemo(() => inboxCounts(allTxns), [allTxns]);

  // Sum of all open-account balances shown next to the "Cash" section header.
  const cashTotal = openAccounts.reduce((acc, a) => acc + (balances.get(a.id) || 0), 0);

  const accountRow = (a: any) => (
    <SiderAccountRow
      key={a.id}
      id={a.id}
      name={a.name}
      balanceCents={balances.get(a.id) || 0}
      waitingCount={waitingCounts.get(a.id) || 0}
      onEdit={onEditAccount}
    />
  );

  const pathname = usePathname();
  const onCash = ((pathname || "/").replace(/\/index\.html$/, "") || "/").startsWith("/Cash");

  return (
    <>
      {/* The mark and the name. The mark is drawn here (a shield with a rising
          line, in the accent) so it is sharp at any zoom. */}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, px: 1.25, pt: 0.25, pb: 2, color: UI.text, fontWeight: 700, fontSize: "1rem" }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={UI.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 15l2-3 2 2 3-5" />
        </svg>
        Finances OS
      </Box>

      {/* The Plan first: it is the page the app opens on (app/page.tsx), as on
          the phone's tabs (user request, Dec 29 2026). */}
      <NavLeaf href="/Plan" label="Plan" icon={<PieChartIcon />} />
      <NavLeaf href="/Overview" label="Overview" icon={<SpaceDashboardIcon />} />
      <NavLeaf href="/Bill" label="Bills" icon={<ReceiptLongIcon />} />
      <NavLeaf href="/Personal" label="Personal" icon={<PersonIcon />} />
      <NavLeaf href="/YearlyCosts" label="Yearly costs" icon={<CalendarMonthIcon />} />
      <NavLeaf href="/Income" label="Income" icon={<SavingsIcon />} />

      <GroupHeader label="Accounts and spending" />
      {/* Cash: the total of every open account, then each account with its
          balance (user request on the design, Dec 23 2026: "I like to see the
          amount in the Cash in the sidebar like it is now"). The row itself
          only opens and closes the list; an account's row opens its ledger. */}
      <Box
        role="button"
        tabIndex={0}
        aria-expanded={cashOpen}
        onClick={() => setCashOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Enter") setCashOpen((v) => !v);
        }}
        sx={navRowSx(false)}
        style={onCash ? { color: UI.text, fontWeight: 600 } : undefined}
      >
        <AccountBalanceIcon style={onCash ? { color: UI.text } : undefined} />
        Cash
        {cashOpen ? (
          <ExpandLessIcon sx={{ color: UI.textMuted, fontSize: 16, ml: -1 }} />
        ) : (
          <ExpandMoreIcon sx={{ color: UI.textMuted, fontSize: 16, ml: -1 }} />
        )}
        <Box component="span" sx={{ ml: "auto", color: UI.text, fontWeight: 600 }}>
          {formatMoney(cashTotal)}
        </Box>
      </Box>

      {/* flexShrink: 0 — MUI Collapse sets `min-height: 0` on its root, so as a
          flex child of the sider column it was the ONLY item allowed to shrink
          when the window got short. Its rows then overflowed visibly on top of
          the rows below instead of pushing them down (the sider scrolls;
          nothing should ever shrink). */}
      <Collapse in={cashOpen} timeout="auto" sx={{ flexShrink: 0 }}>
        <Box sx={{ display: "flex", flexDirection: "column", gap: "2px" }}>
          {openAccounts.map(accountRow)}
          <Button
            size="small"
            startIcon={<AddIcon sx={{ fontSize: 14 }} />}
            onClick={onAddAccount}
            sx={quietSiderButtonSx}
          >
            Add account
          </Button>
          {/* Only while there is one: a quiet line that shows the closed
              accounts. A row opens the ledger as ever; its pencil opens the
              dialog that can reopen it. */}
          {closedAccounts.length > 0 && (
            <>
              <Button
                size="small"
                onClick={() => setClosedShown((v) => !v)}
                aria-expanded={closedShown}
                endIcon={closedShown ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                sx={{ ...quietSiderButtonSx, color: UI.textMuted, "& .MuiButton-endIcon": { ml: 0.5 }, "& .MuiButton-endIcon > *": { fontSize: 14 } }}
              >
                Closed accounts ({closedAccounts.length})
              </Button>
              {closedShown && closedAccounts.map(accountRow)}
            </>
          )}
        </Box>
      </Collapse>

      <NavLeaf href="/Statistics" label="Statistics" icon={<InsightsIcon />} />
      {/* The bank connections and the rules the import learned (Dec 2026;
          its own page by user decision, plans/bank-import.md). */}
      <NavLeaf href="/Bank" label="Bank" icon={<AssuredWorkloadIcon />} />
      <NavLeaf href="/Payees" label="Payees" icon={<StorefrontIcon />} />

      {/* The bottom of the column: a hairline, the sync status (nothing while
          the device is local only) and Settings. Settings was a gear beside
          the logo from Oct 29 2026 until the graphite redesign, which gives it
          a labelled row like every other destination. */}
      <Box sx={{ flex: 1, minHeight: 16 }} />
      <Box sx={{ height: "1px", bgcolor: UI.hairline, mx: 0, mb: 1 }} />
      <ConnectionStatus />
      <SettingsRow />
    </>
  );
};

const SettingsRow = () => {
  const { asPage, openSettings } = useSettingsDialog();
  const pathname = usePathname();
  const active = asPage && ((pathname || "/").replace(/\/index\.html$/, "") || "/").startsWith("/Settings");
  return (
    <Box
      role="button"
      tabIndex={0}
      aria-label="Settings"
      aria-haspopup="dialog"
      onClick={() => openSettings()}
      onKeyDown={(e) => {
        if (e.key === "Enter") openSettings();
      }}
      sx={navRowSx(!!active)}
    >
      <SettingsIcon />
      Settings
    </Box>
  );
};

const siderSurfaceSx = {
  width: SIDER_WIDTH,
  boxSizing: "border-box",
  px: 1.5,
  py: 2.5,
  gap: "2px",
  // The desk itself: the page's panel stands out from it, so there is no line
  // between the sidebar and the main area.
  bgcolor: UI.desk,
  backgroundImage: "none",
  display: "flex",
  flexDirection: "column",
  overflowY: "auto",
  overflowX: "hidden",
  fontVariantNumeric: "tabular-nums",
  "& > *": { flexShrink: 0 },
} as const;

export const CustomSider = () => {
  const theme = useTheme();
  // No `noSsr`: the first client render must match the pre-rendered HTML
  // (Next's static export is built at desktop width), so a narrow window
  // shows the column for one frame after load and then switches to the
  // drawer. Reading the query synchronously instead caused a React hydration
  // mismatch. In jsdom (tests) `matchMedia` is absent and this is `false`,
  // i.e. the permanent column — the layout every existing test was written
  // for.
  const isNarrow = useMediaQuery(theme.breakpoints.down(SIDER_BREAKPOINT));
  const { mobileSiderOpen, setMobileSiderOpen } = useThemedLayoutContext();

  // Account CRUD modals live at the sider so they can be opened from any page
  // (add via the Cash section button, edit via SiderAccountRow's pencil icon).
  // They sit OUTSIDE the drawer so closing the drawer never unmounts a form
  // mid-edit.
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [editAccountId, setEditAccountId] = useState<string | null>(null);

  // Close the drawer whenever the route changes. Cheaper and more robust than
  // threading an onNavigate callback through NavLeaf + SiderAccountRow: any
  // navigation (leaf, account row, KBar) collapses it.
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams?.toString() ?? ""}`;
  useEffect(() => {
    setMobileSiderOpen(false);
    // setMobileSiderOpen is a stable context setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeKey]);

  const content = (
    <SiderContent
      onAddAccount={() => setAddAccountOpen(true)}
      onEditAccount={(id) => setEditAccountId(id)}
    />
  );

  return (
    <>
      {isNarrow ? (
        <Drawer
          variant="temporary"
          open={mobileSiderOpen}
          onClose={() => setMobileSiderOpen(false)}
          // keepMounted keeps the account queries warm so re-opening the
          // drawer shows balances instantly instead of a blank Cash list.
          ModalProps={{ keepMounted: true }}
          slotProps={{ paper: { sx: siderSurfaceSx } }}
        >
          {content}
        </Drawer>
      ) : (
        <Box
          sx={{
            ...siderSurfaceSx,
            flexShrink: 0,
            height: "100vh",
            // Dynamic viewport height ignores a mobile browser's collapsing
            // address bar; plain 100vh stays as the fallback for anything
            // that doesn't know dvh.
            "@supports (height: 100dvh)": { height: "100dvh" },
          }}
        >
          {content}
        </Box>
      )}

      <AddAccountModal
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
      />
      <EditAccountModal
        open={!!editAccountId}
        accountId={editAccountId}
        onClose={() => setEditAccountId(null)}
      />
    </>
  );
};
