"use client";

/**
 * MonthlyPie — donut breakdown of one month's spending or income by item/source.
 *
 * Rendered inside the Statistics "Month to month" view. Draws a hand-rolled SVG
 * donut (no charting lib) where each arc is one budget item or payee, and pairs
 * it with a scrollable legend that mirrors hover state. The center label
 * ("Spent" and the month's total) swaps to the hovered slice's name + amount
 * for a scannable at-a-glance read.
 *
 * Side by side (md and wider) the donut stays where it is and ONLY the legend
 * scrolls: the page gives this component a bounded height (StatisticsPage →
 * the monthly view) and the grid's one row is held to it, so a long list of
 * items scrolls inside its own column instead of pushing the page down.
 * Hovering a slice whose row is scrolled out of sight brings that row into
 * view. Nothing here is clickable — hovering is the whole interaction (a tap
 * on a touch screen arrives as a hover too).
 */

import { useCallback, useMemo, useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import { formatMoney } from "../../../lib/cents";
import {
  MonthlySpend,
  itemColor,
  scrollTopToReveal,
} from "./stats-utils";
import { HAIRLINE_BORDER, UI, moneySx, subLineSx, thinScrollSx } from "../../../lib/ui";

interface Props {
  month: MonthlySpend;
  year: number;
  allItems: { id: string; name?: string }[];
  /** The word over the total in the donut's hole: "Spent" or "Income". */
  centerLabel?: string;
  /** The heading of the list beside the donut: "Where it went". */
  listTitle?: string;
  /** What one row of the list is, singular: "item" or "source" ("12 items"). */
  itemsLabel?: string;
  emptyLabel?: string;
}

// ── Geometry constants ──
// Everything is expressed relative to SIZE so the donut stays visually balanced.
// The ring is thin (about a quarter of the radius) with a wide hole, so the
// month's total can stand in the middle in large type.
const SIZE = 320;
const RADIUS = 136;
const HOVER_RADIUS = 142; // slight "pop" outward on hover
const INNER_RADIUS = 98;  // donut hole radius (leaves room for center label)
const CENTER = SIZE / 2;
// The donut is drawn up to this wide on screen (the SVG scales to its box).
const SHOWN_SIZE = 340;

// Convert a polar angle (0deg = 12 o'clock, clockwise) to SVG (x, y).
// Subtracting 90deg rotates the angle system so slices start from the top
// like a traditional pie chart, not from 3 o'clock.
const polarToCartesian = (
  cx: number,
  cy: number,
  r: number,
  angleDeg: number,
) => {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};

// Build an SVG path for a single donut arc (a "slice" of the donut).
// Draws outer arc CW, cuts straight in, then inner arc CCW to close the shape.
// `largeArc=1` is required for slices >180deg so SVG picks the long way around.
const arcPath = (
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startDeg: number,
  endDeg: number,
): string => {
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  const o0 = polarToCartesian(cx, cy, rOuter, startDeg);
  const o1 = polarToCartesian(cx, cy, rOuter, endDeg);
  const i1 = polarToCartesian(cx, cy, rInner, endDeg);
  const i0 = polarToCartesian(cx, cy, rInner, startDeg);
  return [
    `M ${o0.x} ${o0.y}`,
    `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${o1.x} ${o1.y}`,
    `L ${i1.x} ${i1.y}`,
    `A ${rInner} ${rInner} 0 ${largeArc} 0 ${i0.x} ${i0.y}`,
    "Z",
  ].join(" ");
};

// Special case: when a single item represents 100% of the month, arcPath's
// (endDeg - startDeg = 360) collapses to a zero-width slice. Draw a full ring
// instead using two arcs per circle so SVG's non-zero fill rule punches a hole.
const fullDonutPath = (cx: number, cy: number, rOuter: number, rInner: number): string => {
  // Outer ring clockwise + inner ring counter-clockwise.
  // With fill-rule "nonzero", the inner ring's opposite winding punches a hole.
  return [
    `M ${cx} ${cy - rOuter}`,
    `A ${rOuter} ${rOuter} 0 0 1 ${cx} ${cy + rOuter}`,
    `A ${rOuter} ${rOuter} 0 0 1 ${cx} ${cy - rOuter}`,
    "Z",
    `M ${cx} ${cy - rInner}`,
    `A ${rInner} ${rInner} 0 0 0 ${cx} ${cy + rInner}`,
    `A ${rInner} ${rInner} 0 0 0 ${cx} ${cy - rInner}`,
    "Z",
  ].join(" ");
};

export const MonthlyPie = ({
  month,
  year,
  allItems,
  centerLabel = "Spent",
  listTitle = "Where it went",
  itemsLabel = "item",
  emptyLabel,
}: Props) => {
  // Shared hover id — driven by both slice hover AND legend row hover so the
  // two views stay in visual sync.
  const [hoverItemId, setHoverItemId] = useState<string | null>(null);

  // The legend's scrolling box and its rows, so a slice can bring its row
  // into view. The list is `position: relative`, which makes each row's
  // offsetTop a distance from the list's own top.
  const listRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const revealRow = useCallback((itemId: string) => {
    const list = listRef.current;
    const row = rowRefs.current.get(itemId);
    if (!list || !row) return;
    const top = scrollTopToReveal({
      scrollTop: list.scrollTop,
      viewHeight: list.clientHeight,
      rowTop: row.offsetTop,
      rowHeight: row.offsetHeight,
    });
    // Only the LIST is moved (never scrollIntoView, which may scroll the page too).
    if (top !== list.scrollTop) list.scrollTo({ top, behavior: "smooth" });
  }, []);

  // Walk the item list once, accumulating a running angular cursor. Each item's
  // slice is (item.cents / total) * 360 wide, laid out in the order the parent
  // computed (already sorted descending by amount in stats-utils).
  const slices = useMemo(() => {
    const total = month.totalCents;
    if (total === 0) return [];
    let cursor = 0;
    return month.items.map((it) => {
      const start = (cursor / total) * 360;
      cursor += it.cents;
      const end = (cursor / total) * 360;
      return { item: it, start, end };
    });
  }, [month]);

  const hoverItem = useMemo(
    () => month.items.find((it) => it.itemId === hoverItemId),
    [month.items, hoverItemId],
  );

  if (month.totalCents === 0) {
    return (
      <Box
        sx={{
          flex: 1,
          minHeight: 280,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "column",
          gap: 0.5,
          textAlign: "center",
        }}
      >
        <Typography sx={{ fontSize: "1rem", color: UI.text, fontWeight: 600 }}>
          {emptyLabel ?? `No spending in ${month.monthLabel} ${year}`}
        </Typography>
        <Typography sx={subLineSx}>Categorized transactions in this month will show here.</Typography>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        display: "grid",
        // minmax(0, 1fr): a plain 1fr column refuses to go below its content's
        // minimum width, and the legend used to inherit the donut's width
        // inside a ~270px phone card — clipping every amount on the right.
        // Side by side the list gets a little more of the card than the donut.
        gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) minmax(0, 1.2fr)" },
        // Side by side, the one row is exactly as tall as this box — never as
        // tall as the legend's content. That is what lets the legend scroll
        // inside its column while the donut stays centred beside it. (Stacked
        // on a phone the row is as tall as its content and the page scrolls.)
        gridTemplateRows: { md: "minmax(0, 1fr)" },
        gap: 4,
        alignItems: { xs: "stretch", md: "center" },
        flex: { xs: "0 0 auto", md: 1 },
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      {/* The donut is drawn in a fixed SIZE×SIZE coordinate space (viewBox) and
          scales with its box; all the arc math stays in px. */}
      <Box
        sx={{
          position: "relative",
          width: `min(${SHOWN_SIZE}px, 100%)`,
          aspectRatio: "1 / 1",
          mx: "auto",
          flexShrink: 0,
        }}
      >
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          width="100%"
          height="100%"
          style={{ display: "block" }}
        >
          {slices.map(({ item, start, end }) => {
            const isHover = hoverItemId === item.itemId;
            const r = isHover ? HOVER_RADIUS : RADIUS;
            // 359.99 threshold guards against float drift when a single item
            // eats the whole donut — arcPath would otherwise draw a hair-thin
            // gap where start ≈ end.
            const path =
              end - start >= 359.99
                ? fullDonutPath(CENTER, CENTER, r, INNER_RADIUS)
                : arcPath(CENTER, CENTER, r, INNER_RADIUS, start, end);
            return (
              <path
                key={item.itemId}
                d={path}
                fill={itemColor(item.itemId, allItems)}
                opacity={hoverItemId && !isHover ? 0.4 : 1}
                // The gap between two slices is a line in the card's own ground.
                stroke={UI.surface}
                strokeWidth={2}
                onMouseEnter={() => {
                  setHoverItemId(item.itemId);
                  // The slice's row may be scrolled out of the legend: show it.
                  revealRow(item.itemId);
                }}
                onMouseLeave={() => setHoverItemId(null)}
                // No click and no pointer cursor: a slice does nothing when
                // clicked, so it must not look as if it did (user report,
                // Dec 2026 — the old click un-highlighted the hovered slice).
                style={{ cursor: "default", transition: "opacity 120ms" }}
              />
            );
          })}
        </svg>
        <Box
          sx={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            // Percentage of the (scaled) donut, so the label still fits the
            // hole when the whole thing is drawn smaller than SIZE.
            width: `${((INNER_RADIUS * 2 - 20) / SIZE) * 100}%`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 0.25,
            pointerEvents: "none",
            textAlign: "center",
          }}
        >
          {/* "Spent" — or the hovered item's name, on two lines at most. */}
          <Typography
            sx={{
              fontSize: { xs: "0.8125rem", md: "0.9375rem" },
              fontWeight: 500,
              color: UI.textSecondary,
              lineHeight: 1.25,
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              textOverflow: "ellipsis",
              wordBreak: "break-word",
              width: "100%",
            }}
          >
            {hoverItem ? hoverItem.itemName : centerLabel}
          </Typography>
          <Typography
            sx={{
              ...moneySx,
              letterSpacing: "-0.02em",
              // Smaller on a phone, where the donut is drawn smaller too.
              fontSize: { xs: "1.25rem", md: "1.75rem" },
              color: UI.text,
              lineHeight: 1.15,
              whiteSpace: "nowrap",
            }}
          >
            {formatMoney(hoverItem ? hoverItem.cents : month.totalCents)}
          </Typography>
        </Box>
      </Box>

      <Box
        sx={{
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          height: "100%",
        }}
      >
        {/* The list's heading: what it is, and how many rows it has. Its
            sides match the rows' (their few px for the hover ground and the
            list's room for a scrollbar), so heading and rows share two edges. */}
        <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 1.5, pb: 1.5, pl: 1, pr: 2, flexShrink: 0 }}>
          <Typography sx={{ fontSize: "1rem", fontWeight: 600, color: UI.text }}>{listTitle}</Typography>
          <Typography sx={{ ...subLineSx, mt: 0, whiteSpace: "nowrap" }}>
            {month.items.length} {itemsLabel}
            {month.items.length === 1 ? "" : "s"}
          </Typography>
        </Box>

        <Box
          ref={listRef}
          data-testid="monthly-pie-legend"
          sx={{
            // relative: the rows measure their offsetTop from this box (revealRow).
            position: "relative",
            display: "flex",
            flexDirection: "column",
            flex: 1,
            minHeight: 0,
            ...thinScrollSx,
            overflowX: "hidden",
            // Room for the scrollbar, so it does not lie on the percentages.
            pr: 1,
          }}
        >
          {/* Legend rows mirror the donut slices; hovering either surface
              highlights both. Rows are pre-sorted descending by amount. */}
          {month.items.map((it) => {
            const pct = (it.cents / month.totalCents) * 100;
            const isHover = hoverItemId === it.itemId;
            return (
              <Box
                key={it.itemId}
                ref={(node: HTMLDivElement | null) => {
                  if (node) rowRefs.current.set(it.itemId, node);
                  else rowRefs.current.delete(it.itemId);
                }}
                onMouseEnter={() => setHoverItemId(it.itemId)}
                onMouseLeave={() => setHoverItemId(null)}
                sx={{
                  display: "grid",
                  // dot · name (takes the room, ends in "…") · amount · percent
                  gridTemplateColumns: "auto minmax(0, 1fr) auto 48px",
                  gap: 1.25,
                  alignItems: "center",
                  // A list row: a hairline above it, no box of its own. The
                  // few px at the sides are only for the hover ground.
                  px: 1,
                  py: 1.5,
                  borderTop: HAIRLINE_BORDER,
                  // Rows only highlight; they are not buttons either.
                  cursor: "default",
                  // A row must keep its height when the list is shorter than
                  // its content — it scrolls instead of being squeezed.
                  flexShrink: 0,
                  bgcolor: isHover ? UI.hover : "transparent",
                  transition: "background-color 120ms",
                }}
              >
                <Box
                  sx={{
                    width: 10,
                    height: 10,
                    borderRadius: "3px",
                    bgcolor: itemColor(it.itemId, allItems),
                  }}
                />
                <Typography
                  sx={{
                    color: UI.text,
                    fontWeight: 500,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {it.itemName}
                </Typography>
                <Typography sx={{ ...moneySx, color: UI.text, textAlign: "right", whiteSpace: "nowrap" }}>
                  {formatMoney(it.cents)}
                </Typography>
                <Typography
                  sx={{
                    fontSize: "0.8125rem",
                    color: UI.textSecondary,
                    fontVariantNumeric: "tabular-nums",
                    textAlign: "right",
                    whiteSpace: "nowrap",
                  }}
                >
                  {pct.toFixed(1)}%
                </Typography>
              </Box>
            );
          })}
        </Box>
      </Box>
    </Box>
  );
};
