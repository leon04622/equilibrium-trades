import React, { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import { formatPatternPrice, type PatternSketch, type PatternSketchPoint } from "@shared/pattern-sketch";
import { cn } from "@/lib/utils";
import { UI_FONT } from "@/lib/ui-font";
import {
  buildPatternOutlineFromCandles,
  sketchTimeCoordinate,
  type OutlineCandle,
} from "@/lib/pattern-outline-from-candles";

const LIVE_STROKE = "rgba(34, 211, 238, 0.94)";
/** Taken-trade geometry stays until flatten — quieter than the forming scan, still readable. */
const TRADE_STROKE = "rgba(250, 204, 21, 0.78)";

function toPx(
  chart: IChartApi,
  series: ISeriesApi<"Candlestick">,
  pt: PatternSketchPoint,
  candles: OutlineCandle[],
): { x: number; y: number } | null {
  const x = sketchTimeCoordinate(chart.timeScale(), pt.time, candles);
  const y = series.priceToCoordinate(pt.price);
  if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

export function PatternAiOutline({
  sketch: serverSketch,
  patternName,
  candles,
  chartRef,
  seriesRef,
  paneRef,
  layoutTick = 0,
  chartReadyTick = 0,
  dimmed = false,
  orderGutter = 0,
  frozen = false,
  tone = "live",
  hideLevels = false,
}: {
  sketch?: PatternSketch | null;
  patternName?: string;
  candles?: OutlineCandle[] | null;
  chartRef: RefObject<IChartApi | null>;
  seriesRef: RefObject<ISeriesApi<"Candlestick"> | null>;
  paneRef: RefObject<HTMLDivElement | null>;
  layoutTick?: number;
  chartReadyTick?: number;
  dimmed?: boolean;
  orderGutter?: number;
  /** Taken-trade geometry: never re-snap to the forming bar. */
  frozen?: boolean;
  tone?: "live" | "trade";
  /** Skip Entry/TP/SL rails — those belong on the live position overlay. */
  hideLevels?: boolean;
}) {
  const [paint, setPaint] = useState(0);
  const rafRef = useRef(0);
  const repaint = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      setPaint((n) => n + 1);
    });
  }, []);

  const stroke = tone === "trade" ? TRADE_STROKE : LIVE_STROKE;

  const sketch = useMemo(() => {
    if (frozen) {
      if (!serverSketch || serverSketch.lines.length < 2 || /crossover/i.test(patternName ?? "")) return null;
      return serverSketch;
    }
    return buildPatternOutlineFromCandles(candles ?? [], patternName ?? "", serverSketch);
  }, [serverSketch, patternName, candles, frozen]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const onRange = () => repaint();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    chart.timeScale().subscribeVisibleTimeRangeChange(onRange);
    const pane = paneRef.current;
    const onDrag = (e: PointerEvent) => {
      if (e.buttons === 0) return;
      onRange();
    };
    pane?.addEventListener("wheel", onRange, { passive: true });
    pane?.addEventListener("pointermove", onDrag);
    window.addEventListener("resize", onRange);
    const kick = window.setTimeout(onRange, 80);
    const kick2 = window.setTimeout(onRange, 400);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      window.clearTimeout(kick);
      window.clearTimeout(kick2);
      window.removeEventListener("resize", onRange);
      pane?.removeEventListener("wheel", onRange);
      pane?.removeEventListener("pointermove", onDrag);
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
        chart.timeScale().unsubscribeVisibleTimeRangeChange(onRange);
      } catch {
        /* disposed */
      }
    };
  }, [chartRef, paneRef, sketch, repaint, chartReadyTick]);

  useEffect(() => {
    repaint();
  }, [layoutTick, chartReadyTick, sketch, patternName, repaint]);

  const svg = useMemo(() => {
    void layoutTick;
    void chartReadyTick;
    void paint;
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series || !sketch) return null;
    const list = candles ?? [];
    const nodes: ReactNode[] = [];

    const quiet = dimmed && tone !== "trade";
    const skipLevels = hideLevels || quiet;
    sketch.lines.forEach((line, i) => {
      // Other patterns keep their rails, but their projected trades must not
      // put a second stop under the coil of the currently selected flag.
      if (quiet && line.role === "target") return;
      const a = toPx(chart, series, line.a, list);
      const b = toPx(chart, series, line.b, list);
      if (!a || !b) return;
      const role = line.role ?? "channel";
      const isTarget = role === "target";
      nodes.push(
        <line
          key={`ln-${i}`}
          data-role={role}
          x1={a.x}
          y1={a.y}
          x2={b.x}
          y2={b.y}
          stroke={stroke}
          strokeWidth={isTarget ? 1.9 : 1.65}
          strokeDasharray="1 3.5"
          strokeLinecap="round"
        />,
      );
      if (isTarget) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const px = -uy;
        const py = ux;
        const tip = 8;
        const half = 3.2;
        const bx = b.x - ux * tip;
        const by = b.y - uy * tip;
        nodes.push(
          <polygon
            key={`arr-${i}`}
            points={`${b.x},${b.y} ${bx + px * half},${by + py * half} ${bx - px * half},${by - py * half}`}
            fill={stroke}
          />,
        );
      }
    });

    (sketch.anchors ?? []).forEach((pt, i) => {
      const p = toPx(chart, series, pt, list);
      if (!p) return;
      nodes.push(
        <circle key={`anc-${i}`} cx={p.x} cy={p.y} r={2.4} fill="none" stroke={stroke} strokeWidth={0.9} />,
      );
    });

    const w = chart.timeScale().width();
    const labelX = Math.min(w, (paneRef.current?.clientWidth || w) - orderGutter) - 8;
    const rawLevels = skipLevels
      ? []
      : (sketch.levels ?? []).filter((lvl) => tone !== "trade" || lvl.role === "tp" || lvl.role === "sl");
    const levels = rawLevels.flatMap((lvl) => {
      const y = series.priceToCoordinate(lvl.price);
      return y == null || !Number.isFinite(y) ? [] : [{ lvl, y }];
    }).sort((a, b) => a.y - b.y);
    let previousLabelY = -Infinity;
    levels.forEach(({ lvl, y }) => {
      const color = lvl.role === "tp" ? "#34d399" : lvl.role === "sl" ? "#fb7185" : "#facc15";
      const label = lvl.role === "entry" ? "Entry" : lvl.role === "tp" ? "TP" : "SL";
      // Keep the line at its exact price. Move only the label when levels
      // crowd together on a compressed price scale.
      const labelY = Math.max(y - 6, previousLabelY + 16);
      previousLabelY = labelY;
      nodes.push(
        <line
          key={`lvl-${lvl.role}`}
          data-role={lvl.role}
          x1={0}
          y1={y}
          x2={w}
          y2={y}
          stroke={color}
          strokeWidth={1.3}
          strokeDasharray={lvl.role === "entry" ? "6 5" : undefined}
        />,
        <text
          key={`lvl-lbl-${lvl.role}`}
          data-level-label={lvl.role}
          x={labelX}
          y={labelY}
          textAnchor="end"
          fill={color}
          stroke="#131722"
          strokeWidth={3.5}
          strokeLinejoin="round"
          paintOrder="stroke"
          fontSize={12}
          fontWeight={600}
          fontFamily={UI_FONT}
        >
          {label} {formatPatternPrice(lvl.price)}
        </text>,
      );
    });

    if (sketch.label && !quiet) {
      const edge = sketch.lines.find((ln) => ln.role === "channel") ?? sketch.lines[0];
      const first = edge ? toPx(chart, series, edge.a, list) : null;
      if (first) {
        nodes.push(
          <text
            key="lbl"
            x={first.x + 6}
            y={first.y - 8}
            fill={stroke}
            fontSize={10}
            fontFamily={UI_FONT}
            opacity={0.95}
          >
            {sketch.label}
          </text>,
        );
      }
    }

    return nodes.length > 0 ? nodes : null;
  }, [sketch, chartRef, seriesRef, paneRef, candles, layoutTick, chartReadyTick, paint, dimmed, hideLevels, tone, orderGutter, stroke]);

  if (!sketch) return null;

  return (
    <svg
      className={cn(
        "absolute inset-0 z-[35] overflow-visible pointer-events-none",
        tone === "trade" && "opacity-[0.88]",
        dimmed && tone !== "trade" && "opacity-50",
      )}
      width="100%"
      height="100%"
      pointerEvents="none"
      data-testid={tone === "trade" ? "pattern-ai-outline-trade" : "pattern-ai-outline"}
      aria-hidden
    >
      {svg}
    </svg>
  );
}
