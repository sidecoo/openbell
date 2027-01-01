import { decodeAbiParameters, encodeFunctionData, parseAbi, parseEther, type Address, type Hex } from "viem";
import overlayData from "./mainnetCoreOverlay.json";

export const MAINNET_CORE_LAB_RPCS = [
  "https://bsc-rpc.publicnode.com",
  "https://bsc.drpc.org",
  "https://bsc-dataseed.bnbchain.org",
] as const;

export const MAINNET_CORE_LAB_DISCLAIMER =
  "State-override simulation against live BSC Mainnet Core bytecode — proves trade-module invariants, not mainnet FHE.";

export const OPENING_CLOSED_SELECTOR = "0x44d31dfa";

const CORE_BUY_ABI = parseAbi([
  "function buy(address token, uint256 amount, uint256 maxPayAmount, uint256 options, bytes proof) payable",
  "function sell(address token, uint256 amount, uint256 minReceiveAmount, uint256 options, bytes proof)",
]);

const TRADE_EVAL_ABI = parseAbi([
  "function evaluate((address token, address trader, uint256 amount, bool isBuy, uint256 timestamp, uint256 blockNumber, uint256 remainingForSale, uint256 totalRaised, uint256 curveQuote, bytes proof) ctx) view returns ((bool allowed, uint256 minAmount, uint256 maxAmount, (address recipient, uint16 bps)[] fees, bytes revertData))",
]);

export interface MainnetAttackVectorResult {
  id: string;
  label: string;
  phase: string;
  actor: string;
  expected: "REVERT" | "EXECUTED";
  outcome: "BLOCKED" | "EXECUTED" | "UNEXPECTED";
  passed: boolean;
  selector: string;
  detail: string;
  latencyMs: number;
}

export interface MainnetAttackSuiteReport {
  ok: boolean;
  rpcUrl: string;
  officialCore: Address;
  officialRegistry: Address;
  labToken: Address;
  labTradeClone: Address;
  snapshotBlock: number;
  passedCount: number;
  totalCount: number;
  totalMs: number;
  disclaimer: string;
  vectors: MainnetAttackVectorResult[];
}

/**
 * Builds minimal EVM runtime bytecode for the injected auction phase oracle:
 *   - phase(address) [0x4b3a2a6a] -> returns uint8(phaseNum)
 *   - book(address)  [0x7ca81460] -> returns address(bookAddr)
 */
export function buildPhaseOracleRuntime(phaseNum: number, bookAddr: Address): Hex {
  const ph = (phaseNum & 0xff).toString(16).padStart(2, "0");
  const bk = bookAddr.replace(/^0x/, "").toLowerCase().padStart(40, "0");
  return (
    "0x60003560e01c80" +
    "634b3a2a6a14601d57" +
    "637ca8146014602857" +
    "600080fd" +
    "5b60" +
    ph +
    "60005260206000f3" +
    "5b73" +
    bk +
    "60005260206000f3"
  ) as Hex;
}

/**
 * Malformed oracle bytecodes to verify fail-closed staticcall decoding:
 *   - mode 0: always REVERT
 *   - mode 1: returns 1 byte (0x09) instead of 32 bytes
 *   - mode 2: returns out-of-range phase value (99)
 */
export function buildMalformedOracleRuntime(mode: 0 | 1 | 2): Hex {
  if (mode === 0) return "0x600080fd";
  if (mode === 1) return "0x600960005360016000f3";
  return "0x606360005260206000f3";
}

interface JsonRpcResponse {
  result?: Hex;
  error?: { code?: number; message?: string; data?: string };
}

type AccountStateOverride = { code?: string; state?: Record<string, string>; stateDiff?: Record<string, string> };

async function ethCallWithFallback(
  tx: { from: Address; to: Address; data: Hex; value?: Hex },
  stateOverrides: Record<string, AccountStateOverride>,
  rpcUrls: readonly string[] = MAINNET_CORE_LAB_RPCS,
): Promise<{ rpcUrl: string; resp: JsonRpcResponse; latencyMs: number }> {
  let lastErr: Error | null = null;
  for (const rpcUrl of rpcUrls) {
    const t0 = Date.now();
    try {
      const r = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [tx, "latest", stateOverrides],
        }),
      });
      if (!r.ok) {
        lastErr = new Error(`HTTP ${r.status} from ${rpcUrl}`);
        continue;
      }
      const json = (await r.json()) as JsonRpcResponse;
      // If RPC doesn't support state overrides it usually returns -32602 / invalid params; try fallback
      if (json.error && json.error.code === -32602 && !json.error.data) {
        lastErr = new Error(`RPC ${rpcUrl} rejected state override: ${json.error.message ?? "invalid params"}`);
        continue;
      }
      return { rpcUrl, resp: json, latencyMs: Date.now() - t0 };
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw lastErr ?? new Error("All BSC Mainnet RPC endpoints failed for state-override eth_call.");
}

