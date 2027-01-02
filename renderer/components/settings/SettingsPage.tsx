"use client";

/**
 * SettingsPage — the Settings content, laid out like Obsidian's and Discord's
 * settings: a narrow nav of tabs on the left, ONE section at a time on the
 * right as groups of rows (label + explanation left, control right). On a
 * desktop-width window it is shown inside SettingsDialog (a popup, with the
 * close button); below the sider breakpoint it is the /Settings page (see
 * SettingsDialogContext for the rule).
 *
 * The look (graphite redesign, Dec 23 2026): the tab column lies on the
 * darker inset ground with the open tab lifted and bright, the others grey;
 * the open section stands beside it on the card's ground, its rows gathered
 * into cards (SettingsRows.tsx → RowGroup). The popup and the page are the
 * same two columns: the popup IS the card, the page draws the card in the
 * shared <Page> frame under the title.
 *
 *  general  — version (with an "Alpha" label while below 1.0), help, issues
 *  budget   — surplus target (the ONLY place it is edited; the Overview pill
 *             is read-only and opens this tab), link to the Income page
 *  data     — where the database is, backups ("Back up now" → .bak beside it
 *             via /api/backups), the "Try a sandbox" entry point
 *  sync     — run mode, then SyncSection.tsx: Local only / Synced, the
 *             cloud URL + token and Connect, Sync now, Forget this device,
 *             Export / Import (plans/phone-app-and-sync.md Phase B)
 *  bank     — BankSection.tsx: the keys of the bank import, typed once (the
 *             cloud job's address and key, the bank connector's keys). The
 *             banks themselves are on the Bank page, which opens this tab
 *             (plans/bank-import.md → "The Bank page")
 *
 * The open tab is a prop: dialog state in the popup, the `?tab=` query on
 * the page (read by app/Settings/page.tsx). Below the `md` breakpoint the
 * nav becomes a horizontal strip above the rows.
 *
 * Non-resource calls go through lib/meta-api.ts; the surplus target goes
 * through Refine like everywhere else.
 */

import { useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  Fade,
  IconButton,
  InputAdornment,
  Snackbar,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNewOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopyOutlined";
import CloseIcon from "@mui/icons-material/CloseOutlined";
import { useOne, useUpdate } from "@refinedev/core";
import { useRouter } from "next/navigation";
import { fromCents, toCents } from "../../lib/cents";
import { HAIRLINE_BORDER, UI, cardSx, pillSx, thinScrollSx } from "../../lib/ui";
import { Page } from "../shared/Page";
import {
  apiOrigin,
  cachedBackups,
  cachedMeta,
  createBackup,
  loadBackups,
  loadMeta,
  MODE_LABELS,
  type AppMeta,
  type BackupInfo,
} from "../../lib/meta-api";
import { useSandbox } from "../sandbox/SandboxContext";
import { SandboxButton } from "../sandbox/SandboxButton";
import { takeSettingsToast, type SettingsTab } from "./SettingsDialogContext";
import { Row, RowGroup, Section, rowButtonSx, rowCodeStyle } from "./SettingsRows";
import { SyncSection } from "./SyncSection";
import { BankSection } from "./BankSection";

// ── Tabs ────────────────────────────────────────────────────────────────────

// Words only: the design's tab column has no icons (they went with the redesign).
const TABS: { id: SettingsTab; label: string; blurb: string }[] = [
  { id: "general", label: "General", blurb: "Version and help." },
  { id: "budget", label: "Budget", blurb: "The numbers the plan is built around." },
  { id: "data", label: "Data", blurb: "Where your data lives, backups and the sandbox." },
  { id: "sync", label: "Phone & sync", blurb: "Keep this PC and your other devices in step through a cloud database you own." },
  { id: "bank", label: "Bank", blurb: "The keys of the bank import: your cloud job, your bank connector and, for phone notifications, your push project. Entered once." },
];

/** The width of the tab column where it is a column (the popup, and the page from `md` up). */
const TAB_COLUMN_WIDTH = 220;

// ── Layout helpers ──────────────────────────────────────────────────────────
// Section / RowGroup / Row live in SettingsRows.tsx (shared with SyncSection.tsx and BankSection.tsx).

/** The left-hand tab list (a horizontal strip below `md`). */
const TabNav = ({ active, onSelect }: { active: SettingsTab; onSelect: (tab: SettingsTab) => void }) => {
  // On the phone strip the open tab can start off-screen (a link straight
  // to ?tab=sync); bring it into view without jumping the page.
  const activeRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
  <Box
    role="tablist"
    aria-label="Settings sections"
    sx={{
      display: "flex",
      flexDirection: { xs: "row", md: "column" },
      gap: "2px",
      overflowX: { xs: "auto", md: "visible" },
      flexShrink: 0,
    }}
  >
    {TABS.map((tab) => {
      const selected = tab.id === active;
      return (
        <Box
          key={tab.id}
          ref={selected ? activeRef : undefined}
          role="tab"
          aria-selected={selected}
          tabIndex={0}
          onClick={() => onSelect(tab.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onSelect(tab.id);
            }
          }}
          sx={{
            display: "flex",
            alignItems: "center",
            flexShrink: 0,
            height: 40,
            px: 1.5,
            borderRadius: UI.radius.chip,
            cursor: "pointer",
            whiteSpace: "nowrap",
            userSelect: "none",
            // The open tab: the lifted ground and bright words. The others: grey.
            color: selected ? UI.text : UI.textSecondary,
            bgcolor: selected ? UI.neutral : "transparent",
            fontWeight: selected ? 600 : 500,
            fontSize: "0.875rem",
            transition: "background-color 120ms, color 120ms",
            "&:hover": { bgcolor: selected ? UI.neutral : UI.hover, color: UI.text },
            "&:focus-visible": { outline: `2px solid ${UI.hairlineStrong}`, outlineOffset: -2 },
          }}
        >
          {tab.label}
        </Box>
      );
    })}
  </Box>
  );
};

