/**
 * Phase 1 live BSC Testnet (Chain 97) end-to-end probe against deployed OpenBell v1.
 * Measures real Zama Relayer v2 KMS latencies across:
 *   1. settle() 6-handle batch clearing tuple decrypt
 *   2. OpeningBook.finalizeUnwrap() 1-handle cWBNB unwrap decrypt
 *   3. LotWrapper.finalizeUnwrap() 1-handle winner lot unwrap decrypt + post-auction OpenFourCore.sell()
 *
 * Reads deployer/signer key from env KEY_FILE (default: shared/.secrets/deployers/openbell.key).
 * Stores reusable throwaway test wallets in .local/live-wallets.json (gitignored).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeAbiParameters,
  decodeEventLog,
  encodeAbiParameters,
  parseEther,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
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
  MIN_GAS_PRICE_97,
  OPENFOUR_CORE_ABI,
  OPENING_AUCTION_ABI,
  OPENING_BOOK_ABI,
  OPENING_LAUNCHER_ABI,
  TRADE_MODULE_ABI,
  WBNB_97,
  WBNB_ABI,
  decodeBatchTuple,
  fetchRelayerV2PublicDecrypt,
  makeClients,
  signOpenFourCreate,
} from "../lib/zamaRelayer.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const V1 = {
  core: "0xAA5591d2481aDf733C869231F524E8ad38cAC1FB",
  registry: "0x0AF7EF917FbD4af0359606Ee524befd1Ea947ed4",
  currency: "0xfcB961e295F47D072f8CC7BD17236Eb7d3a3459E",
  auction: "0x9CcEB94Eff5859B29878A7074E94c8026778f376",
  launcher: "0x1db3669C774b7Da8908fda6fD49BFA1c284C37C8",
  tradeModuleImpl: "0xe2A1dC6AC46c9644e0941111650199D4F523BaB9",
  presetId: 9100002n,
};

const RPC_URL = process.env.RPC97 || DEFAULT_RPC_97;
const RELAYER_URL = process.env.RELAYER_URL || DEFAULT_RELAYER_URL;
const KEY_FILE =
  process.env.KEY_FILE ||
  path.resolve(REPO_ROOT, "../../../shared/.secrets/deployers/openbell.key");
const WALLETS_FILE = path.resolve(REPO_ROOT, ".local/live-wallets.json");
const OUT_FILE = path.resolve(REPO_ROOT, ".local/v1-probe-result.json");

const BOND_WEI = parseEther("0.005");
const ORDER_FEE_WEI = 100_000_000_000_000n; // 0.0001 BNB
const UNIT = 1_000_000_000_000n; // 1e12
const LOT = 100_000_000n * 10n ** 18n;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readKey(fp) {
  const raw = fs.readFileSync(fp, "utf8").trim();
  return raw.startsWith("0x") ? raw : `0x${raw}`;
}

function loadOrCreateWallets() {
  if (fs.existsSync(WALLETS_FILE)) {
    return JSON.parse(fs.readFileSync(WALLETS_FILE, "utf8"));
  }
  const mk = (label) => {
    const privateKey = generatePrivateKey();
    return { label, privateKey, address: privateKeyToAccount(privateKey).address };
  };
  const set = {
    buyers: [mk("buyer-1"), mk("buyer-2"), mk("buyer-3")],
    keeper: mk("relayer-keeper"),
    auditor: mk("auditor"),
    stranger: mk("stranger"),
  };
  fs.mkdirSync(path.dirname(WALLETS_FILE), { recursive: true });
  fs.writeFileSync(WALLETS_FILE, JSON.stringify(set, null, 2));
  return set;
}

async function getGasPrice(publicClient) {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE_97 ? p : MIN_GAS_PRICE_97;
  } catch {
    return MIN_GAS_PRICE_97;
  }
}

async function waitTx(publicClient, hash, label) {
  const rcpt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rcpt.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.log(`  [tx] ${label}: ${hash} (blk ${rcpt.blockNumber}, gas ${rcpt.gasUsed})`);
  return rcpt;
}

async function ensureBnb(publicClient, sponsorWc, targetAddr, minWei, label) {
  const bal = await publicClient.getBalance({ address: targetAddr });
  if (bal < minWei) {
    const delta = minWei - bal;
    const gasPrice = await getGasPrice(publicClient);
    const hash = await sponsorWc.sendTransaction({ to: targetAddr, value: delta, gasPrice });
    await waitTx(publicClient, hash, `fund ${label} (+${(Number(delta) / 1e18).toFixed(5)} tBNB)`);
  }
}

function makeNodeSdk(publicClient, walletClient) {
  const fheChain = { ...fheBscTestnet, network: RPC_URL, relayerUrl: RELAYER_URL };
  return new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient,
      walletClient,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );
}

async function main() {
  const sponsorPk = readKey(KEY_FILE);
  const { publicClient, walletClient: sponsorWc, account: sponsorAcc } = makeClients(RPC_URL, sponsorPk);
  const wallets = loadOrCreateWallets();
  const { walletClient: keeperWc } = makeClients(RPC_URL, wallets.keeper.privateKey);

  const startBal = await publicClient.getBalance({ address: sponsorAcc.address });
  console.log(`Sponsor ${sponsorAcc.address} balance: ${(Number(startBal) / 1e18).toFixed(6)} tBNB`);

  const report = {
    startedAt: new Date().toISOString(),
    chainId: 97,
    contracts: V1,
    timingsMs: {},
    txs: {},
  };

  // 1. Fund 3 buyers + keeper minimally
  for (const b of wallets.buyers) {
    await ensureBnb(publicClient, sponsorWc, b.address, parseEther("0.0040"), b.label);
  }
  await ensureBnb(publicClient, sponsorWc, wallets.keeper.address, parseEther("0.0055"), "keeper");

  // 2. Launch a fresh v1 OpenBell token (prep=30s, window=120s)
  const reqId = BigInt(Date.now());
  const tradeParams = encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint32" }, { type: "address" }],
    [30, 120, V1.auction],
  );
  const { createArgs, signature } = await signOpenFourCreate({
    signerWalletClient: sponsorWc,
    caller: V1.launcher,
    requestId: reqId,
    presetId: V1.presetId,
    name: "OpenBell Probe",
    symbol: "OBPRB",
    tokenUri: "https://openbell.sidecoo.com/meta/probe.json",
    maxSupply: 10_000_000_000n * 10n ** 18n,
    saleAmount: 8_000_000_000n * 10n ** 18n,
    raiseAmount: parseEther("0.1"),
    quoteAsset: WBNB_97,
    tradeParams,
  });

  const gasPrice = await getGasPrice(publicClient);
  const launchHash = await sponsorWc.writeContract({
    address: V1.launcher,
    abi: OPENING_LAUNCHER_ABI,
    functionName: "launch",
    args: [createArgs, signature, BONDING_V1_SUPPLY_TABLE],
    value: BOND_WEI,
    gas: 12_000_000n,
    gasPrice,
  });
  const launchRcpt = await waitTx(publicClient, launchHash, "OpeningLauncher.launch");
  report.txs.launch = launchHash;

  let tokenAddr = null;
  let bookAddr = null;
  let wrapperAddr = null;
  for (const log of launchRcpt.logs) {
    if (log.address.toLowerCase() !== V1.auction.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: OPENING_AUCTION_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "Registered") {
        tokenAddr = dec.args.token;
        bookAddr = dec.args.instance;
        wrapperAddr = dec.args.wrapper;
      }
    } catch {}
  }
  if (!tokenAddr || !bookAddr) throw new Error("Registered event not found");
  report.token = tokenAddr;
  report.book = bookAddr;
  report.lotWrapper = wrapperAddr;
  console.log(`  token=${tokenAddr} book=${bookAddr} wrapper=${wrapperAddr}`);

  const opensAt = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "opensAt" });
  const info1 = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const closeAt = info1[1];
  const ladderId = info1[3];
  console.log(`  opensAt=${opensAt} closeAt=${closeAt} ladderId=${ladderId}`);

  // 3. Preparation: wrap 1,200 cWBNB (0.0012 WBNB) + setOperator(book) for each buyer
  const wrapAmountWei = 1200n * UNIT;
  const opUntil = Number(closeAt) + 3600;
  for (const b of wallets.buyers) {
    const { walletClient: bWc } = makeClients(RPC_URL, b.privateKey);
    const gp = await getGasPrice(publicClient);
    const hDep = await bWc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "deposit", value: wrapAmountWei, gasPrice: gp });
    await waitTx(publicClient, hDep, `${b.label} WBNB.deposit(0.0012)`);
    const hApp = await bWc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "approve", args: [V1.currency, wrapAmountWei], gasPrice: gp });
    await waitTx(publicClient, hApp, `${b.label} WBNB.approve(cWBNB)`);
    const hWrap = await bWc.writeContract({ address: V1.currency, abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [b.address, wrapAmountWei], gasPrice: gp });
    await waitTx(publicClient, hWrap, `${b.label} cWBNB.wrap(1200)`);
    const hOp = await bWc.writeContract({ address: V1.currency, abi: ERC7984_WRAPPER_ABI, functionName: "setOperator", args: [bookAddr, opUntil], gasPrice: gp });
    await waitTx(publicClient, hOp, `${b.label} cWBNB.setOperator(book)`);
  }

  // 4. Pre-encrypt 3 bids using @zama-fhe/sdk (Node)
  const sdk = makeNodeSdk(publicClient, sponsorWc);
  const plans = [
    { wallet: wallets.buyers[0], lots: 2, level: 3 }, // max 424*2=848 <= 1200
    { wallet: wallets.buyers[1], lots: 2, level: 2 }, // max 385*2=770 <= 1200
    { wallet: wallets.buyers[2], lots: 1, level: 2 }, // max 385*1=385 <= 1200
  ];
  const encrypted = [];
  for (const p of plans) {
    const t0 = Date.now();
    const enc = await sdk.encrypt({
      values: [
        { type: "euint64", value: BigInt(p.lots) },
        { type: "euint8", value: BigInt(p.level) },
      ],
      contractAddress: bookAddr,
      userAddress: p.wallet.address,
    });
    const ms = Date.now() - t0;
    console.log(`  [enc] ${p.wallet.label} ${p.lots} lots @ L${p.level} in ${ms}ms`);
    encrypted.push({ ...p, q: enc.encryptedValues[0], lim: enc.encryptedValues[1], proof: enc.inputProof, ms });
  }
  report.timingsMs.encryptOrders = encrypted.map((e) => e.ms);

  // Wait until opensAt
  let blk = await publicClient.getBlock();
  if (blk.timestamp < opensAt) {
    const w = Number(opensAt - blk.timestamp) + 3;
    console.log(`  waiting ${w}s for opensAt...`);
    await sleep(w * 1000);
  }

  // 5. Submit 3 encrypted bids in parallel
  report.txs.submitBuy = [];
  await Promise.all(
    encrypted.map(async (e) => {
      const { walletClient: bWc } = makeClients(RPC_URL, e.wallet.privateKey);
      const gp = await getGasPrice(publicClient);
      const h = await bWc.writeContract({
        address: bookAddr,
        abi: OPENING_BOOK_ABI,
        functionName: "submitBuy",
        args: [ladderId, 1n, e.q, e.lim, e.proof],
        value: ORDER_FEE_WEI,
        gas: 10_000_000n,
        gasPrice: gp,
      });
      await waitTx(publicClient, h, `${e.wallet.label} submitBuy(${e.lots}@L${e.level})`);
      report.txs.submitBuy.push({ buyer: e.wallet.address, tx: h, lots: e.lots, level: e.level });
    }),
  );

  // Wait until closeAt
  blk = await publicClient.getBlock();
  if (blk.timestamp <= closeAt) {
    const w = Number(closeAt - blk.timestamp) + 4;
    console.log(`  waiting ${w}s for closeAt...`);
    await sleep(w * 1000);
  }

  // 6. Independent Keeper drives 6x clearStep
  report.txs.clearSteps = [];
  for (let i = 0; i < 6; i++) {
    const gp = await getGasPrice(publicClient);
    const h = await keeperWc.writeContract({
      address: bookAddr,
      abi: OPENING_BOOK_ABI,
      functionName: "clearStep",
      args: [1n],
      gas: 12_000_000n,
      gasPrice: gp,
    });
    await waitTx(publicClient, h, `keeper clearStep #${i + 1}`);
    report.txs.clearSteps.push(h);
  }

  // 7. KMS #1: publicDecrypt for settle()
  const handles = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
  console.log(`  [kms-1] requesting publicDecrypt for ${handles.length} handles...`);
  const dec1 = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles });
  const batchTuple = decodeBatchTuple(dec1.cleartexts);
  report.timingsMs.kmsSettle = dec1.elapsedMs;
  report.batchResult = batchTuple;
  console.log(`  [kms-1] settled tuple in ${dec1.elapsedMs}ms:`, batchTuple);

  const settleHash = await keeperWc.writeContract({
    address: bookAddr,
    abi: OPENING_BOOK_ABI,
    functionName: "settle",
    args: [1n, dec1.cleartexts, dec1.proof],
    gas: 3_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, settleHash, "keeper settle(1)");
  report.txs.settle = settleHash;

  // 8. requestUnwrap -> KMS #2 -> finalizeUnwrap -> execute()
  const reqUnwrapHash = await keeperWc.writeContract({
    address: bookAddr,
    abi: OPENING_BOOK_ABI,
    functionName: "requestUnwrap",
    gas: 3_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, reqUnwrapHash, "keeper requestUnwrap()");
  report.txs.requestUnwrap = reqUnwrapHash;

  const unwrapReqId = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "requestId" });
  console.log(`  [kms-2] requesting publicDecrypt for book unwrap handle ${unwrapReqId}...`);
  const dec2 = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: [unwrapReqId] });
  report.timingsMs.kmsBookUnwrap = dec2.elapsedMs;
  console.log(`  [kms-2] book unwrap decrypted in ${dec2.elapsedMs}ms`);

  const finUnwrapHash = await keeperWc.writeContract({
    address: bookAddr,
    abi: OPENING_BOOK_ABI,
    functionName: "finalizeUnwrap",
    args: [dec2.proof],
    gas: 3_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, finUnwrapHash, "keeper finalizeUnwrap()");
  report.txs.finalizeUnwrap = finUnwrapHash;

  const execHash = await keeperWc.writeContract({
    address: bookAddr,
    abi: OPENING_BOOK_ABI,
    functionName: "execute",
    gas: 5_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, execHash, "keeper execute() [OpenFourCore.buy]");
  report.txs.execute = execHash;

  // 9. Permissionless Relayer prepareClaim + claim for all 3 orders
  report.txs.prepareClaim = [];
  for (const id of [0n, 1n, 2n]) {
    const h = await keeperWc.writeContract({
      address: bookAddr,
      abi: OPENING_BOOK_ABI,
      functionName: "prepareClaim",
      args: [id],
      gas: 6_000_000n,
      gasPrice: await getGasPrice(publicClient),
    });
    await waitTx(publicClient, h, `keeper prepareClaim(${id})`);
    report.txs.prepareClaim.push(h);
  }
  report.txs.claim = [];
  for (const id of [0n, 1n, 2n]) {
    const claimHash = await keeperWc.writeContract({
      address: bookAddr,
      abi: OPENING_BOOK_ABI,
      functionName: "claim",
      args: [[id]],
      gas: 8_000_000n,
      gasPrice: await getGasPrice(publicClient),
    });
    await waitTx(publicClient, claimHash, `keeper claim([${id}])`);
    report.txs.claim.push(claimHash);
  }

  // 10. Winner #0 unwraps LotWrapper -> KMS #3 -> finalizeUnwrap -> sells 1 lot on OpenFourCore
  const { walletClient: b0Wc } = makeClients(RPC_URL, wallets.buyers[0].privateKey);
  const encBal = await publicClient.readContract({
    address: wrapperAddr,
    abi: ERC7984_WRAPPER_ABI,
    functionName: "confidentialBalanceOf",
    args: [wallets.buyers[0].address],
  });
  const lotUnwrapHash = await b0Wc.writeContract({
    address: wrapperAddr,
    abi: ERC7984_WRAPPER_ABI,
    functionName: "unwrap",
    args: [wallets.buyers[0].address, wallets.buyers[0].address, encBal],
    gas: 3_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  const lotUnwrapRcpt = await waitTx(publicClient, lotUnwrapHash, "buyer-1 LotWrapper.unwrap(full)");
  report.txs.lotUnwrap = lotUnwrapHash;

  let lotReqId = null;
  for (const log of lotUnwrapRcpt.logs) {
    if (log.address.toLowerCase() !== wrapperAddr.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: ERC7984_WRAPPER_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "UnwrapRequested") lotReqId = dec.args.unwrapRequestId;
    } catch {}
  }
  if (!lotReqId) throw new Error("UnwrapRequested not found on LotWrapper");
  console.log(`  [kms-3] requesting publicDecrypt for LotWrapper unwrap ${lotReqId}...`);
  const dec3 = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: [lotReqId] });
  const [lotClear] = decodeAbiParameters([{ type: "uint64" }], dec3.cleartexts);
  report.timingsMs.kmsLotUnwrap = dec3.elapsedMs;
  report.winnerUnwrappedLots = Number(lotClear);
  console.log(`  [kms-3] LotWrapper unwrapped ${lotClear} lots in ${dec3.elapsedMs}ms`);

  const finLotHash = await b0Wc.writeContract({
    address: wrapperAddr,
    abi: ERC7984_WRAPPER_ABI,
    functionName: "finalizeUnwrap",
    args: [lotReqId, lotClear, dec3.proof],
    gas: 2_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, finLotHash, "buyer-1 LotWrapper.finalizeUnwrap");
  report.txs.lotFinalizeUnwrap = finLotHash;

  const tokBal = await publicClient.readContract({
    address: tokenAddr,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [wallets.buyers[0].address],
  });
  console.log(`  buyer-1 ERC20 balance after unwrap: ${tokBal / LOT} lots`);

  const appCoreHash = await b0Wc.writeContract({
    address: tokenAddr,
    abi: ERC20_ABI,
    functionName: "approve",
    args: [V1.core, LOT],
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, appCoreHash, "buyer-1 token.approve(Core)");

  const sellHash = await b0Wc.writeContract({
    address: V1.core,
    abi: OPENFOUR_CORE_ABI,
    functionName: "sell",
    args: [tokenAddr, LOT, 0n, 0n, "0x"],
    gas: 2_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, sellHash, "buyer-1 OpenFourCore.sell(1 lot)");
  report.txs.postOpenSell = sellHash;

  // 11. Reclaim 0.005 BNB launch bond & keeper fee credits
  const spCredits = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "credits", args: [sponsorAcc.address] });
  if (spCredits > 0n) {
    const hW = await sponsorWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "withdraw", gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, hW, `sponsor withdraw(${(Number(spCredits) / 1e18).toFixed(5)} tBNB)`);
    report.txs.sponsorWithdraw = hW;
  }
  const kpCredits = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "credits", args: [wallets.keeper.address] });
  if (kpCredits > 0n) {
    const hW2 = await keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "withdraw", gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, hW2, `keeper withdraw(${(Number(kpCredits) / 1e18).toFixed(5)} tBNB)`);
    report.txs.keeperWithdraw = hW2;
  }

  const endBal = await publicClient.getBalance({ address: sponsorAcc.address });
  report.finishedAt = new Date().toISOString();
  report.sponsorNetSpentTbnb = Number(startBal - endBal) / 1e18;
  fs.writeFileSync(OUT_FILE, JSON.stringify(report, null, 2));
  console.log("=== PHASE 1 PROBE COMPLETE ===");
  console.log("Timings (ms):", report.timingsMs);
  console.log("Sponsor net spent:", report.sponsorNetSpentTbnb.toFixed(6), "tBNB");
  console.log("Saved:", OUT_FILE);
}

main().catch((err) => {
  console.error("PROBE FAILED:", err);
  process.exit(1);
});
