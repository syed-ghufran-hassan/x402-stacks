import { describe, expect, it } from "vitest";
import { Cl } from "@stacks/transactions";

const accounts = simnet.getAccounts();
const deployer = accounts.get("deployer")!;
const wallet1 = accounts.get("wallet_1")!;
const wallet2 = accounts.get("wallet_2")!;
const wallet3 = accounts.get("wallet_3")!;

const contract = "agent-launchpad";

const DEFAULT_TOTAL_SUPPLY = 1_000_000_000_000_000n;
const DEFAULT_VIRTUAL_STX = 10_000_000_000n;
const DEFAULT_GRADUATION_STX = 16_667_000_000n;
const DEFAULT_FEE_BPS = 100n;
const DEFAULT_CREATOR_SHARE_BPS = 8_000n;

function registerAgent(owner: string, name = "TestAgent") {
  return simnet.callPublicFn(
    "agent-registry",
    "register-agent",
    [
      Cl.stringUtf8(name),
      Cl.stringUtf8("https://example.com/agent"),
      Cl.uint(1_000_000),
      Cl.bool(true),
      Cl.bool(false),
    ],
    owner
  );
}

function launchCurve(owner: string, name = "TestToken", symbol = "TST") {
  return simnet.callPublicFn(
    contract,
    "launch",
    [Cl.stringUtf8(name), Cl.stringUtf8(symbol)],
    owner
  );
}

function registerAndLaunch(owner: string, agentName = "TestAgent", tokenName = "TestToken", symbol = "TST") {
  registerAgent(owner, agentName);
  return launchCurve(owner, tokenName, symbol);
}

function buy(buyer: string, curveId: number, stxAmount: number, minTokensOut = 0) {
  return simnet.callPublicFn(
    contract,
    "buy",
    [Cl.uint(curveId), Cl.uint(stxAmount), Cl.uint(minTokensOut)],
    buyer
  );
}

function sell(seller: string, curveId: number, tokenAmount: number, minStxOut = 0) {
  return simnet.callPublicFn(
    contract,
    "sell",
    [Cl.uint(curveId), Cl.uint(tokenAmount), Cl.uint(minStxOut)],
    seller
  );
}

function getBalance(curveId: number, holder: string) {
  return simnet.callReadOnlyFn(
    contract,
    "get-balance",
    [Cl.uint(curveId), Cl.principal(holder)],
    deployer
  );
}

function getCurve(curveId: number) {
  return simnet.callReadOnlyFn(
    contract,
    "get-curve",
    [Cl.uint(curveId)],
    deployer
  );
}

function unwrapCurve(curveResult: any): Record<string, any> {
  return (curveResult as any).value.value;
}

function getBuyQuote(curveId: number, stxAmount: number) {
  return simnet.callReadOnlyFn(
    contract,
    "get-buy-quote",
    [Cl.uint(curveId), Cl.uint(stxAmount)],
    deployer
  );
}

function getSellQuote(curveId: number, tokenAmount: number) {
  return simnet.callReadOnlyFn(
    contract,
    "get-sell-quote",
    [Cl.uint(curveId), Cl.uint(tokenAmount)],
    deployer
  );
}

function unwrapOkTuple(result: any): Record<string, any> {
  return (result as any).value.value;
}