/**
 * Below 1.0 the app is an alpha (Oct 30 2026): no installers, GitHub Releases
 * or in-app updates — the author ships straight to this PC with
 * `npm run deploy:prod`. The label disappears by itself at 1.0.0.
 */
const isAlpha = (version: string) => /^0\./.test(version);

const linkButton = {
  variant: "outlined" as const,
  endIcon: <OpenInNewIcon sx={{ fontSize: "16px !important", color: UI.textMuted }} />,
  sx: rowButtonSx,
  target: "_blank",
  rel: "noreferrer",
};

// ── Page ────────────────────────────────────────────────────────────────────

interface SettingsPageProps {
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  /** Present inside the popup: renders the close button. Absent on the page form. */
  onClose?: () => void;
}

export const SettingsPage = ({ tab: active, onTabChange: selectTab, onClose }: SettingsPageProps) => {
  const router = useRouter();
  const activeTab = TABS.find((t) => t.id === active) ?? TABS[0];

  // App facts — usually already cached (prefetched at app start), so the
  // popup's first render has them and the link buttons never blink disabled.
  // The PAGE form is server-rendered by the static export and hydrated later
  // than the layout, by which time the cache may already be warm: starting
  // from the cache there would mismatch the "…" the server rendered (React
  // hydration error on /Settings, seen by the tour). So the page form starts
  // from null and fills in from the effect, like the other rows.
  const [meta, setMeta] = useState<AppMeta | null>(() => (onClose ? cachedMeta() : null));
  const [metaError, setMetaError] = useState<string | null>(null);
  useEffect(() => {
    loadMeta().then(setMeta).catch((e) => setMetaError(e.message));
  }, []);

  // Surplus target — the one editor; the Overview pill only displays it.
  const { query: settingsQuery } = useOne({
    resource: "AppSettings",
    id: "global",
    successNotification: false,
    errorNotification: false,
  });
  const { mutate: updateSettings } = useUpdate();
  const remoteCents = Number((settingsQuery.data?.data as any)?.wifeWeeklyTargetCents ?? 30000);
  const [surplusDraft, setSurplusDraft] = useState<string | null>(null);
  // Cents sent by the last Save, until the server reports them back. The
  // draft stays on screen meanwhile: clearing it on Save showed the OLD
  // stored amount for the length of the round trip.
  const [surplusPending, setSurplusPending] = useState<number | null>(null);
  const surplusValue = surplusDraft ?? String(fromCents(remoteCents));
  const surplusDirty = surplusDraft !== null && toCents(surplusDraft) !== remoteCents;
  const saveSurplus = () => {
    if (!surplusDirty) return;
    const cents = toCents(surplusValue);
    setSurplusPending(cents);
    updateSettings({
      resource: "AppSettings",
      id: "global",
      values: { wifeWeeklyTargetCents: cents },
      successNotification: false,
    });
  };
  useEffect(() => {
    if (surplusPending !== null && remoteCents === surplusPending) {
      setSurplusPending(null);
      setSurplusDraft(null);
    }
  }, [remoteCents, surplusPending]);

  // Backups
  const [backups, setBackups] = useState<BackupInfo | null>(() => (onClose ? cachedBackups() : null)); // same hydration rule as meta
  const [backingUp, setBackingUp] = useState(false);
  useEffect(() => {
    loadBackups().then(setBackups).catch(() => {});
  }, []);
  // Toast (CLAUDE.md → "Toast pattern"): message kept until the exit animation ends.
  const [toastOpen, setToastOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const toast = (msg: string) => {
    setToastMsg(msg);
    setToastOpen(true);
  };
  // A sync action that reloaded the window (Import, Connect taking the
  // cloud's data) left its result message for us to show now.
  useEffect(() => {
    const pending = takeSettingsToast();
    if (pending) toast(pending);
  }, []);
  const backUpNow = async () => {
    setBackingUp(true);
    try {
      const r = await createBackup();
      setBackups(r);
      toast(`Backup saved: ${r.file.split(/[\\/]/).pop()}`);
    } catch (e: any) {
      toast(`Backup failed: ${e.message}`);
    } finally {
      setBackingUp(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied");
    } catch {
      toast("Could not copy");
    }
  };

  const sandbox = useSandbox();

  const modeLabel = meta ? MODE_LABELS[meta.mode] : "…";
  const onThisPc = meta?.mode !== "hosted";

  // ── Sections ──

  // The popup's close button stands at the right end of the open section's
  // heading (so the rows below it reach the full width); the page has none.
  const closeButton = onClose ? (
    <Tooltip title="Close (Esc)">
      <IconButton onClick={onClose} aria-label="Close settings" sx={{ mt: -0.5, mr: -1 }}>
        <CloseIcon sx={{ fontSize: 20 }} />
      </IconButton>
    </Tooltip>
  ) : undefined;

  const general = (
    <Section key="general" title="General" blurb={activeTab.blurb} aside={closeButton}>
      <RowGroup>
      <Row
        label={meta ? `Version ${meta.version}` : "Version"}
        description={
          metaError
            ? `Could not read app info: ${metaError}`
            : meta
              ? `${isAlpha(meta.version) ? "Alpha · " : ""}${modeLabel} · ${meta.platform === "win32" ? "Windows" : meta.platform}`
              : "Loading…"
        }
      />
      <Row label="Help" description="The picture tour walks through every page and feature.">
        <Button {...linkButton} href={meta?.docsUrl ?? "#"} component="a" disabled={!meta}>
          Open guide
        </Button>
      </Row>
      <Row label="Report a problem" description="Found a bug or have an idea? Open an issue on GitHub.">
        <Button {...linkButton} href={meta?.issuesUrl ?? "#"} component="a" disabled={!meta}>
          GitHub issues
        </Button>
      </Row>
      </RowGroup>
    </Section>
  );

  const budget = (
    <Section key="budget" title="Budget" blurb={activeTab.blurb} aside={closeButton}>
      <RowGroup>
      <Row
        label="Surplus target"
        description="The minimum each pay week must clear after bills and personal spending. Optimize plans bill splits around it. The Overview shows it next to the pay weeks; this is the only place to change it."
      >
        <TextField
          size="small"
          type="number"
          value={surplusValue}
          onChange={(e) => setSurplusDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") saveSurplus();
          }}
          slotProps={{
            input: {
              startAdornment: <InputAdornment position="start">$</InputAdornment>,
              endAdornment: <InputAdornment position="end">/wk</InputAdornment>,
            },
            htmlInput: { min: 0, step: 10, inputMode: "decimal" },
          }}
          sx={{ width: 170 }}
        />
        {/* Beside a field, so as tall as the field (40px), not a row button's 36. */}
        <Button variant="contained" onClick={saveSurplus} disabled={!surplusDirty}>
          Save
        </Button>
      </Row>
      <Row
        label="Pay schedule"
        description="Paydays and the weekly / bi-weekly cycle come from your Primary income."
      >
        <Button
          variant="outlined"
          onClick={() => {
            // Leaving for another page: the popup closes behind the navigation.
            onClose?.();
            router.push("/Income");
          }}
          sx={rowButtonSx}
        >
          Open Income
        </Button>
      </Row>
      </RowGroup>
    </Section>
  );

  const data = (
    <Section key="data" title="Data" blurb={activeTab.blurb} aside={closeButton}>
      <RowGroup>
      <Row
        label="Database"
        description={
          meta ? (
            <>
              {onThisPc ? "Your data lives in this file on this PC. " : "Your data lives on the server. "}
              <code style={rowCodeStyle}>{meta.databasePath}</code>
            </>
          ) : (
            "Loading…"
          )
        }
      >
        <Tooltip title="Copy path">
          <span>
            <IconButton onClick={() => meta && copy(meta.databasePath)} disabled={!meta} aria-label="Copy path">
              <ContentCopyIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </span>
        </Tooltip>
      </Row>
      <Row
        label="Backups"
        description={
          backups
            ? backups.count === 0
              ? `No backups yet. Backups are saved beside the database in ${backups.directory}.`
              : `${backups.count} backup${backups.count === 1 ? "" : "s"} · last one ${new Date(
                  backups.lastBackupAt!,
                ).toLocaleString()}. Saved beside the database as .bak files; the sandbox's Keep makes one too.`
            : "Loading…"
        }
      >
        <Button variant="outlined" onClick={backUpNow} disabled={backingUp || !!sandbox.status?.active} sx={rowButtonSx}>
          {backingUp ? "Backing up…" : "Back up now"}
        </Button>
      </Row>
      <Row
        label="Sandbox"
        description={
          sandbox.status?.active
            ? `Active since ${new Date(sandbox.status.enteredAt!).toLocaleString()} — you are working on a copy. Keep or Discard it from the banner at the top.`
            : "Try changes on a copy of your data, then keep them or throw them away from the banner that appears at the top of every page. Your real data is untouched until you choose Keep."
        }
      >
        {sandbox.status?.active ? (
          <Box component="span" sx={pillSx("warning")}>
            Active
          </Box>
        ) : (
          <SandboxButton />
        )}
      </Row>
      </RowGroup>
    </Section>
  );

  const sync = (
    <Section key="sync" title="Phone & sync" blurb={activeTab.blurb} aside={closeButton}>
      {/* The first row is this file's (it needs the app's facts); SyncSection
          draws it at the top of its first group, so the tab is two cards of
          rows and not a lone row in a card of its own. */}
      <SyncSection
        docsUrl={meta?.docsUrl}
        toast={toast}
        firstRow={
          <Row
            label="Where this app runs"
            description={
              meta?.mode === "hosted"
                ? `Hosted server at ${apiOrigin()} — every device that opens this address shares the same data.`
                : "On this PC, with a local database file."
            }
          >
            <Box component="span" sx={pillSx("neutral")}>
              {modeLabel}
            </Box>
          </Row>
        }
      />
    </Section>
  );

  // Each section carries its tab as `key`: without it React reuses the row
  // elements across tabs (same component types at the same positions), and
  // a button that changes variant - "Back up now" (contained) becoming "Open
  // Income" (outlined) - animates between the two for a moment.
  // The keys of the bank import (BankSection.tsx). The banks themselves are
  // on the Bank page, which sends the user here the one time it is needed.
  const bank = (
    <Section key="bank" title="Bank" blurb={activeTab.blurb} aside={closeButton}>
      <BankSection
        docsUrl={meta?.docsUrl}
        toast={toast}
        onOpenBankPage={() => {
          // Leaving for another page: the popup closes behind the navigation.
          onClose?.();
          router.push("/Bank");
        }}
      />
    </Section>
  );

  const sections: Record<SettingsTab, React.ReactNode> = { general, budget, data, sync, bank };

  const toastEl = (
    <Snackbar
      open={toastOpen}
      autoHideDuration={4000}
      onClose={() => setToastOpen(false)}
      message={toastMsg}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      slots={{ transition: Fade }}
      slotProps={{ transition: { onExited: () => setToastMsg("") } as any }}
    />
  );

  // The tab column, the same in both forms: the tabs, and at its foot (where
  // it is a column) which version this is.
  const versionLine = meta ? `${isAlpha(meta.version) ? "Alpha · version" : "Version"} ${meta.version}` : "";
  const tabColumnFoot = (
    <>
      <Box sx={{ flex: 1, display: { xs: "none", md: "block" } }} />
      <Typography data-testid="settings-version" sx={{ display: { xs: "none", md: "block" }, px: 1.5, py: 1.25, fontSize: "0.8125rem", color: UI.textSecondary }}>
        {versionLine}
      </Typography>
    </>
  );

  // ── Popup form (desktop) ──
  // Discord's layout: the tab column flush against the left edge, the open
  // section filling the rest, the close button at the right end of the
  // section's heading. No page title and no outer margins: the popup's own
  // edge is the frame, and the popup IS the design's card.
  if (onClose) {
    return (
      <>
        <Box
          sx={{
            width: TAB_COLUMN_WIDTH,
            flexShrink: 0,
            display: "flex",
            flexDirection: "column",
            // The tab names on the darker inset ground, the open section on
            // the dialog's lighter one (user request, Nov 25 2026; the pair of
            // grounds is the card / inset pair of the graphite look now).
            bgcolor: UI.raised,
            borderRight: HAIRLINE_BORDER,
            px: 1.25,
            py: 2,
            ...thinScrollSx,
          }}
        >
          <Typography id="settings-dialog-title" component="h1" sx={{ m: 0, px: 1.5, pt: 0.5, pb: 1.5, fontSize: "1rem", fontWeight: 600, color: UI.text }}>
            Settings
          </Typography>
          <TabNav active={active} onSelect={selectTab} />
          {tabColumnFoot}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, px: 4, py: 3.5, ...thinScrollSx }}>{sections[active]}</Box>
        {toastEl}
      </>
    );
  }

  // ── Page form (the /Settings address; in-app below the sider breakpoint) ──
  // The shared page frame with ONE card in it: the tab column (a strip of
  // tabs above the section on a phone) and the open section.
  return (
    <Page title="Settings">
      <Box
        sx={{
          ...cardSx,
          // At least as tall as the page, so the tab column reaches down and
          // the version stands at its foot; taller when the section is.
          flex: "1 0 auto",
          display: "grid",
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: `${TAB_COLUMN_WIDTH}px minmax(0, 1fr)` },
          // On a phone the strip keeps its own height and the section takes the rest.
          gridTemplateRows: { xs: "auto minmax(0, 1fr)", md: "minmax(0, 1fr)" },
          alignItems: "stretch",
          overflow: "hidden",
        }}
      >
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            px: 1.25,
            py: { xs: 1.25, md: 2 },
            bgcolor: UI.raised,
            borderRight: { md: HAIRLINE_BORDER },
            borderBottom: { xs: HAIRLINE_BORDER, md: "none" },
          }}
        >
          <TabNav active={active} onSelect={selectTab} />
          {tabColumnFoot}
        </Box>
        <Box sx={{ px: { xs: 2, md: 4 }, py: { xs: 2.5, md: 3.5 }, minWidth: 0 }}>{sections[active]}</Box>
      </Box>

      {toastEl}
    </Page>
  );
};
