import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpToLine,
  Radar,
  RefreshCw,
} from "lucide-react";
import { Link } from "react-router-dom";
import { SubscriptionGuard } from "@/components/SubscriptionGuard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { LiquidityRadarPayload, LiquidityWall, RadarEvent } from "@shared/liquidity-radar";

interface Ticker {
  coin: string;
  markPx: string;
  isSpot?: boolean;
}

function formatPx(price: number): string {
  if (price >= 1000) return price.toLocaleString(undefined, { maximumFractionDigits: 1 });
  if (price >= 1) return price.toFixed(2);
  return price.toFixed(5);
}

function formatFunding(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return "—";
  return `${(rate * 100).toFixed(4)}%`;
}

function statusTone(status: LiquidityWall["status"]): string {
  if (status === "imminent") return "text-amber-400 border-amber-400/40 bg-amber-400/10";
  if (status === "thinning") return "text-orange-300 border-orange-300/30 bg-orange-300/10";
  if (status === "pulled") return "text-white/40 border-white/15 bg-white/5";
  return "text-cyan-300 border-cyan-300/25 bg-cyan-300/10";
}

function urgencyTone(urgency: RadarEvent["urgency"]): string {
  if (urgency === "now") return "bg-red-500/20 text-red-300 border-red-500/40";
  if (urgency === "soon") return "bg-amber-500/20 text-amber-200 border-amber-500/40";
  return "bg-white/5 text-white/70 border-white/15";
}

