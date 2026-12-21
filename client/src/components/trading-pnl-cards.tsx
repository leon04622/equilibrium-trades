import { useMemo } from "react";
import { useTrading, type Position } from "@/lib/trading-context";
import { useDemoAccountState } from "@/lib/use-demo-chart-overlay";
import { tradableCollateralUsd } from "@/lib/hl-unified-funding";
import { cn } from "@/lib/utils";

function formatUsd(v: number): string {
  if (!Number.isFinite(v)) return "$0.00";
  const abs = Math.abs(v);
  if (abs >= 1000) {
    return `$${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `$${abs.toFixed(2)}`;
}

function formatSignedUsd(v: number): string {
  if (!Number.isFinite(v) || Math.abs(v) < 1e-8) return "$0.00";
  const sign = v > 0 ? "+" : v < 0 ? "-" : "";
  return `${sign}${formatUsd(v)}`;
}

function formatSignedPct(v: number): string {
  if (!Number.isFinite(v)) return "0.00%";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

const PNL_SCALE_WIN = "/branding/pnl-scale-winning.jpg";
const PNL_SCALE_LOSS = "/branding/pnl-scale-losing.jpg";

type PnlCardProps = {
  label: string;
  value: string;
  sub?: string;
  tone: "profit" | "loss" | "neutral";
  className?: string;
};

function PnlCard({ label, value, sub, tone, className }: PnlCardProps) {
  return (
    <div
      className={cn(
        "flex min-w-[7.5rem] flex-1 flex-col gap-0.5 rounded-lg border px-2.5 py-2 sm:min-w-[8.5rem] sm:px-3",
        tone === "profit" && "border-bullish/25 bg-bullish/5",
        tone === "loss" && "border-bearish/25 bg-bearish/5",
        tone === "neutral" && "border-border/80 bg-muted/20",
        className,
      )}
    >
      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <span
        className={cn(
          "font-mono text-base font-bold tabular-nums sm:text-lg",
          tone === "profit" && "text-bullish",
          tone === "loss" && "text-bearish",
          tone === "neutral" && "text-foreground",
        )}
      >
        {value}
      </span>
      {sub ? <span className="text-[10px] text-muted-foreground tabular-nums">{sub}</span> : null}
    </div>
  );
}

function ScaleTradeCard({
  tone,
  amount,
  sub,
  testId,
}: {
  tone: "profit" | "loss" | "neutral";
  amount: string;
  sub?: string;
  testId: string;
}) {
  const src = tone === "loss" ? PNL_SCALE_LOSS : PNL_SCALE_WIN;
  const winning = tone !== "loss";
  return (
    <div
      data-testid={testId}
      className={cn(
        "relative min-h-[7.25rem] min-w-[16rem] flex-[2.2] overflow-hidden rounded-lg border",
        winning ? "border-emerald-400/35" : "border-rose-400/35",
      )}
    >
      <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover object-right" />
      <div className="absolute inset-y-0 left-0 z-10 flex w-[42%] min-w-[9.5rem] flex-col justify-center bg-[#071018]/88 px-3 py-2">
        <span className="text-[9px] font-semibold tracking-[0.22em] text-white/70">EQUILIBRIUM</span>
        <span className="text-sm font-semibold tracking-wide text-white">
          {winning ? "Winning trade" : "Losing trade"}
        </span>
        <span
          className={cn(
            "mt-1 inline-flex w-fit rounded-md border px-2.5 py-0.5 font-mono text-lg font-bold tabular-nums",
            winning
              ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-300"
              : "border-rose-400/50 bg-rose-500/20 text-rose-300",
          )}
        >
          {amount}
        </span>
        {sub ? <span className="mt-0.5 text-[10px] text-white/70">{sub}</span> : null}
      </div>
    </div>
  );
}

function AllPositionsPnlCard({
  positions,
  loading,
}: {
  positions: Position[];
  loading: boolean;
}) {
  const open = positions.filter((p) => p.size > 0);
  const total = open.reduce((s, p) => s + (p.unrealizedPnl || 0), 0);
  const tone = total > 0 ? "profit" : total < 0 ? "loss" : "neutral";

  return (
    <div
      className={cn(
        "flex min-w-[11rem] flex-[1.4] flex-col gap-1 rounded-lg border px-2.5 py-2 sm:min-w-[14rem] sm:px-3",
        tone === "profit" && "border-bullish/25 bg-bullish/5",
        tone === "loss" && "border-bearish/25 bg-bearish/5",
        tone === "neutral" && "border-border/80 bg-muted/20",
      )}
      data-testid="pnl-card-all-positions"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          All positions
        </span>
        {!loading && open.length > 0 && (
          <span
            className={cn(
              "font-mono text-xs font-bold tabular-nums",
              tone === "profit" && "text-bullish",
              tone === "loss" && "text-bearish",
            )}
          >
            {formatSignedUsd(total)}
          </span>
        )}
      </div>

      {loading ? (
        <span className="font-mono text-sm text-muted-foreground">…</span>
      ) : open.length === 0 ? (
        <span className="text-[10px] text-muted-foreground">No open positions</span>
      ) : (
        <span className="font-mono text-sm font-bold tabular-nums">
          {open.length} open
        </span>
      )}
    </div>
  );
}

type TradingPnlCardsProps = {
  className?: string;
};

/** Exchange-style P&L score cards — unrealized total, every open position, equity, available. */
export function TradingPnlCards({ className }: TradingPnlCardsProps) {
  const {
    connected,
    positions,
    unifiedAccountUsd,
    balance,
    withdrawable,
    accountValue,
    marginUsed,
    spotUsdcAvailable,
    isLoadingAccount,
    currentPrices,
  } = useTrading();
  const { demoOn, demoPositions, acct } = useDemoAccountState(currentPrices);
  const displayPositions = demoOn || demoPositions.length > 0 ? [...demoPositions, ...positions] : positions;
  const tradableUsd = tradableCollateralUsd({
    balance,
    withdrawable,
    accountValue,
    marginUsed,
    spotUsdcAvailable,
  });

  const stats = useMemo(() => {
    const open = displayPositions.filter((p) => p.size > 0);
    const totalUnrealized = open.reduce((s, p) => s + (p.unrealizedPnl || 0), 0);
    const totalMargin = open.reduce((s, p) => s + (p.margin || 0), 0);
    const roePct = totalMargin > 0 ? (totalUnrealized / totalMargin) * 100 : 0;
    return { totalUnrealized, roePct, openCount: open.length };
  }, [displayPositions]);

  if (!connected && displayPositions.length === 0 && !demoOn) return null;

  const loading = !demoOn && isLoadingAccount && unifiedAccountUsd <= 0;
  const unrealTone =
    stats.totalUnrealized > 0 ? "profit" : stats.totalUnrealized < 0 ? "loss" : "neutral";

  return (
    <div
      className={cn("flex gap-2 overflow-x-auto pb-0.5 scrollbar-thin", className)}
      data-testid="trading-pnl-cards"
      role="status"
      aria-live="polite"
    >
      {loading || stats.openCount === 0 ? (
        <PnlCard
          label="Unrealized P&L"
          value={loading ? "…" : formatSignedUsd(stats.totalUnrealized)}
          sub={loading ? undefined : "No open positions"}
          tone="neutral"
        />
      ) : (
        <ScaleTradeCard
          testId="pnl-card-unrealized"
          tone={unrealTone === "loss" ? "loss" : "profit"}
          amount={`${formatSignedUsd(stats.totalUnrealized)} (${formatSignedPct(stats.roePct)})`}
          sub={`${stats.openCount} open position${stats.openCount === 1 ? "" : "s"}`}
        />
      )}

      <AllPositionsPnlCard positions={displayPositions} loading={loading} />

      <PnlCard
        label="Account equity"
        value={loading ? "…" : formatUsd(demoOn ? acct.cash : unifiedAccountUsd)}
        sub={demoOn ? "Demo cash (paper)" : "Perps + spot on Hyperliquid"}
        tone="neutral"
      />

      <PnlCard
        label="Perp available"
        value={loading ? "…" : formatUsd(tradableUsd)}
        sub={marginUsed > 0 ? `${formatUsd(marginUsed)} in margin` : "Free perp collateral"}
        tone="neutral"
      />
    </div>
  );
}