function extractRevertSelector(err?: { data?: string; message?: string }): string {
  const raw = typeof err?.data === "string" ? err.data : "";
  if (raw.startsWith("0x") && raw.length >= 10) return raw.slice(0, 10).toLowerCase();
  const m = (err?.message ?? "").match(/0x[0-9a-fA-F]{8}/);
  return m ? m[0].toLowerCase() : "0x";
}

function buildStateOverrides(oracleCode: Hex): Record<string, AccountStateOverride> {
  return {
    ...(overlayData.baseStateOverrides as Record<string, AccountStateOverride>),
    [overlayData.labOracle.toLowerCase()]: { code: oracleCode },
  };
}

/**
 * Runs the 5-vector Hero live attack suite directly against live BSC Mainnet Official OpenFourCore (0xebe7...7f3):
 *   1. Block-0 direct buy during OPEN -> REVERT (OpeningClosed 0x44d31dfa)
 *   2. Forged uint256.max timestamp -> evaluate() allowed=false (OpeningClosed 0x44d31dfa)
 *   3. Rogue router impersonating OpeningBook during EXECUTING -> REVERT (OpeningClosed 0x44d31dfa)
 *   4. Creator front-run during PREPARING -> REVERT (OpeningClosed 0x44d31dfa)
 *   5. Legitimate post-open buy after EXECUTED -> EXECUTED (succeeds on live Mainnet Core!)
 */
