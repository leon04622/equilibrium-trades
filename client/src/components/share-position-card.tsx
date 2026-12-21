import { TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SharePositionSnapshot } from "@/lib/share-position-types";

function fmtPrice(p: number): string {
  if (p >= 10000) return p.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (p >= 1) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return p.toFixed(4);
}

type Props = {
  data: SharePositionSnapshot;
  className?: string;
};

function fmtPnlUsd(pnl: number): string {
  if (!Number.isFinite(pnl) || Math.abs(pnl) < 1e-8) return "$0.00";
  const sign = pnl >= 0 ? "+" : "-";
  const abs = Math.abs(pnl);
  if (abs >= 1000) {
    return `${sign}$${abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${sign}$${abs.toFixed(2)}`;
}

const SCALE_WIN = "/branding/pnl-scale-winning.jpg";
const SCALE_LOSS = "/branding/pnl-scale-losing.jpg";

/** Branded position card preview (HL-style layout, Equilibrium branding, no referral). */
export function SharePositionCard({ data, className }: Props) {
  const profit = data.unrealizedPnl >= 0;
  const sideLabel = data.side === "long" ? "LONG" : "SHORT";

  return (
    <div
      className={cn(
        "relative aspect-[52/30] w-full min-h-[200px] max-w-[520px] overflow-hidden rounded-xl border border-border/60",
        className,
      )}
      data-testid="share-position-card"
    >
      <div
        className="absolute inset-0 bg-[#0a0e14]"
        aria-hidden
      />
      <img
        src={profit ? SCALE_WIN : SCALE_LOSS}
        alt=""
        className="pointer-events-none absolute inset-y-0 right-0 h-full w-[58%] object-cover object-center"
        data-testid="share-position-scale-art"
      />
      <div
        className="pointer-events-none absolute inset-y-0 right-0 w-[58%] bg-gradient-to-r from-[#0a0e14] via-[#0a0e14]/40 to-transparent"
        aria-hidden
      />

      <div className="relative z-10 flex h-full max-w-[62%] flex-col p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/20 ring-1 ring-primary/30">
            <TrendingUp className="h-4 w-4 text-primary" />
          </div>
          <span className="text-sm font-semibold tracking-wide text-foreground/95">Equilibrium</span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="font-mono text-lg font-bold text-foreground">{data.coin}</span>
          <span
            className={cn(
              "rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide",
              data.side === "long"
                ? "bg-bullish/15 text-bullish border border-bullish/30"
                : "bg-bearish/15 text-bearish border border-bearish/30",
            )}
          >
            {sideLabel} {data.leverage}x
          </span>
        </div>

        <div className="mt-3 space-y-1">
          <p
            className={cn(
              "font-mono text-4xl font-bold tracking-tight sm:text-5xl",
              profit ? "text-bullish" : "text-bearish",
            )}
          >
            {fmtPnlUsd(data.unrealizedPnl)}
          </p>
          <p
            className={cn(
              "font-mono text-lg font-semibold tabular-nums sm:text-xl",
              profit ? "text-bullish/90" : "text-bearish/90",
            )}
          >
            {data.roePct >= 0 ? "+" : ""}
            {data.roePct.toFixed(1)}% ROE
          </p>
        </div>

        <div className="mt-auto flex flex-wrap gap-6 pt-4 text-xs text-muted-foreground">
          <div>
            <p className="uppercase tracking-wide text-[10px]">Entry price</p>
            <p className="mt-0.5 font-mono text-sm text-foreground">{fmtPrice(data.entryPrice)}</p>
          </div>
          <div>
            <p className="uppercase tracking-wide text-[10px]">Mark price</p>
            <p className="mt-0.5 font-mono text-sm text-foreground">{fmtPrice(data.markPrice)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
