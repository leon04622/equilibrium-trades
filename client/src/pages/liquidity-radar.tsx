import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Activity, ArrowDownToLine, ArrowUpToLine, BookOpen, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { SubscriptionGuard } from "@/components/SubscriptionGuard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { LiquidityBriefing, LiquidityRadarPayload } from "@shared/liquidity-radar";
import { shouldReplaceHeldRead } from "@shared/liquidity-radar";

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
    refetchInterval: 12_000,
    placeholderData: keepPreviousData,
  });

  const scanQuery = useQuery<{ markets: LiquidityRadarPayload[] }>({
    queryKey: ["/api/liquidity-radar/scan"],
    queryFn: async () => {
      const res = await fetch("/api/liquidity-radar/scan");
      if (!res.ok) throw new Error("Scan unavailable");
      return res.json();
    },
    refetchInterval: 20_000,
    placeholderData: keepPreviousData,
  });

  const payload = radarQuery.data;
  const report = payload?.report;
  const [heldRead, setHeldRead] = useState<{ coin: string; briefing: LiquidityBriefing; since: number } | null>(
    null,
  );

  useEffect(() => {
    const incoming = report?.briefing;
    if (!incoming) return;
    const now = Date.now();
    setHeldRead((prev) => {
      if (!prev || prev.coin !== coin) return { coin, briefing: incoming, since: now };
      if (!shouldReplaceHeldRead(prev.briefing, incoming, now - prev.since)) return prev;
      return { coin, briefing: incoming, since: now };
    });
  }, [coin, report?.briefing]);

  const briefing = heldRead?.coin === coin ? heldRead.briefing : report?.briefing;
  const ageSec = payload ? Math.max(0, Math.round((Date.now() - payload.updatedAt) / 1000)) : null;
  const squeeze = briefing?.squeezeCall ?? "none";
  const holdSec =
    heldRead?.coin === coin ? Math.max(0, Math.round((Date.now() - heldRead.since) / 1000)) : null;

  return (
    <div className="flex h-full min-h-[70vh] flex-col bg-[#0c1018]" data-testid="liquidity-radar-page">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-3">
          <BookOpen className="h-6 w-6 text-amber-300" />
          <div>
            <h1 className="flex items-center gap-2 font-display text-lg font-bold">
              Liquidity read
              <Badge variant="outline" className="border-amber-400/40 bg-amber-400/10 text-[10px] text-amber-200">
                One page
              </Badge>
            </h1>
            <p className="text-xs text-muted-foreground">
              The squeeze sheet — a thesis is held for about a minute unless the book reverses it.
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
          <Button variant="outline" size="icon" onClick={() => void radarQuery.refetch()} aria-label="Refresh read">
            <RefreshCw className={cn("h-4 w-4", radarQuery.isFetching && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-white/10 px-4 py-2">
        {(scanQuery.data?.markets ?? []).map((row) => (
          <button
            key={row.coin}
            type="button"
            onClick={() => setCoin(row.coin)}
            className={cn(
              "rounded-full border px-3 py-1 text-xs font-medium",
              row.coin === coin ? "border-amber-400/50 bg-amber-400/15 text-amber-100" : "border-white/10 text-muted-foreground",
            )}
            data-testid={`radar-scan-${row.coin}`}
          >
            {row.coin}
            <span className="ml-2 opacity-70">
              {row.report.briefing?.squeezeCall === "short_squeeze"
                ? "short sq"
                : row.report.briefing?.squeezeCall === "long_squeeze"
                  ? "long sq"
                  : "flat"}
            </span>
          </button>
        ))}
      </div>

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            {payload?.sources.hyperliquid ? "Live book" : "Waiting"}
            {ageSec != null ? ` · mid ${ageSec}s ago` : ""}
            {holdSec != null ? ` · thesis held ${holdSec}s` : ""}
          </span>
          <span className="font-mono">{report ? `${coin} ${formatPx(report.mid)}` : coin}</span>
        </div>

        <p
          className={cn(
            "font-display text-3xl font-bold leading-tight md:text-4xl",
            squeeze === "short_squeeze" ? "text-emerald-300" : squeeze === "long_squeeze" ? "text-red-300" : "text-foreground",
          )}
          data-testid="liquidity-briefing-headline"
        >
          {radarQuery.isError ? "Feed unavailable" : briefing?.headline ?? "Reading the book…"}
        </p>

        <div
          className={cn(
            "inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold",
            squeeze === "short_squeeze"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              : squeeze === "long_squeeze"
                ? "border-red-500/40 bg-red-500/10 text-red-200"
                : "border-white/15 bg-white/5",
          )}
          data-testid="liquidity-briefing-push"
        >
          {squeeze === "short_squeeze" ? (
            <>
              <ArrowUpToLine className="h-4 w-4" /> Short squeeze
            </>
          ) : squeeze === "long_squeeze" ? (
            <>
              <ArrowDownToLine className="h-4 w-4" /> Long squeeze
            </>
          ) : (
            "No clean squeeze"
          )}
        </div>

        <p
          className="text-xl leading-relaxed text-foreground/90 md:text-2xl"
          data-testid="liquidity-read-aloud"
        >
          {radarQuery.isError
            ? "Could not reach the liquidity feed."
            : briefing?.readAloud ?? "Waiting for the book…"}
        </p>
        <p className="text-sm text-muted-foreground" data-testid="radar-summary">
          Private stop tickets are not on the public book. This read infers where longs or shorts get squeezed from resting orders, round numbers, and crowding.
        </p>

        {briefing?.watch ? (
          <p className="border-l-2 border-amber-400/70 pl-4 text-base leading-relaxed text-amber-100">
            {briefing.watch}
          </p>
        ) : null}

        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-emerald-300">
              Above — hunt the shorts
            </p>
            <ul className="space-y-3">
              {(briefing?.buyStopsAbove ?? []).map((pocket) => (
                <li key={pocket.price} className="border-b border-white/10 pb-3">
                  <p className="font-mono text-lg">{formatPx(pocket.price)}</p>
                  <p className="text-sm text-muted-foreground">{pocket.reason}</p>
                </li>
              ))}
              {(briefing?.buyStopsAbove ?? []).length === 0 && (
                <li className="text-sm text-muted-foreground">No clear short-stop pocket yet.</li>
              )}
            </ul>
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-red-300">
              Below — hunt the longs
            </p>
            <ul className="space-y-3">
              {(briefing?.sellStopsBelow ?? []).map((pocket) => (
                <li key={pocket.price} className="border-b border-white/10 pb-3">
                  <p className="font-mono text-lg">{formatPx(pocket.price)}</p>
                  <p className="text-sm text-muted-foreground">{pocket.reason}</p>
                </li>
              ))}
              {(briefing?.sellStopsBelow ?? []).length === 0 && (
                <li className="text-sm text-muted-foreground">No clear long-stop pocket yet.</li>
              )}
            </ul>
          </div>
        </div>

        <Button asChild variant="secondary" className="mt-auto w-full sm:w-auto">
          <Link to="/heatmap">See it on the heatmap</Link>
        </Button>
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
