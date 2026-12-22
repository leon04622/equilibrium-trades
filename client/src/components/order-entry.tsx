import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { demoWorkspaceHref, liveWorkspaceHref } from "@/lib/trading-workspace";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { Loader2, ShieldCheck } from "lucide-react";
import { computePretradeRisk, formatUsd } from "@shared/pretrade-risk";
import { applyDemoStops, demoEquity, type DemoAccount } from "@shared/demo-trading";
import {
  DEMO_CHANGED_EVENT,
  loadDemoAccount,
  placeDemoTrade,
  resetDemoAccount,
  saveDemoAccount,
} from "@/lib/demo-trading-store";
import { useTrading } from "@/lib/trading-context";
import { useWallet } from "@/lib/wallet-context";
import {
  placeOrder as placeHyperliquidOrder,
  setLeverage,
  getCoinMaxLeverage,
  getCoinSzDecimals,
  isSpotCoin,
  roundOrderSizeForCoin,
} from "@/lib/hyperliquid-client";
import { useToast } from "@/hooks/use-toast";
import { useTradeHandshake } from "@/components/trade-handshake-context";
import { saveTradeToJournal, syncDemoJournal } from "@/lib/trade-journal-client";
import { demoJournalEvents } from "@/lib/demo-journal-sync";
import { pushAppAlert } from "@/lib/app-notifications";
import { calcTpslPnlUsd, describeTpslPnlUsd } from "@/lib/tpsl-pnl";
import { tradableCollateralUsd } from "@/lib/hl-unified-funding";
import { sizeFromTradablePercent } from "@/lib/order-size";
import { SizePercentBar } from "@/components/size-percent-bar";
import type { TradeJournalPatternStatus } from "@shared/schema";

export type OrderSubmitPayload = {
  isBuy: boolean;
  side: "long" | "short";
  orderType: "market" | "limit";
  qty: number;
  price: number;
  leverage: number;
  isSpot: boolean;
  demo?: boolean;
};

interface OrderEntryProps {
  coin: string;
  currentPrice: number;
  onOrderSubmit?: (order: OrderSubmitPayload) => void;
  /** Display pair for the journal (e.g. BTC/USDT) */
  pairLabel?: string;
  /** Best Market Scanner pattern status for this symbol/timeframe — drives entry grade */
  aiPatternStatus?: TradeJournalPatternStatus | null;
  /** Route-owned paper desk (`/demo`). Live desk is `/trading`. */
  demoWorkspace?: boolean;
}

function fmt(p: number): string {
  if (p >= 1000) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (p >= 1) return p.toFixed(2);
  return p.toFixed(4);
}

/** Same rules Hyperliquid uses: long TP above / SL below fill; short is the reverse. */
function tpslDirectionError(
  isBuy: boolean,
  fillPrice: number,
  tp?: number,
  sl?: number,
): string {
  if (tp && Number.isFinite(tp)) {
    if (isBuy && tp <= fillPrice) return `TP must be above fill price ($${fmt(fillPrice)}) for a Long`;
    if (!isBuy && tp >= fillPrice) return `TP must be below fill price ($${fmt(fillPrice)}) for a Short`;
  }
  if (sl && Number.isFinite(sl)) {
    if (isBuy && sl >= fillPrice) return `SL must be below fill price ($${fmt(fillPrice)}) for a Long`;
    if (!isBuy && sl <= fillPrice) return `SL must be above fill price ($${fmt(fillPrice)}) for a Short`;
  }
  return "";
}

