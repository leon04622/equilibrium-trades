import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { IChartApi, ISeriesApi, Time } from "lightweight-charts";
import type { PatternSketch, PatternSketchPoint } from "@shared/pattern-sketch";
import { cn } from "@/lib/utils";
import {
  buildPatternOutlineFromCandles,
  candleTimeSec,
  snapSketchToCandleTimes,
  type OutlineCandle,
} from "@/lib/pattern-outline-from-candles";

type Bias = "bullish" | "bearish" | "neutral";

function strokeForBias(bias: Bias): string {
  if (bias === "bullish") return "rgba(56, 189, 248, 0.38)";
  if (bias === "bearish") return "rgba(96, 165, 250, 0.38)";
  return "rgba(148, 163, 184, 0.32)";
}

function fillForBias(bias: Bias): string {
  if (bias === "bullish") return "rgba(56, 189, 248, 0.05)";
  if (bias === "bearish") return "rgba(59, 130, 246, 0.05)";
  return "rgba(148, 163, 184, 0.04)";
}

function nearestTime(t: number, times: number[]): number {
  if (times.length === 0) return t;
  let best = times[0]!;
  let bestD = Math.abs(t - best);
  for (const x of times) {
    const d = Math.abs(t - x);
    if (d < bestD) {
      best = x;
      bestD = d;
    }
  }
  return best;
}

function toPx(
  chart: IChartApi,
  series: ISeriesApi<"Candlestick">,
  pt: PatternSketchPoint,
  candleTimes: number[],
): { x: number; y: number } | null {
  const t0 = candleTimeSec(pt.time);
  let x = chart.timeScale().timeToCoordinate(t0 as Time);
  if ((x == null || !Number.isFinite(x)) && candleTimes.length > 0) {
    x = chart.timeScale().timeToCoordinate(nearestTime(t0, candleTimes) as Time);
  }
  const y = series.priceToCoordinate(pt.price);
  if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function normalizeSketchTimes(sketch: PatternSketch): PatternSketch {
  const pt = (p: PatternSketchPoint): PatternSketchPoint => ({ ...p, time: candleTimeSec(p.time) });
  return {
    ...sketch,
    lines: sketch.lines.map((ln) => ({ ...ln, a: pt(ln.a), b: pt(ln.b) })),
    fill: sketch.fill?.map(pt),
    anchors: sketch.anchors?.map(pt),
  };
}

export function PatternAiOutline({
  sketch: serverSketch,
  patternName,
  candles,
  bias,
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
  bias: Bias;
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

  const sketch = useMemo(() => {
    const list = candles ?? [];
    let base =
      serverSketch && serverSketch.lines.length >= 2 ? normalizeSketchTimes(serverSketch) : null;
    if (!base && patternName && list.length >= 30) {
      base = buildPatternOutlineFromCandles(list, patternName);
    }
    if (!base) return null;
    return list.length >= 2 ? snapSketchToCandleTimes(base, list) : base;
  }, [serverSketch, patternName, candles]);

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
    const candleTimes = (candles ?? []).map((c) => candleTimeSec(c.t)).filter((t) => t > 0);
    const stroke = strokeForBias(bias);
    const fill = fillForBias(bias);
    const nodes: ReactNode[] = [];

    if (sketch.fill && sketch.fill.length >= 3) {
      const pxs = sketch.fill.map((p) => toPx(chart, series, p, candleTimes)).filter(Boolean) as { x: number; y: number }[];
      if (pxs.length >= 3) {
        nodes.push(
          <polygon
            key="fill"
            points={pxs.map((p) => `${p.x},${p.y}`).join(" ")}
            fill={fill}
            stroke="none"
          />,
        );
      }
    }

    sketch.lines.forEach((line, i) => {
      const a = toPx(chart, series, line.a, candleTimes);
      const b = toPx(chart, series, line.b, candleTimes);
      if (!a || !b) return;
      const role = line.role ?? "channel";
      const isTarget = role === "target";
      const color = isTarget ? "rgba(56, 189, 248, 0.45)" : stroke;
      const structure = role === "channel" || role === "neck" || role === "pole";
      nodes.push(
        <line
          key={`ln-${i}`}
          x1={a.x}
          y1={a.y}
          x2={b.x}
          y2={b.y}
          stroke={color}
          strokeWidth={isTarget ? 1.35 : structure ? 1.25 : 1.05}
          strokeDasharray={structure || isTarget ? undefined : "4 4"}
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
            fill={color}
          />,
        );
      }
    });

    (sketch.anchors ?? []).forEach((pt, i) => {
      const p = toPx(chart, series, pt, candleTimes);
      if (!p) return;
      nodes.push(
        <circle key={`anc-${i}`} cx={p.x} cy={p.y} r={2.4} fill="none" stroke={stroke} strokeWidth={0.9} />,
      );
    });

    const w = chart.timeScale().width();
    (sketch.levels ?? []).forEach((lvl, i) => {
      if (lvl.role === "entry") return;
      const y = series.priceToCoordinate(lvl.price);
      if (y == null || !Number.isFinite(y)) return;
      const color = lvl.role === "tp" ? "rgba(52, 211, 153, 0.42)" : "rgba(248, 113, 113, 0.42)";
      nodes.push(
        <line
          key={`lvl-${i}`}
          x1={8}
          y1={y}
          x2={w - 8}
          y2={y}
          stroke={color}
          strokeWidth={1}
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

    if (sketch.label) {
      const first = sketch.lines[0] ? toPx(chart, series, sketch.lines[0].a, candleTimes) : null;
      if (first) {
        nodes.push(
          <text
            key="lbl"
            x={first.x + 6}
            y={first.y - 8}
            fill={stroke}
            fontSize={10}
            fontFamily="ui-sans-serif, system-ui"
            opacity={0.55}
          >
            {sketch.label}
          </text>,
        );
      }
    }

    return nodes.length > 0 ? nodes : null;
  }, [sketch, bias, chartRef, seriesRef, candles, layoutTick, chartReadyTick, paint]);

  if (!sketch) return null;

  return (
    <svg
      className={cn(
        "absolute inset-0 z-[35] overflow-visible pointer-events-none",
        dimmed && "opacity-45",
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
