"use client";

/**
 * SiderAccountRow — one account entry in the sider's Cash section.
 *
 * Renders the account name + formatted balance and routes to /Cash?id=<id> on
 * click. Highlights when active. Exposes an on-hover pencil icon that fires
 * `onEdit(id)` (bubbling is stopped so the parent row's navigation doesn't
 * also trigger). Rendered by CustomSider inside the Cash <Collapse>.
 *
 * While imported bank transactions of this account wait for a category (the
 * inbox above its ledger, Dec 2026) a small amber count sits between the name
 * and the balance. It is gone when nothing waits.
 */

import { Box, IconButton, Tooltip } from "@mui/material";
import { UI } from "../../lib/ui";
import EditIcon from "@mui/icons-material/Edit";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { formatMoney } from "../../lib/cents";
import { waitingCountLabel } from "../../lib/bank-inbox";
import { tooltipStyleProps, TooltipBody, TOOLTIP_AMBER } from "../../lib/tooltip-styles";

interface SiderAccountRowProps {
  id: string;
  name: string;
  balanceCents: number;
  onEdit: (id: string) => void;
  /** How many imported transactions of this account wait for a category (0 or left out = no badge). */
  waitingCount?: number;
}

export const SiderAccountRow = ({
  id,
  name,
  balanceCents,
  onEdit,
  waitingCount = 0,
}: SiderAccountRowProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // "Active" = we're on the /Cash page AND this row's account id matches the
  // ?id= query. Two-part check so the highlight moves as the user clicks
  // between accounts (path doesn't change, only the query does).
  const onCashPath = pathname === "/Cash" || pathname?.startsWith("/Cash/");
  const active = !!onCashPath && searchParams?.get("id") === id;
  const target = `/Cash?id=${id}`;

  return (
    <Box
      role="button"
      tabIndex={0}
      onClick={() => router.push(target)}
      onKeyDown={(e) => {
        if (e.key === "Enter") router.push(target);
      }}
      aria-current={active ? "page" : undefined}
      sx={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        // Tight on purpose: name, waiting count and balance share 212px, and
        // "Checking" must not be cut to "Checki…" when a count is shown.
        gap: 0.75,
        height: 34,
        pl: "30px",
        pr: 1,
        borderRadius: "8px",
        cursor: "pointer",
        fontSize: "0.8125rem",
        fontWeight: active ? 600 : 500,
        bgcolor: active ? UI.hover : "transparent",
        color: active ? UI.text : UI.textSecondary,
        "&:hover": {
          bgcolor: UI.hover,
          color: UI.text,
          "& .sider-account-pencil": { opacity: 1 },
        },
        "&:focus-visible": {
          outline: `2px solid ${UI.textMuted}`,
          outlineOffset: -2,
        },
      }}
    >
      {/* Pencil is hidden by default and fades in via CSS on row hover (see
          `.sider-account-pencil` opacity rules in the parent Box sx). */}
      <IconButton
        className="sider-account-pencil"
        aria-label={`Edit ${name}`}
        onClick={(e) => {
          // Stop propagation so clicking the pencil doesn't ALSO trigger the
          // row's navigation to /Cash?id=<id>.
          e.stopPropagation();
          onEdit(id);
        }}
        size="small"
        sx={{
          position: "absolute",
          left: 4,
          top: "50%",
          transform: "translateY(-50%)",
          opacity: 0,
          transition: "opacity 120ms",
          color: UI.textMuted,
          width: 24,
          height: 24,
          // Touch screens have no hover to reveal it: always visible there,
          // and a little larger to be tappable.
          "@media (hover: none)": { opacity: 1, width: 28, height: 28 },
        }}
      >
        <EditIcon sx={{ fontSize: 14 }} />
      </IconButton>
      <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {name}
      </Box>
      {/* The bank inbox's count: only while something waits. */}
      {waitingCount > 0 && (
        <Tooltip {...tooltipStyleProps(TOOLTIP_AMBER)} placement="top" arrow title={<TooltipBody>{waitingCountLabel(waitingCount)}</TooltipBody>}>
          <Box
            component="span"
            role="status"
            aria-label={waitingCountLabel(waitingCount)}
            data-testid="sider-inbox-count"
            sx={{
              px: "7px",
              minWidth: 20,
              textAlign: "center",
              borderRadius: 999,
              bgcolor: UI.warningSoft,
              color: UI.warning,
              fontSize: "0.75rem",
              fontWeight: 600,
              lineHeight: "20px",
              fontVariantNumeric: "tabular-nums",
              flexShrink: 0,
            }}
          >
            {waitingCount}
          </Box>
        </Tooltip>
      )}
      <Box component="span" sx={{ ml: "auto", flexShrink: 0 }}>
        {formatMoney(balanceCents)}
      </Box>
    </Box>
  );
};
