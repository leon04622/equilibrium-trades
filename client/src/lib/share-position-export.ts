import type { SharePositionSnapshot } from "@/lib/share-position-types";

const W = 1040;
const H = 600;

function fmtPrice(p: number): string {
  if (p >= 10000) return p.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (p >= 1) return p.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return p.toFixed(4);
}

const SCALE_WIN = "/branding/pnl-scale-winning.jpg";
const SCALE_LOSS = "/branding/pnl-scale-losing.jpg";

function loadShareArt(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.width, h / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

/** Rasterize branded share card to PNG (no html2canvas). */
export async function renderSharePositionPng(data: SharePositionSnapshot): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas not supported");
  }

  const profit = data.unrealizedPnl >= 0;
  const accent = profit ? "#22c55e" : "#ef4444";
  const accentDim = profit ? "rgba(34,197,94,0.15)" : "rgba(239,68,68,0.15)";
  const primary = "#3b82f6";

  ctx.fillStyle = "#0a0e14";
  ctx.fillRect(0, 0, W, H);

  const art = await loadShareArt(profit ? SCALE_WIN : SCALE_LOSS);
  const artX = W * 0.42;
  const artW = W - artX;
  if (art) {
    drawCover(ctx, art, artX, 0, artW, H);
    const fade = ctx.createLinearGradient(artX, 0, artX + artW * 0.45, 0);
    fade.addColorStop(0, "#0a0e14");
    fade.addColorStop(1, "rgba(10,14,20,0)");
    ctx.fillStyle = fade;
    ctx.fillRect(artX, 0, artW, H);
  }

    // Brand row
    ctx.fillStyle = "rgba(59,130,246,0.2)";
    ctx.fillRect(48, 48, 56, 56);
    ctx.strokeStyle = "rgba(59,130,246,0.4)";
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, 56, 56);
    ctx.fillStyle = primary;
    ctx.font = "bold 28px system-ui, sans-serif";
    ctx.fillText("E", 64, 88);

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "600 32px system-ui, sans-serif";
    ctx.fillText("Equilibrium", 120, 88);

    // Coin + side
    ctx.font = "bold 44px ui-monospace, monospace";
    ctx.fillText(data.coin, 48, 160);

    const sideLabel = `${data.side === "long" ? "LONG" : "SHORT"} ${data.leverage}x`;
    ctx.font = "bold 22px system-ui, sans-serif";
    const badgeW = ctx.measureText(sideLabel).width + 32;
    ctx.fillStyle = accentDim;
    ctx.fillRect(48, 172, badgeW, 40);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 172, badgeW, 40);
    ctx.fillStyle = accent;
    ctx.fillText(sideLabel, 64, 200);

    // PnL (USD + ROE)
    ctx.font = "bold 72px ui-monospace, monospace";
    ctx.fillStyle = accent;
    const pnlAbs = Math.abs(data.unrealizedPnl);
    const pnlStr =
      pnlAbs >= 1000
        ? pnlAbs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : pnlAbs.toFixed(2);
    const pnlText = `${data.unrealizedPnl >= 0 ? "+" : "-"}$${pnlStr}`;
    ctx.fillText(pnlText, 48, 290);

    ctx.font = "bold 44px ui-monospace, monospace";
    ctx.fillStyle = accent;
    const roeText = `${data.roePct >= 0 ? "+" : ""}${data.roePct.toFixed(1)}% ROE`;
    ctx.fillText(roeText, 48, 350);

    // Prices
    ctx.fillStyle = "#94a3b8";
    ctx.font = "600 20px system-ui, sans-serif";
    ctx.fillText("ENTRY PRICE", 48, H - 100);
    ctx.fillText("MARK PRICE", 280, H - 100);
    ctx.fillStyle = "#f1f5f9";
    ctx.font = "500 28px ui-monospace, monospace";
    ctx.fillText(fmtPrice(data.entryPrice), 48, H - 60);
    ctx.fillText(fmtPrice(data.markPrice), 280, H - 60);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (out) => {
        if (out) resolve(out);
        else reject(new Error("Failed to create image"));
      },
      "image/png",
      1,
    );
  });
  return blob;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
