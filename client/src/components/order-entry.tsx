import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Loader2, ShieldCheck, Zap } from "lucide-react";
import { computePretradeRisk, formatUsd } from "@shared/pretrade-risk";
import { applyDemoStops, DEMO_START_CASH, demoEquity, type DemoAccount } from "@shared/demo-trading";
import {
  DEMO_CHANGED_EVENT,
  flattenDemoTrade,
  isDemoMode,
  loadDemoAccount,
  placeDemoTrade,
  resetDemoAccount,
  saveDemoAccount,
  setDemoMode,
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
import { saveTradeToJournal } from "@/lib/TradeExecution";
import { calcTpslPnlUsd, describeTpslPnlUsd } from "@/lib/tpsl-pnl";
import { tradableCollateralUsd } from "@/lib/hl-unified-funding";
import { sizeFromTradablePercent } from "@/lib/order-size";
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
  /** Best AI scanner pattern status for this symbol/timeframe — drives entry grade */
  aiPatternStatus?: TradeJournalPatternStatus | null;
}

function fmt(p: number): string {
  if (p >= 1000) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (p >= 1) return p.toFixed(2);
  return p.toFixed(4);
}

export function OrderEntry({ coin, currentPrice, onOrderSubmit, pairLabel, aiPatternStatus }: OrderEntryProps) {
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [size, setSize] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [leverage, setLeverage_] = useState(10);
  const [maxLev, setMaxLev] = useState(50);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [previewSide, setPreviewSide] = useState<"long" | "short">("long");
  const [demoOn, setDemoOn] = useState(() => isDemoMode());
  const [demoAccount, setDemoAccount] = useState<DemoAccount>(() => loadDemoAccount());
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
      setDemoOn(isDemoMode());
      setDemoAccount(loadDemoAccount());
    };
    window.addEventListener(DEMO_CHANGED_EVENT, sync);
    return () => window.removeEventListener(DEMO_CHANGED_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!demoOn || !(currentPrice > 0)) return;
    const before = loadDemoAccount();
    const next = applyDemoStops(before, { [coin]: currentPrice });
    if (next.positions.length !== before.positions.length) {
      saveDemoAccount(next);
      setDemoAccount(next);
    }
  }, [demoOn, currentPrice, coin]);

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

  const setPercent = (pct: number) => {
    void (async () => {
      if (!(currentPrice > 0) && !(getExecPrice() > 0)) {
        toast({
          title: "Price not ready",
          description: "Wait for the live mark, then tap 100% again.",
          variant: "destructive",
        });
        return;
      }
      const buying = await resolveTradableUsd();
      if (buying < 0.5) {
        toastNoBuyingPower();
        setSize("");
        return;
      }
      const rounded = await sizeFromPercent(pct, buying);
      const d = await getCoinSzDecimals(coin);
      if (rounded <= 0) {
        toast({
          title: "Size too small",
          description: `Even ${pct}% of $${buying.toFixed(2)} rounds to 0 ${coin}. Raise leverage or deposit more.`,
          variant: "destructive",
        });
        setSize("");
        return;
      }
      setSize(rounded.toFixed(d));
    })();
  };

  const handleSubmit = async (isBuy: boolean) => {
    if (!demoOn) {
      const ready = await ensureTradeReady();
      if (!ready) {
        return;
      }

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

    const isSpot = isSpotCoin(coin);
    setIsSubmitting(true);
    try {
      if (demoOn) {
        const fillPrice = getExecPrice();
        const tp = takeProfit ? parseFloat(takeProfit) : undefined;
        const sl = stopLoss ? parseFloat(stopLoss) : undefined;
        const placed = placeDemoTrade({
          coin,
          side: isBuy ? "long" : "short",
          size: qty,
          price: fillPrice,
          leverage: isSpot ? 1 : leverage,
          sl: sl != null && Number.isFinite(sl) ? sl : null,
          tp: tp != null && Number.isFinite(tp) ? tp : null,
        });
        if (!placed.ok) {
          toast({ title: "Demo order failed", description: placed.error, variant: "destructive" });
          return;
        }
        setDemoAccount(placed.account);
        const sideWord = isSpot ? (isBuy ? "Buy" : "Sell") : isBuy ? "Long" : "Short";
        toast({
          title: `Demo ${sideWord} filled`,
          description: `${qty} ${coin} @ $${fmt(fillPrice)} · drag the green TP and red SL on the chart.`,
        });
        if (walletAddr) {
          try {
            void saveTradeToJournal(walletAddr, {
              walletAddress: walletAddr,
              pair: pairLabel?.trim() || `${coin}/USDT`,
              coin,
              side: isBuy ? "long" : "short",
              entryPrice: fillPrice,
              size: qty,
              stopLoss: sl != null && Number.isFinite(sl) ? sl : null,
              takeProfit: tp != null && Number.isFinite(tp) ? tp : null,
              leverage: isSpot ? 1 : leverage,
              patternStatusAtEntry: aiPatternStatus ?? null,
              openedAt: new Date().toISOString(),
            });
          } catch (journalErr) {
            console.warn("[trade journal]", journalErr);
          }
        }
        setSize("");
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

      const fillPrice = result.avgPrice || getExecPrice();
      const sideWord = isSpot ? (isBuy ? "Buy" : "Sell") : isBuy ? "Long" : "Short";
      const statusWord = result.status === "filled" ? "Filled" : "Placed";
      if (!onOrderSubmit) {
        toast({
          title: `${sideWord} ${statusWord}`,
          description: isSpot
            ? `${qty} @ $${fmt(fillPrice)}`
            : `${qty} ${coin} @ $${fmt(fillPrice)} · ${leverage}x`,
        });
      }

      await refreshAccount();

      // Place TP/SL if provided — wait for position on venue before submit (post-fill race).
      const tp = takeProfit ? parseFloat(takeProfit) : undefined;
      const sl = stopLoss ? parseFloat(stopLoss) : undefined;

      if (tp || sl) {
        let tpSlErr = "";
        if (tp) {
          if (isBuy && tp <= fillPrice) tpSlErr = `TP must be above fill price ($${fmt(fillPrice)}) for a Long`;
          if (!isBuy && tp >= fillPrice) tpSlErr = `TP must be below fill price ($${fmt(fillPrice)}) for a Short`;
        }
        if (!tpSlErr && sl) {
          if (isBuy && sl >= fillPrice) tpSlErr = `SL must be below fill price ($${fmt(fillPrice)}) for a Long`;
          if (!isBuy && sl <= fillPrice) tpSlErr = `SL must be above fill price ($${fmt(fillPrice)}) for a Short`;
        }
        if (tpSlErr) {
          toast({ title: "TP/SL Skipped", description: tpSlErr, variant: "destructive" });
        } else {
          let tpslRes = await placeTPSL(coin, qty, isBuy, tp, sl, fillPrice);
          if (!tpslRes.success && sl) {
            await refreshAccount();
            tpslRes = await placeTPSL(coin, qty, isBuy, tp, sl, fillPrice);
          }
          if (tpslRes.success) {
            toast({
              title: sl ? "TP/SL on Hyperliquid" : "Take profit on Hyperliquid",
              description: `${tp ? `TP $${fmt(tp)}` : ""}${tp && sl ? "  ·  " : ""}${sl ? `SL $${fmt(sl)} resting on exchange` : ""}`,
            });
          } else {
            toast({
              title: sl ? "Stop loss NOT on exchange" : "TP/SL Failed",
              description:
                tpslRes.error ||
                "Your position may be open without protection. Set SL on the chart or Positions tab immediately.",
              variant: "destructive",
              duration: 12000,
            });
          }
        }
      }

      if (walletAddr) {
        try {
          const slN = sl != null && Number.isFinite(sl) ? sl : undefined;
          const tpN = tp != null && Number.isFinite(tp) ? tp : undefined;
          void saveTradeToJournal(walletAddr, {
            walletAddress: walletAddr,
            pair: pairLabel?.trim() || `${coin}/USDT`,
            coin,
            side: isBuy ? "long" : "short",
            entryPrice: fillPrice,
            size: qty,
            stopLoss: slN ?? null,
            takeProfit: tpN ?? null,
            leverage,
            patternStatusAtEntry: aiPatternStatus ?? null,
            openedAt: new Date().toISOString(),
          });
        } catch (journalErr) {
          console.warn("[trade journal]", journalErr);
        }
      }

      setSize("");
      setLimitPrice("");
      setTakeProfit("");
      setStopLoss("");

      onOrderSubmit?.({
        isBuy,
        side: isBuy ? "long" : "short",
        orderType,
        qty,
        price: fillPrice,
        leverage,
        isSpot,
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
    <div className="flex flex-col gap-3 p-3">
      <div className="rounded-2xl border border-primary/15 bg-primary/5 p-3 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">Order Entry</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {demoOn
                ? "Practice mode — fills locally against $10,000 demo cash. After a fill, drag the green TP and red SL on the chart."
                : "Build the trade with size, leverage, and protective levels before sending it live."}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <div className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-background/80 px-2 py-1 text-[10px] text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" />
              {isSpot ? "Spot" : "Perps"}
            </div>
            <button
              type="button"
              className={cn(
                "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                demoOn
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  : "border-border text-muted-foreground",
              )}
              onClick={() => {
                const next = !demoOn;
                setDemoOn(next);
                setDemoMode(next);
                setDemoAccount(loadDemoAccount());
              }}
              data-testid="toggle-demo-mode"
            >
              {demoOn ? "Demo on" : "Demo off"}
            </button>
          </div>
        </div>
      </div>

      {/* Market / Limit toggle */}
      <div className="flex gap-1 rounded-xl bg-muted p-0.5">
        {(["market", "limit"] as const).map(t => (
          <button
            key={t}
            className={cn(
              "flex-1 rounded-lg py-2 text-xs font-medium capitalize transition-colors",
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
      <div className="rounded-xl border bg-card/60 px-3 py-2 text-[11px] space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground">{demoOn ? "Demo cash" : "Perp available"}</span>
          <span className="font-mono text-foreground">${fmt(tradableUsd)}</span>
        </div>
        {demoOn && (
          <div className="flex items-center justify-between text-amber-700 dark:text-amber-400">
            <span>Demo equity (incl. open PnL)</span>
            <span className="font-mono">${fmt(demoEq)}</span>
          </div>
        )}
        {!isSpot && (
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
          onChange={e => setSize(e.target.value)}
          className="h-9 font-mono text-right"
          data-testid="input-order-size"
        />
        <div className="grid grid-cols-4 gap-1">
          {[25, 50, 75, 100].map(pct => (
            <button
              key={pct}
              onClick={() => setPercent(pct)}
              className="h-7 rounded-lg border border-border bg-card text-[10px] font-mono transition-colors hover:bg-muted"
              data-testid={`size-pct-${pct}`}
            >
              {pct}%
            </button>
          ))}
        </div>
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
              className="h-9 font-mono text-right w-20 shrink-0"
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

      <div
        className="rounded-xl border border-primary/25 bg-primary/5 px-3 py-2.5 text-[12px] space-y-1.5"
        data-testid="pretrade-risk"
      >
        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-tight text-foreground">
          <Zap className="h-3.5 w-3.5 text-primary" />
          Risk calculator
        </div>
        {risk ? (
          <>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Notional</span>
              <span className="font-mono">{formatUsd(risk.notional)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Leverage</span>
              <span className="font-mono">{risk.leverage}x</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Margin</span>
              <span className="font-mono">{formatUsd(risk.margin)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Est. fees (in + out)</span>
              <span className="font-mono">{formatUsd(risk.roundTripFee)}</span>
            </div>
            {orderType === "market" && (
              <>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Typical slippage</span>
                  <span className="font-mono">{formatUsd(risk.typicalSlippageUsd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Max IOC slippage (2%)</span>
                  <span className="font-mono">{formatUsd(risk.maxMarketSlippageUsd)}</span>
                </div>
              </>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">Potential loss at stop</span>
              <span className={cn("font-mono", risk.potentialLoss != null ? "text-bearish" : "text-muted-foreground")}>
                {risk.potentialLoss != null
                  ? `${formatUsd(risk.potentialLoss)}${
                      risk.potentialLossPctOfMargin != null
                        ? ` (${risk.potentialLossPctOfMargin.toFixed(0)}% of margin)`
                        : ""
                    }`
                  : "Add a stop"}
              </span>
            </div>
            <p className="text-[10px] leading-snug text-muted-foreground">{risk.liquidationHint}</p>
          </>
        ) : (
          <p className="text-[11px] leading-snug text-muted-foreground">
            Type a size or tap 25%–100%. Loss, fees, and slippage fill in here before you send. Set a stop below for
            potential loss, or drag SL on the chart after a demo fill.
          </p>
        )}
      </div>

      {/* TP / SL */}
      {!isSpot && (
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className="text-[11px] text-bullish font-medium">Take Profit</span>
            <Input
              type="number"
              min="0"
              placeholder={fmt(currentPrice * 1.05)}
              value={takeProfit}
              onChange={e => setTakeProfit(e.target.value)}
              className="h-9 font-mono text-right text-bullish placeholder:text-muted-foreground"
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
            <span className="text-[11px] text-bearish font-medium">Stop Loss</span>
            <Input
              type="number"
              min="0"
              placeholder={fmt(currentPrice * 0.95)}
              value={stopLoss}
              onChange={e => setStopLoss(e.target.value)}
              className="h-9 font-mono text-right text-bearish placeholder:text-muted-foreground"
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
      )}

      {/* Buy / Sell buttons */}
      <div className="grid grid-cols-2 gap-2 pt-1">
        <Button
          className="h-11 rounded-xl font-semibold bg-bullish hover:bg-bullish/90 text-white shadow-lg shadow-emerald-500/10"
          onMouseEnter={() => setPreviewSide("long")}
          onFocus={() => setPreviewSide("long")}
          onClick={() => handleSubmit(true)}
          disabled={isSubmitting}
          data-testid="button-buy-long"
        >
          {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : isSpot ? "Buy" : "Buy / Long"}
        </Button>
        <Button
          className="h-11 rounded-xl font-semibold bg-bearish hover:bg-bearish/90 text-white shadow-lg shadow-rose-500/10"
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
          Connect your wallet to trade live, or turn Demo on to practise with $10,000.
        </p>
      )}

      {demoOn && (
        <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3" data-testid="demo-positions">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">Practice positions</p>
            <button
              type="button"
              className="text-[10px] text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => setDemoAccount(resetDemoAccount())}
              data-testid="reset-demo-account"
            >
              Reset ${DEMO_START_CASH.toLocaleString()}
            </button>
          </div>
          {demoAccount.positions.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">No open demo trades. Long or short to practise.</p>
          ) : (
            demoAccount.positions.map((p) => {
              const mark = p.coin === coin ? currentPrice : p.entry;
              const pnl = p.side === "long" ? p.size * (mark - p.entry) : p.size * (p.entry - mark);
              return (
                <div key={p.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono">
                    {p.side} {p.size} {p.coin} @ {fmt(p.entry)}
                  </span>
                  <span className={cn("font-mono", pnl >= 0 ? "text-bullish" : "text-bearish")}>
                    {formatUsd(pnl)}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 px-2 text-[10px]"
                    onClick={() => {
                      const closed = flattenDemoTrade(p.id, mark);
                      if (closed.ok) setDemoAccount(closed.account);
                    }}
                  >
                    Close
                  </Button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
