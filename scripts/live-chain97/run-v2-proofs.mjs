/**
 * Phase 2b: Generates all 5 live BSC Testnet (Chain 97) receipts against the final deployed OpenBell v2 contracts
 * and writes machine-verifiable evidence to docs/live-proofs-chain97.json.
 *
 * Receipts produced:
 *   1. BondingV1 (Preset 9200002): full encrypted opening + permissionless relayer claim + winner LotWrapper unwrap -> OpenFourCore.sell
 *   2. Sub-quorum (<3 funded) abort/refund: masked clearing tuple (ok=false, volume=0) -> 100% cWBNB claimRefund -> curve trading unlocked
 *   3. Pre-open sniper rejection: SealedOpenTradeModule.evaluate() OpeningClosed + live reverting OpenFourCore.buy tx
 *   4. Selective disclosure & ACL proof: disclose(0, auditor) -> EIP-712 userDecrypt (owner & auditor pass) + ACL_HOST.persistAllowed(stranger)==false
 *   5. Stock4 Tax (Preset 9200003, cBNC4): encrypted opening w/ 3% buy tax -> LotWrapper(10M) unwrap -> post-open 3% sell tax -> sellout graduation into developer-fork sandbox SIH (MigrateExecuted 0x4d9a569156253e90 + MemePoolCreated)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeAbiParameters,
  decodeEventLog,
  encodeAbiParameters,
  keccak256,
  parseAbi,
  parseEther,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheBscTestnet } from "@zama-fhe/sdk/chains";
import { createConfig as createZamaViemConfig } from "@zama-fhe/sdk/viem";
import { node as nodeRelayer } from "@zama-fhe/sdk/node";
import {
  ACL_HOST_97,
  ACL_HOST_ABI,
  BNC4_97,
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
  STOCK4_SIH_MANAGER_ABI,
  STOCK4_SUPPLY_TABLE,
  STOCK4_TOKEN_ABI,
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

const RPC_URL = process.env.RPC97 || DEFAULT_RPC_97;
const RELAYER_URL = process.env.RELAYER_URL || DEFAULT_RELAYER_URL;
const DEPLOY_FILE = path.resolve(REPO_ROOT, ".local/v2-deployment.json");
const KEY_FILE = path.resolve(REPO_ROOT, ".local/v2-deployer.key");
const WALLETS_FILE = path.resolve(REPO_ROOT, ".local/live-wallets.json");
const OUT_FILE = path.resolve(REPO_ROOT, "docs/live-proofs-chain97.json");

const PCS_V3_ROUTER_97 = "0x1b81D678ffb9C0263b24A97847620C99d213eB14";
const PCS_V3_ROUTER_ABI = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);
const VAULT_VIEW_ABI = parseAbi([
  "function remainingForSale() view returns (uint256)",
  "function phase() view returns (uint8)",
]);

const BOND_WEI = parseEther("0.005");
const ORDER_FEE_WEI = 100_000_000_000_000n; // 0.0001 BNB
const UNIT = 1_000_000_000_000n;
const BONDING_LOT = 100_000_000n * 10n ** 18n;
const STOCK4_LOT = 10_000_000n * 10n ** 18n;
const PID_BONDING = 9200002n;
const PID_STOCK4 = 9200003n;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readKey = (fp) => {
  const raw = fs.readFileSync(fp, "utf8").trim();
  return raw.startsWith("0x") ? raw : `0x${raw}`;
};

function loadOrCreateWallets() {
  if (fs.existsSync(WALLETS_FILE)) return JSON.parse(fs.readFileSync(WALLETS_FILE, "utf8"));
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

async function getGasPrice(pc) {
  try {
    const p = await pc.getGasPrice();
    return p > MIN_GAS_PRICE_97 ? p : MIN_GAS_PRICE_97;
  } catch {
    return MIN_GAS_PRICE_97;
  }
}

async function waitTx(pc, hash, label, allowRevert = false) {
  const r = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (!allowRevert && r.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.log(`  [tx] ${label}: ${hash} (status=${r.status}, blk=${r.blockNumber}, gas=${r.gasUsed})`);
  return r;
}

async function ensureNative(pc, sponsorWc, addr, minWei, label) {
  const bal = await pc.getBalance({ address: addr });
  if (bal >= minWei) return null;
  const topup = minWei - bal + parseEther("0.0005");
  const h = await sponsorWc.sendTransaction({ to: addr, value: topup, gasPrice: await getGasPrice(pc) });
  await waitTx(pc, h, `fund ${label} (+${(Number(topup) / 1e18).toFixed(5)} tBNB)`);
  return h;
}

function makeSdk(publicClient, walletClient) {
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

async function encryptOrder(sdk, bookAddress, userAddress, lots, limitLevel) {
  const t0 = Date.now();
  const res = await sdk.encrypt(
    {
      values: [
        { type: "euint64", value: BigInt(lots) },
        { type: "euint8", value: BigInt(limitLevel) },
      ],
      contractAddress: bookAddress,
      userAddress,
    },
    { timeout: 120_000 },
  );
  return {
    qHandle: res.encryptedValues[0],
    lHandle: res.encryptedValues[1],
    inputProof: res.inputProof,
    elapsedMs: Date.now() - t0,
  };
}

async function withdrawAllCredits(pc, bookAddr, sponsorWc, sponsorAddr, keeperWc, keeperAddr) {
  const out = {};
  for (const [role, wc, addr] of [
    ["sponsor", sponsorWc, sponsorAddr],
    ["keeper", keeperWc, keeperAddr],
  ]) {
    const c = await pc.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "credits", args: [addr] });
    if (c > 0n) {
      const h = await wc.writeContract({
        address: bookAddr,
        abi: OPENING_BOOK_ABI,
        functionName: "withdraw",
        args: [sponsorAddr],
        gasPrice: await getGasPrice(pc),
      });
      await waitTx(pc, h, `${role} withdraw(${(Number(c) / 1e18).toFixed(5)} tBNB)`);
      out[role] = h;
    }
  }
  return out;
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

function parseUnwrapReq(rcpt, wrapperAddr) {
  for (const log of rcpt.logs) {
    if (log.address.toLowerCase() !== wrapperAddr.toLowerCase()) continue;
    try {
      const dec = decodeEventLog({ abi: ERC7984_WRAPPER_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "UnwrapRequested") return dec.args.unwrapRequestId;
    } catch {}
  }
  throw new Error("UnwrapRequested not found");
}

async function waitUntilTimestamp(pc, targetSec, label) {
  while (true) {
    const blk = await pc.getBlock();
    const now = Number(blk.timestamp);
    if (now >= targetSec) return;
    const wait = Math.min(15, Math.max(2, targetSec - now));
    console.log(`  waiting ${targetSec - now}s for ${label}...`);
    await sleep(wait * 1000);
  }
}

async function main() {
  const V2 = JSON.parse(fs.readFileSync(DEPLOY_FILE, "utf8"));
  const wallets = loadOrCreateWallets();
  const sponsorKey = readKey(KEY_FILE);
  const { publicClient, walletClient: sponsorWc, account: sponsorAcc } = makeClients(RPC_URL, sponsorKey);
  const { walletClient: keeperWc, account: keeperAcc } = makeClients(RPC_URL, wallets.keeper.privateKey);
  const buyerClients = wallets.buyers.map((b) => makeClients(RPC_URL, b.privateKey));
  const auditorClient = makeClients(RPC_URL, wallets.auditor.privateKey);
  const strangerClient = makeClients(RPC_URL, wallets.stranger.privateKey);

  const startBal = await publicClient.getBalance({ address: sponsorAcc.address });
  console.log(`v2 Sponsor ${sponsorAcc.address} balance: ${(Number(startBal) / 1e18).toFixed(6)} tBNB`);

  // Ensure wallets have minimal gas (covers WBNB wrap + submitBuy + disclose + LotWrapper unwrap + sell)
  for (let i = 0; i < 3; i++) {
    await ensureNative(publicClient, sponsorWc, wallets.buyers[i].address, parseEther("0.0038"), wallets.buyers[i].label);
  }
  await ensureNative(publicClient, sponsorWc, keeperAcc.address, parseEther("0.0035"), "keeper");

  // Ensure sponsor holds >= 2 BNC4 via PCS V3 SwapRouter (WBNB -> BNC4, fee 100)
  let bnc4Bal = await publicClient.readContract({ address: BNC4_97, abi: ERC20_ABI, functionName: "balanceOf", args: [sponsorAcc.address] });
  let bnc4SwapTx = null;
  if (bnc4Bal < parseEther("2")) {
    const swapIn = parseEther("0.002");
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    bnc4SwapTx = await sponsorWc.writeContract({
      address: PCS_V3_ROUTER_97,
      abi: PCS_V3_ROUTER_ABI,
      functionName: "exactInputSingle",
      args: [
        {
          tokenIn: WBNB_97,
          tokenOut: BNC4_97,
          fee: 100,
          recipient: sponsorAcc.address,
          deadline,
          amountIn: swapIn,
          amountOutMinimum: 0n,
          sqrtPriceLimitX96: 0n,
        },
      ],
      value: swapIn,
      gas: 500_000n,
      gasPrice: await getGasPrice(publicClient),
    });
    await waitTx(publicClient, bnc4SwapTx, "PCS V3 swap 0.002 tBNB -> BNC4");
    bnc4Bal = await publicClient.readContract({ address: BNC4_97, abi: ERC20_ABI, functionName: "balanceOf", args: [sponsorAcc.address] });
  }
  console.log(`Sponsor BNC4 balance: ${(Number(bnc4Bal) / 1e18).toFixed(4)} BNC4`);

  // Collect on-chain codehashes for every v2 contract
  const codehashes = {};
  for (const [k, addr] of Object.entries(V2.contracts)) {
    const code = await publicClient.getCode({ address: addr });
    codehashes[k] = { address: addr, codehash: keccak256(code), bytecodeBytes: (code.length - 2) / 2 };
  }

  const sdk = makeSdk(publicClient, sponsorWc);
  const receipts = {};

  // =========================================================================
  // RECEIPTS 1, 3, 4: BondingV1 (9200002) Full Opening + Sniper Block + Disclose/ACL
  // =========================================================================
  console.log("\n=== [R1+R3+R4] BondingV1 (9200002) Full Opening + Pre-Open Sniper Block + Disclose ===");
  const r1TradeParams = encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
    [35, 65, V2.contracts.auction, sponsorAcc.address],
  );
  const r1Signed = await signOpenFourCreate({
    signerWalletClient: sponsorWc,
    chainId: 97n,
    caller: V2.contracts.launcher,
    requestId: BigInt(Date.now()),
    presetId: PID_BONDING,
    name: "OpenBell V2 Live",
    symbol: "OBV2",
    maxSupply: 10_000_000_000n * 10n ** 18n,
    saleAmount: 8_000_000_000n * 10n ** 18n,
    raiseAmount: parseEther("0.1"),
    quoteAsset: WBNB_97,
    tradeParams: r1TradeParams,
  });
  const r1LaunchTx = await sponsorWc.writeContract({
    address: V2.contracts.launcher,
    abi: OPENING_LAUNCHER_ABI,
    functionName: "launch",
    args: [r1Signed.createArgs, r1Signed.signature, BONDING_V1_SUPPLY_TABLE],
    value: BOND_WEI,
    gas: 11_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  const r1LaunchRcpt = await waitTx(publicClient, r1LaunchTx, "R1 OpeningLauncher.launch(9200002)");
  const r1Reg = parseRegistered(r1LaunchRcpt, V2.contracts.auction);
  const r1Token = r1Reg.token;
  const r1Book = r1Reg.instance;
  const r1Wrapper = r1Reg.wrapper;

  const r1OpensAt = Number(await publicClient.readContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "opensAt" }));
  const r1Info = await publicClient.readContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const r1CloseAt = Number(r1Info[1]);
  const r1LadderId = r1Info[3];
  console.log(`  R1 token=${r1Token} book=${r1Book} wrapper=${r1Wrapper}`);

  // Receipt 3: Pre-open sniper rejection (real reverting OpenFourCore.buy tx + tradeModule.evaluate check)
  const coreCfg = await publicClient.readContract({
    address: V2.openFour.core,
    abi: parseAbi([
      "function tokens(address) view returns (uint32,address,uint256,address,string,string,uint256,uint256,uint256,address,address,address,address,address,address,address,uint256,bool,bool,bool)",
    ]),
    functionName: "tokens",
    args: [r1Token],
  });
  const r1TradeModuleInstance = coreCfg[12];
  const r3Eval = await publicClient.readContract({
    address: r1TradeModuleInstance,
    abi: TRADE_MODULE_ABI,
    functionName: "evaluate",
    args: [
      {
        token: r1Token,
        trader: wallets.buyers[0].address,
        amount: BONDING_LOT,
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
  const r3RevertTx = await buyerClients[0].walletClient.writeContract({
    address: V2.openFour.core,
    abi: OPENFOUR_CORE_ABI,
    functionName: "buy",
    args: [r1Token, BONDING_LOT, parseEther("0.01"), 0n, "0x"],
    gas: 500_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  const r3RevertRcpt = await waitTx(publicClient, r3RevertTx, "R3 pre-open sniper core.buy (expected revert)", true);
  if (r3RevertRcpt.status !== "reverted") throw new Error("Expected pre-open sniper core.buy to revert!");
  receipts.receipt3_preOpenSniperBlocked = {
    presetId: 9200002,
    token: r1Token,
    book: r1Book,
    tradeModuleInstance: r1TradeModuleInstance,
    phaseAtAttempt: "PREPARING",
    evaluateAllowedWithMaxTimestamp: r3Eval.allowed,
    evaluateRevertData: r3Eval.revertData,
    liveRevertedBuyTx: r3RevertTx,
    blockNumber: Number(r3RevertRcpt.blockNumber),
    status: r3RevertRcpt.status,
  };

  // Wrap cWBNB & setOperator for 3 buyers
  const wrapWei = parseEther("0.0012");
  for (let i = 0; i < 3; i++) {
    const wc = buyerClients[i].walletClient;
    const addr = wallets.buyers[i].address;
    const h1 = await wc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "deposit", value: wrapWei, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h1, `R1 buyer-${i + 1} WBNB.deposit`);
    const h2 = await wc.writeContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "approve", args: [V2.contracts.currency, wrapWei], gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h2, `R1 buyer-${i + 1} WBNB.approve`);
    const h3 = await wc.writeContract({ address: V2.contracts.currency, abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [addr, wrapWei], gas: 1_500_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h3, `R1 buyer-${i + 1} cWBNB.wrap`);
    const h4 = await wc.writeContract({ address: V2.contracts.currency, abi: ERC7984_WRAPPER_ABI, functionName: "setOperator", args: [r1Book, r1CloseAt + 3600], gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h4, `R1 buyer-${i + 1} setOperator`);
  }

  // Encrypt 3 bids & submit once OPEN
  const r1Plan = [
    { lots: 2, level: 3 },
    { lots: 2, level: 2 },
    { lots: 1, level: 2 },
  ];
  const r1Encs = [];
  for (let i = 0; i < 3; i++) {
    const e = await encryptOrder(sdk, r1Book, wallets.buyers[i].address, r1Plan[i].lots, r1Plan[i].level);
    console.log(`  [enc] R1 buyer-${i + 1} ${r1Plan[i].lots}@L${r1Plan[i].level} in ${e.elapsedMs}ms`);
    r1Encs.push(e);
  }
  await waitUntilTimestamp(publicClient, r1OpensAt, "R1 opensAt");
  const r1SubmitTxs = [];
  for (let i = 0; i < 3; i++) {
    const h = await buyerClients[i].walletClient.writeContract({
      address: r1Book,
      abi: OPENING_BOOK_ABI,
      functionName: "submitBuy",
      args: [r1LadderId, 1n, r1Encs[i].qHandle, r1Encs[i].lHandle, r1Encs[i].inputProof],
      value: ORDER_FEE_WEI,
      gas: 9_000_000n,
      gasPrice: await getGasPrice(publicClient),
    });
    await waitTx(publicClient, h, `R1 buyer-${i + 1} submitBuy`);
    r1SubmitTxs.push(h);
  }

  // Clear, settle, unwrap cWBNB, execute
  await waitUntilTimestamp(publicClient, r1CloseAt + 2, "R1 closeAt");
  const r1ClearTxs = [];
  for (let s = 1; s <= 6; s++) {
    const h = await keeperWc.writeContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "clearStep", args: [1n], gas: 8_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h, `R1 clearStep #${s}`);
    r1ClearTxs.push(h);
  }
  const r1Handles = await publicClient.readContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
  const r1Dec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: r1Handles });
  const r1Tuple = decodeBatchTuple(r1Dec.cleartexts);
  console.log(`  [kms] R1 settle tuple (${r1Dec.elapsedMs}ms):`, r1Tuple);
  const r1SettleTx = await keeperWc.writeContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "settle", args: [1n, r1Dec.cleartexts, r1Dec.proof], gas: 2_500_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r1SettleTx, "R1 settle");

  const r1ReqUnwrapTx = await keeperWc.writeContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "requestUnwrap", gas: 3_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r1ReqUnwrapTx, "R1 requestUnwrap");
  const r1ReqId = await publicClient.readContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "requestId" });
  const r1BookDec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: [r1ReqId] });
  console.log(`  [kms] R1 book unwrap (${r1BookDec.elapsedMs}ms)`);
  const r1FinUnwrapTx = await keeperWc.writeContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "finalizeUnwrap", args: [r1BookDec.proof], gas: 2_500_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r1FinUnwrapTx, "R1 finalizeUnwrap");

  const r1ExecTx = await keeperWc.writeContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "execute", gas: 4_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r1ExecTx, "R1 execute (OpenFourCore.buy)");
  const r1SpentWei = await publicClient.readContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "spentWei" });
  const r1CostUnits = await publicClient.readContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "cost" });

  // Permissionless relayer prepareClaim & single-order claim([id]) (avoids 20M HCU cap)
  const r1PrepTxs = [];
  const r1ClaimTxs = [];
  for (const id of [0n, 1n, 2n]) {
    const hp = await keeperWc.writeContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "prepareClaim", args: [id], gas: 6_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, hp, `R1 prepareClaim(${id})`);
    r1PrepTxs.push(hp);
    const hc = await keeperWc.writeContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "claim", args: [[id]], gas: 8_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, hc, `R1 claim([${id}])`);
    r1ClaimTxs.push(hc);
  }

  // Receipt 4: Selective Disclosure + Real EIP-712 userDecrypt + ACL_HOST.persistAllowed
  const r4DiscloseTx = await buyerClients[0].walletClient.writeContract({
    address: r1Book,
    abi: OPENING_BOOK_ABI,
    functionName: "disclose",
    args: [0n, wallets.auditor.address],
    gas: 2_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  await waitTx(publicClient, r4DiscloseTx, "R4 buyer-1 disclose(0, auditor)");
  const r4Order0 = await publicClient.readContract({ address: r1Book, abi: OPENING_BOOK_ABI, functionName: "receipt", args: [0n] });
  const fillHandle = r4Order0.fill;
  const paymentHandle = r4Order0.payment;
  const ownerAcl = await publicClient.readContract({ address: ACL_HOST_97, abi: ACL_HOST_ABI, functionName: "persistAllowed", args: [fillHandle, wallets.buyers[0].address] });
  const auditorAcl = await publicClient.readContract({ address: ACL_HOST_97, abi: ACL_HOST_ABI, functionName: "persistAllowed", args: [fillHandle, wallets.auditor.address] });
  const strangerAcl = await publicClient.readContract({ address: ACL_HOST_97, abi: ACL_HOST_ABI, functionName: "persistAllowed", args: [fillHandle, wallets.stranger.address] });
  console.log(`  [acl] fillHandle owner=${ownerAcl} auditor=${auditorAcl} stranger=${strangerAcl}`);
  if (!ownerAcl || !auditorAcl || strangerAcl) throw new Error("Unexpected ACL_HOST.persistAllowed result!");

  // Real EIP-712 userDecrypt by buyer-1 AND auditor
  const ownerSdk = makeSdk(publicClient, buyerClients[0].walletClient);
  const auditorSdk = makeSdk(publicClient, auditorClient.walletClient);
  let ownerClearFill = null;
  let auditorClearFill = null;
  let ownerClearPayment = null;
  let auditorClearPayment = null;
  try {
    const resOwner = await ownerSdk.decryption.decryptValues(
      [
        { encryptedValue: fillHandle, contractAddress: r1Book },
        { encryptedValue: paymentHandle, contractAddress: r1Book },
      ],
      { timeout: 60_000 },
    );
    ownerClearFill = String(resOwner[fillHandle]?.value ?? resOwner[fillHandle]);
    ownerClearPayment = String(resOwner[paymentHandle]?.value ?? resOwner[paymentHandle]);
    console.log(`  [eip712] owner userDecrypt: fill=${ownerClearFill} lots, payment=${ownerClearPayment} units`);
  } finally {
    ownerSdk.dispose();
  }
  try {
    const resAud = await auditorSdk.decryption.decryptValues(
      [
        { encryptedValue: fillHandle, contractAddress: r1Book },
        { encryptedValue: paymentHandle, contractAddress: r1Book },
      ],
      { timeout: 60_000 },
    );
    auditorClearFill = String(resAud[fillHandle]?.value ?? resAud[fillHandle]);
    auditorClearPayment = String(resAud[paymentHandle]?.value ?? resAud[paymentHandle]);
    console.log(`  [eip712] auditor userDecrypt: fill=${auditorClearFill} lots, payment=${auditorClearPayment} units`);
  } finally {
    auditorSdk.dispose();
  }
  receipts.receipt4_selectiveDisclosureAcl = {
    presetId: 9200002,
    token: r1Token,
    book: r1Book,
    orderId: 0,
    owner: wallets.buyers[0].address,
    auditor: wallets.auditor.address,
    stranger: wallets.stranger.address,
    discloseTx: r4DiscloseTx,
    fillHandle,
    paymentHandle,
    aclHost: ACL_HOST_97,
    persistAllowed: { owner: ownerAcl, auditor: auditorAcl, stranger: strangerAcl },
    eip712UserDecrypt: {
      owner: { fillLots: ownerClearFill, paymentUnits: ownerClearPayment },
      auditor: { fillLots: auditorClearFill, paymentUnits: auditorClearPayment },
    },
  };

  // Winner #0 LotWrapper unwrap -> KMS #3 -> finalizeUnwrap -> OpenFourCore.sell(1 lot)
  const r1EncLotBal = await publicClient.readContract({ address: r1Wrapper, abi: ERC7984_WRAPPER_ABI, functionName: "confidentialBalanceOf", args: [wallets.buyers[0].address] });
  const r1LotUnwrapTx = await buyerClients[0].walletClient.writeContract({ address: r1Wrapper, abi: ERC7984_WRAPPER_ABI, functionName: "unwrap", args: [wallets.buyers[0].address, wallets.buyers[0].address, r1EncLotBal], gas: 3_000_000n, gasPrice: await getGasPrice(publicClient) });
  const r1LotUnwrapRcpt = await waitTx(publicClient, r1LotUnwrapTx, "R1 buyer-1 LotWrapper.unwrap");
  const r1LotReqId = parseUnwrapReq(r1LotUnwrapRcpt, r1Wrapper);
  const r1LotDec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: [r1LotReqId] });
  const [r1ClearLots] = decodeAbiParameters([{ type: "uint64" }], r1LotDec.cleartexts);
  const r1LotFinTx = await buyerClients[0].walletClient.writeContract({ address: r1Wrapper, abi: ERC7984_WRAPPER_ABI, functionName: "finalizeUnwrap", args: [r1LotReqId, r1ClearLots, r1LotDec.proof], gas: 2_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r1LotFinTx, `R1 buyer-1 LotWrapper.finalizeUnwrap(${r1ClearLots} lots)`);

  const r1AppTx = await buyerClients[0].walletClient.writeContract({ address: r1Token, abi: ERC20_ABI, functionName: "approve", args: [V2.openFour.core, BONDING_LOT], gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r1AppTx, "R1 buyer-1 token.approve(Core)");
  const r1SellTx = await buyerClients[0].walletClient.writeContract({ address: V2.openFour.core, abi: OPENFOUR_CORE_ABI, functionName: "sell", args: [r1Token, BONDING_LOT, 0n, 0n, "0x"], gas: 2_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r1SellTx, "R1 buyer-1 OpenFourCore.sell(1 lot)");

  const r1Withdraw = await withdrawAllCredits(publicClient, r1Book, sponsorWc, sponsorAcc.address, keeperWc, keeperAcc.address);
  receipts.receipt1_bondingV1FullLifecycle = {
    presetId: 9200002,
    token: r1Token,
    book: r1Book,
    wrapper: r1Wrapper,
    clearedTuple: r1Tuple,
    spentWei: r1SpentWei.toString(),
    chargedQuoteUnits: Number(r1CostUnits),
    winnerUnwrappedLots: Number(r1ClearLots),
    kmsTimingsMs: {
      settle6Handles: r1Dec.elapsedMs,
      bookUnwrap1Handle: r1BookDec.elapsedMs,
      lotUnwrap1Handle: r1LotDec.elapsedMs,
    },
    txs: {
      launch: r1LaunchTx,
      submitBuy: r1SubmitTxs,
      clearSteps: r1ClearTxs,
      settle: r1SettleTx,
      requestUnwrap: r1ReqUnwrapTx,
      finalizeUnwrap: r1FinUnwrapTx,
      execute: r1ExecTx,
      prepareClaim: r1PrepTxs,
      claim: r1ClaimTxs,
      lotUnwrap: r1LotUnwrapTx,
      lotFinalizeUnwrap: r1LotFinTx,
      postOpenSell: r1SellTx,
      withdrawCredits: r1Withdraw,
    },
  };

  // =========================================================================
  // RECEIPT 2: Sub-quorum (<3 funded) Refund + Curve Unlock
  // =========================================================================
  console.log("\n=== [R2] BondingV1 (9200002) Sub-Quorum (<3 funded) Refund + Curve Unlock ===");
  const r2TradeParams = encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
    [30, 45, V2.contracts.auction, sponsorAcc.address],
  );
  const r2Signed = await signOpenFourCreate({
    signerWalletClient: sponsorWc,
    chainId: 97n,
    caller: V2.contracts.launcher,
    requestId: BigInt(Date.now() + 100),
    presetId: PID_BONDING,
    name: "OpenBell V2 Refund",
    symbol: "OBRF",
    maxSupply: 10_000_000_000n * 10n ** 18n,
    saleAmount: 8_000_000_000n * 10n ** 18n,
    raiseAmount: parseEther("0.1"),
    quoteAsset: WBNB_97,
    tradeParams: r2TradeParams,
  });
  const r2LaunchTx = await sponsorWc.writeContract({
    address: V2.contracts.launcher,
    abi: OPENING_LAUNCHER_ABI,
    functionName: "launch",
    args: [r2Signed.createArgs, r2Signed.signature, BONDING_V1_SUPPLY_TABLE],
    value: BOND_WEI,
    gas: 11_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  const r2LaunchRcpt = await waitTx(publicClient, r2LaunchTx, "R2 OpeningLauncher.launch(refund case)");
  const r2Reg = parseRegistered(r2LaunchRcpt, V2.contracts.auction);
  const r2Token = r2Reg.token;
  const r2Book = r2Reg.instance;
  const r2OpensAt = Number(await publicClient.readContract({ address: r2Book, abi: OPENING_BOOK_ABI, functionName: "opensAt" }));
  const r2Info = await publicClient.readContract({ address: r2Book, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const r2CloseAt = Number(r2Info[1]);
  const r2LadderId = r2Info[3];

  for (let i = 0; i < 2; i++) {
    const h = await buyerClients[i].walletClient.writeContract({
      address: V2.contracts.currency,
      abi: ERC7984_WRAPPER_ABI,
      functionName: "setOperator",
      args: [r2Book, r2CloseAt + 3600],
      gasPrice: await getGasPrice(publicClient),
    });
    await waitTx(publicClient, h, `R2 buyer-${i + 1} setOperator`);
  }
  const r2Encs = [];
  for (let i = 0; i < 2; i++) {
    r2Encs.push(await encryptOrder(sdk, r2Book, wallets.buyers[i].address, 1, 2));
  }
  await waitUntilTimestamp(publicClient, r2OpensAt, "R2 opensAt");
  const r2SubmitTxs = [];
  for (let i = 0; i < 2; i++) {
    const h = await buyerClients[i].walletClient.writeContract({
      address: r2Book,
      abi: OPENING_BOOK_ABI,
      functionName: "submitBuy",
      args: [r2LadderId, 1n, r2Encs[i].qHandle, r2Encs[i].lHandle, r2Encs[i].inputProof],
      value: ORDER_FEE_WEI,
      gas: 9_000_000n,
      gasPrice: await getGasPrice(publicClient),
    });
    await waitTx(publicClient, h, `R2 buyer-${i + 1} submitBuy`);
    r2SubmitTxs.push(h);
  }
  await waitUntilTimestamp(publicClient, r2CloseAt + 2, "R2 closeAt");
  const r2ClearTxs = [];
  for (let s = 1; s <= 6; s++) {
    const h = await keeperWc.writeContract({ address: r2Book, abi: OPENING_BOOK_ABI, functionName: "clearStep", args: [1n], gas: 8_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h, `R2 clearStep #${s}`);
    r2ClearTxs.push(h);
  }
  const r2Handles = await publicClient.readContract({ address: r2Book, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
  const r2Dec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: r2Handles });
  const r2Tuple = decodeBatchTuple(r2Dec.cleartexts);
  console.log(`  [kms] R2 masked sub-quorum tuple (${r2Dec.elapsedMs}ms):`, r2Tuple);
  if (r2Tuple.ok || r2Tuple.volume !== 0) throw new Error("Expected masked sub-quorum tuple ok=false, volume=0");
  const r2SettleTx = await keeperWc.writeContract({ address: r2Book, abi: OPENING_BOOK_ABI, functionName: "settle", args: [1n, r2Dec.cleartexts, r2Dec.proof], gas: 2_500_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r2SettleTx, "R2 settle -> REFUNDING");

  const r2RefundTxs = [];
  for (const id of [0n, 1n]) {
    const h = await keeperWc.writeContract({ address: r2Book, abi: OPENING_BOOK_ABI, functionName: "claimRefund", args: [id], gas: 4_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h, `R2 claimRefund(${id})`);
    r2RefundTxs.push(h);
  }

  // Confirm curve trading unlocked post-refund by buying 1 lot directly on OpenFourCore
  const wDep = await sponsorWc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "deposit", value: parseEther("0.0005"), gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, wDep, "R2 sponsor WBNB.deposit");
  const wApp = await sponsorWc.writeContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "approve", args: [V2.openFour.core, parseEther("0.0005")], gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, wApp, "R2 sponsor WBNB.approve(Core)");
  const r2PostBuyTx = await sponsorWc.writeContract({ address: V2.openFour.core, abi: OPENFOUR_CORE_ABI, functionName: "buy", args: [r2Token, BONDING_LOT, parseEther("0.0005"), 0n, "0x"], gas: 2_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r2PostBuyTx, "R2 post-refund OpenFourCore.buy(1 lot) unlocked");
  const r2Withdraw = await withdrawAllCredits(publicClient, r2Book, sponsorWc, sponsorAcc.address, keeperWc, keeperAcc.address);

  receipts.receipt2_subQuorumRefundAndUnlock = {
    presetId: 9200002,
    token: r2Token,
    book: r2Book,
    fundedOrdersSubmitted: 2,
    quorumRequired: 3,
    clearedTuple: r2Tuple,
    phaseAfterSettle: "REFUNDING",
    kmsTimingsMs: { settle6Handles: r2Dec.elapsedMs },
    txs: {
      launch: r2LaunchTx,
      submitBuy: r2SubmitTxs,
      clearSteps: r2ClearTxs,
      settle: r2SettleTx,
      claimRefund: r2RefundTxs,
      postRefundCurveBuy: r2PostBuyTx,
      withdrawCredits: r2Withdraw,
    },
  };

  // =========================================================================
  // RECEIPT 5: Stock4 Tax (9200003, cBNC4) Opening -> Taxed Sell -> Sandbox SIH Graduation
  // =========================================================================
  console.log("\n=== [R5] Stock4 Tax (9200003, BNC4) Encrypted Opening -> Taxed Sell -> Sandbox SIH Graduation ===");
  const r5TokenParams = encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { name: "founder", type: "address" },
          { name: "buyFeeRate", type: "uint256" },
          { name: "sellFeeRate", type: "uint256" },
          { name: "rateFounder", type: "uint256" },
          { name: "rateHolder", type: "uint256" },
          { name: "rateBurn", type: "uint256" },
          { name: "rateLiquidity", type: "uint256" },
          { name: "minShare", type: "uint256" },
          { name: "taxVaultTypeId", type: "bytes32" },
          { name: "taxVaultInitParams", type: "bytes" },
        ],
      },
    ],
    [
      {
        founder: sponsorAcc.address,
        buyFeeRate: 300n,
        sellFeeRate: 300n,
        rateFounder: 50n,
        rateHolder: 0n,
        rateBurn: 25n,
        rateLiquidity: 25n,
        minShare: 10_000n * 10n ** 18n,
        taxVaultTypeId: "0x0000000000000000000000000000000000000000000000000000000000000000",
        taxVaultInitParams: "0x",
      },
    ],
  );
  const r5TradeParams = encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
    [35, 65, V2.contracts.auction, sponsorAcc.address],
  );
  const r5Signed = await signOpenFourCreate({
    signerWalletClient: sponsorWc,
    chainId: 97n,
    caller: V2.contracts.launcher,
    requestId: BigInt(Date.now() + 200),
    presetId: PID_STOCK4,
    name: "StockBell V2 Live",
    symbol: "SBV2",
    maxSupply: 1_000_000_000n * 10n ** 18n,
    saleAmount: 800_000_000n * 10n ** 18n,
    raiseAmount: parseEther("0.1"),
    quoteAsset: BNC4_97,
    tokenParams: r5TokenParams,
    tradeParams: r5TradeParams,
  });
  const r5LaunchTx = await sponsorWc.writeContract({
    address: V2.contracts.launcher,
    abi: OPENING_LAUNCHER_ABI,
    functionName: "launch",
    args: [r5Signed.createArgs, r5Signed.signature, STOCK4_SUPPLY_TABLE],
    value: BOND_WEI,
    gas: 14_000_000n,
    gasPrice: await getGasPrice(publicClient),
  });
  const r5LaunchRcpt = await waitTx(publicClient, r5LaunchTx, "R5 OpeningLauncher.launch(9200003 Stock4)");
  const r5Reg = parseRegistered(r5LaunchRcpt, V2.contracts.auction);
  const r5Token = r5Reg.token;
  const r5Book = r5Reg.instance;
  const r5Wrapper = r5Reg.wrapper;
  const r5OpensAt = Number(await publicClient.readContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "opensAt" }));
  const r5Info = await publicClient.readContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const r5CloseAt = Number(r5Info[1]);
  const r5LadderId = r5Info[3];
  console.log(`  R5 Stock4 token=${r5Token} book=${r5Book} wrapper=${r5Wrapper}`);

  // Transfer 0.05 BNC4 to each of 3 buyers, wrap to cBNC4, setOperator
  const bnc4Each = parseEther("0.05");
  for (let i = 0; i < 3; i++) {
    const addr = wallets.buyers[i].address;
    const wc = buyerClients[i].walletClient;
    const ht = await sponsorWc.writeContract({ address: BNC4_97, abi: ERC20_ABI, functionName: "transfer", args: [addr, bnc4Each], gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, ht, `R5 sponsor transfer 0.05 BNC4 -> buyer-${i + 1}`);
    const ha = await wc.writeContract({ address: BNC4_97, abi: ERC20_ABI, functionName: "approve", args: [V2.contracts.stock4Currency, bnc4Each], gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, ha, `R5 buyer-${i + 1} BNC4.approve(cBNC4)`);
    const hw = await wc.writeContract({ address: V2.contracts.stock4Currency, abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [addr, bnc4Each], gas: 1_500_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, hw, `R5 buyer-${i + 1} cBNC4.wrap`);
    const ho = await wc.writeContract({ address: V2.contracts.stock4Currency, abi: ERC7984_WRAPPER_ABI, functionName: "setOperator", args: [r5Book, r5CloseAt + 3600], gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, ho, `R5 buyer-${i + 1} cBNC4.setOperator`);
  }

  const r5Encs = [];
  for (let i = 0; i < 3; i++) {
    r5Encs.push(await encryptOrder(sdk, r5Book, wallets.buyers[i].address, 2, 4));
  }
  await waitUntilTimestamp(publicClient, r5OpensAt, "R5 opensAt");
  const r5SubmitTxs = [];
  for (let i = 0; i < 3; i++) {
    const h = await buyerClients[i].walletClient.writeContract({
      address: r5Book,
      abi: OPENING_BOOK_ABI,
      functionName: "submitBuy",
      args: [r5LadderId, 1n, r5Encs[i].qHandle, r5Encs[i].lHandle, r5Encs[i].inputProof],
      value: ORDER_FEE_WEI,
      gas: 9_000_000n,
      gasPrice: await getGasPrice(publicClient),
    });
    await waitTx(publicClient, h, `R5 buyer-${i + 1} submitBuy(cBNC4)`);
    r5SubmitTxs.push(h);
  }

  await waitUntilTimestamp(publicClient, r5CloseAt + 2, "R5 closeAt");
  const r5ClearTxs = [];
  for (let s = 1; s <= 6; s++) {
    const h = await keeperWc.writeContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "clearStep", args: [1n], gas: 8_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, h, `R5 clearStep #${s}`);
    r5ClearTxs.push(h);
  }
  const r5Handles = await publicClient.readContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
  const r5Dec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: r5Handles });
  const r5Tuple = decodeBatchTuple(r5Dec.cleartexts);
  console.log(`  [kms] R5 Stock4 settle tuple (${r5Dec.elapsedMs}ms):`, r5Tuple);
  const r5SettleTx = await keeperWc.writeContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "settle", args: [1n, r5Dec.cleartexts, r5Dec.proof], gas: 2_500_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5SettleTx, "R5 settle");

  const r5ReqUnwrapTx = await keeperWc.writeContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "requestUnwrap", gas: 3_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5ReqUnwrapTx, "R5 requestUnwrap(cBNC4)");
  const r5ReqId = await publicClient.readContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "requestId" });
  const r5BookDec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: [r5ReqId] });
  const r5FinUnwrapTx = await keeperWc.writeContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "finalizeUnwrap", args: [r5BookDec.proof], gas: 2_500_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5FinUnwrapTx, "R5 finalizeUnwrap(cBNC4)");

  const r5ExecTx = await keeperWc.writeContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "execute", gas: 5_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5ExecTx, "R5 execute (Stock4 opening buy w/ 3% buy tax)");
  const taxAfterOpening = await publicClient.readContract({ address: r5Token, abi: STOCK4_TOKEN_ABI, functionName: "totalTaxCollected" });

  // Claim order 0..2
  const r5ClaimTxs = [];
  for (const id of [0n, 1n, 2n]) {
    const hp = await keeperWc.writeContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "prepareClaim", args: [id], gas: 6_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, hp, `R5 prepareClaim(${id})`);
    const hc = await keeperWc.writeContract({ address: r5Book, abi: OPENING_BOOK_ABI, functionName: "claim", args: [[id]], gas: 8_000_000n, gasPrice: await getGasPrice(publicClient) });
    await waitTx(publicClient, hc, `R5 claim([${id}])`);
    r5ClaimTxs.push(hc);
  }

  // Winner #0 unwraps LotWrapper(10M) -> sells 1 lot paying 3% sell tax
  const r5EncLot = await publicClient.readContract({ address: r5Wrapper, abi: ERC7984_WRAPPER_ABI, functionName: "confidentialBalanceOf", args: [wallets.buyers[0].address] });
  const r5LotUnwrapTx = await buyerClients[0].walletClient.writeContract({ address: r5Wrapper, abi: ERC7984_WRAPPER_ABI, functionName: "unwrap", args: [wallets.buyers[0].address, wallets.buyers[0].address, r5EncLot], gas: 3_000_000n, gasPrice: await getGasPrice(publicClient) });
  const r5LotUnwrapRcpt = await waitTx(publicClient, r5LotUnwrapTx, "R5 buyer-1 LotWrapper(10M).unwrap");
  const r5LotReqId = parseUnwrapReq(r5LotUnwrapRcpt, r5Wrapper);
  const r5LotDec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: [r5LotReqId] });
  const [r5ClearLots] = decodeAbiParameters([{ type: "uint64" }], r5LotDec.cleartexts);
  const r5LotFinTx = await buyerClients[0].walletClient.writeContract({ address: r5Wrapper, abi: ERC7984_WRAPPER_ABI, functionName: "finalizeUnwrap", args: [r5LotReqId, r5ClearLots, r5LotDec.proof], gas: 2_000_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5LotFinTx, `R5 buyer-1 LotWrapper.finalizeUnwrap(${r5ClearLots} lots)`);

  const r5AppSell = await buyerClients[0].walletClient.writeContract({ address: r5Token, abi: ERC20_ABI, functionName: "approve", args: [V2.openFour.core, STOCK4_LOT], gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5AppSell, "R5 buyer-1 token.approve(Core)");
  const r5SellTx = await buyerClients[0].walletClient.writeContract({ address: V2.openFour.core, abi: OPENFOUR_CORE_ABI, functionName: "sell", args: [r5Token, STOCK4_LOT, 0n, 0n, "0x"], gas: 2_500_000n, gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5SellTx, "R5 buyer-1 OpenFourCore.sell(1 lot, 3% sell tax)");
  const taxAfterSell = await publicClient.readContract({ address: r5Token, abi: STOCK4_TOKEN_ABI, functionName: "totalTaxCollected" });
  console.log(`  [tax] Stock4 totalTaxCollected: opening=${taxAfterOpening} -> post-sell=${taxAfterSell}`);

  // Sponsor buys remaining supply to sellout -> triggers graduation into developer-fork sandbox SIH
  const r5CoreCfg = await publicClient.readContract({
    address: V2.openFour.core,
    abi: parseAbi([
      "function tokens(address) view returns (uint32,address,uint256,address,string,string,uint256,uint256,uint256,address,address,address,address,address,address,address,uint256,bool,bool,bool)",
    ]),
    functionName: "tokens",
    args: [r5Token],
  });
  const r5Vault = r5CoreCfg[10];
  const r5Rem = await publicClient.readContract({ address: r5Vault, abi: VAULT_VIEW_ABI, functionName: "remainingForSale" });
  const r5AppGrad = await sponsorWc.writeContract({ address: BNC4_97, abi: ERC20_ABI, functionName: "approve", args: [V2.openFour.core, parseEther("2")], gasPrice: await getGasPrice(publicClient) });
  await waitTx(publicClient, r5AppGrad, "R5 sponsor BNC4.approve(Core)");
  const r5GradBuyTx = await sponsorWc.writeContract({ address: V2.openFour.core, abi: OPENFOUR_CORE_ABI, functionName: "buy", args: [r5Token, r5Rem, parseEther("2"), 0n, "0x"], gas: 12_000_000n, gasPrice: await getGasPrice(publicClient) });
  const r5GradRcpt = await waitTx(publicClient, r5GradBuyTx, "R5 sellout buy -> sandbox SIH graduation");

  let r5MigrateTx = null;
  let gradLogs = r5GradRcpt.logs;
  const vPhase = await publicClient.readContract({ address: r5Vault, abi: VAULT_VIEW_ABI, functionName: "phase" });
  if (Number(vPhase) === 2) {
    r5MigrateTx = await sponsorWc.writeContract({ address: V2.openFour.core, abi: OPENFOUR_CORE_ABI, functionName: "migrate", args: [r5Token], gas: 12_000_000n, gasPrice: await getGasPrice(publicClient) });
    const migRcpt = await waitTx(publicClient, r5MigrateTx, "R5 OpenFourCore.migrate -> sandbox SIH");
    gradLogs = [...gradLogs, ...migRcpt.logs];
  }

  let migrateTagId = null;
  let sihPoolId = null;
  let sihLiquidity = null;
  for (const log of gradLogs) {
    if (log.address.toLowerCase() === V2.openFour.core.toLowerCase()) {
      try {
        const dec = decodeEventLog({ abi: OPENFOUR_CORE_ABI, data: log.data, topics: log.topics });
        if (dec.eventName === "MigrateExecuted") migrateTagId = dec.args.migrateTagId;
      } catch {}
    }
    try {
      const dec = decodeEventLog({ abi: STOCK4_SIH_MANAGER_ABI, data: log.data, topics: log.topics });
      if (dec.eventName === "MemePoolCreated") {
        sihPoolId = dec.args.poolId;
        sihLiquidity = dec.args.liquidity.toString();
      }
    } catch {}
  }
  console.log(`  [sih] migrateTagId=${migrateTagId} poolId=${sihPoolId} liquidity=${sihLiquidity}`);
  if (migrateTagId !== "0x4d9a569156253e90" || !sihPoolId) {
    throw new Error(`Expected MigrateExecuted 0x4d9a569156253e90 + MemePoolCreated, got ${migrateTagId} / ${sihPoolId}`);
  }

  const r5Withdraw = await withdrawAllCredits(publicClient, r5Book, sponsorWc, sponsorAcc.address, keeperWc, keeperAcc.address);
  receipts.receipt5_stock4OpeningTaxedSellAndSandboxSihGraduation = {
    presetId: 9200003,
    scopeDisclosure: "Graduated into developer-fork sandbox SIH deployed alongside fork OpenFour Core on BSC Testnet (Chain 97); not official Four.meme mainnet SIH.",
    quoteAsset: BNC4_97,
    token: r5Token,
    book: r5Book,
    wrapper: r5Wrapper,
    vault: r5Vault,
    clearedTuple: r5Tuple,
    taxWei: {
      afterOpeningBuy3pct: taxAfterOpening.toString(),
      afterPostOpenSell3pct: taxAfterSell.toString(),
    },
    graduation: {
      migrateTagId,
      sihManager: V2.openFour.stock4Sih?.manager ?? null,
      sihHook: V2.openFour.stock4Sih?.hook ?? null,
      memePoolId: sihPoolId,
      liquidity: sihLiquidity,
    },
    kmsTimingsMs: {
      settle6Handles: r5Dec.elapsedMs,
      bookUnwrap1Handle: r5BookDec.elapsedMs,
      lotUnwrap1Handle: r5LotDec.elapsedMs,
    },
    txs: {
      bnc4AcquireSwap: bnc4SwapTx,
      launch: r5LaunchTx,
      submitBuy: r5SubmitTxs,
      clearSteps: r5ClearTxs,
      settle: r5SettleTx,
      requestUnwrap: r5ReqUnwrapTx,
      finalizeUnwrap: r5FinUnwrapTx,
      execute: r5ExecTx,
      claim: r5ClaimTxs,
      lotUnwrap: r5LotUnwrapTx,
      lotFinalizeUnwrap: r5LotFinTx,
      postOpenTaxedSell: r5SellTx,
      selloutGraduateBuy: r5GradBuyTx,
      explicitMigrate: r5MigrateTx,
      withdrawCredits: r5Withdraw,
    },
  };

  sdk.dispose();
  const endBal = await publicClient.getBalance({ address: sponsorAcc.address });
  const payload = {
    schemaVersion: "2.0.0",
    generatedAt: new Date().toISOString(),
    chainId: 97,
    network: "BSC Testnet (Chain 97)",
    scopeDisclosure:
      "Executed live on BSC Testnet (Chain 97) using Zama Testnet fhEVM coprocessor/Relayer v2 and our developer-fork OpenFour Core + Registry + sandbox SIH. Official Four.meme Registry listing requires Four.meme governance approval.",
    openFourFork: V2.openFour,
    contracts: codehashes,
    presets: { bondingV1: 9200002, stock4Tax: 9200003 },
    receipts,
    sponsorNetSpentTbnb: Number((Number(startBal - endBal) / 1e18).toFixed(6)),
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2));
  console.log("\n=== ALL 5 LIVE V2 CHAIN-97 RECEIPTS COMPLETE ===");
  console.log(`Saved: ${OUT_FILE} (net spent ${payload.sponsorNetSpentTbnb} tBNB)`);
}

main().catch((err) => {
  console.error("V2 PROOFS FAILED:", err);
  process.exit(1);
});