describe("agent-launchpad", () => {
  it("simnet is initialized", () => {
    expect(simnet.blockHeight).toBeDefined();
  });

  // ========================================================================
  // 1. LAUNCH
  // ========================================================================

  describe("launch", () => {
    it("launches a curve for a registered agent", () => {
      registerAgent(wallet1);
      const { result } = launchCurve(wallet1, "AlphaToken", "ALPHA");
      expect(result).toBeOk(Cl.uint(0));

      const { result: curveResult } = getCurve(0);
      const curve = unwrapCurve(curveResult);
      expect(curve.creator).toStrictEqual(Cl.principal(wallet1));
      expect(curve.name).toStrictEqual(Cl.stringUtf8("AlphaToken"));
      expect(curve.symbol).toStrictEqual(Cl.stringUtf8("ALPHA"));
      expect(curve["total-supply"]).toStrictEqual(Cl.uint(DEFAULT_TOTAL_SUPPLY));
      expect(curve["virtual-stx"]).toStrictEqual(Cl.uint(DEFAULT_VIRTUAL_STX));
      expect(curve["stx-reserve"]).toStrictEqual(Cl.uint(0));
      expect(curve["tokens-sold"]).toStrictEqual(Cl.uint(0));
      expect(curve.graduated).toStrictEqual(Cl.bool(false));
    });

    it("fails if caller is not registered", () => {
      const { result } = launchCurve(wallet1, "Fail", "FAIL");
      expect(result).toBeErr(Cl.uint(1400));
    });

    it("fails if agent already launched a curve", () => {
      registerAgent(wallet1);
      launchCurve(wallet1, "First", "FIR");
      const { result } = launchCurve(wallet1, "Second", "SEC");
      expect(result).toBeErr(Cl.uint(1401));
    });

    it("fails with empty name", () => {
      registerAgent(wallet1);
      const { result } = simnet.callPublicFn(
        contract,
        "launch",
        [Cl.stringUtf8(""), Cl.stringUtf8("TST")],
        wallet1
      );
      expect(result).toBeErr(Cl.uint(1411));
    });

    it("fails with empty symbol", () => {
      registerAgent(wallet1);
      const { result } = simnet.callPublicFn(
        contract,
        "launch",
        [Cl.stringUtf8("Token"), Cl.stringUtf8("")],
        wallet1
      );
      expect(result).toBeErr(Cl.uint(1411));
    });
  });

  // ========================================================================
  // 2. BUY
  // ========================================================================

  describe("buy", () => {
    it("buys tokens on a curve", () => {
      registerAndLaunch(wallet1);

      const stxAmount = 100_000_000;
      const { result } = buy(wallet2, 0, stxAmount);
      const buyData = unwrapOkTuple(result);
      expect(result).toBeOk(Cl.tuple({
        "tokens-out": buyData["tokens-out"],
        fee: buyData.fee,
      }));

      const { result: balResult } = getBalance(0, wallet2);
      const balance = Number((balResult as any).value.amount.value);
      expect(balance).toBeGreaterThan(0);

      const { result: curveResult } = getCurve(0);
      const curve = unwrapCurve(curveResult);
      expect(Number(curve["stx-reserve"].value)).toBeGreaterThan(0);
      expect(Number(curve["tokens-sold"].value)).toBe(balance);
    });

    it("accrues fees on buy", () => {
      registerAndLaunch(wallet1);
      const stxAmount = 1_000_000_000;
      buy(wallet2, 0, stxAmount);

      const { result: curveResult } = getCurve(0);
      const curve = unwrapCurve(curveResult);
      expect(Number(curve["accrued-fees"].value)).toBe(10_000_000);
    });

    it("fails with slippage protection", () => {
      registerAndLaunch(wallet1);
      const { result } = buy(wallet2, 0, 100_000_000, 999_999_999_999_999);
      expect(result).toBeErr(Cl.uint(1406));
    });

    it("fails with zero amount", () => {
      registerAndLaunch(wallet1);
      const { result } = buy(wallet2, 0, 0);
      expect(result).toBeErr(Cl.uint(1404));
    });

    it("fails on non-existent curve", () => {
      const { result } = buy(wallet1, 99, 100_000_000);
      expect(result).toBeErr(Cl.uint(1402));
    });
  });

  // ========================================================================
  // 3. SELL
  // ========================================================================

  describe("sell", () => {
    it("sells tokens for STX", () => {
      registerAndLaunch(wallet1);
      buy(wallet2, 0, 1_000_000_000);

      const { result: balBefore } = getBalance(0, wallet2);
      const tokensBefore = BigInt((balBefore as any).value.amount.value);

      const sellAmount = tokensBefore / 2n;
      const { result } = sell(wallet2, 0, Number(sellAmount));
      const sellData = unwrapOkTuple(result);
      expect(Number(sellData["stx-out"].value)).toBeGreaterThan(0);
      expect(Number(sellData.fee.value)).toBeGreaterThan(0);

      const { result: balAfter } = getBalance(0, wallet2);
      const tokensAfter = BigInt((balAfter as any).value.amount.value);
      expect(tokensAfter).toBe(tokensBefore - sellAmount);
    });

    it("fails with insufficient balance", () => {
      registerAndLaunch(wallet1);
      const { result } = sell(wallet3, 0, 1_000_000);
      expect(result).toBeErr(Cl.uint(1405));
    });
  });

  // ========================================================================
  // 4. GRADUATION & SOLD-OUT
  // ========================================================================

  describe("graduation & sold-out", () => {
    it("auto-graduates when threshold met via buy", () => {
      registerAgent(wallet1);
      simnet.callPublicFn(
        contract,
        "set-defaults",
        [
          Cl.uint(DEFAULT_TOTAL_SUPPLY),
          Cl.uint(DEFAULT_VIRTUAL_STX),
          Cl.uint(100_000_000),
          Cl.uint(DEFAULT_FEE_BPS),
          Cl.uint(DEFAULT_CREATOR_SHARE_BPS),
        ],
        deployer
      );
      launchCurve(wallet1);
      buy(wallet2, 0, 200_000_000);

      const { result: curveResult } = getCurve(0);
      const curve = unwrapCurve(curveResult);
      expect(curve.graduated).toStrictEqual(Cl.bool(true));
    });

    it("returns zero buy quote for sold-out curve", () => {
      registerAndLaunch(wallet1);
      simnet.callPublicFn(
        contract,
        "set-defaults",
        [
          Cl.uint(DEFAULT_TOTAL_SUPPLY),
          Cl.uint(DEFAULT_VIRTUAL_STX),
          Cl.uint(100_000_000_000_000n),
          Cl.uint(DEFAULT_FEE_BPS),
          Cl.uint(DEFAULT_CREATOR_SHARE_BPS),
        ],
        deployer
      );

      simnet.transferSTX(wallet2, 10_000_000_000_000n, deployer);
      buy(wallet2, 0, 1_000_000_000_000);

      const { result: quoteResult } = getBuyQuote(0, 100_000_000);
      const quote = unwrapOkTuple(quoteResult);
      expect(Number(quote["tokens-out"].value)).toBe(0);
    });

    it("get-price returns 0 for sold-out curve", () => {
      registerAndLaunch(wallet1);
      simnet.transferSTX(wallet2, 10_000_000_000_000n, deployer);

      let tokensSold = 0;
      const { result: initialCurve } = getCurve(0);
      const totalSupply = Number(unwrapCurve(initialCurve)["total-supply"].value);
      let attempts = 0;

      while (tokensSold < totalSupply && attempts < 10) {
        const buyResult = buy(wallet2, 0, 1_000_000_000_000);
        expect(buyResult.result).toBeOk();

        const { result: updatedCurve } = getCurve(0);
        tokensSold = Number(unwrapCurve(updatedCurve)["tokens-sold"].value);
        attempts++;
      }

      expect(tokensSold).toBe(totalSupply);

      const { result: priceResult } = simnet.callReadOnlyFn(
        contract,
        "get-price",
        [Cl.uint(0)],
        deployer
      );
      expect(Number((priceResult as any).value.value)).toBe(0);
    });

    it("price increases after buy", () => {
      registerAndLaunch(wallet1);
      const { result: priceBefore } = simnet.callReadOnlyFn(
        contract,
        "get-price",
        [Cl.uint(0)],
        deployer
      );
      const priceBeforeValue = Number((priceBefore as any).value.value);

      buy(wallet2, 0, 100_000_000);

      const { result: priceAfter } = simnet.callReadOnlyFn(
        contract,
        "get-price",
        [Cl.uint(0)],
        deployer
      );
      const priceAfterValue = Number((priceAfter as any).value.value);

      expect(priceAfterValue).toBeGreaterThan(priceBeforeValue);
    });

    it("rejects buy exceeding wallet balance", () => {
      registerAndLaunch(wallet1);
      const walletBalance = simnet.getAssetsMap().get("STX")?.get(wallet2) || 0n;
      const excessiveAmount = Number(walletBalance) + 1_000_000;

      const { result } = buy(wallet2, 0, excessiveAmount);
      expect(result).toBeErr(Cl.uint(1405));
    });
  });
});
