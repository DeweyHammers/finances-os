"use client";

/**
 * MonthlyStackedBars — yearly stacked-bar chart used by the Statistics page.
 *
 * Draws 12 vertical bars (Jan..Dec) where each bar is stacked by budget item
 * or income source. Hand-rolled SVG (no charting lib) so we can respond to
 * container size via ResizeObserver, animate hover, and keep the click target
 * pixel-perfect for the "click bar → jump to month" interaction.
 *
 * The look (graphite redesign, Dec 23 2026): each month is ONE bar with
 * rounded corners whose segments are parted by a thin gap, on hairline grid
 * lines; the current month's label is bright. The hover tooltip is a small
 * floating card like the app's menus.
 */

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import { formatMoney } from "../../../lib/cents";
import {
  MonthlySpend,
  ItemSpend,
  itemColor,
} from "./stats-utils";
import { UI, moneySx, subLineSx } from "../../../lib/ui";

interface Props {
  data: MonthlySpend[];
  allItems: { id: string; name?: string }[];
  year: number;
  onMonthClick?: (monthIndex: number) => void;
}

// ── Layout constants ──
// Left padding is generous to fit y-axis dollar labels ("$12.5k" etc.).
const PADDING = { top: 24, right: 16, bottom: 12, left: 56 };
const X_AXIS_HEIGHT = 30;    // reserved strip below the bars for the month labels
const MIN_CHART_HEIGHT = 220; // floor to keep bars readable even in tiny viewports
const BAR_MAX_WIDTH = 44;    // so a wide window does not produce cartoonishly fat bars
const BAR_RADIUS = 6;        // the rounded corners of a whole bar
const SEGMENT_GAP = 2;       // the gap between two segments of a bar
// The shadow of something that floats over the page (the theme's menus have the same).
const TOOLTIP_SHADOW = "0 18px 48px rgba(0, 0, 0, 0.5)";

// Round the axis max UP to a "nice" number (1, 2, 2.5, 5, 10 × 10^n) so
// gridlines land on human-friendly values. Prevents axes like "$4,271" —
// picks "$5k" instead. Called with dollars, not cents.
const niceMax = (raw: number): number => {
  if (raw <= 0) return 100;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  let nice: number;
  if (n <= 1) nice = 1;
  else if (n <= 2) nice = 2;
  else if (n <= 2.5) nice = 2.5;
  else if (n <= 5) nice = 5;
  else nice = 10;
  return nice * pow;
};

