import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { IChartApi, ISeriesApi, Time } from "lightweight-charts";
import type { PatternSketch, PatternSketchPoint } from "@shared/pattern-sketch";
import type { OutlineCandle } from "@/lib/pattern-outline-from-candles";

type Bias = "bullish" | "bearish" | "neutral";

function strokeForBias(bias: Bias): string {
  if (bias === "bullish") return "rgba(56, 189, 248, 0.9)";
  if (bias === "bearish") return "rgba(96, 165, 250, 0.92)";
  return "rgba(148, 163, 184, 0.88)";
}

function fillForBias(bias: Bias): string {
  if (bias === "bullish") return "rgba(56, 189, 248, 0.12)";
  if (bias === "bearish") return "rgba(59, 130, 246, 0.12)";
  return "rgba(148, 163, 184, 0.1)";
}

function toPx(
  chart: IChartApi,
  series: ISeriesApi<"Candlestick">,
  pt: PatternSketchPoint,
): { x: number; y: number } | null {
  const x = chart.timeScale().timeToCoordinate(pt.time as Time);
  const y = series.priceToCoordinate(pt.price);
  if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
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
    const server = serverSketch && serverSketch.lines.length >= 2 ? serverSketch : null;
    if (server) return server;
    return null;
  }, [serverSketch]);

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
    const stroke = strokeForBias(bias);
    const fill = fillForBias(bias);
    const nodes: ReactNode[] = [];

    if (sketch.fill && sketch.fill.length >= 3) {
      const pxs = sketch.fill.map((p) => toPx(chart, series, p)).filter(Boolean) as { x: number; y: number }[];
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
      const a = toPx(chart, series, line.a);
      const b = toPx(chart, series, line.b);
      if (!a || !b) return;
      const role = line.role ?? "channel";
      const color = role === "target" ? "rgba(56, 189, 248, 0.95)" : stroke;
      const structure = role === "channel" || role === "neck" || role === "pole";
      nodes.push(
        <line
          key={`ln-${i}`}
          x1={a.x}
          y1={a.y}
          x2={b.x}
          y2={b.y}
          stroke={color}
          strokeWidth={structure ? 2.1 : 1.7}
          strokeDasharray={structure ? undefined : "4 4"}
          strokeLinecap="round"
        />,
      );
    });

    (sketch.anchors ?? []).forEach((pt, i) => {
      const p = toPx(chart, series, pt);
      if (!p) return;
      nodes.push(
        <circle key={`anc-${i}`} cx={p.x} cy={p.y} r={3.5} fill="none" stroke={stroke} strokeWidth={1.4} />,
      );
    });

    const w = chart.timeScale().width();
    const lastChannel = [...sketch.lines].reverse().find((ln) => ln.role === "channel" || ln.role === "neck") ?? sketch.lines[sketch.lines.length - 1];
    const origin = lastChannel ? toPx(chart, series, lastChannel.b) : null;
    const x1 = origin ? origin.x : Math.max(w * 0.62, 40);
    const x2 = Math.min(w - 8, x1 + 90);
    (sketch.levels ?? []).forEach((lvl, i) => {
      const y = series.priceToCoordinate(lvl.price);
      if (y == null || !Number.isFinite(y)) return;
      const color =
        lvl.role === "tp" ? "rgba(52, 211, 153, 0.95)" : lvl.role === "sl" ? "rgba(248, 113, 113, 0.95)" : "rgba(250, 204, 21, 0.9)";
      nodes.push(
        <line
          key={`lvl-${i}`}
          x1={x1}
          y1={y}
          x2={x2}
          y2={y}
          stroke={color}
          strokeWidth={lvl.role === "entry" ? 1.1 : 1.6}
          strokeDasharray={lvl.role === "entry" ? "3 5" : "6 4"}
        />,
        <text
          key={`lvl-lbl-${i}`}
          x={x2}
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
      const first = sketch.lines[0] ? toPx(chart, series, sketch.lines[0].a) : null;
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
  }, [sketch, bias, chartRef, seriesRef, layoutTick, chartReadyTick, paint]);

  if (!sketch) return null;

  return (
    <svg
      className="absolute inset-0 z-[35] overflow-visible pointer-events-none"
      width="100%"
      height="100%"
      data-testid="pattern-ai-outline"
      aria-hidden
    >
      {svg}
    </svg>
  );
}