export async function runHeroMainnetAttackSuite(
  rpcUrls: readonly string[] = MAINNET_CORE_LAB_RPCS,
): Promise<MainnetAttackSuiteReport> {
  const t0 = Date.now();
  const officialCore = overlayData.officialCore as Address;
  const officialRegistry = overlayData.officialRegistry as Address;
  const labToken = overlayData.labToken as Address;
  const labTradeClone = overlayData.labTradeClone as Address;
  const sniper = overlayData.actors.sniper as Address;
  const creator = overlayData.actors.creator as Address;
  const book = overlayData.actors.book as Address;

  const oneLot = 100_000_000n * 10n ** 18n;
  const buyCalldata = encodeFunctionData({
    abi: CORE_BUY_ABI,
    functionName: "buy",
    args: [labToken, oneLot, parseEther("0.1"), 0n, "0x"],
  });
  const forgedTsEvalData = encodeFunctionData({
    abi: TRADE_EVAL_ABI,
    functionName: "evaluate",
    args: [
      {
        token: labToken,
        trader: sniper,
        amount: oneLot,
        isBuy: true,
        timestamp: 2n ** 256n - 1n,
        blockNumber: 2n ** 256n - 1n,
        remainingForSale: 8_000_000_000n * 10n ** 18n,
        totalRaised: 0n,
        curveQuote: 0n,
        proof: "0x",
      },
    ],
  });

  const [c1, c2, c3, c4, c5] = await Promise.all([
    ethCallWithFallback({ from: sniper, to: officialCore, data: buyCalldata }, buildStateOverrides(buildPhaseOracleRuntime(2, book)), rpcUrls),
    ethCallWithFallback({ from: sniper, to: labTradeClone, data: forgedTsEvalData }, buildStateOverrides(buildPhaseOracleRuntime(2, book)), rpcUrls),
    ethCallWithFallback({ from: sniper, to: officialCore, data: buyCalldata }, buildStateOverrides(buildPhaseOracleRuntime(8, book)), rpcUrls),
    ethCallWithFallback({ from: creator, to: officialCore, data: buyCalldata }, buildStateOverrides(buildPhaseOracleRuntime(1, book)), rpcUrls),
    ethCallWithFallback({ from: sniper, to: officialCore, data: buyCalldata }, buildStateOverrides(buildPhaseOracleRuntime(9, book)), rpcUrls),
  ]);

  const vectors: MainnetAttackVectorResult[] = [];

  // 1. Block-0 Buy during OPEN
  {
    const sel = extractRevertSelector(c1.resp.error);
    const blocked = Boolean(c1.resp.error) && sel === OPENING_CLOSED_SELECTOR;
    vectors.push({
      id: "block0-buy",
      label: "Block-0 Direct core.buy()",
      phase: "OPEN",
      actor: "Sniper",
      expected: "REVERT",
      outcome: blocked ? "BLOCKED" : "UNEXPECTED",
      passed: blocked,
      selector: sel,
      detail: blocked
        ? `Mainnet Core reverted with OpeningClosed (${sel})`
        : `Unexpected response: ${JSON.stringify(c1.resp.error ?? c1.resp.result).slice(0, 80)}`,
      latencyMs: c1.latencyMs,
    });
  }

  // 2. Forged uint256.max Timestamp
  {
    let allowed = true;
    let sel = "0x";
    if (c2.resp.result && c2.resp.result.length > 10) {
      try {
        const [decoded] = decodeAbiParameters(
          [
            {
              type: "tuple",
              components: [
                { name: "allowed", type: "bool" },
                { name: "minAmount", type: "uint256" },
                { name: "maxAmount", type: "uint256" },
                {
                  name: "fees",
                  type: "tuple[]",
                  components: [
                    { name: "recipient", type: "address" },
                    { name: "bps", type: "uint16" },
                  ],
                },
                { name: "revertData", type: "bytes" },
              ],
            },
          ],
          c2.resp.result,
        );
        allowed = decoded.allowed;
        sel = decoded.revertData.slice(0, 10).toLowerCase();
      } catch {
        allowed = true;
      }
    }
    const blocked = !allowed && sel === OPENING_CLOSED_SELECTOR;
    vectors.push({
      id: "forged-timestamp",
      label: "Forged Timestamp (uint256.max)",
      phase: "OPEN",
      actor: "Sniper",
      expected: "REVERT",
      outcome: blocked ? "BLOCKED" : "UNEXPECTED",
      passed: blocked,
      selector: sel,
      detail: blocked
        ? `evaluate() ignored forged timestamp -> allowed=false (${sel})`
        : `Unexpected evaluate() result (allowed=${String(allowed)}, sel=${sel})`,
      latencyMs: c2.latencyMs,
    });
  }

  // 3. Rogue Router during EXECUTING
  {
    const sel = extractRevertSelector(c3.resp.error);
    const blocked = Boolean(c3.resp.error) && sel === OPENING_CLOSED_SELECTOR;
    vectors.push({
      id: "rogue-router",
      label: "Rogue Router Impersonating Book",
      phase: "EXECUTING",
      actor: "Rogue Router",
      expected: "REVERT",
      outcome: blocked ? "BLOCKED" : "UNEXPECTED",
      passed: blocked,
      selector: sel,
      detail: blocked
        ? `Non-book caller rejected during EXECUTING (${sel})`
        : `Unexpected response: ${JSON.stringify(c3.resp.error ?? c3.resp.result).slice(0, 80)}`,
      latencyMs: c3.latencyMs,
    });
  }

  // 4. Creator Front-Run during PREPARING
  {
    const sel = extractRevertSelector(c4.resp.error);
    const blocked = Boolean(c4.resp.error) && sel === OPENING_CLOSED_SELECTOR;
    vectors.push({
      id: "creator-frontrun",
      label: "Creator Self-Buy Front-Run",
      phase: "PREPARING",
      actor: "Creator",
      expected: "REVERT",
      outcome: blocked ? "BLOCKED" : "UNEXPECTED",
      passed: blocked,
      selector: sel,
      detail: blocked
        ? `Creator direct core.buy() blocked before bell (${sel})`
        : `Unexpected response: ${JSON.stringify(c4.resp.error ?? c4.resp.result).slice(0, 80)}`,
      latencyMs: c4.latencyMs,
    });
  }

  // 5. Legitimate Post-Open Buy after EXECUTED
  {
    const executed = !c5.resp.error && typeof c5.resp.result === "string";
    vectors.push({
      id: "post-open-buy",
      label: "Legitimate Post-Open core.buy()",
      phase: "EXECUTED",
      actor: "Buyer",
      expected: "EXECUTED",
      outcome: executed ? "EXECUTED" : "UNEXPECTED",
      passed: executed,
      selector: executed ? "EXECUTED" : extractRevertSelector(c5.resp.error),
      detail: executed
        ? "Mainnet Core executed 100M-token BondingCurveModule buy cleanly"
        : `Post-open buy failed: ${JSON.stringify(c5.resp.error).slice(0, 90)}`,
      latencyMs: c5.latencyMs,
    });
  }

  const passedCount = vectors.filter((v) => v.passed).length;
  return {
    ok: passedCount === vectors.length,
    rpcUrl: c1.rpcUrl,
    officialCore,
    officialRegistry,
    labToken,
    labTradeClone,
    snapshotBlock: overlayData.snapshotBlock,
    passedCount,
    totalCount: vectors.length,
    totalMs: Date.now() - t0,
    disclaimer: MAINNET_CORE_LAB_DISCLAIMER,
    vectors,
  };
}