export function OrderEntry({
  coin,
  currentPrice,
  onOrderSubmit,
  pairLabel,
  aiPatternStatus,
  demoWorkspace = false,
}: OrderEntryProps) {
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [size, setSize] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [leverage, setLeverage_] = useState(10);
  const [maxLev, setMaxLev] = useState(50);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pending, setPending] = useState<{ isBuy: boolean; qty: number } | null>(null);
  const [previewSide, setPreviewSide] = useState<"long" | "short">("long");
  const demoOn = demoWorkspace;
  const [demoAccount, setDemoAccount] = useState<DemoAccount>(() => loadDemoAccount());
  const [szDecimals, setSzDecimals] = useState(5);
  const [sizePct, setSizePct] = useState(0);
  const isSpot = isSpotCoin(coin);

  const {
    balance,
    withdrawable,
    accountValue,
    marginUsed,
    spotUsdcAvailable,
    walletUsdcArbitrum,
    walletUsdcTotal,
    unifiedAccountUsd,
    refreshAccount,
    placeTPSL,
  } = useTrading();
  const liveTradableUsd = tradableCollateralUsd({
    balance,
    withdrawable,
    accountValue,
    marginUsed,
    spotUsdcAvailable,
  });
  const demoMarks = { [coin]: currentPrice };
  const demoFree = demoAccount.cash;
  const tradableUsd = demoOn ? demoFree : liveTradableUsd;
  const {
    address: walletAddr,
    isConnected,
    signer,
    isCheckingApproval,
    isPreparingHyperliquidSession,
  } = useWallet();
  const { toast } = useToast();
  const { ensureTradeReady } = useTradeHandshake();

  useEffect(() => {
    const sync = () => {
      setDemoAccount(loadDemoAccount());
    };
    window.addEventListener(DEMO_CHANGED_EVENT, sync);
    return () => window.removeEventListener(DEMO_CHANGED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!demoOn || !(currentPrice > 0)) return;
    const before = loadDemoAccount();
    const next = applyDemoStops(before, { [coin]: currentPrice });
    if (next.positions.length !== before.positions.length || next.closed.length !== before.closed.length) {
      saveDemoAccount(next);
      setDemoAccount(next);
      const { closes } = demoJournalEvents(before, next);
      for (const closed of closes) {
        pushAppAlert({
          kind: "trade",
          title: "Demo stop or target hit",
          description: `${closed.coin} ${closed.side} closed @ ${closed.exit.toLocaleString()}`,
        });
      }
      void syncDemoJournal({
        before,
        after: next,
        pairLabel: pairLabel?.trim() || `${coin}/USDT`,
        patternStatusAtEntry: aiPatternStatus ?? null,
      });
    }
  }, [demoOn, currentPrice, coin, pairLabel, aiPatternStatus]);

  useEffect(() => {
    getCoinSzDecimals(coin).then(setSzDecimals);
  }, [coin]);

  useEffect(() => {
    if (isSpot) { setMaxLev(1); setLeverage_(1); return; }
    getCoinMaxLeverage(coin).then(max => {
      setMaxLev(max);
      setLeverage_(prev => Math.min(prev, max));
    });
  }, [coin, isSpot]);

  const getExecPrice = () => {
    if (orderType === "market") return currentPrice;
    const p = parseFloat(limitPrice);
    return isNaN(p) || p <= 0 ? currentPrice : p;
  };

  const getSizeNum = () => {
    const s = parseFloat(size);
    return isNaN(s) || s <= 0 ? 0 : s;
  };

  const resolveTradableUsd = async (): Promise<number> => {
    if (demoOn) return loadDemoAccount().cash;
    if (liveTradableUsd >= 0.5) return liveTradableUsd;
    const snap = await refreshAccount({ silent: true });
    if (!snap) return liveTradableUsd;
    return tradableCollateralUsd(snap);
  };

  const sizeFromPercent = async (pct: number, buyingPowerUsd: number): Promise<number> => {
    const px = currentPrice > 0 ? currentPrice : getExecPrice();
    const d = await getCoinSzDecimals(coin);
    return sizeFromTradablePercent({
      tradableUsd: buyingPowerUsd,
      price: px,
      pct,
      leverage: isSpot ? 1 : leverage,
      szDecimals: d,
    });
  };

  const toastNoBuyingPower = () => {
    toast({
      title: "Nothing to size",
      description: demoOn
        ? "Demo cash is $0. Reset the practice account to start again with $10,000."
        : walletUsdcTotal >= 0.5
          ? "USDC is still in your wallet. Deposit to Hyperliquid, then use 100%."
          : "Hyperliquid buying power is $0. Deposit USDC to trade — a saved profile total is not margin.",
      variant: "destructive",
    });
  };

  const applySizePct = (pct: number) => {
    const p = Math.min(100, Math.max(0, pct));
    setSizePct(p);
    if (p <= 0) {
      setSize("");
      return;
    }
    if (!(currentPrice > 0) && !(getExecPrice() > 0)) {
      toast({
        title: "Price not ready",
        description: "Wait for the live mark, then drag size again.",
        variant: "destructive",
      });
      return;
    }
    if (tradableUsd < 0.5) {
      toastNoBuyingPower();
      setSize("");
      return;
    }
    const px = currentPrice > 0 ? currentPrice : getExecPrice();
    const rounded = sizeFromTradablePercent({
      tradableUsd,
      price: px,
      pct: p,
      leverage: isSpot ? 1 : leverage,
      szDecimals,
    });
    if (rounded <= 0) {
      toast({
        title: "Size too small",
        description: `Even ${p}% of $${tradableUsd.toFixed(2)} rounds to 0 ${coin}. Raise leverage or deposit more.`,
        variant: "destructive",
      });
      setSize("");
      return;
    }
    setSize(rounded.toFixed(szDecimals));
    setPending((cur) => (cur ? { ...cur, qty: rounded } : cur));
  };

  const parseOptionalPx = (raw: string): number | undefined => {
    if (!raw.trim()) return undefined;
    const n = parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  /** Validate size / price / TP-SL, then open the confirm dialog. Nothing is sent yet. */
  const handleSubmit = async (isBuy: boolean) => {
    setPreviewSide(isBuy ? "long" : "short");

    let qty = getSizeNum();
    const buying = await resolveTradableUsd();
    if (qty <= 0) {
      qty = await sizeFromPercent(100, buying);
    }
    if (qty <= 0) {
      toast({
        title: "Invalid size",
        description:
          buying < 0.5
            ? "No Hyperliquid buying power to sell. Deposit USDC (or transfer from spot) — 100% of $0 is not a trade."
            : "Enter a position size greater than 0, or tap 100% after the mark is live.",
        variant: "destructive",
      });
      return;
    }
    const qtyRounded = await roundOrderSizeForCoin(coin, qty);
    if (qtyRounded <= 0) {
      const d = await getCoinSzDecimals(coin);
      toast({
        title: "Invalid size",
        description: `Size is too small for ${coin}. Use at most ${d} decimal place${d === 1 ? "" : "s"} for this market.`,
        variant: "destructive",
      });
      return;
    }
    qty = qtyRounded;

    if (orderType === "limit") {
      const p = parseFloat(limitPrice);
      if (isNaN(p) || p <= 0) {
        toast({ title: "Invalid price", description: "Enter a valid limit price.", variant: "destructive" });
        return;
      }
    }

    if (!isSpot) {
      const tpslErr = tpslDirectionError(
        isBuy,
        getExecPrice(),
        parseOptionalPx(takeProfit),
        parseOptionalPx(stopLoss),
      );
      if (tpslErr) {
        toast({ title: "Fix TP/SL", description: tpslErr, variant: "destructive" });
        return;
      }
    }
    setPending({ isBuy, qty });
  };

  const executeFill = async () => {
    if (!pending) return;
    const isBuy = pending.isBuy;
    const qty = pending.qty;

    if (!demoOn) {
      const ready = await ensureTradeReady();
      if (!ready) return;

      if (!signer) {
        toast({ title: "Wallet not ready", description: "Please connect your wallet first.", variant: "destructive" });
        return;
      }

      if (isCheckingApproval) {
        toast({ title: "One moment", description: "Checking your account setup…" });
        return;
      }

      if (isPreparingHyperliquidSession) {
        toast({
          title: "Finishing setup",
          description: "Complete any wallet prompts for trading setup, then try again.",
        });
        return;
      }
    }

    const fillPrice = getExecPrice();
    const tpUse = !isSpot ? parseOptionalPx(takeProfit) : undefined;
    const slUse = !isSpot ? parseOptionalPx(stopLoss) : undefined;
    const tpslErr = !isSpot ? tpslDirectionError(isBuy, fillPrice, tpUse, slUse) : "";
    if (tpslErr) {
      toast({ title: "Fix TP/SL", description: tpslErr, variant: "destructive" });
      return;
    }

    setIsSubmitting(true);
    try {
      if (demoOn) {
        const beforeDemo = loadDemoAccount();
        const placed = placeDemoTrade({
          coin,
          side: isBuy ? "long" : "short",
          size: qty,
          price: fillPrice,
          leverage: isSpot ? 1 : leverage,
          sl: slUse ?? null,
          tp: tpUse ?? null,
        });
        if (!placed.ok) {
          toast({ title: "Demo order failed", description: placed.error, variant: "destructive" });
          return;
        }
        setDemoAccount(placed.account);
        const sideWord = isSpot ? (isBuy ? "Buy" : "Sell") : isBuy ? "Long" : "Short";
        const fillTitle =
          placed.action === "added"
            ? `Added to demo ${coin} ${sideWord.toLowerCase()}`
            : placed.action === "reduced"
              ? `Reduced demo ${coin} position`
              : placed.action === "closed"
                ? `Closed demo ${coin}`
                : placed.action === "flipped"
                  ? `Flipped demo ${coin} to ${sideWord.toLowerCase()}`
                  : `Demo ${sideWord} filled`;
        toast({
          title: fillTitle,
          description: `${qty} ${coin} @ $${fmt(fillPrice)}${
            tpUse || slUse ? " · TP/SL attached" : ""
          }. Edit TP/SL in Positions, or drag the chart lines.`,
        });
        setPending(null);
        void syncDemoJournal({
          before: beforeDemo,
          after: placed.account,
          pairLabel: pairLabel?.trim() || `${coin}/USDT`,
          patternStatusAtEntry: aiPatternStatus ?? null,
        });
        setSize("");
        setSizePct(0);
        setLimitPrice("");
        setTakeProfit("");
        setStopLoss("");
        onOrderSubmit?.({
          isBuy,
          side: isBuy ? "long" : "short",
          orderType,
          qty,
          price: fillPrice,
          leverage: isSpot ? 1 : leverage,
          isSpot,
          demo: true,
        });
        return;
      }

      if (!signer) {
        toast({ title: "Wallet not ready", description: "Please connect your wallet first.", variant: "destructive" });
        return;
      }

      // Set leverage before placing order (perps only — spot has no leverage)
      if (!isSpot) {
        await setLeverage(signer, coin, leverage, true);
      }

      const result = await placeHyperliquidOrder(signer, {
        coin,
        isBuy,
        size: qty,
        price: orderType === "limit" ? parseFloat(limitPrice) : undefined,
        orderType,
        reduceOnly: false,
        slippage: 0.02,
      });

      if (!result.success) {
        let msg = result.error || "Unable to place order";
        if (msg.includes("does not exist")) msg = "Account not found. Please deposit funds via the Portfolio page first.";
        else if (msg.includes("Insufficient")) msg = "Insufficient margin. Please deposit more funds.";
        else if (/invalid size/i.test(msg))
          msg = "Order size does not match this market's lot size — use the % buttons or fewer decimals.";
        toast({ title: "Order Failed", description: msg, variant: "destructive" });
        return;
      }

      const filledAt = result.avgPrice || fillPrice;
      const sideWord = isSpot ? (isBuy ? "Buy" : "Sell") : isBuy ? "Long" : "Short";
      const statusWord = result.status === "filled" ? "Filled" : "Placed";
      if (!onOrderSubmit) {
        toast({
          title: `${sideWord} ${statusWord}`,
          description: isSpot
            ? `${qty} @ $${fmt(filledAt)}`
            : `${qty} ${coin} @ $${fmt(filledAt)} · ${leverage}x`,
        });
      }

      await refreshAccount();

      if (tpUse || slUse) {
        const tpSlErr = tpslDirectionError(isBuy, filledAt, tpUse, slUse);
        if (tpSlErr) {
          toast({ title: "TP/SL skipped", description: tpSlErr, variant: "destructive" });
        } else {
          let tpslRes = await placeTPSL(coin, qty, isBuy, tpUse, slUse, filledAt);
          if (!tpslRes.success && slUse) {
            await refreshAccount();
            tpslRes = await placeTPSL(coin, qty, isBuy, tpUse, slUse, filledAt);
          }
          if (tpslRes.success) {
            toast({
              title: slUse ? "TP/SL on Hyperliquid" : "Take profit on Hyperliquid",
              description: `${tpUse ? `TP $${fmt(tpUse)}` : ""}${tpUse && slUse ? "  ·  " : ""}${slUse ? `SL $${fmt(slUse)} resting on exchange` : ""}`,
            });
          } else {
            toast({
              title: slUse ? "Stop loss NOT on exchange" : "TP/SL Failed",
              description:
                tpslRes.error ||
                "Your position may be open without protection. Set SL from Positions or the chart immediately.",
              variant: "destructive",
              duration: 12000,
            });
          }
        }
      }

      if (walletAddr) {
        void saveTradeToJournal(walletAddr, {
          walletAddress: walletAddr,
          pair: pairLabel?.trim() || `${coin}/USDT`,
          coin,
          side: isBuy ? "long" : "short",
          entryPrice: filledAt,
          size: qty,
          stopLoss: slUse ?? null,
          takeProfit: tpUse ?? null,
          leverage,
          patternStatusAtEntry: aiPatternStatus ?? null,
          notes: "Live",
          openedAt: new Date().toISOString(),
        });
      }

      setSize("");
      setSizePct(0);
      setLimitPrice("");
      setTakeProfit("");
      setStopLoss("");
      setPending(null);

      onOrderSubmit?.({
        isBuy,
        side: isBuy ? "long" : "short",
        orderType,
        qty,
        price: filledAt,
        leverage,
        isSpot,
        demo: demoOn,
      });
    } catch (err: any) {
      toast({ title: "Order Failed", description: err.message || "Transaction failed.", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  const effectiveLeverage = isSpot ? 1 : leverage;
  const slNum = stopLoss ? parseFloat(stopLoss) : NaN;
  const risk = computePretradeRisk({
    side: previewSide,
    size: getSizeNum(),
    entryPrice: getExecPrice(),
    leverage: effectiveLeverage,
    stopLoss: Number.isFinite(slNum) && slNum > 0 ? slNum : null,
    isSpot,
    isMarket: orderType === "market",
  });
  const demoEq = demoEquity(demoAccount, demoMarks);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
    <div className="min-h-0 flex-1 space-y-1 overflow-hidden p-2">
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
            demoOn
              ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
              : "border-border text-muted-foreground",
          )}
          data-testid="workspace-mode-badge"
        >
          {demoOn ? "Demo desk" : "Live desk"}
        </span>
        <Link
          to={demoOn ? liveWorkspaceHref(coin) : demoWorkspaceHref(coin)}
          className="text-[10px] font-medium text-primary underline-offset-2 hover:underline"
          data-testid="link-switch-workspace"
        >
          {demoOn ? "Go to live" : "Open demo"}
        </Link>
        <div className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
          <ShieldCheck className="h-3 w-3 text-primary" />
          {isSpot ? "Spot" : "Perps"}
        </div>
      </div>

      {/* Market / Limit toggle */}
      <div className="flex gap-1 rounded-xl bg-muted p-0.5">
        {(["market", "limit"] as const).map(t => (
          <button
            key={t}
            className={cn(
              "flex-1 rounded-lg py-1.5 text-xs font-medium capitalize transition-colors",
              orderType === t
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => setOrderType(t)}
            data-testid={`order-type-${t}`}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {/* Balance summary — perp free collateral (HL); wallet USDC is separate until deposited */}
      <div className="rounded-lg border bg-card/60 px-2.5 py-1.5 text-[11px] space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">{demoOn ? "Demo cash" : "Perp available"}</span>
          <span className="font-mono text-foreground">${fmt(tradableUsd)}</span>
        </div>
        {demoOn && (
          <div className="flex items-center justify-between gap-2 text-amber-700 dark:text-amber-400">
            <span>Equity</span>
            <span className="inline-flex items-center gap-2 font-mono">
              ${fmt(demoEq)}
              <button
                type="button"
                className="text-[10px] font-sans text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => setDemoAccount(resetDemoAccount())}
                data-testid="reset-demo-account"
              >
                Reset
              </button>
            </span>
          </div>
        )}
        {!isSpot && !demoOn && (
          <div className="flex items-center justify-between text-muted-foreground/90">
            <span>HL account (perp + spot)</span>
            <span className="font-mono">${fmt(unifiedAccountUsd)}</span>
          </div>
        )}
        {walletUsdcTotal >= 0.01 && (
          <div className="flex items-center justify-between text-amber-700 dark:text-amber-400">
            <span>Wallet USDC (Arbitrum)</span>
            <span className="font-mono">${fmt(walletUsdcTotal)}</span>
          </div>
        )}
        {walletUsdcArbitrum < 0.01 && walletUsdcTotal >= 0.01 && (
          <p className="text-[10px] text-destructive">USDC.e only — swap to native USDC to deposit for trading.</p>
        )}
      </div>

      {/* Size */}
      <div className="space-y-1">
        <div className="flex justify-between text-[11px]">
          <span className="text-muted-foreground">Size</span>
          <span className="text-muted-foreground">{coin}</span>
        </div>
        <Input
          type="number"
          min="0"
          placeholder="0.0000"
          value={size}
          onChange={(e) => {
            const raw = e.target.value;
            setSize(raw);
            const qty = parseFloat(raw);
            const px = currentPrice > 0 ? currentPrice : getExecPrice();
            const maxQty = sizeFromTradablePercent({
              tradableUsd,
              price: px,
              pct: 100,
              leverage: isSpot ? 1 : leverage,
              szDecimals,
            });
            if (!(maxQty > 0) || !(qty > 0)) {
              setSizePct(0);
              return;
            }
            setSizePct(Math.min(100, Math.round((qty / maxQty) * 100)));
          }}
          className="h-8 font-mono text-right"
          data-testid="input-order-size"
        />
        <SizePercentBar value={sizePct} onChange={applySizePct} />
      </div>

      {/* Limit price */}
      {orderType === "limit" && (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="text-muted-foreground">Limit Price</span>
            <span className="text-muted-foreground">USDC</span>
          </div>
          <Input
            type="number"
            min="0"
            placeholder={fmt(currentPrice)}
            value={limitPrice}
            onChange={e => setLimitPrice(e.target.value)}
            className="h-9 font-mono text-right"
            data-testid="input-limit-price"
          />
        </div>
      )}

      {/* Leverage — hidden for spot markets */}
      {!isSpot && (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="text-muted-foreground">Leverage</span>
            <span className="text-[10px] text-muted-foreground">max {maxLev}x</span>
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min="1"
              max={maxLev}
              value={leverage}
              onChange={e => {
                const v = parseInt(e.target.value);
                if (!isNaN(v) && v >= 1 && v <= maxLev) setLeverage_(v);
              }}
              className="h-8 font-mono text-right w-16 shrink-0"
              data-testid="input-leverage"
            />
            <span className="text-xs text-muted-foreground">x</span>
            <input
              type="range"
              min="1"
              max={maxLev}
              value={leverage}
              onChange={e => setLeverage_(parseInt(e.target.value))}
              className="flex-1 accent-primary"
              data-testid="slider-leverage"
            />
          </div>
        </div>
      )}

      {/* Spot info banner */}
      {isSpot && (
        <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-[11px] text-blue-400">
          Spot market — buying and selling the actual token, with no leverage applied.
        </div>
      )}

    </div>

      <div
        className="shrink-0 space-y-1 border-t bg-card p-2"
        data-testid="trade-ticket-footer"
      >
      {!isSpot && (
        <div className="space-y-1">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-bullish">Take Profit</span>
              <Input
                type="number"
                min="0"
                placeholder={fmt(currentPrice * 1.05)}
                value={takeProfit}
                onChange={e => setTakeProfit(e.target.value)}
                className="h-8 font-mono text-right text-bullish placeholder:text-muted-foreground"
                data-testid="input-take-profit"
              />
              {getSizeNum() > 0 && takeProfit && (() => {
                const trigger = parseFloat(takeProfit);
                if (!Number.isFinite(trigger)) return null;
                const entry = getExecPrice();
                const pnl = calcTpslPnlUsd(previewSide, getSizeNum(), entry, trigger);
                return (
                  <p className={cn("text-[10px] font-mono", pnl >= 0 ? "text-bullish" : "text-bearish")}>
                    {describeTpslPnlUsd(pnl, "tp")} ({previewSide})
                  </p>
                );
              })()}
            </div>
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-bearish">Stop Loss</span>
              <Input
                type="number"
                min="0"
                placeholder={fmt(currentPrice * 0.95)}
                value={stopLoss}
                onChange={e => setStopLoss(e.target.value)}
                className="h-8 font-mono text-right text-bearish placeholder:text-muted-foreground"
                data-testid="input-stop-loss"
              />
              {getSizeNum() > 0 && stopLoss && (() => {
                const trigger = parseFloat(stopLoss);
                if (!Number.isFinite(trigger)) return null;
                const entry = getExecPrice();
                const pnl = calcTpslPnlUsd(previewSide, getSizeNum(), entry, trigger);
                return (
                  <p className={cn("text-[10px] font-mono", pnl >= 0 ? "text-bullish" : "text-bearish")}>
                    {describeTpslPnlUsd(pnl, "sl")} ({previewSide})
                  </p>
                );
              })()}
            </div>
          </div>
        </div>
      )}
      <div
        className="rounded-lg border border-primary/25 bg-primary/5 px-2 py-1 text-[11px] space-y-0"
        data-testid="pretrade-risk"
        title={risk?.liquidationHint}
      >
        <div className="flex items-center justify-between">
          <span className="font-semibold text-foreground">Calculator</span>
          <span className="font-mono font-medium">{risk ? formatUsd(risk.notional) : "—"}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Margin</span>
          <span className="font-mono">{risk ? `${formatUsd(risk.margin)} · ${risk.leverage}x` : "—"}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">Fees{orderType === "market" ? " / slip" : ""}</span>
          <span className="font-mono">
            {risk
              ? `${formatUsd(risk.roundTripFee)}${orderType === "market" ? ` / ${formatUsd(risk.typicalSlippageUsd)}` : ""}`
              : "—"}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">If SL hits</span>
          <span className={cn("font-mono", risk?.potentialLoss != null ? "text-bearish" : "text-muted-foreground")}>
            {risk?.potentialLoss != null ? formatUsd(risk.potentialLoss) : "Set stop"}
          </span>
        </div>
      </div>

      {/* Buy / Sell buttons */}
      <div className="grid grid-cols-2 gap-2">
        <Button
          className="h-9 rounded-xl font-semibold bg-bullish hover:bg-bullish/90 text-white shadow-lg shadow-emerald-500/10"
          onMouseEnter={() => setPreviewSide("long")}
          onFocus={() => setPreviewSide("long")}
          onClick={() => handleSubmit(true)}
          disabled={isSubmitting}
          data-testid="button-buy-long"
        >
          {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : isSpot ? "Buy" : "Buy / Long"}
        </Button>
        <Button
          className="h-9 rounded-xl font-semibold bg-bearish hover:bg-bearish/90 text-white shadow-lg shadow-rose-500/10"
          onMouseEnter={() => setPreviewSide("short")}
          onFocus={() => setPreviewSide("short")}
          onClick={() => handleSubmit(false)}
          disabled={isSubmitting}
          data-testid="button-sell-short"
        >
          {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : isSpot ? "Sell" : "Sell / Short"}
        </Button>
      </div>

      {!isConnected && !demoOn && (
        <p className="text-center text-[11px] text-muted-foreground">
          Connect your wallet to trade live, or{" "}
          <Link to={demoWorkspaceHref(coin)} className="text-primary underline-offset-2 hover:underline">
            open Demo
          </Link>{" "}
          to practise with $10,000.
        </p>
      )}

      {demoOn && (
        <p className="text-center text-[10px] text-muted-foreground" data-testid="demo-positions">
          Demo fills in Positions. Confirm before send.
        </p>
      )}
      </div>

      <Dialog
        open={pending != null}
        onOpenChange={(open) => {
          if (!open && !isSubmitting) setPending(null);
        }}
      >
        <DialogContent className="max-w-sm" data-testid="dialog-confirm-order" hideClose={isSubmitting}>
          <DialogHeader>
            <DialogTitle>
              {pending?.isBuy
                ? isSpot ? "Confirm Buy" : "Confirm Buy / Long"
                : isSpot ? "Confirm Sell" : "Confirm Sell / Short"}
            </DialogTitle>
            <DialogDescription>
              Review the order. Nothing is sent until you confirm.
            </DialogDescription>
          </DialogHeader>
          {pending && (
            <div className="space-y-2 text-sm">
              <Row label="Coin" value={coin} />
              <Row label="Type" value={orderType === "market" ? "Market" : "Limit"} />
              <Row label="Size" value={`${pending.qty} ${coin}`} />
              <SizePercentBar value={sizePct} onChange={applySizePct} />
              <Row label="Price" value={orderType === "market" ? `Mark $${fmt(getExecPrice())}` : `$${fmt(getExecPrice())}`} />
              {!isSpot && <Row label="Leverage" value={`${leverage}x`} />}
              {!isSpot && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-bullish">Take Profit</span>
                    <Input
                      type="number"
                      min="0"
                      placeholder="Optional"
                      value={takeProfit}
                      onChange={(e) => setTakeProfit(e.target.value)}
                      className="h-9 font-mono text-right text-bullish"
                      data-testid="confirm-input-take-profit"
                    />
                  </div>
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-bearish">Stop Loss</span>
                    <Input
                      type="number"
                      min="0"
                      placeholder="Optional"
                      value={stopLoss}
                      onChange={(e) => setStopLoss(e.target.value)}
                      className="h-9 font-mono text-right text-bearish"
                      data-testid="confirm-input-stop-loss"
                    />
                  </div>
                </div>
              )}
              {!isSpot && tpslDirectionError(
                pending.isBuy,
                getExecPrice(),
                parseOptionalPx(takeProfit),
                parseOptionalPx(stopLoss),
              ) ? (
                <p className="text-[11px] text-destructive" data-testid="confirm-tpsl-error">
                  {tpslDirectionError(
                    pending.isBuy,
                    getExecPrice(),
                    parseOptionalPx(takeProfit),
                    parseOptionalPx(stopLoss),
                  )}
                </p>
              ) : null}
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => setPending(null)}
              data-testid="button-cancel-order"
            >
              Cancel
            </Button>
            <Button
              type="button"
              className={cn(
                "font-semibold text-white",
                pending?.isBuy ? "bg-bullish hover:bg-bullish/90" : "bg-bearish hover:bg-bearish/90",
              )}
              disabled={
                isSubmitting ||
                Boolean(
                  pending &&
                    !isSpot &&
                    tpslDirectionError(
                      pending.isBuy,
                      getExecPrice(),
                      parseOptionalPx(takeProfit),
                      parseOptionalPx(stopLoss),
                    ),
                )
              }
              onClick={() => void executeFill()}
              data-testid="button-confirm-order"
            >
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono font-medium tabular-nums">{value}</span>
    </div>
  );
}
