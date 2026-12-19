import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { IChartApi, ISeriesApi } from "lightweight-charts";
import type { PatternSketch, PatternSketchPoint } from "@shared/pattern-sketch";
import { cn } from "@/lib/utils";
import {
  buildPatternOutlineFromCandles,
  sketchTimeCoordinate,
  type OutlineCandle,
} from "@/lib/pattern-outline-from-candles";

const stroke = "rgba(34, 211, 238, 0.94)";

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

  const sketch = useMemo(
    () => buildPatternOutlineFromCandles(candles ?? [], patternName ?? "", serverSketch),
    [serverSketch, patternName, candles],
  );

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

    sketch.lines.forEach((line, i) => {
      // Other patterns keep their rails, but their projected trades must not
      // put a second stop under the coil of the currently selected flag.
      if (dimmed && line.role === "target") return;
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
    (dimmed ? [] : sketch.levels ?? []).forEach((lvl, i) => {
      if (lvl.role === "entry") return;
      const y = series.priceToCoordinate(lvl.price);
      if (y == null || !Number.isFinite(y)) return;
      const color = lvl.role === "tp" ? "rgba(52, 211, 153, 0.88)" : "rgba(248, 113, 113, 0.88)";
      nodes.push(
        <line
          key={`lvl-${i}`}
          data-role={lvl.role}
          x1={0}
          y1={y}
          x2={w}
          y2={y}
          stroke={color}
          strokeWidth={1.25}
        />,
        <text
          key={`lvl-lbl-${i}`}
          x={w - 10}
          y={y - 4}
          textAnchor="end"
          fill={color}
          fontSize={10}
          fontFamily="ui-sans-serif, system-ui"
        >
          {lvl.label}
        </text>,
      );
    });

    if (sketch.label && !dimmed) {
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
            fontFamily="ui-sans-serif, system-ui"
            opacity={0.95}
          >
            {sketch.label}
          </text>,
        );
      }
    }

    return nodes.length > 0 ? nodes : null;
  }, [sketch, chartRef, seriesRef, candles, layoutTick, chartReadyTick, paint, dimmed]);

  if (!sketch) return null;

  return (
    <svg
      className={cn(
        "absolute inset-0 z-[35] overflow-visible pointer-events-none",
        dimmed && "opacity-50",
      )}
      width="100%"
      height="100%"
      data-testid="pattern-ai-outline"
      aria-hidden
    >
      {svg}
    </svg>
  );
}