function RadarContent() {
  const [coin, setCoin] = useState("BTC");

  const { data: tickers = [] } = useQuery<Ticker[]>({
    queryKey: ["/api/hyperliquid/tickers"],
    refetchInterval: 12_000,
  });

  const perpTickers = tickers.filter((t) => !t.isSpot).slice(0, 40);

  const radarQuery = useQuery<LiquidityRadarPayload>({
    queryKey: ["/api/liquidity-radar", coin],
    queryFn: async () => {
      const res = await fetch(`/api/liquidity-radar?coin=${encodeURIComponent(coin)}`);
      if (!res.ok) throw new Error("Radar unavailable");
      return res.json();
    },
    refetchInterval: 3000,
  });

  const scanQuery = useQuery<{ markets: LiquidityRadarPayload[] }>({
    queryKey: ["/api/liquidity-radar/scan"],
    queryFn: async () => {
      const res = await fetch("/api/liquidity-radar/scan");
      if (!res.ok) throw new Error("Scan unavailable");
      return res.json();
    },
    refetchInterval: 5000,
  });

  const payload = radarQuery.data;
  const report = payload?.report;
  const ageSec = payload ? Math.max(0, Math.round((Date.now() - payload.updatedAt) / 1000)) : null;

  return (
    <div className="flex h-full min-h-[70vh] flex-col" data-testid="liquidity-radar-page">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <Radar className="h-6 w-6 text-cyan-400" />
          <div>
            <h1 className="flex items-center gap-2 font-display text-lg font-bold">
              Liquidity report
              <Badge variant="outline" className="border-cyan-400/40 bg-cyan-400/10 text-[10px] text-cyan-300">
                Live reading
              </Badge>
            </h1>
            <p className="text-xs text-muted-foreground">
              Where the tape is likely to be pushed next, from resting orders and inferred stop-loss pockets. Refreshes every few seconds.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Select value={coin} onValueChange={setCoin}>
            <SelectTrigger className="w-40" data-testid="select-radar-coin">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(perpTickers.length > 0 ? perpTickers : [{ coin: "BTC" }, { coin: "ETH" }, { coin: "SOL" }]).map(
                (ticker) => (
                  <SelectItem key={ticker.coin} value={ticker.coin}>
                    {ticker.coin}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" onClick={() => void radarQuery.refetch()} aria-label="Refresh radar">
            <RefreshCw className={cn("h-4 w-4", radarQuery.isFetching && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="grid gap-3 border-b px-4 py-3 md:grid-cols-3">
        {(scanQuery.data?.markets ?? []).map((row) => {
          const lead = row.report.events[0];
          return (
            <button
              key={row.coin}
              type="button"
              onClick={() => setCoin(row.coin)}
              className={cn(
                "rounded-xl border px-3 py-2 text-left transition",
                row.coin === coin ? "border-cyan-400/50 bg-cyan-400/10" : "border-border bg-card hover:bg-muted/40",
              )}
              data-testid={`radar-scan-${row.coin}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold">{row.coin}</span>
                <Badge variant="outline" className="text-[10px]">
                  {row.report.squeeze === "balanced" ? "Balanced" : row.report.squeeze.replace("_", " ")}
                </Badge>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                {lead?.title ?? row.report.summary}
              </p>
            </button>
          );
        })}
      </div>

      <div className="grid flex-1 gap-4 p-4 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <Card className="border-cyan-400/20 bg-gradient-to-br from-cyan-400/5 to-transparent">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-base">
                <span data-testid="liquidity-briefing-headline">
                  {radarQuery.isError
                    ? "Feed unavailable"
                    : report?.briefing.headline ?? "Reading the book…"}
                </span>
                <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
                  <Activity className="h-3.5 w-3.5" />
                  {payload?.sources.hyperliquid ? "HL live" : "HL waiting"}
                  {payload?.sources.binance ? " · Binance" : ""}
                  {payload?.sources.bybit ? " · Bybit" : ""}
                  {payload?.sources.okx ? " · OKX" : ""}
                  {ageSec != null ? ` · ${ageSec}s ago` : ""}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm leading-relaxed text-muted-foreground" data-testid="radar-summary">
                {radarQuery.isError
                  ? "Could not reach the liquidity feed."
                  : "This is a briefing, not a signal. Private stop orders are not visible — pockets below are inferred from the book and crowding."}
              </p>
              <div
                className={cn(
                  "rounded-xl border px-3 py-2 text-sm font-medium",
                  report?.briefing.push === "up"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                    : report?.briefing.push === "down"
                      ? "border-red-500/40 bg-red-500/10 text-red-200"
                      : "border-border bg-background/50 text-foreground",
                )}
                data-testid="liquidity-briefing-push"
              >
                {report?.briefing.push === "up"
                  ? "Bias: push up"
                  : report?.briefing.push === "down"
                    ? "Bias: push down"
                    : "Bias: two-sided"}
              </div>
              <article className="space-y-3 text-[15px] leading-relaxed" data-testid="liquidity-briefing">
                {(report?.briefing.paragraphs ?? []).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
              </article>
              {report?.briefing.watch ? (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm leading-relaxed text-amber-100">
                  {report.briefing.watch}
                </p>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-red-300">Sell stops below (longs)</p>
                  <ul className="mt-2 space-y-2 text-sm">
                    {(report?.briefing.sellStopsBelow ?? []).map((pocket) => (
                      <li key={pocket.price}>
                        <span className="font-mono">{formatPx(pocket.price)}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{pocket.reason}</span>
                      </li>
                    ))}
                    {(report?.briefing.sellStopsBelow ?? []).length === 0 && (
                      <li className="text-xs text-muted-foreground">No clear sell-stop pocket yet.</li>
                    )}
                  </ul>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300">Buy stops above (shorts)</p>
                  <ul className="mt-2 space-y-2 text-sm">
                    {(report?.briefing.buyStopsAbove ?? []).map((pocket) => (
                      <li key={pocket.price}>
                        <span className="font-mono">{formatPx(pocket.price)}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{pocket.reason}</span>
                      </li>
                    ))}
                    {(report?.briefing.buyStopsAbove ?? []).length === 0 && (
                      <li className="text-xs text-muted-foreground">No clear buy-stop pocket yet.</li>
                    )}
                  </ul>
                </div>
              </div>
              <div className="space-y-2">
                {(report?.events ?? []).map((event, i) => (
                  <div
                    key={`${event.kind}-${i}`}
                    className="flex items-start justify-between gap-3 rounded-lg border border-border/70 bg-background/60 px-3 py-2"
                    data-testid={`radar-event-${event.kind}`}
                  >
                    <div>
                      <p className="text-sm font-medium">{event.title}</p>
                      <p className="text-xs text-muted-foreground">{event.detail}</p>
                      {event.price != null && (
                        <p className="mt-1 font-mono text-xs text-foreground/80">Level {formatPx(event.price)}</p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant="outline" className={cn("text-[10px]", urgencyTone(event.urgency))}>
                        {event.urgency}
                      </Badge>
                      <span className="text-[10px] text-muted-foreground">
                        {Math.round(event.confidence * 100)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Resting levels</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="pb-2 font-medium">Side</th>
                      <th className="pb-2 font-medium">Price</th>
                      <th className="pb-2 font-medium">Size</th>
                      <th className="pb-2 font-medium">Distance</th>
                      <th className="pb-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(report?.walls ?? []).map((wall) => (
                      <tr key={`${wall.side}-${wall.price}`} className="border-t border-border/50 font-mono">
                        <td className="py-1.5">
                          <span className={wall.side === "bid" ? "text-emerald-400" : "text-red-400"}>
                            {wall.side === "bid" ? "BID" : "ASK"}
                          </span>
                        </td>
                        <td className="py-1.5">{formatPx(wall.price)}</td>
                        <td className="py-1.5">{wall.size.toFixed(3)}</td>
                        <td className="py-1.5">
                          {wall.distanceBps >= 0 ? "+" : ""}
                          {wall.distanceBps.toFixed(1)} bps
                        </td>
                        <td className="py-1.5">
                          <Badge variant="outline" className={cn("text-[10px] uppercase", statusTone(wall.status))}>
                            {wall.status}
                            {wall.sizeChangePct != null ? ` ${wall.sizeChangePct.toFixed(0)}%` : ""}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {(report?.walls ?? []).length === 0 && (
                  <p className="py-6 text-center text-xs text-muted-foreground">Waiting for concentrated size…</p>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Squeeze board</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between rounded-lg border px-3 py-2">
                <span className="text-muted-foreground">Bias</span>
                <span className="font-medium capitalize">
                  {report?.squeeze.replace("_", " ") ?? "—"}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border p-2">
                  <p className="text-muted-foreground">HL funding</p>
                  <p className="mt-1 font-mono">{formatFunding(payload?.venue.hyperliquidFunding ?? null)}</p>
                </div>
                <div className="rounded-lg border p-2">
                  <p className="text-muted-foreground">HL open interest</p>
                  <p className="mt-1 font-mono">
                    {payload?.venue.hyperliquidOpenInterest?.toLocaleString(undefined, { maximumFractionDigits: 0 }) ?? "—"}
                  </p>
                </div>
                <div className="rounded-lg border p-2">
                  <p className="text-muted-foreground">CEX long/short</p>
                  <p className="mt-1 font-mono">
                    {payload?.venue.binanceLongShortRatio?.toFixed(3) ?? "—"}
                  </p>
                </div>
                <div className="rounded-lg border p-2">
                  <p className="text-muted-foreground">CEX taker B/S</p>
                  <p className="mt-1 font-mono">
                    {payload?.venue.binanceTakerBuySellRatio?.toFixed(3) ?? "—"}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <ArrowUpToLine className="mt-0.5 h-4 w-4 text-emerald-400" />
                Short squeeze: shorts crowded, offers thinning, buyers lifting.
              </div>
              <div className="flex items-start gap-2 text-xs text-muted-foreground">
                <ArrowDownToLine className="mt-0.5 h-4 w-4 text-red-400" />
                Long squeeze: longs crowded, bids thinning, sellers hitting.
              </div>
              <Button asChild variant="secondary" className="w-full">
                <Link to="/heatmap">Open Bookmap heatmap</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function LiquidityRadarPage() {
  return (
    <SubscriptionGuard>
      <RadarContent />
    </SubscriptionGuard>
  );
}
