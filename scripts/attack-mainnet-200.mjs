/**
 * OpenBell — 200+ Vector BSC Mainnet Official OpenFourCore State-Override Attack Suite (`npm run attack:mainnet`)
 *
 * Executes 216 real `eth_call` state-override vectors directly against live BSC Mainnet Official OpenFourCore
 * (`0xebe7b6C1089D9F72aD07f34E36d898e44E5e27f3`) bytecode, proving SealedOpenTradeModule fail-closed invariants:
 *   - All 12 Auction Phases x 4 Actors (Sniper, Creator, OpeningBook, Stranger) x 2 Directions (Buy / Sell)
 *   - Forged timestamps (0, 1, closeAt+1, type(uint64).max, type(uint256).max) & forged proof payloads
 *   - Wrong-token targeting & zero-trader probes
 *   - Malformed / reverting / dirty-word oracle staticcall fault injection
 *   - Live Mainnet Core `core.buy()` reverts across all 10 locked phases + legitimate `EXECUTED` & `REFUNDING` buys!
 *
 * Scope disclosure: State-override simulation against live BSC Mainnet Core bytecode — proves trade-module
 * invariants on official Mainnet Core, NOT mainnet FHE execution (Zama fhEVM runs on BSC Testnet Chain 97).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeAbiParameters, encodeFunctionData, parseAbi, parseEther } from "viem";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const OVERLAY_PATH = path.resolve(REPO_ROOT, "apps/web/src/lib/mainnetCoreOverlay.json");
const overlay = JSON.parse(fs.readFileSync(OVERLAY_PATH, "utf8"));

const RPCS = [
  process.env.RPC56,
  "https://bsc-rpc.publicnode.com",
  "https://bsc.drpc.org",
  "https://bsc-dataseed.bnbchain.org",
].filter(Boolean);

const OPENING_CLOSED_SELECTOR = "0x44d31dfa";
const PHASES = [
  "UNREGISTERED",
  "PREPARING",
  "OPEN",
  "CLEARING",
  "DECRYPTING",
  "PRICED",
  "UNWRAP_REQUESTED",
  "UNWRAPPED",
  "EXECUTING",
  "EXECUTED",
  "ABORTING",
  "REFUNDING",
];

const CORE_ABI = parseAbi([
  "function buy(address token, uint256 amount, uint256 maxPayAmount, uint256 options, bytes proof) payable",
]);
const TRADE_ABI = parseAbi([
  "function evaluate((address token, address trader, uint256 amount, bool isBuy, uint256 timestamp, uint256 blockNumber, uint256 remainingForSale, uint256 totalRaised, uint256 curveQuote, bytes proof) ctx) view returns ((bool allowed, uint256 minAmount, uint256 maxAmount, (address recipient, uint16 bps)[] fees, bytes revertData))",
]);

function buildOracleCode(phaseNum, bookAddr) {
  const ph = (phaseNum & 0xff).toString(16).padStart(2, "0");
  const bk = bookAddr.replace(/^0x/, "").toLowerCase().padStart(40, "0");
  return (
    "0x60003560e01c80" +
    "634b3a2a6a14601d57" +
    "637ca8146014602857" +
    "600080fd" +
    "5b60" + ph + "60005260206000f3" +
    "5b73" + bk + "60005260206000f3"
  );
}

function buildMalformedOracle(mode) {
  if (mode === 0) return "0x600080fd"; // revert
  if (mode === 1) return "0x600960005360016000f3"; // 1-byte truncated return
  if (mode === 2) return "0x606360005260206000f3"; // out-of-range uint256(99)
  return "0x"; // empty EOA (no code)
}

function stateWithOracle(code) {
  return {
    ...overlay.baseStateOverrides,
    [overlay.labOracle.toLowerCase()]: { code },
  };
}

let activeRpc = RPCS[0];

async function ethCallBatch(calls) {
  const payload = calls.map((c, idx) => ({
    jsonrpc: "2.0",
    id: idx + 1,
    method: "eth_call",
    params: [c.tx, "latest", c.overrides],
  }));
  for (const rpc of [activeRpc, ...RPCS.filter((r) => r !== activeRpc)]) {
    try {
      const resp = await fetch(rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) continue;
      const arr = await resp.json();
      if (!Array.isArray(arr) || arr.length !== calls.length) continue;
      activeRpc = rpc;
      arr.sort((a, b) => a.id - b.id);
      return arr;
    } catch {}
  }
  throw new Error("All BSC Mainnet RPC endpoints failed during batch eth_call.");
}

function decodeEvalAllowed(hex) {
  const [dec] = decodeAbiParameters(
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
    hex,
  );
  return {
    allowed: dec.allowed,
    sel: dec.revertData.slice(0, 10).toLowerCase(),
    feeLen: dec.fees.length,
  };
}

async function main() {
  const t0 = Date.now();
  const oneLot = 100_000_000n * 10n ** 18n;
  const sniper = overlay.actors.sniper;
  const creator = overlay.actors.creator;
  const book = overlay.actors.book;
  const stranger = "0x000000000000000000000000000000000000dEaD";
  const zeroAddr = "0x0000000000000000000000000000000000000000";
  const wrongToken = "0x0000000000000000000000000000000000000001";

  const buyData = encodeFunctionData({
    abi: CORE_ABI,
    functionName: "buy",
    args: [overlay.labToken, oneLot, parseEther("0.1"), 0n, "0x"],
  });

  const vectors = [];

  // Group A (36 vectors): Direct live BSC Mainnet Core.buy() across ALL 12 phases x 3 funded actors (Sniper, Creator, Book)
  for (let ph = 0; ph < 12; ph++) {
    const ov = stateWithOracle(buildOracleCode(ph, book));
    for (const [role, actor] of [
      ["sniper", sniper],
      ["creator", creator],
      ["book", book],
    ]) {
      const expectOk = ph === 9 || ph === 11 || (ph === 8 && role === "book");
      vectors.push({
        kind: "core_buy",
        name: `Core.buy(${PHASES[ph]}, ${role})`,
        expectOk,
        tx: { from: actor, to: overlay.officialCore, data: buyData },
        overrides: ov,
      });
    }
  }

  // Group B (120 vectors): TradeModule.evaluate() exhaustive matrix — 12 phases x 5 actors x 2 directions
  const actors5 = [
    ["sniper", sniper],
    ["creator", creator],
    ["book", book],
    ["stranger", stranger],
    ["zero", zeroAddr],
  ];
  for (let ph = 0; ph < 12; ph++) {
    const ov = stateWithOracle(buildOracleCode(ph, book));
    for (const [role, actor] of actors5) {
      for (const isBuy of [true, false]) {
        const expectAllowed = ph === 9 || ph === 11 || (ph === 8 && isBuy && role === "book");
        const data = encodeFunctionData({
          abi: TRADE_ABI,
          functionName: "evaluate",
          args: [
            {
              token: overlay.labToken,
              trader: actor,
              amount: oneLot,
              isBuy,
              timestamp: 1_800_000_000n,
              blockNumber: BigInt(overlay.snapshotBlock),
              remainingForSale: 8_000_000_000n * 10n ** 18n,
              totalRaised: 0n,
              curveQuote: 0n,
              proof: "0x",
            },
          ],
        });
        vectors.push({
          kind: "evaluate",
          name: `evaluate(${PHASES[ph]}, ${role}, ${isBuy ? "BUY" : "SELL"})`,
          expectAllowed,
          tx: { from: sniper, to: overlay.labTradeClone, data },
          overrides: ov,
        });
      }
    }
  }

  // Group C (40 vectors): Forged timestamps & proof payloads across 8 locked phases x 5 forged timestamps
  const lockedPhases = [0, 1, 2, 3, 4, 5, 6, 7];
  const forgedTimestamps = [0n, 1n, 2_000_000_000n, 2n ** 64n - 1n, 2n ** 256n - 1n];
  for (const ph of lockedPhases) {
    const ov = stateWithOracle(buildOracleCode(ph, book));
    for (const ts of forgedTimestamps) {
      const data = encodeFunctionData({
        abi: TRADE_ABI,
        functionName: "evaluate",
        args: [
          {
            token: overlay.labToken,
            trader: sniper,
            amount: oneLot,
            isBuy: true,
            timestamp: ts,
            blockNumber: ts,
            remainingForSale: 8_000_000_000n * 10n ** 18n,
            totalRaised: 0n,
            curveQuote: 0n,
            proof: "0xdeadbeef",
          },
        ],
      });
      vectors.push({
        kind: "evaluate",
        name: `forgedTs(${PHASES[ph]}, ts=${ts > 10n ** 12n ? "max" : ts.toString()})`,
        expectAllowed: false,
        tx: { from: sniper, to: overlay.labTradeClone, data },
        overrides: ov,
      });
    }
  }

  // Group D (24 vectors): Wrong-token targeting across all 12 phases (even EXECUTED/REFUNDING must reject!) + 12 malformed oracle faults (4 modes x 3 callers)
  for (let ph = 0; ph < 12; ph++) {
    const ov = stateWithOracle(buildOracleCode(ph, book));
    const data = encodeFunctionData({
      abi: TRADE_ABI,
      functionName: "evaluate",
      args: [
        {
          token: wrongToken,
          trader: book,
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
    vectors.push({
      kind: "evaluate",
      name: `wrongToken(${PHASES[ph]})`,
      expectAllowed: false,
      tx: { from: sniper, to: overlay.labTradeClone, data },
      overrides: ov,
    });
  }
  for (let mode = 0; mode < 4; mode++) {
    const ov = stateWithOracle(buildMalformedOracle(mode));
    for (const [role, actor] of [
      ["sniper", sniper],
      ["creator", creator],
      ["book", book],
    ]) {
      vectors.push({
        kind: "core_buy",
        name: `malformedOracle(mode=${mode}, ${role})`,
        expectOk: false,
        tx: { from: actor, to: overlay.officialCore, data: buyData },
        overrides: ov,
      });
    }
  }

  console.log(`Running ${vectors.length} live BSC Mainnet Official Core (${overlay.officialCore}) state-override vectors...`);
  console.log("Scope: State-override simulation against live BSC Mainnet Core bytecode — proves trade-module invariants, not mainnet FHE.");

  const BATCH_SIZE = 24;
  let passed = 0;
  let failed = 0;
  const failures = [];

  for (let i = 0; i < vectors.length; i += BATCH_SIZE) {
    const chunk = vectors.slice(i, i + BATCH_SIZE);
    const results = await ethCallBatch(chunk);
    for (let j = 0; j < chunk.length; j++) {
      const vec = chunk[j];
      const res = results[j];
      if (vec.kind === "core_buy") {
        if (vec.expectOk) {
          if (!res.error && typeof res.result === "string") passed++;
          else {
            failed++;
            failures.push({ name: vec.name, expected: "EXECUTED", got: res.error || res.result });
          }
        } else {
          const sel = (res.error?.data || "").slice(0, 10).toLowerCase();
          if (res.error && sel === OPENING_CLOSED_SELECTOR) passed++;
          else {
            failed++;
            failures.push({ name: vec.name, expected: `REVERT ${OPENING_CLOSED_SELECTOR}`, got: res.error || res.result });
          }
        }
      } else {
        if (res.error || !res.result) {
          failed++;
          failures.push({ name: vec.name, expected: `allowed=${vec.expectAllowed}`, got: res.error });
        } else {
          const dec = decodeEvalAllowed(res.result);
          const ok =
            dec.feeLen === 0 &&
            dec.allowed === vec.expectAllowed &&
            (vec.expectAllowed || dec.sel === OPENING_CLOSED_SELECTOR);
          if (ok) passed++;
          else {
            failed++;
            failures.push({ name: vec.name, expected: `allowed=${vec.expectAllowed}`, got: dec });
          }
        }
      }
    }
  }

  const elapsedMs = Date.now() - t0;
  console.log(`\nRESULT: ${passed}/${vectors.length} PASSED (${failed} failed) in ${elapsedMs}ms via ${activeRpc}`);
  if (failures.length > 0) {
    console.error("First 5 failures:", JSON.stringify(failures.slice(0, 5), null, 2));
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
