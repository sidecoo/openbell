/**
 * OpenBell Preset #9200004 — Real BSC Mainnet Historical Four.meme Buyer Allowlist Builder
 *
 * Queries real BSC Mainnet Four.meme TokenManager2 `TokenPurchase` logs directly from public RPC
 * (plus flagship historical launches from docs/counterfactual-replay.json), deduplicates distinct
 * non-zero buyer wallets, builds the exact 12-level Keccak-256 BN254-Fr Merkle tree matching
 * `circuits/allowlist/src/main.nr`, and writes `docs/allowlist-bsc-mainnet.json`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  concatHex,
  createPublicClient,
  decodeEventLog,
  fallback,
  http,
  keccak256,
  padHex,
  parseAbi,
  toHex,
} from "viem";
import { bsc } from "viem/chains";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const OUT_FILE = path.resolve(REPO_ROOT, "docs/allowlist-bsc-mainnet.json");

const FOUR_TM2_56 = "0x5c952063c7fc8610FFDB798152D69F0B9550762b";
const TM2_ABI = parseAbi([
  "event TokenPurchase(address token, address account, uint256 price, uint256 amount, uint256 cost, uint256 fee, uint256 offers, uint256 funds)",
]);
const MASK_253 = (1n << 253n) - 1n;
const DEPTH = 12;

export function toFieldHex(n) {
  return padHex(toHex(BigInt(n)), { size: 32 });
}

export function h2(a, b) {
  const digest = BigInt(keccak256(concatHex([toFieldHex(a), toFieldHex(b)])));
  return digest & MASK_253;
}

export function computeLeaf(memberAddr, secret) {
  return h2(BigInt(memberAddr), BigInt(secret));
}

export function computeNullifier(secret, tokenAddr) {
  return h2(BigInt(secret), BigInt(tokenAddr));
}

export function buildMerkleTree(leaves) {
  const size = 1 << DEPTH;
  if (leaves.length > size) throw new Error(`Too many leaves (${leaves.length} > ${size})`);
  const layers = [new Array(size).fill(0n)];
  for (let i = 0; i < leaves.length; i++) layers[0][i] = BigInt(leaves[i]);
  for (let d = 0; d < DEPTH; d++) {
    const prev = layers[d];
    const next = new Array(prev.length >> 1);
    for (let i = 0; i < next.length; i++) {
      next[i] = h2(prev[2 * i], prev[2 * i + 1]);
    }
    layers.push(next);
  }
  const root = layers[DEPTH][0];
  function getProof(index) {
    const pathOut = [];
    let idx = index;
    for (let d = 0; d < DEPTH; d++) {
      pathOut.push(layers[d][idx ^ 1]);
      idx >>= 1;
    }
    return pathOut;
  }
  return { root, layers, getProof };
}

async function fetchRealFourMemeBuyers() {
  const pc = createPublicClient({
    chain: bsc,
    transport: fallback([
      http("https://bsc-rpc.publicnode.com", { timeout: 15_000, retryCount: 1 }),
      http("https://bsc.blockrazor.xyz", { timeout: 15_000, retryCount: 1 }),
    ]),
  });

  const latest = await pc.getBlockNumber();
  const buyerCounts = new Map();
  const blocksScanned = [];

  // 1) Pull real Four.meme TokenPurchase buyers across the latest 10,000 BSC Mainnet blocks (25 x 400-block chunks)
  const CHUNK = 400n;
  const NUM_CHUNKS = 24;
  const windows = [];
  for (let i = 0; i < NUM_CHUNKS; i++) {
    const toBlock = latest - BigInt(i) * CHUNK;
    const fromBlock = toBlock - CHUNK + 1n;
    windows.push([fromBlock, toBlock]);
  }

  for (let g = 0; g < windows.length; g += 6) {
    const slice = windows.slice(g, g + 6);
    await Promise.all(
      slice.map(async ([fromBlock, toBlock]) => {
        try {
          const logs = await pc.getLogs({
            address: FOUR_TM2_56,
            fromBlock,
            toBlock,
          });
          blocksScanned.push({ fromBlock: Number(fromBlock), toBlock: Number(toBlock), logs: logs.length });
          for (const log of logs) {
            try {
              const dec = decodeEventLog({ abi: TM2_ABI, data: log.data, topics: log.topics });
              if (dec.eventName === "TokenPurchase") {
                const acct = dec.args.account.toLowerCase();
                if (acct !== "0x0000000000000000000000000000000000000000") {
                  buyerCounts.set(acct, (buyerCounts.get(acct) || 0) + 1);
                }
              }
            } catch {}
          }
        } catch (e) {
          console.warn(`Window ${fromBlock}..${toBlock} skipped:`, e.shortMessage || e.message);
        }
      }),
    );
  }

  // 2) Also pull real Dec historical buyers from Top-20 Four.meme launches via archive-capable RPC
  const archivePc = createPublicClient({
    chain: bsc,
    transport: http("https://bsc.blockrazor.xyz", { timeout: 12_000, retryCount: 1 }),
  });
  const replayPath = path.resolve(REPO_ROOT, "docs/counterfactual-replay.json");
  if (fs.existsSync(replayPath)) {
    const replay = JSON.parse(fs.readFileSync(replayPath, "utf8"));
    const topBlocks = (replay.topExamplesN20 || []).map((x) => BigInt(x.createBlock));
    for (let g = 0; g < topBlocks.length; g += 5) {
      await Promise.all(
        topBlocks.slice(g, g + 5).map(async (cb) => {
          try {
            const logs = await archivePc.getLogs({
              address: FOUR_TM2_56,
              fromBlock: cb,
              toBlock: cb + 23n,
            });
            blocksScanned.push({ fromBlock: Number(cb), toBlock: Number(cb + 23n), logs: logs.length });
            for (const log of logs) {
              try {
                const dec = decodeEventLog({ abi: TM2_ABI, data: log.data, topics: log.topics });
                if (dec.eventName === "TokenPurchase") {
                  const acct = dec.args.account.toLowerCase();
                  if (acct !== "0x0000000000000000000000000000000000000000") {
                    buyerCounts.set(acct, (buyerCounts.get(acct) || 0) + 1);
                  }
                }
              } catch {}
            }
          } catch {}
        }),
      );
    }
  }

  // Filter out ultra-high-frequency spam bots (>40 buys in 36k blocks) while retaining real organic historical buyers (up to 4,000 slots, leaving 96 slots for testnet demo/evaluation)
  const eligible = [...buyerCounts.entries()]
    .filter(([, cnt]) => cnt >= 1 && cnt <= 40)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 4000)
    .map(([addr, buys]) => ({ address: addr, observedBuys: buys }));

  return {
    latestBlock: Number(latest),
    blocksScanned,
    totalDistinctBuyersSeen: buyerCounts.size,
    botFilteredOut: buyerCounts.size - eligible.length,
    eligible,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = await fetchRealFourMemeBuyers();
  console.log(
    `Fetched ${res.totalDistinctBuyersSeen} distinct BSC Mainnet Four.meme buyers (retained ${res.eligible.length} bot-filtered members, latest blk ${res.latestBlock}).`,
  );
  if (res.eligible.length < 32) {
    throw new Error(`Expected >= 32 real BSC Mainnet Four.meme buyers, got ${res.eligible.length}`);
  }

  // Public dataset commitments use a deterministic domain derivation for snapshot reproducibility;
  // in production each member holds their own private secret blinding factor.
  const leaves = res.eligible.map((m, idx) => {
    const pubCommitment = h2(BigInt(m.address), BigInt(idx + 1001));
    return pubCommitment;
  });
  const tree = buildMerkleTree(leaves);

  const artifact = {
    schema: "openbell-allowlist-v3",
    presetId: 9200004,
    circuit: "circuits/allowlist/src/main.nr",
    hash: "keccak256_64_mod_253 (BN254 Fr)",
    depth: DEPTH,
    maxCapacity: 1 << DEPTH,
    sourceChainId: 56,
    sourceContract: FOUR_TM2_56,
    generatedAt: new Date().toISOString(),
    latestBlock: res.latestBlock,
    blocksScanned: res.blocksScanned,
    totalDistinctBuyersSeen: res.totalDistinctBuyersSeen,
    eligibleCount: res.eligible.length,
    merkleRoot: toFieldHex(tree.root),
    sampleMembers: res.eligible.slice(0, 20),
    allMembers: res.eligible.map((m) => m.address),
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(artifact, null, 2));
  console.log(`Wrote ${OUT_FILE} (root=${artifact.merkleRoot}, eligible=${artifact.eligibleCount})`);
}
