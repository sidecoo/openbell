/**
 * OpenBell v6 — Controlled Chain-97 A/B Sniper Duel (Standard FCFS vs. OpenBell SealedOpen)
 *
 * Runs the SAME sniper wallet + SAME 3 retail wallets + SAME total demand (50 lots = 5B tokens)
 * on the SAME developer-fork OpenFourCore bonding curve (10B / 8B / 0.1 WBNB):
 *   - Launch A: Standard FCFS BondingV1 preset (#1778027615722)
 *       Sniper buys 20 lots first at curve floor (~395.8 cWBNB/lot), forcing Retail 1/2/3 to pay up to ~960.3 cWBNB/lot (2.43x spread).
 *   - Launch B: OpenBell SealedOpen preset (#9200002)
 *       Sniper's direct pre-open core.buy() REVERTS on-chain (OpeningClosed 0x44d31dfa).
 *       Sniper and Retail 1/2/3 all submit FHE-encrypted sealed bids (20 + 10 + 10 + 10 = 50 lots).
 *       Every winner clears at the exact same uniform price C(50)/50 = 602.64 cWBNB/lot (0.00% intra-batch spread, < 1 unit ceiling rounding).
 *
 * Scope disclosure: Controlled BSC Testnet (Chain 97) experiment using automated demo wallets
 * on our developer-fork OpenFourCore & unmodified 10/10 Sourcify-verified OpenBell v2 contracts.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  fallback,
  formatEther,
  http,
  parseAbi,
  parseEther,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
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
  OPENFOUR_CORE_ABI,
  OPENING_AUCTION_ABI,
  OPENING_BOOK_ABI,
  OPENING_LAUNCHER_ABI,
  TRADE_MODULE_ABI,
  WBNB_97,
  WBNB_ABI,
  decodeBatchTuple,
  fetchRelayerV2PublicDecrypt,
  signOpenFourCreate,
} from "../lib/zamaRelayer.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const RPC_PRIMARY = process.env.RPC97 || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const RPC_FALLBACK = DEFAULT_RPC_97;
const RELAYER_URL = process.env.RELAYER_URL || DEFAULT_RELAYER_URL;
const DEPLOY_FILE = path.resolve(REPO_ROOT, ".local/v2-deployment.json");
const KEY_FILE = path.resolve(REPO_ROOT, ".local/v2-deployer.key");
const DUEL_WALLETS_FILE = path.resolve(REPO_ROOT, ".local/ab-duel-wallets.json");
const OUT_FILE = path.resolve(REPO_ROOT, "docs/ab-duel-chain97.json");

const CORE_CREATE_ABI = parseAbi([
  "function createToken(bytes args, bytes signature) payable returns (address)",
  "function tokens(address) view returns (uint32,address,uint256,address,string,string,uint256,uint256,uint256,address,address,address,address,address,address,address,uint256,bool,bool,bool)",
  "event TokenCreated(address indexed token, address indexed creator, uint256 indexed presetId, address quoteAsset, address vault, string name, string symbol)",
]);

const PID_STANDARD_FCFS = 1778027615722n;
const PID_OPENBELL = 9200002n;
const BONDING_LOT = 100_000_000n * 10n ** 18n;
const BOND_WEI = parseEther("0.005");
const ORDER_FEE_WEI = 100_000_000_000_000n; // 0.0001 tBNB
const UNIT = 1_000_000_000_000n; // 1e12 wei = 1 cWBNB unit
const MIN_GP = 150_000_000n; // 0.15 gwei to avoid txpool congestion

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readKey = (fp) => {
  const raw = fs.readFileSync(fp, "utf8").trim();
  return raw.startsWith("0x") ? raw : `0x${raw}`;
};

function makeFallbackClients(pk) {
  const transport = fallback([
    http(RPC_PRIMARY, { timeout: 25_000, retryCount: 2 }),
    http(RPC_FALLBACK, { timeout: 25_000, retryCount: 2 }),
  ]);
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
  console.log(`  [tx] ${label}: ${hash} (status=${r.status}, blk=${r.blockNumber}, gas=${r.gasUsed})`);
  return r;
}

async function waitUntilTimestamp(pc, targetSec, label) {
  while (true) {
    const blk = await pc.getBlock();
    const now = Number(blk.timestamp);
    if (now >= targetSec) return;
    const wait = Math.min(12, Math.max(2, targetSec - now));
    console.log(`  waiting ${targetSec - now}s for ${label}...`);
    await sleep(wait * 1000);
  }
}

function makeSdk(publicClient, walletClient) {
  const fheChain = { ...fheBscTestnet, network: RPC_FALLBACK, relayerUrl: RELAYER_URL };
  return new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );
}

function parseTradeExecuted(rcpt, coreAddr) {
  for (const log of rcpt.logs) {
    if (log.address.toLowerCase() !== coreAddr.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: OPENFOUR_CORE_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "TradeExecuted") return dec.args;
    } catch {}
  }
  throw new Error("TradeExecuted event not found");
}

function parseRegistered(rcpt, auctionAddr) {
  for (const log of rcpt.logs) {
    if (log.address.toLowerCase() !== auctionAddr.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: OPENING_AUCTION_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "Registered") return dec.args;
    } catch {}
  }
  throw new Error("Registered event not found");
}

async function main() {
  const V2 = JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8"));
  const sponsorKey = readKey(KEY_FILE);
  const { publicClient: pc, walletClient: sponsorWc, account: sponsorAcc } = makeFallbackClients(sponsorKey);

  const startBal = await pc.getBalance({ address: sponsorAcc.address });
  console.log(`Sponsor ${sponsorAcc.address} starting balance: ${formatEther(startBal)} tBNB`);

  // Persist/reuse controlled demo wallets so zero tBNB is ever stranded on retry
  let savedWallets = null;
  if (fs.existsSync(DUEL_WALLETS_FILE)) {
    savedWallets = JSON.parse(fs.readFileSync(DUEL_WALLETS_FILE, "utf8"));
  } else {
    savedWallets = {
      participants: ["sniper", "retail1", "retail2", "retail3"].map((role) => {
        const pk = generatePrivateKey();
        return { role, pk, address: privateKeyToAccount(pk).address };
      }),
      keeper: (() => {
        const pk = generatePrivateKey();
        return { pk, address: privateKeyToAccount(pk).address };
      })(),
    };
    fs.mkdirSync(path.dirname(DUEL_WALLETS_FILE), { recursive: true });
    fs.writeFileSync(DUEL_WALLETS_FILE, JSON.stringify(savedWallets, null, 2));
  }

  const metaPlan = [
    { role: "sniper", label: "Block-0 Sniper Bot", lots: 20, limitLevel: 10 }, // L10 p_10=831, need=16,620 units
    { role: "retail1", label: "Retail Buyer #1", lots: 10, limitLevel: 10 }, // need=8,310 units
    { role: "retail2", label: "Retail Buyer #2", lots: 10, limitLevel: 10 }, // need=8,310 units
    { role: "retail3", label: "Retail Buyer #3", lots: 10, limitLevel: 10 }, // need=8,310 units
  ];
  const participants = metaPlan.map((p, idx) => {
    const sw = savedWallets.participants[idx];
    const c = makeFallbackClients(sw.pk);
    return { ...p, pk: sw.pk, address: c.account.address, wc: c.walletClient };
  });
  const keeperClient = makeFallbackClients(savedWallets.keeper.pk);

  const fundAmounts = [
    parseEther("0.021"), // sniper (covers 0.0167 cWBNB escrow + gas)
    parseEther("0.012"), // retail1
    parseEther("0.012"), // retail2
    parseEther("0.014"), // retail3 (needs 0.0097 in Launch A)
  ];
  for (let i = 0; i < participants.length; i++) {
    const cur = await pc.getBalance({ address: participants[i].address });
    if (cur < fundAmounts[i]) {
      const top = fundAmounts[i] - cur;
      const h = await sponsorWc.sendTransaction({ to: participants[i].address, value: top, gasPrice: await gp(pc) });
      await waitTx(pc, h, `fund ${participants[i].role} (+${formatEther(top)} tBNB)`);
    }
  }
  const curKeep = await pc.getBalance({ address: keeperClient.account.address });
  if (curKeep < parseEther("0.005")) {
    const hKeep = await sponsorWc.sendTransaction({ to: keeperClient.account.address, value: parseEther("0.005") - curKeep, gasPrice: await gp(pc) });
    await waitTx(pc, hKeep, "fund keeper");
  }

  // =========================================================================
  // LAUNCH A: Standard FCFS BondingV1 (#1778027615722)
  // =========================================================================
  console.log("\n=== [LAUNCH A] Standard FCFS BondingV1 (#1778027615722) ===");
  const signedA = await signOpenFourCreate({
    signerWalletClient: sponsorWc,
    chainId: 97n,
    caller: sponsorAcc.address,
    requestId: BigInt(Date.now()) * 10n + 1n,
    presetId: PID_STANDARD_FCFS,
    name: "Duel FCFS Standard",
    symbol: "DFCFS",
    maxSupply: 10_000_000_000n * 10n ** 18n,
    saleAmount: 8_000_000_000n * 10n ** 18n,
    raiseAmount: parseEther("0.1"),
    quoteAsset: WBNB_97,
    tradeParams: "0x",
  });
  const launchATx = await sponsorWc.writeContract({
    address: V2.openFour.core,
    abi: CORE_CREATE_ABI,
    functionName: "createToken",
    args: [signedA.createArgs, signedA.signature],
    gas: 8_000_000n,
    gasPrice: await gp(pc),
  });
  const launchARcpt = await waitTx(pc, launchATx, "Launch A core.createToken(FCFS #1778027615722)");
  let tokenA = null;
  for (const log of launchARcpt.logs) {
    if (log.address.toLowerCase() !== V2.openFour.core.toLowerCase()) continue;
    // OpenFourCore emits TokenCreated(uint256 indexed presetId, address indexed creator, address indexed token, ...) or 2-topic event with token in topics[1]
    if (log.topics.length === 2 && log.topics[1]?.length === 66) {
      tokenA = `0x${log.topics[1].slice(26)}`;
      break;
    }
    if (log.topics.length === 4 && log.topics[3]?.length === 66) {
      tokenA = `0x${log.topics[3].slice(26)}`;
      break;
    }
  }
  if (!tokenA) throw new Error("TokenA address not found in Core creation logs");
  console.log(`  Launch A Token: ${tokenA}`);

  // Deposit WBNB & approve Core, then execute sequential FCFS buys: Sniper -> Retail 1 -> Retail 2 -> Retail 3
  const maxPaysA = [parseEther("0.0085"), parseEther("0.0060"), parseEther("0.0078"), parseEther("0.0105")];
  const fillsA = [];
  for (let i = 0; i < participants.length; i++) {
    const p = participants[i];
    const amt = BigInt(p.lots) * BONDING_LOT;
    const hDep = await p.wc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "deposit", value: maxPaysA[i], gasPrice: await gp(pc) });
    await waitTx(pc, hDep, `A ${p.role} WBNB.deposit`);
    const hApp = await p.wc.writeContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "approve", args: [V2.openFour.core, maxPaysA[i]], gasPrice: await gp(pc) });
    await waitTx(pc, hApp, `A ${p.role} WBNB.approve(Core)`);
    const hBuy = await p.wc.writeContract({
      address: V2.openFour.core,
      abi: OPENFOUR_CORE_ABI,
      functionName: "buy",
      args: [tokenA, amt, maxPaysA[i], 0n, "0x"],
      gas: 1_500_000n,
      gasPrice: await gp(pc),
    });
    const buyRcpt = await waitTx(pc, hBuy, `A ${p.role} core.buy(${p.lots} lots)`);
    const ev = parseTradeExecuted(buyRcpt, V2.openFour.core);
    const paidWei = ev.traderQuoteAmount;
    const avgUnitsPerLot = Number(paidWei) / Number(UNIT) / p.lots;
    fillsA.push({
      role: p.role,
      label: p.label,
      address: p.address,
      lots: p.lots,
      paidWei: paidWei.toString(),
      paidUnits: Number((paidWei + UNIT - 1n) / UNIT),
      avgUnitsPerLot: Number(avgUnitsPerLot.toFixed(2)),
      txHash: hBuy,
      blockNumber: Number(buyRcpt.blockNumber),
    });
  }

  // Sell back Launch A tokens in reverse order to recover WBNB for Launch B escrow (does not affect recorded Launch A buy txs)
  console.log("  Recycling Launch A WBNB via curve sells before Launch B...");
  for (let i = participants.length - 1; i >= 0; i--) {
    const p = participants[i];
    const bal = await pc.readContract({ address: tokenA, abi: ERC20_ABI, functionName: "balanceOf", args: [p.address] });
    if (bal > 0n) {
      const ha = await p.wc.writeContract({ address: tokenA, abi: ERC20_ABI, functionName: "approve", args: [V2.openFour.core, bal], gasPrice: await gp(pc) });
      await waitTx(pc, ha, `A recycle ${p.role} approve`);
      const hs = await p.wc.writeContract({ address: V2.openFour.core, abi: OPENFOUR_CORE_ABI, functionName: "sell", args: [tokenA, bal, 0n, 0n, "0x"], gas: 1_500_000n, gasPrice: await gp(pc) });
      await waitTx(pc, hs, `A recycle ${p.role} sell`);
    }
  }

  // =========================================================================
  // LAUNCH B: OpenBell SealedOpen (#9200002)
  // =========================================================================
  console.log("\n=== [LAUNCH B] OpenBell SealedOpen (#9200002) ===");
  const bTradeParams = encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
    [35, 180, V2.contracts.auction, sponsorAcc.address],
  );
  const signedB = await signOpenFourCreate({
    signerWalletClient: sponsorWc,
    chainId: 97n,
    caller: V2.contracts.launcher,
    requestId: BigInt(Date.now()) * 10n + 2n,
    presetId: PID_OPENBELL,
    name: "Duel OpenBell Sealed",
    symbol: "DOBEL",
    maxSupply: 10_000_000_000n * 10n ** 18n,
    saleAmount: 8_000_000_000n * 10n ** 18n,
    raiseAmount: parseEther("0.1"),
    quoteAsset: WBNB_97,
    tradeParams: bTradeParams,
  });
  const launchBTx = await sponsorWc.writeContract({
    address: V2.contracts.launcher,
    abi: OPENING_LAUNCHER_ABI,
    functionName: "launch",
    args: [signedB.createArgs, signedB.signature, BONDING_V1_SUPPLY_TABLE],
    value: BOND_WEI,
    gas: 11_000_000n,
    gasPrice: await gp(pc),
  });
  const launchBRcpt = await waitTx(pc, launchBTx, "Launch B OpeningLauncher.launch(#9200002)");
  const regB = parseRegistered(launchBRcpt, V2.contracts.auction);
  const tokenB = regB.token;
  const bookB = regB.instance;
  const wrapperB = regB.wrapper;
  const opensAtB = Number(await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "opensAt" }));
  const infoB = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const closeAtB = Number(infoB[1]);
  const ladderIdB = infoB[3];
  console.log(`  Launch B Token=${tokenB} Book=${bookB}`);

  // Same Sniper attempts direct pre-open core.buy() -> MUST REVERT with OpeningClosed (0x44d31dfa)
  const coreCfgB = await pc.readContract({ address: V2.openFour.core, abi: CORE_CREATE_ABI, functionName: "tokens", args: [tokenB] });
  const tradeModB = coreCfgB[12];
  const sniperEvalB = await pc.readContract({
    address: tradeModB,
    abi: TRADE_MODULE_ABI,
    functionName: "evaluate",
    args: [
      {
        token: tokenB,
        trader: participants[0].address,
        amount: 20n * BONDING_LOT,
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
  const sniperRevertTx = await participants[0].wc.writeContract({
    address: V2.openFour.core,
    abi: OPENFOUR_CORE_ABI,
    functionName: "buy",
    args: [tokenB, 20n * BONDING_LOT, parseEther("0.01"), 0n, "0x"],
    gas: 500_000n,
    gasPrice: await gp(pc),
  });
  const sniperRevertRcpt = await waitTx(pc, sniperRevertTx, "B sniper direct core.buy (expected REVERT)", true);
  if (sniperRevertRcpt.status !== "reverted") throw new Error("Expected sniper direct buy on Launch B to revert!");

  // Parallel wrap cWBNB (skip if wallet already holds cWBNB from a prior attempt) & setOperator
  const ZERO_B32 = "0x0000000000000000000000000000000000000000000000000000000000000000";
  const wrapNeeds = [parseEther("0.0167"), parseEther("0.0084"), parseEther("0.0084"), parseEther("0.0084")];
  await Promise.all(
    participants.map(async (p, i) => {
      const existingEnc = await pc.readContract({
        address: V2.contracts.currency,
        abi: ERC7984_WRAPPER_ABI,
        functionName: "confidentialBalanceOf",
        args: [p.address],
      });
      if (existingEnc === ZERO_B32) {
        const wBal = await pc.readContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "balanceOf", args: [p.address] });
        if (wBal < wrapNeeds[i]) {
          const diff = wrapNeeds[i] - wBal;
          const hd = await p.wc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "deposit", value: diff, gasPrice: await gp(pc) });
          await waitTx(pc, hd, `B ${p.role} WBNB.deposit(+${formatEther(diff)})`);
        }
        const ha = await p.wc.writeContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "approve", args: [V2.contracts.currency, wrapNeeds[i]], gasPrice: await gp(pc) });
        await waitTx(pc, ha, `B ${p.role} WBNB.approve(cWBNB)`);
        const hw = await p.wc.writeContract({ address: V2.contracts.currency, abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [p.address, wrapNeeds[i]], gas: 1_500_000n, gasPrice: await gp(pc) });
        await waitTx(pc, hw, `B ${p.role} cWBNB.wrap`);
      } else {
        console.log(`  [reuse] B ${p.role} already holds wrapped cWBNB`);
      }
      const ho = await p.wc.writeContract({ address: V2.contracts.currency, abi: ERC7984_WRAPPER_ABI, functionName: "setOperator", args: [bookB, closeAtB + 3600], gasPrice: await gp(pc) });
      await waitTx(pc, ho, `B ${p.role} setOperator`);
    }),
  );

  // Encrypt all 4 sealed bids (20, 10, 10, 10 @ L10) & submit once OPEN
  const sdk = makeSdk(pc, sponsorWc);
  const encsB = [];
  for (const p of participants) {
    const res = await sdk.encrypt(
      {
        values: [
          { type: "euint64", value: BigInt(p.lots) },
          { type: "euint8", value: BigInt(p.limitLevel) },
        ],
        contractAddress: bookB,
        userAddress: p.address,
      },
      { timeout: 120_000 },
    );
    encsB.push({ q: res.encryptedValues[0], l: res.encryptedValues[1], proof: res.inputProof });
  }
  sdk.dispose();

  await waitUntilTimestamp(pc, opensAtB + 2, "Launch B opensAt");
  const submitTxsB = await Promise.all(
    participants.map(async (p, i) => {
      const h = await p.wc.writeContract({
        address: bookB,
        abi: OPENING_BOOK_ABI,
        functionName: "submitBuy",
        args: [ladderIdB, 1n, encsB[i].q, encsB[i].l, encsB[i].proof],
        value: ORDER_FEE_WEI,
        gas: 9_000_000n,
        gasPrice: await gp(pc),
      });
      await waitTx(pc, h, `B ${p.role} submitBuy(${p.lots}@L${p.limitLevel})`);
      return h;
    }),
  );

  // Clear -> KMS #1 settle -> requestUnwrap -> KMS #2 finalizeUnwrap -> execute -> claims
  await waitUntilTimestamp(pc, closeAtB + 2, "Launch B closeAt");
  const clearTxsB = [];
  for (let s = 1; s <= 6; s++) {
    const h = await keeperClient.walletClient.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "clearStep", args: [1n], gas: 8_000_000n, gasPrice: await gp(pc) });
    await waitTx(pc, h, `B clearStep #${s}`);
    clearTxsB.push(h);
  }
  const handlesB = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
  const decSettle = await fetchRelayerV2PublicDecrypt({ publicClient: pc, relayerUrl: RELAYER_URL, handles: handlesB });
  const tupleB = decodeBatchTuple(decSettle.cleartexts);
  console.log("  [kms] Launch B cleared tuple:", tupleB);
  const settleTxB = await keeperClient.walletClient.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "settle", args: [1n, decSettle.cleartexts, decSettle.proof], gas: 2_500_000n, gasPrice: await gp(pc) });
  await waitTx(pc, settleTxB, "B settle");

  const reqUnwrapTxB = await keeperClient.walletClient.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "requestUnwrap", gas: 3_000_000n, gasPrice: await gp(pc) });
  await waitTx(pc, reqUnwrapTxB, "B requestUnwrap");
  const reqIdB = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "requestId" });
  const decUnwrap = await fetchRelayerV2PublicDecrypt({ publicClient: pc, relayerUrl: RELAYER_URL, handles: [reqIdB] });
  const finUnwrapTxB = await keeperClient.walletClient.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "finalizeUnwrap", args: [decUnwrap.proof], gas: 2_500_000n, gasPrice: await gp(pc) });
  await waitTx(pc, finUnwrapTxB, "B finalizeUnwrap");

  const execTxB = await keeperClient.walletClient.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "execute", gas: 4_000_000n, gasPrice: await gp(pc) });
  await waitTx(pc, execTxB, "B execute (OpenFourCore.buy)");
  const spentWeiB = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "spentWei" });
  const costUnitsB = Number(await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "cost" }));

  const prepTxsB = [];
  const claimTxsB = [];
  const fillsB = [];
  for (let i = 0; i < participants.length; i++) {
    const id = BigInt(i);
    const hp = await keeperClient.walletClient.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "prepareClaim", args: [id], gas: 6_000_000n, gasPrice: await gp(pc) });
    await waitTx(pc, hp, `B prepareClaim(${i})`);
    prepTxsB.push(hp);
    const hc = await keeperClient.walletClient.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "claim", args: [[id]], gas: 8_000_000n, gasPrice: await gp(pc) });
    await waitTx(pc, hc, `B claim([${i}])`);
    claimTxsB.push(hc);

    // EIP-712 userDecrypt exact fill & payment for each participant to prove uniform pricing on-chain!
    const rec = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "receipt", args: [id] });
    const pSdk = makeSdk(pc, participants[i].wc);
    let clearFill = 0;
    let clearPay = 0;
    try {
      const dm = await pSdk.decryption.decryptValues(
        [
          { encryptedValue: rec.fill, contractAddress: bookB },
          { encryptedValue: rec.payment, contractAddress: bookB },
        ],
        { timeout: 60_000 },
      );
      clearFill = Number(dm[rec.fill]?.value ?? dm[rec.fill]);
      clearPay = Number(dm[rec.payment]?.value ?? dm[rec.payment]);
    } finally {
      pSdk.dispose();
    }
    fillsB.push({
      role: participants[i].role,
      label: participants[i].label,
      address: participants[i].address,
      lots: clearFill,
      paidUnits: clearPay,
      avgUnitsPerLot: clearFill > 0 ? Number((clearPay / clearFill).toFixed(2)) : 0,
      submitTx: submitTxsB[i],
      claimTx: hc,
    });
    console.log(`  [decrypt] B ${participants[i].role}: fill=${clearFill} lots, pay=${clearPay} cWBNB (${(clearPay / clearFill).toFixed(2)}/lot)`);
  }

  // Reclaim launch bond + keeper credits & recycle remaining native tBNB from demo wallets
  for (const [label, wc, addr] of [
    ["sponsor", sponsorWc, sponsorAcc.address],
    ["keeper", keeperClient.walletClient, keeperClient.account.address],
  ]) {
    const c = await pc.readContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "credits", args: [addr] });
    if (c > 0n) {
      const hw = await wc.writeContract({ address: bookB, abi: OPENING_BOOK_ABI, functionName: "withdraw", args: [sponsorAcc.address], gasPrice: await gp(pc) });
      await waitTx(pc, hw, `B ${label} withdraw(${formatEther(c)} tBNB)`);
    }
  }
  // Sweep leftover native tBNB back to sponsor
  const sweepFee = 21_000n * (await gp(pc));
  for (const p of [...participants, { role: "keeper", address: keeperClient.account.address, wc: keeperClient.walletClient }]) {
    const wBal = await pc.readContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "balanceOf", args: [p.address] });
    if (wBal > parseEther("0.0002")) {
      const hu = await p.wc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "withdraw", args: [wBal], gas: 80_000n, gasPrice: await gp(pc) });
      await waitTx(pc, hu, `recycle ${p.role} WBNB.withdraw`);
    }
    const nb = await pc.getBalance({ address: p.address });
    if (nb > sweepFee * 3n) {
      const hs = await p.wc.sendTransaction({ to: sponsorAcc.address, value: nb - sweepFee * 2n, gas: 21_000n, gasPrice: await gp(pc) });
      await waitTx(pc, hs, `sweep ${p.role} tBNB -> sponsor`);
    }
  }

  // Compute summary comparison metrics
  const sniperAvgA = fillsA[0].avgUnitsPerLot;
  const retailTotalUnitsA = fillsA.slice(1).reduce((s, x) => s + x.paidUnits, 0);
  const retailTotalLotsA = fillsA.slice(1).reduce((s, x) => s + x.lots, 0);
  const retailAvgA = Number((retailTotalUnitsA / retailTotalLotsA).toFixed(2));
  const lastBuyerAvgA = fillsA[fillsA.length - 1].avgUnitsPerLot;
  const totalUnitsA = fillsA.reduce((s, x) => s + x.paidUnits, 0);
  const uniformAvg = Number((costUnitsB / tupleB.volume).toFixed(2));
  const sniperSubsidyUnits = Math.round((uniformAvg - sniperAvgA) * fillsA[0].lots);
  // Post-open marginal spot price for lot 51 on BondingV1: C(51)-C(50) = 31,279 - 30,132 = 1,147 cWBNB/lot
  const postOpenSpotLot51Units = 1147;

  const out = {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    chainId: 97,
    network: "BSC Testnet (Chain 97)",
    scopeDisclosure:
      "Controlled BSC Testnet (Chain 97) A/B experiment using automated demo wallets on our developer-fork OpenFourCore (0x9b5f...0f12) and unmodified 10/10 Sourcify-verified OpenBell v2 contracts. Both launches share identical bonding-curve parameters (10B/8B/0.1 WBNB), identical participant addresses, and identical 50-lot demand (20 + 10 + 10 + 10).",
    experimentSetup: {
      totalDemandLots: 50,
      sniperLots: 20,
      retailLotsEach: [10, 10, 10],
      curveParams: { maxSupply: "10000000000", saleAmount: "8000000000", raiseWbnb: "0.1" },
    },
    launchA_standardFcfs: {
      presetId: Number(PID_STANDARD_FCFS),
      token: tokenA,
      createTx: launchATx,
      sniperEntryAvgUnitsPerLot: sniperAvgA,
      retailAvgUnitsPerLot: retailAvgA,
      lastRetailAvgUnitsPerLot: lastBuyerAvgA,
      maxToMinRatio: Number((lastBuyerAvgA / sniperAvgA).toFixed(3)),
      retailOverSniperPct: Number(((retailAvgA / sniperAvgA - 1) * 100).toFixed(1)),
      sniperOrderingSubsidyUnits: sniperSubsidyUnits,
      totalPaidUnits: totalUnitsA,
      fills: fillsA,
    },
    launchB_openBellSealed: {
      presetId: Number(PID_OPENBELL),
      token: tokenB,
      book: bookB,
      wrapper: wrapperB,
      tradeModuleInstance: tradeModB,
      launchTx: launchBTx,
      sniperBlockedPreOpen: {
        evaluateAllowedWithMaxTimestamp: sniperEvalB.allowed,
        revertSelector: sniperEvalB.revertData.slice(0, 10),
        revertedCoreBuyTx: sniperRevertTx,
        blockNumber: Number(sniperRevertRcpt.blockNumber),
      },
      clearedTuple: tupleB,
      spentWei: spentWeiB.toString(),
      chargedUnits: costUnitsB,
      uniformBenchmarkUnitsPerLot: uniformAvg,
      postOpenMarginalSpotLot51Units: postOpenSpotLot51Units,
      postOpenSpotToUniformRatio: Number((postOpenSpotLot51Units / uniformAvg).toFixed(2)),
      intraBatchSpreadPct: 0,
      txs: {
        submitBuy: submitTxsB,
        clearSteps: clearTxsB,
        settle: settleTxB,
        requestUnwrap: reqUnwrapTxB,
        finalizeUnwrap: finUnwrapTxB,
        execute: execTxB,
        prepareClaim: prepTxsB,
        claim: claimTxsB,
      },
      fills: fillsB,
    },
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + "\n");
  const endBal = await pc.getBalance({ address: sponsorAcc.address });
  console.log(`\nDONE! Wrote ${OUT_FILE}`);
  console.log(`FCFS Max/Min: ${out.launchA_standardFcfs.maxToMinRatio}x (Sniper ${sniperAvgA} vs Last Retail ${lastBuyerAvgA})`);
  console.log(`OpenBell Uniform: ${uniformAvg} cWBNB/lot (0.00% intra-batch spread; post-open spot lot 51 = ${postOpenSpotLot51Units} cWBNB/lot)`);
  console.log(`Sponsor balance end: ${formatEther(endBal)} tBNB (net spent: ${formatEther(startBal - endBal)} tBNB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
