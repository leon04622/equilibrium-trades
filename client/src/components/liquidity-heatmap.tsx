import { useEffect, useRef, useState, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import {
  Info,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  Activity,
  Pause,
  Play,
  Lock,
  Flame,
  ZoomIn,
  ZoomOut,
  Crosshair,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Link } from "react-router-dom";
import { useBookmapFeed } from "@/hooks/use-bookmap-feed";
import type { HeatmapCell, StickyPriceWindow } from "@shared/heatmap-grid";
import { panPriceWindow, zoomPriceWindow } from "@shared/heatmap-grid";
import {
  BOOKMAP_INTERVALS,
  parseBookmapIntervalId,
  visibleTimeWindow,
  type BookmapIntervalId,
} from "@shared/bookmap-time";
import {
  BOOKMAP_PAD,
  bookmapHeatColor,
  buildSessionVolumeProfile,
  isPriceScaleX,
  maxHeatmapVolume,
  plotRightEdge,
  priceToY,
  timeToX,
  yToPrice,
} from "@/lib/bookmap-render";

type HeatmapData = HeatmapCell;

function zoomToRange(zoom: number): number {
  return 0.005 + ((zoom - 20) / 80) * 0.02;
}

interface OrderBookLevel {
  px: string;
  sz: string;
  n: number;
}

interface LiquidityHeatmapProps {
  coin: string;
  locked?: boolean;
  className?: string;
}

export function LiquidityHeatmap({ coin, locked = false, className }: LiquidityHeatmapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [zoom, setZoom] = useState([50]);
  const [intervalId, setIntervalId] = useState<BookmapIntervalId>(() => {
    try {
      return parseBookmapIntervalId(localStorage.getItem("eq_bookmap_interval"));
    } catch {
      return "15s";
    }
  });
  const [viewWindow, setViewWindow] = useState<StickyPriceWindow | null>(null);
  const [axisCursor, setAxisCursor] = useState<"crosshair" | "ns-resize" | "grab" | "grabbing">("crosshair");
  const [showCrosshair, setShowCrosshair] = useState(true);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    mode: "zoom" | "pan";
    startY: number;
    start: StickyPriceWindow;
  } | null>(null);
  const [scrollPosition, setScrollPosition] = useState(100);
  const [historyFrames, setHistoryFrames] = useState<HeatmapData[][][]>([]);
  const maxHistoryFrames = 300;
  const isLive = scrollPosition >= 95;
  const lastSnapshotTimeRef = useRef(0);
  const cssSizeRef = useRef({ w: 0, h: 0 });

  const {
    connected: feedConnected,
    feedSource,
    heatmap: heatmapData,
    meta: gridMeta,
    largeOrders,
    recentTrades,
    midPrice: feedMidPrice,
    liveBids,
    liveAsks,
    volumeDots,
  } = useBookmapFeed({
    coin,
    rangePct: zoomToRange(zoom[0]),
    intervalId,
    paused: isPaused,
    enabled: !locked,
    viewWindow,
  });

  const currentPrice = feedMidPrice;

  const displayHeatmap = (() => {
    if (isLive || historyFrames.length === 0) return heatmapData;
    const frameIndex = Math.floor((scrollPosition / 95) * historyFrames.length);
    return historyFrames[Math.min(frameIndex, historyFrames.length - 1)] || heatmapData;
  })();

  const { data: tickers = [] } = useQuery<any[]>({
    queryKey: ["/api/hyperliquid/tickers"],
    refetchInterval: 5000,
  });

  const { data: orderBook } = useQuery<{ coin: string; levels: OrderBookLevel[][] }>({
    queryKey: ["/api/hyperliquid/orderbook", coin],
    refetchInterval: 1500,
    enabled: liveBids.length === 0 && liveAsks.length === 0,
  });

  const currentTicker = tickers.find((t) => t.coin === coin);
  const tickerPrice = currentTicker ? parseFloat(currentTicker.markPx) : 0;
  const bids: OrderBookLevel[] =
    liveBids.length > 0
      ? liveBids.map((l) => ({ px: String(l.price), sz: String(l.size), n: 1 }))
      : orderBook?.levels?.[0] || [];
  const asks: OrderBookLevel[] =
    liveAsks.length > 0
      ? liveAsks.map((l) => ({ px: String(l.price), sz: String(l.size), n: 1 }))
      : orderBook?.levels?.[1] || [];

  useEffect(() => {
    setHistoryFrames([]);
    setScrollPosition(100);
    lastSnapshotTimeRef.current = 0;
    setViewWindow(null);
  }, [coin]);

  useEffect(() => {
    try {
      localStorage.setItem("eq_bookmap_interval", intervalId);
    } catch {
      /* ignore */
    }
  }, [intervalId]);

  useEffect(() => {
    if (isPaused || heatmapData.length === 0) return;
    const lastTime = heatmapData[heatmapData.length - 1]?.[0]?.time ?? 0;
    if (lastTime === lastSnapshotTimeRef.current) return;
    lastSnapshotTimeRef.current = lastTime;
    setHistoryFrames((prev) => {
      const next = [...prev, heatmapData];
      return next.length > maxHistoryFrames ? next.slice(-maxHistoryFrames) : next;
    });
  }, [heatmapData, isPaused]);

  const formatPrice = useCallback((p: number, tick = 1) => {
    if (tick > 0 && tick < 0.01) return p.toFixed(4);
    if (tick > 0 && tick < 1) return p.toFixed(2);
    if (p >= 1000) {
      const d = tick > 0 && tick < 5 ? 1 : 0;
      return p.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
    }
    if (p >= 1) return p.toFixed(2);
    return p.toFixed(4);
  }, []);

  const formatTime = useCallback((ts: number) => {
    const d = new Date(ts);
    const long = intervalId === "30m" || intervalId === "60m";
    return d.toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      ...(long ? {} : { second: "2-digit" as const }),
      hour12: false,
      timeZone: "Europe/London",
    });
  }, [intervalId]);

  const drawHeatmap = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = cssSizeRef.current.w || canvas.clientWidth;
    const height = cssSizeRef.current.h || canvas.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const meta = gridMeta;
    const heatEnd = plotRightEdge(width);

    ctx.fillStyle = "#0b1220";
    ctx.fillRect(0, 0, width, height);

    if (displayHeatmap.length === 0 || !meta) return;

    const columns = displayHeatmap.length;
    const rows = displayHeatmap[0]?.length || 0;
    if (rows === 0) return;

    const times = displayHeatmap.map((col) => col[0]?.time ?? 0);
    const intervalMs = BOOKMAP_INTERVALS.find((x) => x.id === intervalId)?.ms ?? 15_000;
    const rawMax = times[times.length - 1] ?? Date.now();
    const { minTime, maxTime } = visibleTimeWindow(rawMax, intervalMs);
    const maxVolume = maxHeatmapVolume(displayHeatmap);
    const heatBottom = height - BOOKMAP_PAD.bottom;
    const volTop = heatBottom + 2;
    const volBot = height - 16;

    const gridStep = Math.max(1, Math.floor(columns / 10));
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let col = 0; col < columns; col += gridStep) {
      const t = displayHeatmap[col][0]?.time ?? minTime;
      const x = timeToX(t, minTime, maxTime, width);
      ctx.beginPath();
      ctx.moveTo(x, BOOKMAP_PAD.top);
      ctx.lineTo(x, heatBottom);
      ctx.stroke();
    }

    // Frozen Bookmap heat bands (no decay trail)
    for (let col = 0; col < columns; col++) {
      const t0 = displayHeatmap[col][0]?.time ?? minTime;
      const t1 =
        col < columns - 1
          ? displayHeatmap[col + 1][0]?.time ?? t0 + 1
          : maxTime + Math.max(1, (maxTime - minTime) / Math.max(1, columns));
      const x0 = timeToX(t0, minTime, maxTime, width);
      const x1 = timeToX(t1, minTime, maxTime, width);
      const cellW = Math.max(1, x1 - x0);

      for (let row = 0; row < rows; row++) {
        const cell = displayHeatmap[col][row];
        const yTop = priceToY(cell.priceLevel + meta.binSize / 2, meta, height);
        const yBot = priceToY(cell.priceLevel - meta.binSize / 2, meta, height);
        const cellH = Math.max(1, yBot - yTop);
        const total = cell.totalVolume ?? cell.bidVolume + cell.askVolume;
        const intensity =
          maxVolume > 0 ? Math.log1p(total) / Math.log1p(maxVolume) : 0;
        ctx.fillStyle = bookmapHeatColor(intensity);
        ctx.fillRect(x0, yTop, cellW + 0.4, cellH + 0.4);
      }
    }

    const strokeBbo = (kind: "bid" | "ask", color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      let started = false;
      let prevY = 0;
      for (let col = 0; col < columns; col++) {
        let px = 0;
        for (const cell of displayHeatmap[col]) {
          if (kind === "bid") {
            if (cell.bidVolume > 0 && cell.priceLevel > px) px = cell.priceLevel;
          } else if (cell.askVolume > 0 && (px === 0 || cell.priceLevel < px)) {
            px = cell.priceLevel;
          }
        }
        if (!(px > 0)) continue;
        const t0 = displayHeatmap[col][0]?.time ?? minTime;
        const t1 =
          col < columns - 1
            ? displayHeatmap[col + 1][0]?.time ?? t0 + intervalMs
            : t0 + intervalMs;
        const x0 = timeToX(t0, minTime, maxTime, width);
        const x1 = timeToX(t1, minTime, maxTime, width);
        const y = priceToY(px, meta, height);
        if (!started) {
          ctx.moveTo(x0, y);
          started = true;
        } else {
          ctx.lineTo(x0, prevY);
          ctx.lineTo(x0, y);
        }
        ctx.lineTo(x1, y);
        prevY = y;
      }
      if (started) ctx.stroke();
    };
    strokeBbo("bid", "rgba(0, 210, 90, 0.92)");
    strokeBbo("ask", "rgba(255, 64, 64, 0.92)");

    const dots = volumeDots.filter(
      (d) => d.price >= meta.minPrice && d.price <= meta.maxPrice && d.total > 0,
    );
    const maxDot = dots.reduce((m, d) => Math.max(m, d.total), 0.0001);

    // Last price — thin white step through clustered VWAP
    if (dots.length >= 2) {
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      for (const d of dots) {
        const x = timeToX(d.time, minTime, maxTime, width);
        const y = priceToY(d.price, meta, height);
        if (x < BOOKMAP_PAD.left || x > heatEnd) continue;
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) ctx.stroke();
    }

    // Volume dots (Bookmap 3D bubbles, clustered by interval)
    for (const d of dots) {
      const orderY = priceToY(d.price, meta, height);
      const orderX = timeToX(d.time, minTime, maxTime, width);
      if (orderX < BOOKMAP_PAD.left || orderX > heatEnd) continue;
      const bubbleSize = Math.min(46, Math.max(5, 5 + Math.sqrt(d.total / maxDot) * 34));
      const buyFrac = d.total > 0 ? d.buySize / d.total : 0.5;

      ctx.save();
      ctx.globalAlpha = 0.88;
      const buyGrad = ctx.createRadialGradient(
        orderX - bubbleSize * 0.28,
        orderY - bubbleSize * 0.3,
        bubbleSize * 0.08,
        orderX,
        orderY,
        bubbleSize,
      );
      buyGrad.addColorStop(0, "rgba(210, 255, 240, 0.95)");
      buyGrad.addColorStop(0.35, "rgba(32, 196, 160, 0.9)");
      buyGrad.addColorStop(1, "rgba(8, 70, 60, 0.15)");
      const sellGrad = ctx.createRadialGradient(
        orderX - bubbleSize * 0.28,
        orderY - bubbleSize * 0.3,
        bubbleSize * 0.08,
        orderX,
        orderY,
        bubbleSize,
      );
      sellGrad.addColorStop(0, "rgba(255, 220, 200, 0.95)");
      sellGrad.addColorStop(0.35, "rgba(214, 64, 48, 0.92)");
      sellGrad.addColorStop(1, "rgba(70, 12, 10, 0.15)");

      ctx.beginPath();
      ctx.arc(orderX, orderY, bubbleSize, 0, Math.PI * 2);
      ctx.fillStyle = buyFrac >= 0.5 ? buyGrad : sellGrad;
      ctx.fill();

      if (buyFrac > 0.08 && buyFrac < 0.92) {
        ctx.beginPath();
        ctx.moveTo(orderX, orderY);
        ctx.arc(orderX, orderY, bubbleSize, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * buyFrac);
        ctx.closePath();
        ctx.fillStyle = buyGrad;
        ctx.fill();
      }
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.beginPath();
      ctx.arc(orderX, orderY, bubbleSize, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Volume bars (Bookmap bottom histogram)
    ctx.fillStyle = "rgba(8, 10, 14, 0.95)";
    ctx.fillRect(BOOKMAP_PAD.left, volTop, heatEnd - BOOKMAP_PAD.left, volBot - volTop);
    const barMax = dots.reduce((m, d) => Math.max(m, d.buySize + d.sellSize), 0);
    if (barMax > 0 && columns > 0) {
      const barH = volBot - volTop;
      for (let col = 0; col < columns; col++) {
        const t0 = displayHeatmap[col][0]?.time ?? minTime;
        const t1 =
          col < columns - 1
            ? displayHeatmap[col + 1][0]?.time ?? t0 + 1
            : maxTime + 1;
        const x0 = timeToX(t0, minTime, maxTime, width);
        const x1 = timeToX(t1, minTime, maxTime, width);
        const w = Math.max(1, x1 - x0 - 0.6);
        const midT = (t0 + t1) / 2;
        const dot = dots.reduce<(typeof dots)[0] | null>((best, d) => {
          if (!best) return d;
          return Math.abs(d.time - midT) < Math.abs(best.time - midT) ? d : best;
        }, null);
        if (!dot) continue;
        const buyH = (dot.buySize / barMax) * barH;
        const sellH = (dot.sellSize / barMax) * barH;
        ctx.fillStyle = "#21c17a";
        ctx.fillRect(x0, volBot - buyH, w, buyH);
        ctx.fillStyle = "#e23b3b";
        ctx.fillRect(x0, volBot - buyH - sellH, w, sellH);
      }
    }

    // Current order book (COB) — Bookmap-style histogram at the right of heat
    const cobX = heatEnd + 1;
    const cobW = BOOKMAP_PAD.cob - 4;
    const plotH = height - BOOKMAP_PAD.top - BOOKMAP_PAD.bottom;
    const cobH = Math.max(2, plotH / Math.max(1, rows) - 0.4);
    let cobMax = 0;
    for (const bid of bids) cobMax = Math.max(cobMax, parseFloat(bid.sz) || 0);
    for (const ask of asks) cobMax = Math.max(cobMax, parseFloat(ask.sz) || 0);
    ctx.fillStyle = "rgba(255,255,255,0.04)";
    ctx.fillRect(cobX, BOOKMAP_PAD.top, cobW, plotH);
    for (const ask of asks) {
      const px = parseFloat(ask.px);
      const sz = parseFloat(ask.sz);
      if (px < meta.minPrice || px > meta.maxPrice) continue;
      const y = priceToY(px, meta, height);
      const barW = cobMax > 0 ? (sz / cobMax) * cobW : 0;
      ctx.fillStyle = "rgba(255, 70, 70, 0.78)";
      ctx.fillRect(cobX, y - cobH / 2, barW, cobH);
    }
    for (const bid of bids) {
      const px = parseFloat(bid.px);
      const sz = parseFloat(bid.sz);
      if (px < meta.minPrice || px > meta.maxPrice) continue;
      const y = priceToY(px, meta, height);
      const barW = cobMax > 0 ? (sz / cobMax) * cobW : 0;
      ctx.fillStyle = "rgba(0, 200, 83, 0.78)";
      ctx.fillRect(cobX, y - cobH / 2, barW, cobH);
    }

    // SVP — session volume profile (green right / red left from axis)
    const svp = buildSessionVolumeProfile(recentTrades, meta, minTime, maxTime);
    const svpX = width - BOOKMAP_PAD.svp;
    const svpMid = width - BOOKMAP_PAD.priceAxis - BOOKMAP_PAD.svp / 2;
    let svpMax = 0;
    for (let i = 0; i < rows; i++) {
      svpMax = Math.max(svpMax, svp.buy[i] ?? 0, svp.sell[i] ?? 0);
    }
    const svpBarMax = (BOOKMAP_PAD.svp / 2) * 0.9;

    ctx.font = "8px monospace";
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.textAlign = "center";
    ctx.fillText("SVP", svpMid, BOOKMAP_PAD.top + 8);
    ctx.fillText("COB", cobX + cobW / 2, BOOKMAP_PAD.top + 8);

    for (let row = 0; row < rows; row++) {
      const cell = displayHeatmap[0][row];
      const yMid = priceToY(cell.priceLevel, meta, height);
      const buyW = svpMax > 0 ? ((svp.buy[row] ?? 0) / svpMax) * svpBarMax : 0;
      const sellW = svpMax > 0 ? ((svp.sell[row] ?? 0) / svpMax) * svpBarMax : 0;
      if (buyW > 0.5) {
        ctx.fillStyle = "rgba(0, 200, 83, 0.75)";
        ctx.fillRect(svpMid, yMid - 1, buyW, 2);
      }
      if (sellW > 0.5) {
        ctx.fillStyle = "rgba(255, 70, 70, 0.75)";
        ctx.fillRect(svpMid - sellW, yMid - 1, sellW, 2);
      }
    }

    // Price axis (right) + current price highlight
    const displayPrice = currentPrice || tickerPrice;
    const priceAxisX = width - BOOKMAP_PAD.priceAxis;

    ctx.fillStyle = "rgba(255,255,255,0.4)";
    ctx.font = "9px monospace";
    ctx.textAlign = "left";
    for (let i = 0; i <= 10; i++) {
      const p = meta.minPrice + ((meta.maxPrice - meta.minPrice) * i) / 10;
      const y = priceToY(p, meta, height);
      ctx.fillText(formatPrice(p, meta.binSize), priceAxisX + 4, y + 3);
      ctx.strokeStyle = "rgba(255,255,255,0.03)";
      ctx.beginPath();
      ctx.moveTo(BOOKMAP_PAD.left, y);
      ctx.lineTo(heatEnd, y);
      ctx.stroke();
    }

    if (displayPrice >= meta.minPrice && displayPrice <= meta.maxPrice) {
      const priceY = priceToY(displayPrice, meta, height);

      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(BOOKMAP_PAD.left, priceY);
      ctx.lineTo(heatEnd + cobW, priceY);
      ctx.stroke();
      ctx.setLineDash([]);

      const label = formatPrice(displayPrice, meta.binSize);
      ctx.font = "bold 10px monospace";
      const tw = ctx.measureText(label).width + 10;
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(priceAxisX, priceY - 9, tw, 18);
      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      ctx.fillText(label, priceAxisX + 5, priceY + 4);
    }

    // Time axis
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.font = "9px monospace";
    for (let i = 0; i <= 5; i++) {
      const t = minTime + ((maxTime - minTime) * i) / 5;
      const x = timeToX(t, minTime, maxTime, width);
      ctx.fillText(formatTime(t), x, height - 6);
    }

    if (showCrosshair && mousePos && mousePos.x > BOOKMAP_PAD.left && mousePos.x < heatEnd) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(BOOKMAP_PAD.left, mousePos.y);
      ctx.lineTo(heatEnd, mousePos.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(mousePos.x, BOOKMAP_PAD.top);
      ctx.lineTo(mousePos.x, heatBottom);
      ctx.stroke();
      ctx.setLineDash([]);

      const hoverPrice = yToPrice(mousePos.y, meta, height);
      const plotW = heatEnd - BOOKMAP_PAD.left;
      const hoverT =
        plotW > 0
          ? minTime + ((mousePos.x - BOOKMAP_PAD.left) / plotW) * Math.max(1, maxTime - minTime)
          : maxTime;
      let nearestDot = dots[0];
      for (const d of dots) {
        if (!nearestDot || Math.abs(d.time - hoverT) < Math.abs(nearestDot.time - hoverT)) nearestDot = d;
      }
      const lines = [
        formatTime(hoverT),
        `${formatPrice(hoverPrice)}`,
        nearestDot
          ? `Vol ${nearestDot.total.toFixed(3)}  ${nearestDot.buySize >= nearestDot.sellSize ? "BID" : "ASK"}`
          : "",
      ].filter(Boolean);
      ctx.font = "10px monospace";
      const tw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
      const boxX = Math.min(mousePos.x + 12, heatEnd - tw - 4);
      const boxY = Math.max(BOOKMAP_PAD.top + 4, mousePos.y - 48);
      ctx.fillStyle = "rgba(12, 16, 22, 0.92)";
      ctx.strokeStyle = "rgba(255,255,255,0.2)";
      ctx.lineWidth = 1;
      ctx.fillRect(boxX, boxY, tw, 44);
      ctx.strokeRect(boxX, boxY, tw, 44);
      ctx.fillStyle = "#e8eef6";
      ctx.textAlign = "left";
      lines.forEach((line, i) => ctx.fillText(line, boxX + 8, boxY + 14 + i * 13));
    }
  }, [
    displayHeatmap,
    gridMeta,
    largeOrders,
    recentTrades,
    volumeDots,
    intervalId,
    currentPrice,
    tickerPrice,
    showCrosshair,
    mousePos,
    bids,
    asks,
    formatPrice,
    formatTime,
  ]);

  useEffect(() => {
    drawHeatmap();
  }, [drawHeatmap]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resizeObserver = new ResizeObserver(() => {
      const parent = canvas.parentElement;
      if (parent) {
        const dpr = window.devicePixelRatio || 1;
        const w = parent.clientWidth;
        const h = parent.clientHeight;
        cssSizeRef.current = { w, h };
        canvas.width = Math.max(1, Math.floor(w * dpr));
        canvas.height = Math.max(1, Math.floor(h * dpr));
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        drawHeatmap();
      }
    });

    if (canvas.parentElement) {
      resizeObserver.observe(canvas.parentElement);
    }
    return () => resizeObserver.disconnect();
  }, [drawHeatmap]);

  const applyPointerWindow = useCallback(
    (mode: "zoom" | "pan", start: StickyPriceWindow, startY: number, y: number) => {
      const meta = gridMeta;
      const height = cssSizeRef.current.h;
      if (!meta || height <= 0) return;
      const mid = meta.midPrice || (start.minPrice + start.maxPrice) / 2;
      if (mode === "zoom") {
        const factor = Math.exp((y - startY) / 150);
        const anchor = yToPrice(startY, { ...meta, ...start }, height);
        setViewWindow(zoomPriceWindow(start, factor, anchor, mid));
        return;
      }
      const startPx = yToPrice(startY, { ...meta, minPrice: start.minPrice, maxPrice: start.maxPrice }, height);
      const nowPx = yToPrice(y, { ...meta, minPrice: start.minPrice, maxPrice: start.maxPrice }, height);
      setViewWindow(panPriceWindow(start, startPx - nowPx, mid));
    },
    [gridMeta],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const meta = gridMeta;
    if (!canvas || !meta) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const start = viewWindow ?? { minPrice: meta.minPrice, maxPrice: meta.maxPrice };
    const width = cssSizeRef.current.w || rect.width;
    const mode: "zoom" | "pan" = isPriceScaleX(x, width) ? "zoom" : "pan";
    dragRef.current = { mode, startY: y, start };
    canvas.setPointerCapture(e.pointerId);
    setAxisCursor("grabbing");
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setMousePos({ x, y });
    const drag = dragRef.current;
    if (drag) {
      applyPointerWindow(drag.mode, drag.start, drag.startY, y);
      return;
    }
    const width = cssSizeRef.current.w || rect.width;
    if (isPriceScaleX(x, width)) setAxisCursor("ns-resize");
    else setAxisCursor("grab");
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    const canvas = canvasRef.current;
    if (canvas) {
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    const rect = canvas?.getBoundingClientRect();
    const width = cssSizeRef.current.w || rect?.width || 0;
    const x = rect ? e.clientX - rect.left : 0;
    setAxisCursor(isPriceScaleX(x, width) ? "ns-resize" : "grab");
  };

  const handleDoubleClick = () => {
    setViewWindow(null);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const meta = gridMeta;
      if (!meta) return;
      const rect = canvas.getBoundingClientRect();
      const y = ev.clientY - rect.top;
      const height = cssSizeRef.current.h || canvas.clientHeight;
      const start = viewWindow ?? { minPrice: meta.minPrice, maxPrice: meta.maxPrice };
      const factor = ev.deltaY > 0 ? 1.14 : 0.88;
      const anchor = yToPrice(y, { ...meta, minPrice: start.minPrice, maxPrice: start.maxPrice }, height);
      const mid = meta.midPrice || (start.minPrice + start.maxPrice) / 2;
      setViewWindow(zoomPriceWindow(start, factor, anchor, mid));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [gridMeta, viewWindow]);

  if (locked) {
    return (
      <Card className={cn("overflow-hidden", className)} data-testid="liquidity-heatmap">
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-display flex items-center gap-2">
            <Flame className="h-4 w-4 text-warning" />
            Liquidity Heatmap
          </CardTitle>
        </CardHeader>
        <CardContent className="relative h-64">
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-background/80 backdrop-blur-sm">
            <Lock className="h-8 w-8 text-muted-foreground mb-3" />
            <p className="text-sm font-medium mb-1">Unlock Bookmap-style Heatmap</p>
            <Link to="/">
              <Button size="sm">Upgrade to Elite</Button>
            </Link>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className={cn("flex flex-col h-full bg-[#0c0c0c]", className)} data-testid="liquidity-heatmap">
      {/* Top toolbar + Bookmap color scale */}
      <div className="flex items-center gap-3 px-3 py-1.5 bg-[#161616] border-b border-[#2a2a2a]">
        <Badge
          variant={feedConnected ? (isLive ? "default" : "secondary") : "destructive"}
          className="text-xs shrink-0"
        >
          <Activity className="h-3 w-3 mr-1" />
          {!feedConnected
            ? "Connecting..."
            : isLive
              ? feedSource === "hyperliquid"
                ? "LIVE"
                : "LIVE (REST)"
              : "HISTORY"}
        </Badge>
        <span className="text-xs font-mono text-white/80 shrink-0">
          {coin}-USDC:PERP
        </span>
        <div className="flex items-center gap-0.5 overflow-x-auto max-w-[min(100%,28rem)] shrink-0">
          {BOOKMAP_INTERVALS.map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => setIntervalId(tf.id)}
              className={cn(
                "h-6 min-w-[2.1rem] rounded px-1.5 text-[10px] font-mono",
                intervalId === tf.id
                  ? "bg-amber-400/90 text-black"
                  : "text-white/55 hover:bg-white/10",
              )}
              data-testid={`bookmap-interval-${tf.id}`}
            >
              {tf.label}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-white/45 hidden xl:inline">
          {intervalId} columns · drag price axis to zoom
        </span>
        {(currentPrice || tickerPrice) > 0 && (
          <span className="text-xs font-mono text-red-400 shrink-0">
            {formatPrice(currentPrice || tickerPrice)}
          </span>
        )}

        <div className="flex-1 flex items-center gap-2 min-w-0 px-2">
          <span className="text-[9px] text-white/40 shrink-0 hidden sm:inline">Low</span>
          <div
            className="flex-1 h-2.5 rounded-sm border border-white/10"
            style={{
              background:
                "linear-gradient(90deg, #0a1628 0%, #0e7490 22%, #22d3ee 40%, #eab308 62%, #f97316 82%, #dc2626 100%)",
            }}
            title="Liquidity intensity"
          />
          <span className="text-[9px] text-white/40 shrink-0 hidden sm:inline">High</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className={cn("h-7 w-7", showCrosshair && "bg-white/10")}
            onClick={() => setShowCrosshair(!showCrosshair)}
          >
            <Crosshair className="h-3.5 w-3.5 text-white/70" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setIsPaused(!isPaused)}
          >
            {isPaused ? (
              <Play className="h-3.5 w-3.5 text-white/70" />
            ) : (
              <Pause className="h-3.5 w-3.5 text-white/70" />
            )}
          </Button>
          <ZoomOut className="h-3 w-3 text-white/40" />
          <Slider
            value={zoom}
            onValueChange={(v) => {
              setZoom(v);
              setViewWindow(null);
            }}
            min={20}
            max={100}
            className="w-16"
          />
          <ZoomIn className="h-3 w-3 text-white/40" />
          {viewWindow && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[10px] text-amber-300"
              onClick={() => setViewWindow(null)}
            >
              Reset zoom
            </Button>
          )}
        </div>
      </div>

      {/* Timeline */}
      <div className="h-5 bg-[#111] border-b border-[#2a2a2a] flex items-center gap-2 px-3">
        <input
          type="range"
          min={0}
          max={100}
          value={scrollPosition}
          onChange={(e) => setScrollPosition(parseInt(e.target.value))}
          className="flex-1 h-1 bg-white/15 rounded appearance-none cursor-pointer [&::-webkit-slider-thumb]:h-2.5 [&::-webkit-slider-thumb]:w-2.5 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-amber-400 [&::-webkit-slider-thumb]:appearance-none"
        />
        <span className={cn("text-[9px] font-mono min-w-[44px] text-right", isLive ? "text-amber-400" : "text-white/50")}>
          {isLive ? "LIVE" : `${Math.round(((100 - scrollPosition) / 100) * 5)}m`}
        </span>
        {!isLive && (
          <Button variant="ghost" size="sm" className="h-4 px-1.5 text-[9px] text-amber-400" onClick={() => setScrollPosition(100)}>
            Live
          </Button>
        )}
      </div>

      <div className="flex-1 flex min-h-0">
        <div className="flex-1 relative min-w-0">
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full touch-none"
            style={{ cursor: axisCursor }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            onPointerLeave={() => {
              if (!dragRef.current) setMousePos(null);
            }}
            data-testid="canvas-heatmap"
          />

          {!feedConnected && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0c0c0c]/92 z-10">
              <div className="text-center">
                <Activity className="h-10 w-10 mx-auto text-white/25 mb-2 animate-pulse" />
                <p className="text-sm text-white/50">Connecting to Hyperliquid…</p>
              </div>
            </div>
          )}

          {heatmapData.length === 0 && feedConnected && (
            <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
              <p className="text-sm text-white/40">Building liquidity history…</p>
            </div>
          )}
        </div>

        {/* Trade tape */}
        <div className="w-44 shrink-0 bg-[#0c0c0c] border-l border-[#2a2a2a] flex flex-col hidden md:flex">
          <div className="px-2 py-1.5 border-b border-[#2a2a2a] text-[10px] font-semibold text-white/60 flex items-center gap-1">
            <AlertTriangle className="h-3 w-3 text-amber-400" />
            Trades
          </div>
          <ScrollArea className="flex-1">
            <div className="p-1.5 space-y-0.5">
              {recentTrades.length === 0 ? (
                <p className="text-[10px] text-white/30 text-center py-4">Waiting for trades…</p>
              ) : (
                recentTrades
                  .slice()
                  .reverse()
                  .slice(0, 24)
                  .map((t, i) => (
                    <div
                      key={`${t.timestamp}-${i}`}
                      className={cn(
                        "flex justify-between gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono",
                        t.side === "bid" ? "text-green-400" : "text-red-400",
                      )}
                    >
                      <span>{formatPrice(t.price)}</span>
                      <span className="text-white/50">{t.size.toFixed(3)}</span>
                    </div>
                  ))
              )}
            </div>
          </ScrollArea>
          <div className="p-2 border-t border-[#2a2a2a] space-y-1 text-[9px] text-white/45">
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full bg-green-400/80" />
              Buy aggressor
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-2 w-2 rounded-full bg-red-400/80" />
              Sell aggressor
            </div>
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-5 rounded-sm bg-gradient-to-r from-[#0a1628] to-[#dc2626]" />
              Resting liquidity
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
