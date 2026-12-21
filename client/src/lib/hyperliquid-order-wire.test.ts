import { getAddress } from "ethers";
import { describe, expect, it } from "vitest";
import { HL_BUILDER_ADDRESS, HL_BUILDER_FEE_F } from "@/lib/hyperliquid-platform-config";
import {
  buildExchangePostBody,
  existingPositionIsCross,
  firstOrderWireError,
  formatHlExchangeError,
  hlBuilderOrderField,
  isBuilderFeeOrderError,
  isMissingApiWalletError,
  orderTypeToWire,
} from "./hyperliquid-order-wire";
import { sizeToWire } from "./hyperliquid-client";

describe("formatHlExchangeError", () => {
  it("stringifies object response.data instead of [object Object]", () => {
    expect(
      formatHlExchangeError({
        status: "err",
        response: { data: { code: "BadNonce" } },
      }),
    ).toBe('{"code":"BadNonce"}');
  });

  it("uses a string response body", () => {
    expect(formatHlExchangeError({ response: "  Failed to tick  " })).toBe("Failed to tick");
  });
});

describe("order error classifiers", () => {
  it("detects builder fee rejection", () => {
    expect(isBuilderFeeOrderError("Builder fee has not been approved")).toBe(true);
    expect(isBuilderFeeOrderError("Insufficient margin")).toBe(false);
  });

  it("detects a missing API wallet", () => {
    expect(isMissingApiWalletError("User or API Wallet 0xabc does not exist.")).toBe(true);
    expect(isMissingApiWalletError("Asset does not exist")).toBe(false);
  });

  it("reads the first order-status error", () => {
    expect(firstOrderWireError([{ filled: { oid: 1 } }, { error: "Order could not immediately match" }])).toBe(
      "Order could not immediately match",
    );
  });
});

describe("builder + payload wire", () => {
  it("checksums the builder address like approveBuilderFee", () => {
    const field = hlBuilderOrderField();
    expect(field.b).toBe(getAddress(HL_BUILDER_ADDRESS));
    expect(field.b).not.toBe(HL_BUILDER_ADDRESS);
    expect(field.f).toBe(HL_BUILDER_FEE_F);
  });

  it("omits vaultAddress for the master account", () => {
    const body = buildExchangePostBody({ type: "order" }, 1, { r: "0x", s: "0x", v: 27 });
    expect(body).not.toHaveProperty("vaultAddress");
    expect(
      buildExchangePostBody({ type: "order" }, 1, {}, "0x1111111111111111111111111111111111111111"),
    ).toHaveProperty("vaultAddress");
  });

  it("uses FrontendMarket for market orders", () => {
    expect(orderTypeToWire("market")).toEqual({ limit: { tif: "FrontendMarket" } });
    expect(orderTypeToWire("limit")).toEqual({ limit: { tif: "Gtc" } });
  });
});

describe("sizeToWire", () => {
  it("keeps BTC-style 5 decimal lots without 5-sigfig rounding", () => {
    expect(sizeToWire(0.00123, 5)).toBe("0.00123");
    expect(sizeToWire(0.0000004, 5)).toBe("0");
  });
});

describe("existingPositionIsCross", () => {
  it("defaults to cross when there is no position", () => {
    expect(existingPositionIsCross([], "BTC")).toBe(true);
  });

  it("follows an isolated open position", () => {
    expect(
      existingPositionIsCross(
        [{ position: { coin: "BTC", szi: "0.01", leverage: { type: "isolated" } } }],
        "BTC",
      ),
    ).toBe(false);
  });
});