export const MonthlyStackedBars = ({
  data,
  allItems,
  year,
  onMonthClick,
}: Props) => {
  // Hover state captures mouse position (for tooltip placement) plus the
  // month + item being hovered (for highlight + tooltip content).
  const [hover, setHover] = useState<{
    mouseX: number;
    mouseY: number;
    month: MonthlySpend;
    item: ItemSpend;
  } | null>(null);
  const [size, setSize] = useState({ width: 900, height: 320 });
  // outerRef anchors mouse-relative tooltip coords; barsRef is what we measure.
  const outerRef = useRef<HTMLDivElement | null>(null);
  const barsRef = useRef<HTMLDivElement | null>(null);
  // Each bar is clipped to a rounded rectangle; the clip paths need ids that
  // are this chart's own (two charts on one page must not share them).
  const clipId = useId();
  // The month being lived in gets a bright label, when this is its year.
  const today = useMemo(() => new Date(), []);
  const currentMonthIndex = today.getFullYear() === year ? today.getMonth() : -1;

  // Measure the bars container so the chart fills whatever vertical space is
  // available — no scroll, no zoom, the SVG just scales to fit.
  useLayoutEffect(() => {
    const el = barsRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w <= 0 || h <= 0) return;
      // 2px threshold prevents render thrashing from sub-pixel ResizeObserver
      // deltas that would otherwise cause re-render loops.
      setSize((prev) =>
        Math.abs(prev.width - w) > 2 || Math.abs(prev.height - h) > 2
          ? { width: w, height: h }
          : prev,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { width } = size;
  const chartH = Math.max(MIN_CHART_HEIGHT, size.height);

  // Cap the y-axis by the tallest bar (in dollars) so partial years / low
  // months don't compress into an unreadable strip.
  const maxCents = useMemo(
    () => Math.max(0, ...data.map((m) => m.totalCents)),
    [data],
  );
  const yMax = niceMax(maxCents / 100);

  // ── Chart geometry derived from the measured container ──
  const innerW = Math.max(100, width - PADDING.left - PADDING.right);
  const innerH = Math.max(0, chartH - PADDING.top - PADDING.bottom);
  const bandW = innerW / 12;                    // width allotted per month
  const barW = Math.min(BAR_MAX_WIDTH, bandW * 0.6); // bar is 60% of its band, up to the cap

  // 6 evenly-spaced y-axis gridlines (0, 20%, 40%, 60%, 80%, 100% of yMax).
  const yTicks = useMemo(() => {
    const ticks: number[] = [];
    const step = yMax / 5;
    for (let i = 0; i <= 5; i++) ticks.push(step * i);
    return ticks;
  }, [yMax]);

  // Convert dollar amount → SVG y-coordinate. Origin is top-left in SVG, so
  // we subtract from (PADDING.top + innerH) to draw bars bottom-up.
  const yScale = (dollars: number) =>
    PADDING.top + innerH - (dollars / yMax) * innerH;

  return (
    <Box
      ref={outerRef}
      sx={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        minHeight: 0,
        height: "100%",
        position: "relative",
      }}
    >
      <Box
        ref={barsRef}
        sx={{
          flex: 1,
          // Never shorter than MIN_CHART_HEIGHT: when the page has no spare
          // vertical room this box holds its floor and the page scrolls.
          minHeight: MIN_CHART_HEIGHT,
          position: "relative",
          overflow: "hidden",
        }}
      >
        {/* Absolutely positioned so the SVG contributes no content height to
            the box it is measured from. If it were in-flow, a box that grew
            on a tall window would keep its SVG's height as content and never
            shrink again when the window got shorter (a ratchet). */}
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${width} ${chartH}`}
          style={{ display: "block", position: "absolute", inset: 0 }}
        >
          {yTicks.map((t, i) => {
            const y = yScale(t);
            return (
              <g key={i}>
                <line
                  x1={PADDING.left}
                  x2={PADDING.left + innerW}
                  y1={y}
                  y2={y}
                  stroke={UI.hairline}
                  strokeWidth={1}
                />
                <text
                  x={PADDING.left - 10}
                  y={y + 4}
                  textAnchor="end"
                  fontSize={12}
                  fill={UI.textMuted}
                  fontFamily="Inter, sans-serif"
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  ${t >= 1000 ? `${(t / 1000).toFixed(t >= 10000 ? 0 : 1)}k` : t.toFixed(0)}
                </text>
              </g>
            );
          })}

          {data.map((m, i) => {
            const cx = PADDING.left + bandW * i + bandW / 2;
            const baseY = yScale(0);
            // cursorY walks upward as we stack each item — starts at the x-axis.
            let cursorY = baseY;
            const hasData = m.totalCents > 0;
            // The whole bar, for its rounded outline (the segments are
            // square; this clip rounds the stack's four corners).
            const totalPx = (m.totalCents / 100 / yMax) * innerH;
            const radius = Math.min(BAR_RADIUS, barW / 2, totalPx / 2);
            const barClip = `${clipId}-bar-${m.monthIndex}`;
            let segmentIndex = 0;
            return (
              <g key={m.monthIndex}>
                {hasData && (
                  <clipPath id={barClip}>
                    <rect x={cx - barW / 2} y={baseY - totalPx} width={barW} height={totalPx} rx={radius} />
                  </clipPath>
                )}
                {/* Invisible full-band hit target so clicking anywhere in the
                    column (not just the bar itself) navigates to that month. */}
                {hasData && onMonthClick && (
                  <rect
                    x={cx - bandW / 2}
                    y={PADDING.top}
                    width={bandW}
                    height={innerH}
                    fill="transparent"
                    onClick={() => onMonthClick(m.monthIndex)}
                    style={{ cursor: "pointer" }}
                  />
                )}
                <g clipPath={hasData ? `url(#${barClip})` : undefined}>
                  {m.items.map((it) => {
                    const heightPx = (it.cents / 100 / yMax) * innerH;
                    if (heightPx <= 0) return null;
                    const top = cursorY - heightPx;
                    const isHover =
                      !!hover &&
                      hover.month.monthIndex === m.monthIndex &&
                      hover.item.itemId === it.itemId;
                    // Compute mouse position relative to outerRef so the tooltip
                    // can be positioned in that same coordinate space regardless
                    // of scroll or window resize.
                    const handleMove = (e: React.MouseEvent) => {
                      const outer = outerRef.current;
                      if (!outer) return;
                      const rect = outer.getBoundingClientRect();
                      setHover({
                        mouseX: e.clientX - rect.left,
                        mouseY: e.clientY - rect.top,
                        month: m,
                        item: it,
                      });
                    };
                    // The gap between two segments is taken from the bottom
                    // of the upper one (never from the lowest, which stands
                    // on the axis, and never from a sliver too thin to spare it).
                    const gap = segmentIndex > 0 && heightPx > SEGMENT_GAP * 2 ? SEGMENT_GAP : 0;
                    segmentIndex += 1;
                    const rect = (
                      <rect
                        key={it.itemId}
                        x={cx - barW / 2}
                        y={top}
                        width={barW}
                        height={heightPx - gap}
                        fill={itemColor(it.itemId, allItems)}
                        opacity={hover && !isHover ? 0.35 : 1}
                        style={{ cursor: "pointer", transition: "opacity 120ms" }}
                        onMouseEnter={handleMove}
                        onMouseMove={handleMove}
                        onMouseLeave={() => setHover(null)}
                        onClick={
                          onMonthClick
                            ? () => onMonthClick(m.monthIndex)
                            : undefined
                        }
                      />
                    );
                    cursorY = top;
                    return rect;
                  })}
                </g>
                {m.totalCents > 0 && (
                  <text
                    x={cx}
                    y={cursorY - 7}
                    textAnchor="middle"
                    fontSize={11}
                    fill={UI.textSecondary}
                    fontFamily="Inter, sans-serif"
                    style={{
                      fontVariantNumeric: "tabular-nums",
                      fontWeight: 600,
                      pointerEvents: "none",
                    }}
                    opacity={
                      hover && hover.month.monthIndex !== m.monthIndex ? 0.4 : 1
                    }
                  >
                    ${Math.round(m.totalCents / 100).toLocaleString()}
                  </text>
                )}
              </g>
            );
          })}

          <line
            x1={PADDING.left}
            x2={PADDING.left + innerW}
            y1={yScale(0)}
            y2={yScale(0)}
            stroke={UI.hairlineStrong}
            strokeWidth={1}
          />
        </svg>
      </Box>

      {/* The month labels. (The year is in the page's picker; it used to be
          repeated under the labels.) */}
      <Box sx={{ flexShrink: 0 }}>
        <svg
          width="100%"
          height={X_AXIS_HEIGHT}
          viewBox={`0 0 ${width} ${X_AXIS_HEIGHT}`}
          style={{ display: "block" }}
        >
          {data.map((m, i) => {
            const cx = PADDING.left + bandW * i + bandW / 2;
            const hasData = m.totalCents > 0;
            // Below ~28px per month the three-letter labels overlap (phone
            // widths), so show every other one.
            if (bandW < 28 && i % 2 === 1) return null;
            const isCurrent = m.monthIndex === currentMonthIndex;
            return (
              <text
                key={m.monthIndex}
                x={cx}
                y={20}
                textAnchor="middle"
                fontSize={12}
                fill={isCurrent ? UI.text : UI.textSecondary}
                fontFamily="Inter, sans-serif"
                fontWeight={isCurrent ? 600 : 500}
                onClick={
                  hasData && onMonthClick
                    ? () => onMonthClick(m.monthIndex)
                    : undefined
                }
                style={{
                  cursor: hasData && onMonthClick ? "pointer" : "default",
                }}
              >
                {m.monthLabel}
              </text>
            );
          })}
        </svg>
      </Box>

      {hover && (() => {
        // ── Tooltip positioning ──
        // Default to bottom-right of cursor; flip to the opposite side when
        // clipping the container edge. Clamp to an 8px inset so it never
        // touches the outer border.
        const TOOLTIP_W = 230;
        const TOOLTIP_H_EST = 88; // estimate — real height varies with text
        const CURSOR_OFFSET_X = 16;
        const CURSOR_OFFSET_Y = 20;
        const containerH =
          outerRef.current?.clientHeight ?? chartH + X_AXIS_HEIGHT;
        let tooltipLeft = hover.mouseX + CURSOR_OFFSET_X;
        if (tooltipLeft + TOOLTIP_W + 8 > width) {
          tooltipLeft = hover.mouseX - TOOLTIP_W - CURSOR_OFFSET_X;
        }
        tooltipLeft = Math.max(8, Math.min(tooltipLeft, width - TOOLTIP_W - 8));
        let tooltipTop = hover.mouseY + CURSOR_OFFSET_Y;
        if (tooltipTop + TOOLTIP_H_EST + 8 > containerH) {
          tooltipTop = hover.mouseY - TOOLTIP_H_EST - CURSOR_OFFSET_Y;
        }
        tooltipTop = Math.max(8, tooltipTop);
        const pct =
          hover.month.totalCents > 0
            ? (hover.item.cents / hover.month.totalCents) * 100
            : 0;
        return (
          // A small floating card, like the app's menus: the overlay ground,
          // a hairline, the float shadow. The coloured square names the
          // segment under the pointer (the border used to carry its colour).
          <Box
            sx={{
              position: "absolute",
              top: tooltipTop,
              left: tooltipLeft,
              px: 1.75,
              py: 1.5,
              width: TOOLTIP_W,
              bgcolor: UI.overlay,
              border: `1px solid ${UI.hairlineStrong}`,
              borderRadius: UI.radius.card,
              boxShadow: TOOLTIP_SHADOW,
              pointerEvents: "none",
              zIndex: 5,
            }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Box
                sx={{
                  width: 10,
                  height: 10,
                  borderRadius: "3px",
                  bgcolor: itemColor(hover.item.itemId, allItems),
                  flexShrink: 0,
                }}
              />
              <Typography
                sx={{
                  fontWeight: 600,
                  color: UI.text,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  flex: 1,
                }}
              >
                {hover.item.itemName}
              </Typography>
            </Box>
            <Typography sx={subLineSx}>
              {hover.month.monthLabel} {year}
            </Typography>
            <Box
              sx={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                gap: 1,
                mt: 0.75,
              }}
            >
              <Typography sx={{ ...moneySx, color: UI.text, fontSize: "1rem" }}>{formatMoney(hover.item.cents)}</Typography>
              <Typography sx={{ ...subLineSx, mt: 0, fontVariantNumeric: "tabular-nums" }}>{pct.toFixed(1)}% of month</Typography>
            </Box>
          </Box>
        );
      })()}
    </Box>
  );
};
