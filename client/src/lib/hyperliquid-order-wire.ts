import { getAddress } from "ethers";
import { HL_BUILDER_ADDRESS, HL_BUILDER_FEE_F } from "@/lib/hyperliquid-platform-config";

/** Human-readable Hyperliquid exchange error (never `[object Object]`). */
export function formatHlExchangeError(result: unknown): string {
  if (result == null) return "Exchange returned an empty response.";
  if (typeof result === "string" && result.trim()) return result.trim();
  const r = result as {
    status?: string;
    response?: string | { data?: unknown; type?: string };
    error?: string;
  };
  if (typeof r.response === "string" && r.response.trim()) return r.response.trim();
  if (r.response && typeof r.response === "object" && r.response.data != null) {
    const d = r.response.data;
    return typeof d === "string" ? d : JSON.stringify(d);
  }
  if (r.error && String(r.error).trim()) return String(r.error).trim();
  try {
    return JSON.stringify(result);
  } catch {
    return "Exchange request failed.";
  }
}

export function firstOrderWireError(statuses: unknown): string | null {
  if (!Array.isArray(statuses)) return null;
  for (const st of statuses) {
    if (st && typeof st === "object" && "error" in st) {
      const msg = String((st as { error: unknown }).error ?? "").trim();
      if (msg) return msg;
    }
  }
  return null;
}

export function isBuilderFeeOrderError(message: string): boolean {
  const m = message.toLowerCase();
  if (!m.includes("builder")) return false;
  return (
    m.includes("not been approved") ||
    m.includes("not approved") ||
    m.includes("exceed") ||
    m.includes("max fee") ||
    m.includes("builder fee")
  );
}

export function isMissingApiWalletError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes("user or api wallet") ||
    (m.includes("api wallet") && m.includes("does not exist")) ||
    (m.includes("does not exist") && m.includes("wallet"))
  );
}

/** Checksummed builder wire — must match `approveBuilderFee`. */
export function hlBuilderOrderField(): { b: string; f: number } {
  return { b: getAddress(HL_BUILDER_ADDRESS), f: HL_BUILDER_FEE_F };
}

/**
 * Exchange POST body. Omit `vaultAddress` for the master account so the payload
 * matches `signL1Action` (undefined vault marker).
 */
export function buildExchangePostBody(
  action: unknown,
  nonce: number,
  signature: unknown,
  vaultAddress?: string | null,
): Record<string, unknown> {
  const body: Record<string, unknown> = { action, nonce, signature };
  if (vaultAddress) body.vaultAddress = vaultAddress;
  return body;
}

/** Market orders use the same TIF as the Hyperliquid UI. */
export function orderTypeToWire(orderType: "market" | "limit"): { limit: { tif: string } } {
  if (orderType === "market") {
    return { limit: { tif: "FrontendMarket" } };
  }
  return { limit: { tif: "Gtc" } };
}

export function existingPositionIsCross(
  assetPositions: Array<{ position: { coin: string; szi: string; leverage?: { type?: string } } }> | undefined,
  coin: string,
): boolean {
  const pos = assetPositions?.find(
    (ap) => ap.position.coin === coin && Number.parseFloat(ap.position.szi) !== 0,
  );
  if (!pos) return true;
  return (pos.position.leverage?.type || "cross") !== "isolated";
}
