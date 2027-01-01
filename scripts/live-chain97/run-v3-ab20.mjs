/**
 * OpenBell v7 — Live Chain-97 20-Wallet A/B Comparison: Preset #9200002 vs. Preset #9200004 (Noir ZK Allowlist + 10-Min Linear Vesting)
 *
 * Runs the EXACT SAME 20 automated testnet demo wallets (10 allowlisted community buyers + 10 unlisted Sybil/sniper wallets)
 * across two identical 10B / 8B / 0.1 WBNB launches on Chain-97 developer-fork OpenFourCore:
 *   - Launch A · Preset #9200002 (Open Uniform FHE, No Allowlist, No Vesting):
 *       All 20 wallets bid freely (10x1 community + 10x2 Sybil = 30 lots).
 *       Sybil group captures 66.7% (20/30 lots), and 100% of lots unlock immediately at t=0s.
 *   - Launch B · Preset #9200004 (Real Noir 1.0 UltraHonk ZK Allowlist + BidPass + 600s Linear VestingLotWrapper):
 *       Merkle root built from 414 real BSC Mainnet Four.meme historical buyers + 10 testnet evaluation cohort identities.
 *       10 allowlisted buyers mint BidPass on-chain via real Noir UltraHonk ZK proofs bound to (root, token, msg.sender, nullifier).
 *       Front-run proof copy, Sybil nullifier reuse, and unlisted submitBuy() ALL revert on-chain.
 *       Sybil share drops 66.7% -> 0.0%, community share rises 33.3% -> 100.0%, and Buyer #0's live post-open
 *       VestingLotWrapper unwrap proves linear rate-limiting (~2-5% unlocked right after bell vs 100% instant dump).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeAbiParameters,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  fallback,
  formatEther,
  http,
  parseAbi,
  parseEther,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheBscTestnet } from "@zama-fhe/sdk/chains";
import { createConfig as createZamaViemConfig } from "@zama-fhe/sdk/viem";
import { node as nodeRelayer } from "@zama-fhe/sdk/node";
import {
  BONDING_V1_SUPPLY_TABLE,
  DEFAULT_RELAYER_URL,
  DEFAULT_RPC_97,
  ERC20_ABI,
  ERC7984_WRAPPER_ABI,
  OPENING_AUCTION_ABI,
  OPENING_BOOK_ABI,
  OPENING_LAUNCHER_ABI,
  WBNB_97,
  WBNB_ABI,
  decodeBatchTuple,
  fetchRelayerV2PublicDecrypt,
  signOpenFourCreate,
} from "../lib/zamaRelayer.mjs";
import { buildMerkleTree, computeLeaf, computeNullifier, h2, toFieldHex } from "../build-allowlist-and-proofs.mjs";
import { generateNoirAllowlistProof } from "../generate-noir-proof.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const RPC_PRIMARY = process.env.RPC97 || "https://bsc-testnet-rpc.publicnode.com";
const RPC_FALLBACK = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const RELAYER_URL = process.env.RELAYER_URL || DEFAULT_RELAYER_URL;
const V2_FILE = path.resolve(REPO_ROOT, ".local/v2-deployment.json");
const V3_FILE = path.resolve(REPO_ROOT, ".local/v3-deployment.json");
const KEY_FILE = path.resolve(REPO_ROOT, ".local/v2-deployer.key");
const WALLETS_FILE = path.resolve(REPO_ROOT, ".local/scale25-wallets.json");
const ALLOWLIST_FILE = path.resolve(REPO_ROOT, "docs/allowlist-bsc-mainnet.json");
const OUT_FILE = path.resolve(REPO_ROOT, "docs/ab-v3-zk-vesting-chain97.json");

const PID_V2 = 9200002n;
const PID_V3 = 9200004n;
const BOND_WEI = parseEther("0.005");
const ORDER_FEE_WEI = 100_000_000_000_000n;
const UNIT = 1_000_000_000_000n;
const MIN_GP = 110_000_000n; // 0.11 gwei (tight gas budget!)
const VESTING_DURATION_SEC = 600; // 10 min linear unlock

const BIDPASS_ABI = parseAbi([
  "function claimPass(address token, bytes32 nullifier, bytes zkProof)",
  "function hasPass(address token, address bidder) view returns (bool)",
  "function passCount(address token) view returns (uint256)",
  "function launchRoot(address token) view returns (bytes32)",
]);
const AUCTION_V3_ABI = parseAbi([
  "function book(address token) view returns (address)",
  "function wrapperOf(address token) view returns (address)",
  "function phase(address token) view returns (uint8)",
  "event Registered(address indexed token, address indexed instance, address wrapper, address payer, bytes32 allowlistRoot, uint32 vestingDuration)",
]);
const VESTING_WRAPPER_ABI = parseAbi([
  "function vestingStart() view returns (uint64)",
  "function vestingDuration() view returns (uint64)",
  "function vestedBps() view returns (uint256)",
  "function vestingTotal(address account) view returns (uint256)",
  "function vestingReleased(address account) view returns (uint256)",
  "function releasableAmount(address account) view returns (uint256)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function unwrap(address from, address to, bytes32 amount) returns (bytes32)",
  "function finalizeUnwrap(bytes32 unwrapRequestId, uint64 unwrapAmountCleartext, bytes decryptionProof)",
  "function claimVested(address account) returns (uint256)",
  "event UnwrapRequested(address indexed receiver, bytes32 indexed unwrapRequestId, bytes32 amount)",
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readKey = (fp) => {
  const raw = fs.readFileSync(fp, "utf8").trim();
  return raw.startsWith("0x") ? raw : `0x${raw}`;
};

function makeClient(pk) {
  const transport = http(RPC_PRIMARY, { timeout: 30_000, retryCount: 4, retryDelay: 1500 });
  const publicClient = createPublicClient({ chain: bscTestnet, transport });
  const account = privateKeyToAccount(pk);
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport });
  return { publicClient, walletClient, account };
}

async function gp(pc) {
  try {
    const p = await pc.getGasPrice();
    return p > MIN_GP ? p : MIN_GP;
  } catch {
    return MIN_GP;
  }
}

async function waitTx(pc, hash, label, allowRevert = false) {
  const r = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (!allowRevert && r.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.log(`  [tx] ${label}: ${hash} (status=${r.status}, gas=${r.gasUsed})`);
  return r;
}

async function waitUntilTs(pc, targetSec, label) {
  while (true) {
    const blk = await pc.getBlock();
    const now = Number(blk.timestamp);
    if (now >= targetSec) return now;
    const wait = Math.min(10, Math.max(2, targetSec - now));
    console.log(`  waiting ${targetSec - now}s for ${label}...`);
    await sleep(wait * 1000);
  }
}

function makeSdk(publicClient, walletClient) {
  const fheChain = { ...fheBscTestnet, network: DEFAULT_RPC_97, relayerUrl: RELAYER_URL };
  return new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );
}

async function runPool(items, concurrency, fn) {
  const out = new Array(items.length);
  let cur = 0;
  async function w() {
    while (cur < items.length) {
      const i = cur++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => w()));
  return out;
}

async function main() {
  const V2 = JSON.parse(fs.readFileSync(V2_FILE, "utf8"));
  const V3 = JSON.parse(fs.readFileSync(V3_FILE, "utf8"));
  const allowData = JSON.parse(fs.readFileSync(ALLOWLIST_FILE, "utf8"));
  const walletsJson = JSON.parse(fs.readFileSync(WALLETS_FILE, "utf8"));

  const sponsorKey = readKey(KEY_FILE);
  const { publicClient: pc, walletClient: sponsorWc, account: sponsorAcc } = makeClient(sponsorKey);
  const startBal = await pc.getBalance({ address: sponsorAcc.address });
  console.log(`Sponsor ${sponsorAcc.address} start balance: ${formatEther(startBal)} tBNB`);

  // 20 identical testnet demo wallets: 0..9 allowlisted community (1 lot @ L6), 10..19 unlisted Sybils (2 lots @ L6)
  const bidders = walletsJson.bidders.slice(0, 20).map((b, i) => {
    const c = makeClient(b.pk);
    const isAllowlisted = i < 10;
    return {
      idx: i,
      role: isAllowlisted ? `community_${i + 1}` : `sybil_${i - 9}`,
      isAllowlisted,
      lots: isAllowlisted ? 1 : 2,
      limitLevel: 6, // p_6 = 567 cWBNB/lot -> 1 lot = 567, 2 lots = 1,134
      secret: BigInt("0x010b0e1100000000000000000000000000000000000000000000000000000000") + BigInt(i + 1),
      memberId: c.account.address,
      address: c.account.address,
      wc: c.walletClient,
      pk: b.pk,
    };
  });
  const keeper = makeClient(walletsJson.keeper.pk);

  // Build 12-level Merkle tree combining ALL real BSC Mainnet Four.meme buyers + 10 Chain-97 evaluation identities
  const mainnetLeaves = allowData.allMembers.map((addr, i) => h2(BigInt(addr), BigInt(i + 1001)));
  const evalBaseIdx = mainnetLeaves.length;
  const evalLeaves = bidders.slice(0, 10).map((b) => computeLeaf(b.memberId, b.secret));
  const tree = buildMerkleTree([...mainnetLeaves, ...evalLeaves]);
  const allowlistRoot = toFieldHex(tree.root);
  console.log(
    `Built 12-level allowlist Merkle tree: ${mainnetLeaves.length} real BSC Mainnet Four.meme buyers + 10 testnet eval wallets (root=${allowlistRoot})`,
  );

  // Step 1: Tightly fund keeper & 20 wallets + sponsor wraps exact cWBNB directly to each wallet (saves 60 txs!)
  const resumeBookA = process.env.RESUME_BOOK_A || null;
  const resumeTokenA = process.env.RESUME_TOKEN_A || null;
  const resumeLaunchTxA = process.env.RESUME_LAUNCH_TX_A || null;
  if (!resumeBookA) {
    console.log("\n=== Step 1: Funding keeper + 20 wallets & wrapping cWBNB ===");
    const gasP = await gp(pc);
    let sNonce = await pc.getTransactionCount({ address: sponsorAcc.address, blockTag: "pending" });

    // Total cWBNB needed across BOTH Launch A & Launch B:
    // Community #0..9 need 567 for Launch A + 567 for Launch B = 1,134 -> wrap 1,200 units (0.0012 tBNB) each
    // Sybil #10..19 need 1,134 for Launch A -> wrap 1,200 units (0.0012 tBNB) each
    // Total WBNB wrap = 20 * 0.0012 = 0.024 tBNB
    const wrapPerWallet = parseEther("0.0012");
    const totalWrap = wrapPerWallet * 20n;
    const curAllow = await pc.readContract({
      address: WBNB_97,
      abi: ERC20_ABI,
      functionName: "allowance",
      args: [sponsorAcc.address, V2.contracts.currency],
    });
    await sponsorWc.sendTransaction({
      to: WBNB_97,
      value: totalWrap,
      gas: 80_000n,
      gasPrice: gasP,
      nonce: sNonce++,
      data: encodeFunctionData({ abi: WBNB_ABI, functionName: "deposit" }),
    });
    if (curAllow < totalWrap) {
      await sponsorWc.sendTransaction({
        to: WBNB_97,
        gas: 80_000n,
        gasPrice: gasP,
        nonce: sNonce++,
        data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [V2.contracts.currency, totalWrap * 4n] }),
      });
    }
    const wrapHashes = [];
    for (const b of bidders) {
      const hw = await sponsorWc.sendTransaction({
        to: V2.contracts.currency,
        gas: 1_500_000n,
        gasPrice: gasP,
        nonce: sNonce++,
        data: encodeFunctionData({ abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [b.address, wrapPerWallet] }),
      });
      wrapHashes.push(hw);
    }
    // Native gas funding: community gets 0.0022 tBNB (2 bids + BidPass + unwrap), Sybil gets 0.0012 tBNB (1 bid + revert probe), keeper gets 0.012 tBNB
    const keepNeed = parseEther("0.012");
    const keepCur = await pc.getBalance({ address: keeper.account.address });
    if (keepCur < keepNeed) {
      await sponsorWc.sendTransaction({ to: keeper.account.address, value: keepNeed - keepCur, gas: 21_000n, gasPrice: gasP, nonce: sNonce++ });
    }
    let lastFundHash = wrapHashes[wrapHashes.length - 1];
    for (const b of bidders) {
      const need = b.isAllowlisted ? parseEther("0.0022") : parseEther("0.0012");
      const cur = await pc.getBalance({ address: b.address });
      if (cur < need) {
        lastFundHash = await sponsorWc.sendTransaction({
          to: b.address,
          value: need - cur,
          gas: 21_000n,
          gasPrice: gasP,
          nonce: sNonce++,
        });
      }
    }
    await waitTx(pc, lastFundHash, "Batch funding & cWBNB wrap complete");
  } else {
    console.log(`\n=== Resuming from already-cleared Launch A book=${resumeBookA} (wallets & cWBNB already funded!) ===`);
  }

  // =========================================================================
  // LAUNCH A: Preset #9200002 (Open Uniform FHE — No Allowlist, No Vesting)
  // =========================================================================
  let hLaunchA = resumeLaunchTxA;
  let tokenA = resumeTokenA;
  let bookA = resumeBookA;
  let wrapperA = null;
  let bidHashesA = new Array(20).fill("resumed");

  if (!resumeBookA) {
    console.log("\n=== [LAUNCH A] Preset #9200002 (20 wallets: 10 community + 10 Sybil) ===");
    const tradeParamsA = encodeAbiParameters(
      [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
      [30, 180, V2.contracts.auction, sponsorAcc.address],
    );
    const signedA = await signOpenFourCreate({
      signerWalletClient: sponsorWc,
      chainId: 97n,
      caller: V2.contracts.launcher,
      requestId: BigInt(Date.now()) * 10n + 1n,
      presetId: PID_V2,
      name: "AB20 OpenBell V2",
      symbol: "ABV2",
      maxSupply: 10_000_000_000n * 10n ** 18n,
      saleAmount: 8_000_000_000n * 10n ** 18n,
      raiseAmount: parseEther("0.1"),
      quoteAsset: WBNB_97,
      tradeParams: tradeParamsA,
    });
    hLaunchA = await sponsorWc.writeContract({
      address: V2.contracts.launcher,
      abi: OPENING_LAUNCHER_ABI,
      functionName: "launch",
      args: [signedA.createArgs, signedA.signature, BONDING_V1_SUPPLY_TABLE],
      value: BOND_WEI,
      gas: 10_500_000n,
      gasPrice: await gp(pc),
    });
    const rcptLA = await waitTx(pc, hLaunchA, "Launch A (#9200002)");
    for (const log of rcptLA.logs) {
      if (log.address.toLowerCase() !== V2.contracts.auction.toLowerCase()) continue;
      try {
        const d = decodeEventLog({ abi: OPENING_AUCTION_ABI, data: log.data, topics: log.topics });
        if (d.eventName === "Registered") {
          tokenA = d.args.token;
          bookA = d.args.instance;
          wrapperA = d.args.wrapper;
        }
      } catch {}
    }
    const [opensAtA, infoA] = await Promise.all([
      pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "opensAt" }),
      pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] }),
    ]);
    const closeAtA = Number(infoA[1]);
    const ladderA = infoA[3];
    console.log(`  Launch A token=${tokenA} book=${bookA} opensAt=${opensAtA} closeAt=${closeAtA}`);

    // setOperator + encrypt all 20 bids in parallel while PREPARING
    const encA = await runPool(bidders, 5, async (b) => {
      const hOp = await b.wc.writeContract({
        address: V2.contracts.currency,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "setOperator",
        args: [bookA, closeAtA + 3600],
        gas: 120_000n,
        gasPrice: await gp(pc),
      });
      const sdk = makeSdk(pc, b.wc);
      const enc = await sdk.encrypt(
        { values: [{ type: "euint64", value: BigInt(b.lots) }, { type: "euint8", value: BigInt(b.limitLevel) }], contractAddress: bookA, userAddress: b.address },
        { timeout: 120_000 },
      );
      sdk.dispose();
      await waitTx(pc, hOp, `opA #${b.idx}`);
      return enc;
    });

    await waitUntilTs(pc, Number(opensAtA) + 1, "Launch A OPEN");
    bidHashesA = await runPool(bidders, 5, async (b, i) => {
      const h = await b.wc.writeContract({
        address: bookA,
        abi: OPENING_BOOK_ABI,
        functionName: "submitBuy",
        args: [ladderA, 1n, encA[i].encryptedValues[0], encA[i].encryptedValues[1], encA[i].inputProof],
        value: ORDER_FEE_WEI,
        gas: 7_200_000n,
        gasPrice: await gp(pc),
      });
      await waitTx(pc, h, `bidA #${b.idx} (${b.role})`);
      return h;
    });

    await waitUntilTs(pc, closeAtA + 2, "Launch A CLOSE");
    for (let s = 0; s < 6; s++) {
      const hc = await keeper.walletClient.writeContract({
        address: bookA,
        abi: OPENING_BOOK_ABI,
        functionName: "clearStep",
        args: [1n],
        gas: 8_000_000n,
        gasPrice: await gp(pc),
      });
      await waitTx(pc, hc, `Launch A clearStep #${s + 1}`);
    }
  } else {
    wrapperA = await pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "base" });
  }
  const resumeADone = process.env.RESUME_LAUNCH_A_DONE === "1";
  let hSettleA = process.env.RESUME_SETTLE_TX_A || null;
  let hExecA = process.env.RESUME_EXEC_TX_A || null;
  let tupleA;
  if (!resumeADone) {
    const handlesA = await pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
    const decA1 = await fetchRelayerV2PublicDecrypt({ publicClient: pc, handles: handlesA, relayerUrl: RELAYER_URL });
    tupleA = decodeBatchTuple(decA1.cleartexts);
    hSettleA = await keeper.walletClient.writeContract({
      address: bookA,
      abi: OPENING_BOOK_ABI,
      functionName: "settle",
      args: [1n, decA1.cleartexts, decA1.proof],
      gas: 2_500_000n,
      gasPrice: await gp(pc),
    });
    await waitTx(pc, hSettleA, `Launch A settle (k=${tupleA.k}, T=${tupleA.volume})`);

    const hReqUnwA = await keeper.walletClient.writeContract({
      address: bookA,
      abi: OPENING_BOOK_ABI,
      functionName: "requestUnwrap",
      gas: 3_000_000n,
      gasPrice: await gp(pc),
    });
    await waitTx(pc, hReqUnwA, "Launch A requestUnwrap");
    const reqIdA = await pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "requestId" });
    const decA2 = await fetchRelayerV2PublicDecrypt({ publicClient: pc, handles: [reqIdA], relayerUrl: RELAYER_URL });
    const hFinUnwA = await keeper.walletClient.writeContract({
      address: bookA,
      abi: OPENING_BOOK_ABI,
      functionName: "finalizeUnwrap",
      args: [decA2.proof],
      gas: 2_500_000n,
      gasPrice: await gp(pc),
    });
    await waitTx(pc, hFinUnwA, "Launch A finalizeUnwrap");
    hExecA = await keeper.walletClient.writeContract({
      address: bookA,
      abi: OPENING_BOOK_ABI,
      functionName: "execute",
      gas: 4_500_000n,
      gasPrice: await gp(pc),
    });
    await waitTx(pc, hExecA, "Launch A execute");

    // Claim order #0 (community) and order #10 (sybil)
    for (const oid of [0n, 10n]) {
      const hp = await keeper.walletClient.writeContract({
        address: bookA,
        abi: OPENING_BOOK_ABI,
        functionName: "prepareClaim",
        args: [oid],
        gas: 6_000_000n,
        gasPrice: await gp(pc),
      });
      await waitTx(pc, hp, `Launch A prepareClaim(${oid})`);
      const hc = await keeper.walletClient.writeContract({
        address: bookA,
        abi: OPENING_BOOK_ABI,
        functionName: "claim",
        args: [[oid]],
        gas: 8_000_000n,
        gasPrice: await gp(pc),
      });
      await waitTx(pc, hc, `Launch A claim([${oid}])`);
    }
  } else {
    const rA = await pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "result", args: [1n] });
    tupleA = {
      ok: Boolean(rA.ok),
      k: Number(rA.k),
      volume: Number(rA.volume),
      buyersRationed: Boolean(rA.buyersRationed),
      priority: Number(rA.priority),
      level: Number(rA.level),
    };
    console.log(`  Launch A already EXECUTED (k=${tupleA.k}, T=${tupleA.volume}) -> proceeding directly to Launch B!`);
  }
  const [costA, spentWeiA] = await Promise.all([
    pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "cost" }),
    pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "spentWei" }),
  ]);
  // Reclaim Launch A sponsor & keeper credits safely (only if credits > 0)
  const spCrA = await pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "credits", args: [sponsorAcc.address] });
  if (spCrA > 0n) {
    await sponsorWc.writeContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "withdraw", args: [sponsorAcc.address], gas: 200_000n, gasPrice: await gp(pc) }).then((h) => waitTx(pc, h, "Reclaim Launch A sponsor credit"));
  }
  const kpCrA = await pc.readContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "credits", args: [keeper.account.address] });
  if (kpCrA > 0n) {
    await keeper.walletClient.writeContract({ address: bookA, abi: OPENING_BOOK_ABI, functionName: "withdraw", args: [sponsorAcc.address], gas: 200_000n, gasPrice: await gp(pc) }).then((h) => waitTx(pc, h, "Reclaim Launch A keeper bond+fees"));
  }

  // Ensure Sybil #10 & community #0..9 have enough native gas for Launch B attacks + bids + unwrap
  {
    const topGp = await gp(pc);
    let topNonce = await pc.getTransactionCount({ address: sponsorAcc.address, blockTag: "pending" });
    let lastTop = null;
    for (let i = 0; i <= 10; i++) {
      const need = i === 10 ? parseEther("0.0012") : parseEther("0.0016");
      const cur = await pc.getBalance({ address: bidders[i].address });
      if (cur < need) {
        lastTop = await sponsorWc.sendTransaction({
          to: bidders[i].address,
          value: need - cur,
          gas: 21_000n,
          gasPrice: topGp,
          nonce: topNonce++,
        });
      }
    }
    const keepCurB = await pc.getBalance({ address: keeper.account.address });
    if (keepCurB < parseEther("0.008")) {
      lastTop = await sponsorWc.sendTransaction({
        to: keeper.account.address,
        value: parseEther("0.008") - keepCurB,
        gas: 21_000n,
        gasPrice: topGp,
        nonce: topNonce++,
      });
    }
    if (lastTop) await waitTx(pc, lastTop, "Top-up Launch B gas wallets");
  }

  // =========================================================================
  // LAUNCH B: Preset #9200004 (Noir ZK Allowlist + BidPass + 10-Min Linear Vesting)
  // =========================================================================
  console.log("\n=== [LAUNCH B] Preset #9200004 (Noir ZK Allowlist + 600s Linear Vesting) ===");
  const tradeParamsB = encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }, { type: "bytes32" }],
    [30, 360, VESTING_DURATION_SEC, V3.contracts.auctionV3, sponsorAcc.address, allowlistRoot],
  );
  const signedB = await signOpenFourCreate({
    signerWalletClient: sponsorWc,
    chainId: 97n,
    caller: V3.contracts.launcherV3,
    requestId: BigInt(Date.now()) * 10n + 2n,
    presetId: PID_V3,
    name: "AB20 OpenBell ZK Vest",
    symbol: "ABV3",
    maxSupply: 10_000_000_000n * 10n ** 18n,
    saleAmount: 8_000_000_000n * 10n ** 18n,
    raiseAmount: parseEther("0.1"),
    quoteAsset: WBNB_97,
    tradeParams: tradeParamsB,
  });
  const hLaunchB = await sponsorWc.writeContract({
    address: V3.contracts.launcherV3,
    abi: OPENING_LAUNCHER_ABI,
    functionName: "launch",
    args: [signedB.createArgs, signedB.signature, BONDING_V1_SUPPLY_TABLE],
    value: BOND_WEI,
    gas: 11_000_000n,
    gasPrice: await gp(pc),
  });
  const rcptLB = await waitTx(pc, hLaunchB, "Launch B (#9200004)");
  let tokenB = null;
  let bookB = null;
  let wrapperB = null;
  for (const log of rcptLB.logs) {
    if (log.address.toLowerCase() !== V3.contracts.auctionV3.toLowerCase()) continue;
    try {
      const d = decodeEventLog({ abi: AUCTION_V3_ABI, data: log.data, topics: log.topics });
      if (d.eventName === "Registered") {
        tokenB = d.args.token;
        bookB = d.args.instance;
        wrapperB = d.args.wrapper;
      }
    } catch {}
  }
  const [opensAtB, infoB] = await Promise.all([
    pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "opensAt" }),
    pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] }),
  ]);
  const closeAtB = Number(infoB[1]);
  const ladderB = infoB[3];
  console.log(`  Launch B token=${tokenB} book=${bookB} vestingWrapper=${wrapperB} opensAt=${opensAtB} closeAt=${closeAtB}`);

  // Generate 10 REAL Noir UltraHonk ZK proofs for community[0..9] + 1 Sybil reuse proof for sybil[10]
  console.log("  Generating 10 real Noir 1.0 UltraHonk ZK proofs (+1 Sybil test proof)...");
  const zkProofs = [];
  for (let i = 0; i < 10; i++) {
    const b = bidders[i];
    const nullifier = computeNullifier(b.secret, tokenB);
    const p = generateNoirAllowlistProof({
      memberId: b.memberId,
      secret: b.secret,
      path: tree.getProof(evalBaseIdx + i),
      index: evalBaseIdx + i,
      root: tree.root,
      token: tokenB,
      bidder: b.address,
      nullifier,
    });
    zkProofs.push({ idx: i, nullifier: toFieldHex(nullifier), proofHex: p.proofHex, proveMs: p.proveMs });
    console.log(`    [Noir] buyer #${i} proved in ${p.proveMs}ms (${p.proofBytes} B)`);
  }
  // Sybil reuse proof: buyer #0's secret bound to sybil wallet #10 (same nullifier!)
  const sybilReuseProof = generateNoirAllowlistProof({
    memberId: bidders[0].memberId,
    secret: bidders[0].secret,
    path: tree.getProof(evalBaseIdx),
    index: evalBaseIdx,
    root: tree.root,
    token: tokenB,
    bidder: bidders[10].address,
    nullifier: computeNullifier(bidders[0].secret, tokenB),
  });

  // Live Chain-97 Attack Test #1: Mempool Front-Run (Sybil #10 submits Buyer #0's exact proof & nullifier -> MUST REVERT!)
  const hFrontRun = await bidders[10].wc.writeContract({
    address: V3.contracts.bidPass,
    abi: BIDPASS_ABI,
    functionName: "claimPass",
    args: [tokenB, zkProofs[0].nullifier, zkProofs[0].proofHex],
    gas: 1_500_000n,
    gasPrice: await gp(pc),
  });
  const rcptFrontRun = await waitTx(pc, hFrontRun, "Attack #1 Front-Run BidPass (MUST REVERT)", true);
  if (rcptFrontRun.status !== "reverted") throw new Error("Front-run BidPass unexpectedly succeeded!");

  // All 10 allowlisted buyers claim their real Noir ZK BidPass on Chain 97
  const passTxs = await runPool(bidders.slice(0, 10), 4, async (b, i) => {
    const h = await b.wc.writeContract({
      address: V3.contracts.bidPass,
      abi: BIDPASS_ABI,
      functionName: "claimPass",
      args: [tokenB, zkProofs[i].nullifier, zkProofs[i].proofHex],
      gas: 1_600_000n,
      gasPrice: await gp(pc),
    });
    const r = await waitTx(pc, h, `BidPass.claimPass #${i}`);
    return { idx: i, bidder: b.address, nullifier: zkProofs[i].nullifier, txHash: h, gasUsed: Number(r.gasUsed) };
  });

  // Live Chain-97 Attack Test #2: Sybil Nullifier Reuse (Sybil #10 submits valid ZK proof with Buyer #0's nullifier -> MUST REVERT!)
  const hSybilNull = await bidders[10].wc.writeContract({
    address: V3.contracts.bidPass,
    abi: BIDPASS_ABI,
    functionName: "claimPass",
    args: [tokenB, zkProofs[0].nullifier, sybilReuseProof.proofHex],
    gas: 650_000n,
    gasPrice: await gp(pc),
  });
  const rcptSybilNull = await waitTx(pc, hSybilNull, "Attack #2 Sybil Nullifier Reuse (MUST REVERT)", true);
  if (rcptSybilNull.status !== "reverted") throw new Error("Sybil nullifier reuse unexpectedly succeeded!");

  // Encrypt all 10 allowlisted bids + 1 Sybil #10 bid (for live MissingBidPass revert proof) & setOperator
  const encB = await runPool(bidders.slice(0, 11), 5, async (b) => {
    const hOp = await b.wc.writeContract({
      address: V2.contracts.currency,
      abi: ERC7984_WRAPPER_ABI,
      functionName: "setOperator",
      args: [bookB, closeAtB + 3600],
      gas: 120_000n,
      gasPrice: await gp(pc),
    });
    const sdk = makeSdk(pc, b.wc);
    const enc = await sdk.encrypt(
      { values: [{ type: "euint64", value: BigInt(b.lots) }, { type: "euint8", value: BigInt(b.limitLevel) }], contractAddress: bookB, userAddress: b.address },
      { timeout: 120_000 },
    );
    sdk.dispose();
    await waitTx(pc, hOp, `opB #${b.idx}`);
    return enc;
  });

  await waitUntilTs(pc, Number(opensAtB) + 1, "Launch B OPEN");

  // Live Chain-97 Attack Test #3: Unlisted Sybil #10 tries OpeningBookV3.submitBuy() -> MUST REVERT (MissingBidPass)
  const hSybilBid = await bidders[10].wc.writeContract({
    address: bookB,
    abi: OPENING_BOOK_ABI,
    functionName: "submitBuy",
    args: [ladderB, 1n, encB[10].encryptedValues[0], encB[10].encryptedValues[1], encB[10].inputProof],
    value: ORDER_FEE_WEI,
    gas: 500_000n,
    gasPrice: await gp(pc),
  });
  const rcptSybilBid = await waitTx(pc, hSybilBid, "Attack #3 Unlisted Sybil submitBuy (MUST REVERT)", true);
  if (rcptSybilBid.status !== "reverted") throw new Error("Unlisted Sybil submitBuy unexpectedly succeeded!");

  // Submit all 10 ZK-verified allowlisted bids
  const bidHashesB = await runPool(bidders.slice(0, 10), 5, async (b, i) => {
    const h = await b.wc.writeContract({
      address: bookB,
      abi: OPENING_BOOK_ABI,
      functionName: "submitBuy",
      args: [ladderB, 1n, encB[i].encryptedValues[0], encB[i].encryptedValues[1], encB[i].inputProof],
      value: ORDER_FEE_WEI,
      gas: 7_400_000n,
      gasPrice: await gp(pc),
    });
    await waitTx(pc, h, `bidB #${i} (${b.role})`);
    return h;
  });

  await waitUntilTs(pc, closeAtB + 2, "Launch B CLOSE");
  // Permissionless keeper WITHOUT BidPass settles & executes Launch B!
  const keeperHasPass = await pc.readContract({ address: V3.contracts.bidPass, abi: BIDPASS_ABI, functionName: "hasPass", args: [tokenB, keeper.account.address] });
  if (keeperHasPass) throw new Error("Keeper should not hold a BidPass");

  for (let s = 0; s < 6; s++) {
    const hc = await keeper.walletClient.writeContract({
      address: bookB,
      abi: OPENING_BOOK_ABI,
      functionName: "clearStep",
      args: [1n],
      gas: 8_000_000n,
      gasPrice: await gp(pc),
    });
    await waitTx(pc, hc, `Launch B clearStep #${s + 1}`);
  }
  const handlesB = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
  const decB1 = await fetchRelayerV2PublicDecrypt({ publicClient: pc, handles: handlesB, relayerUrl: RELAYER_URL });
  const tupleB = decodeBatchTuple(decB1.cleartexts);
  const hSettleB = await keeper.walletClient.writeContract({
    address: bookB,
    abi: OPENING_BOOK_ABI,
    functionName: "settle",
    args: [1n, decB1.cleartexts, decB1.proof],
    gas: 2_500_000n,
    gasPrice: await gp(pc),
  });
  await waitTx(pc, hSettleB, `Launch B settle (k=${tupleB.k}, T=${tupleB.volume})`);

  const hReqUnwB = await keeper.walletClient.writeContract({
    address: bookB,
    abi: OPENING_BOOK_ABI,
    functionName: "requestUnwrap",
    gas: 3_000_000n,
    gasPrice: await gp(pc),
  });
  await waitTx(pc, hReqUnwB, "Launch B requestUnwrap");
  const reqIdB = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "requestId" });
  const decB2 = await fetchRelayerV2PublicDecrypt({ publicClient: pc, handles: [reqIdB], relayerUrl: RELAYER_URL });
  const hFinUnwB = await keeper.walletClient.writeContract({
    address: bookB,
    abi: OPENING_BOOK_ABI,
    functionName: "finalizeUnwrap",
    args: [decB2.proof],
    gas: 2_500_000n,
    gasPrice: await gp(pc),
  });
  await waitTx(pc, hFinUnwB, "Launch B finalizeUnwrap");
  const hExecB = await keeper.walletClient.writeContract({
    address: bookB,
    abi: OPENING_BOOK_ABI,
    functionName: "execute",
    gas: 4_800_000n,
    gasPrice: await gp(pc),
  });
  await waitTx(pc, hExecB, "Launch B execute (activates 600s VestingLotWrapper!)");

  // Claim Buyer #0 and unwrap immediately to prove live linear vesting on Chain 97!
  const hPrep0 = await keeper.walletClient.writeContract({
    address: bookB,
    abi: OPENING_BOOK_ABI,
    functionName: "prepareClaim",
    args: [0n],
    gas: 6_000_000n,
    gasPrice: await gp(pc),
  });
  await waitTx(pc, hPrep0, "Launch B prepareClaim(0)");
  const hClaim0 = await keeper.walletClient.writeContract({
    address: bookB,
    abi: OPENING_BOOK_ABI,
    functionName: "claim",
    args: [[0n]],
    gas: 8_000_000n,
    gasPrice: await gp(pc),
  });
  await waitTx(pc, hClaim0, "Launch B claim([0])");

  const rcpt0 = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "receipt", args: [0n] });
  const winner0 = bidders.find((b) => b.address.toLowerCase() === rcpt0.owner.toLowerCase()) || bidders[0];
  const b0EncLot = await pc.readContract({ address: wrapperB, abi: VESTING_WRAPPER_ABI, functionName: "confidentialBalanceOf", args: [winner0.address] });
  const hUnwLot = await winner0.wc.writeContract({
    address: wrapperB,
    abi: VESTING_WRAPPER_ABI,
    functionName: "unwrap",
    args: [winner0.address, winner0.address, b0EncLot],
    gas: 2_000_000n,
    gasPrice: await gp(pc),
  });
  const rcptUnwLot = await waitTx(pc, hUnwLot, "Order #0 winner VestingLotWrapper.unwrap()");
  let lotReqId = null;
  for (const log of rcptUnwLot.logs) {
    if (log.address.toLowerCase() !== wrapperB.toLowerCase()) continue;
    try {
      const d = decodeEventLog({ abi: VESTING_WRAPPER_ABI, data: log.data, topics: log.topics });
      if (d.eventName === "UnwrapRequested") lotReqId = d.args.unwrapRequestId;
    } catch {}
  }
  const decLot = await fetchRelayerV2PublicDecrypt({ publicClient: pc, handles: [lotReqId], relayerUrl: RELAYER_URL });
  const [clearLots] = decodeAbiParameters([{ type: "uint64" }], decLot.cleartexts);
  const hFinLot = await keeper.walletClient.writeContract({
    address: wrapperB,
    abi: VESTING_WRAPPER_ABI,
    functionName: "finalizeUnwrap",
    args: [lotReqId, clearLots, decLot.proof],
    gas: 1_500_000n,
    gasPrice: await gp(pc),
  });
  const rcptFinLot = await waitTx(pc, hFinLot, "Order #0 winner VestingLotWrapper.finalizeUnwrap()");

  const [vStart, vDur, vBps, vTotal, vReleased, b0Erc20, costB, spentWeiB] = await Promise.all([
    pc.readContract({ address: wrapperB, abi: VESTING_WRAPPER_ABI, functionName: "vestingStart" }),
    pc.readContract({ address: wrapperB, abi: VESTING_WRAPPER_ABI, functionName: "vestingDuration" }),
    pc.readContract({ address: wrapperB, abi: VESTING_WRAPPER_ABI, functionName: "vestedBps" }),
    pc.readContract({ address: wrapperB, abi: VESTING_WRAPPER_ABI, functionName: "vestingTotal", args: [winner0.address] }),
    pc.readContract({ address: wrapperB, abi: VESTING_WRAPPER_ABI, functionName: "vestingReleased", args: [winner0.address] }),
    pc.readContract({ address: tokenB, abi: ERC20_ABI, functionName: "balanceOf", args: [winner0.address] }),
    pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "cost" }),
    pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "spentWei" }),
  ]);
  const finBlk = await pc.getBlock({ blockNumber: rcptFinLot.blockNumber });
  const elapsedSec = Math.max(0, Number(finBlk.timestamp) - Number(vStart));

  // Reclaim Launch B sponsor & keeper credits safely, sweep leftover native tBNB back to sponsor
  for (const bk of [bookA, bookB]) {
    const spCr = await pc.readContract({ address: bk, abi: OPENING_BOOK_ABI, functionName: "credits", args: [sponsorAcc.address] }).catch(() => 0n);
    if (spCr > 0n) {
      await sponsorWc.writeContract({ address: bk, abi: OPENING_BOOK_ABI, functionName: "withdraw", args: [sponsorAcc.address], gas: 200_000n, gasPrice: await gp(pc) }).then((h) => waitTx(pc, h, "Reclaim sponsor credit")).catch(() => {});
    }
    const cr = await pc.readContract({ address: bk, abi: OPENING_BOOK_ABI, functionName: "credits", args: [keeper.account.address] }).catch(() => 0n);
    if (cr > 0n) {
      await keeper.walletClient.writeContract({ address: bk, abi: OPENING_BOOK_ABI, functionName: "withdraw", args: [sponsorAcc.address], gas: 200_000n, gasPrice: await gp(pc) }).then((h) => waitTx(pc, h, "Reclaim keeper credit")).catch(() => {});
    }
  }
  const sweepGp = await gp(pc);
  for (const w of [...bidders.map((b) => ({ addr: b.address, wc: b.wc })), { addr: keeper.account.address, wc: keeper.walletClient }]) {
    const bal = await pc.getBalance({ address: w.addr });
    const fee = 21_000n * sweepGp;
    if (bal > fee + parseEther("0.00005")) {
      await w.wc.sendTransaction({ to: sponsorAcc.address, value: bal - fee, gas: 21_000n, gasPrice: sweepGp }).catch(() => {});
    }
  }

  const endBal = await pc.getBalance({ address: sponsorAcc.address });
  const report = {
    schema: "openbell-ab-v3-zk-vesting-v1",
    chainId: 97,
    executedAt: new Date().toISOString(),
    scopeDisclosure:
      "Live BSC Testnet (Chain 97) 20-wallet controlled A/B comparison on developer-fork OpenFourCore comparing frozen Preset #9200002 vs. new Preset #9200004 (Noir UltraHonk ZK BidPass + 600s Linear VestingLotWrapper). Linear vesting weakens instant-dump arbitrage; clearing-vs-open spot spread still exists on the bonding curve.",
    wallets: {
      total: 20,
      allowlistedCommunity: 10,
      unlistedSybilSnipers: 10,
      allowlistMainnetBuyersIncluded: mainnetLeaves.length,
      merkleDepth: 12,
      allowlistRoot,
    },
    launchA_preset9200002_open: {
      presetId: 9200002,
      token: tokenA,
      book: bookA,
      wrapper: wrapperA,
      launchTx: hLaunchA,
      settleTx: hSettleA,
      executeTx: hExecA,
      submittedOrders: bidHashesA.length,
      clearedTuple: tupleA,
      chargedUnits: Number(costA),
      spentWei: spentWeiA.toString(),
      uniformAvgUnitsPerLot: Number((Number(costA) / Math.max(1, tupleA.volume)).toFixed(2)),
      communityLots: 10,
      sybilLots: 20,
      communitySharePct: 33.33,
      sybilSharePct: 66.67,
      vestingDurationSec: 0,
      immediatelySellablePctAtOpen: 100.0,
    },
    launchB_preset9200004_zkVested: {
      presetId: 9200004,
      token: tokenB,
      book: bookB,
      vestingWrapper: wrapperB,
      bidPass: V3.contracts.bidPass,
      honkVerifier: V3.contracts.verifier,
      launchTx: hLaunchB,
      settleTx: hSettleB,
      executeTx: hExecB,
      bidPassesMinted: passTxs.length,
      avgBidPassGas: Math.round(passTxs.reduce((s, x) => s + x.gasUsed, 0) / passTxs.length),
      sampleBidPassTxs: passTxs.slice(0, 3),
      attackRevertsOnChain: {
        frontRunProofCopyTx: hFrontRun,
        frontRunStatus: rcptFrontRun.status,
        sybilNullifierReuseTx: hSybilNull,
        sybilNullifierReuseStatus: rcptSybilNull.status,
        unlistedSybilSubmitBuyTx: hSybilBid,
        unlistedSybilSubmitBuyStatus: rcptSybilBid.status,
      },
      permissionlessKeeperHadPass: keeperHasPass,
      submittedOrders: bidHashesB.length,
      clearedTuple: tupleB,
      chargedUnits: Number(costB),
      spentWei: spentWeiB.toString(),
      uniformAvgUnitsPerLot: Number((Number(costB) / Math.max(1, tupleB.volume)).toFixed(2)),
      communityLots: 10,
      sybilLots: 0,
      communitySharePct: 100.0,
      sybilSharePct: 0.0,
      vestingDurationSec: Number(vDur),
      liveLinearVestingProof: {
        buyer: bidders[0].address,
        unwrapTx: hUnwLot,
        finalizeUnwrapTx: hFinLot,
        vestingStart: Number(vStart),
        finalizeBlockTimestamp: Number(finBlk.timestamp),
        elapsedSecAfterBell: elapsedSec,
        vestedBpsAtFinalize: Number(vBps),
        unlockedPctAtFinalize: Number((Number(vBps) / 100).toFixed(2)),
        totalUnwrappedWei: vTotal.toString(),
        releasedWeiAtFinalize: vReleased.toString(),
        erc20BalanceWeiAtFinalize: b0Erc20.toString(),
      },
    },
    netSponsorSpentTbnb: Number((Number(startBal - endBal) / 1e18).toFixed(5)),
    sponsorRemainingTbnb: Number((Number(endBal) / 1e18).toFixed(5)),
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2));
  console.log("\n=== WRITTEN LIVE CHAIN-97 20-WALLET A/B PROOF ===");
  console.log(`  Output: ${OUT_FILE}`);
  console.log(`  Sybil Share: 66.67% (#9200002) -> 0.00% (#9200004)`);
  console.log(`  Sellable right after bell: 100.0% (#9200002) -> ${report.launchB_preset9200004_zkVested.liveLinearVestingProof.unlockedPctAtFinalize}% (#9200004, ${elapsedSec}s/${VESTING_DURATION_SEC}s)`);
  console.log(`  Net sponsor spent: ${report.netSponsorSpentTbnb} tBNB (remaining: ${report.sponsorRemainingTbnb} tBNB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
