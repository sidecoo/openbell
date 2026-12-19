#!/usr/bin/env node
/**
 * OpenBell v2 — 1-Command BSC Testnet (Chain 97) Live Judge CLI
 *
 * Usage:
 *   node scripts/openbell-demo.mjs --key 0x<testnet-private-key> [--signer-url https://...] [--signer-key 0x...]
 *
 * Executes a full live encrypted opening on OpenBell v2 (Preset #9200002):
 *   1. Requests/signs CreateTokenArgs bound to expectedPayer == your wallet (OB-03 protected)
 *   2. Calls OpeningLauncher.launch() atomically
 *   3. Funds 2 ephemeral co-bidders (so m=3 quorum is reached with 1 judge key) + wraps cWBNB
 *   4. Encrypts 3 sealed bids via @zama-fhe/sdk and calls submitBuy()
 *   5. Advances 6-step clearStep -> Zama Relayer v2 KMS settle -> requestUnwrap -> finalizeUnwrap -> execute (OpenFourCore.buy)
 *   6. Claims your order (prepareClaim + claim), unwraps LotWrapper via KMS -> OpenFourCore.sell(1 lot)
 *   7. Reclaims the 0.005 tBNB launch bond via withdraw() and prints a structured JSON receipt.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeAbiParameters, decodeEventLog, encodeAbiParameters, parseEther } from "viem";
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
  WBNB_97,
  WBNB_ABI,
  decodeBatchTuple,
  fetchRelayerV2PublicDecrypt,
  makeClients,
  signOpenFourCreate,
} from "./lib/zamaRelayer.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      const k = argv[i].slice(2);
      out[k] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
    }
  }
  return out;
}

function loadDeployment() {
  const proofsPath = path.join(REPO_ROOT, "docs/live-proofs-chain97.json");
  const localPath = path.join(REPO_ROOT, ".local/v2-deployment.json");
  if (fs.existsSync(localPath)) return JSON.parse(fs.readFileSync(localPath, "utf8"));
  if (fs.existsSync(proofsPath)) {
    const p = JSON.parse(fs.readFileSync(proofsPath, "utf8"));
    return {
      openFour: p.openFourFork,
      contracts: Object.fromEntries(Object.entries(p.contracts).map(([k, v]) => [k, v.address])),
    };
  }
  throw new Error("Deployment config not found (expected docs/live-proofs-chain97.json or .local/v2-deployment.json)");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOT = 100_000_000n * 10n ** 18n;
const BOND_WEI = parseEther("0.005");
const ORDER_FEE_WEI = 100_000_000_000_000n;

async function waitTx(pc, hash, label) {
  const r = await pc.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== "success") throw new Error(`${label} reverted (${hash})`);
  console.error(`[tx] ${label}: ${hash} (blk ${r.blockNumber})`);
  return r;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rawKey = args.key || process.env.TESTNET_PRIVATE_KEY;
  if (!rawKey) {
    console.error("Usage: node scripts/openbell-demo.mjs --key 0x<bsc-testnet-pk> [--signer-url <url>] [--signer-key <pk>]");
    process.exit(1);
  }
  const userKey = rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`;
  const rpcUrl = args.rpc || process.env.RPC97 || DEFAULT_RPC_97;
  const relayerUrl = args.relayer || process.env.RELAYER_URL || DEFAULT_RELAYER_URL;
  const signerUrl = args["signer-url"] || process.env.OPENBELL_SIGNER_URL || "";
  const deploy = loadDeployment();

  const { publicClient, walletClient: userWc, account: userAcc } = makeClients(rpcUrl, userKey);
  const gasPrice = async () => {
    try {
      const p = await publicClient.getGasPrice();
      return p > MIN_GAS_PRICE_97 ? p : MIN_GAS_PRICE_97;
    } catch {
      return MIN_GAS_PRICE_97;
    }
  };

  console.error(`OpenBell v2 CLI Demo · Chain 97 · Wallet ${userAcc.address}`);
  const bal = await publicClient.getBalance({ address: userAcc.address });
  if (bal < parseEther("0.012")) {
    throw new Error(`Need at least 0.012 tBNB (have ${(Number(bal) / 1e18).toFixed(5)} tBNB; 0.005 tBNB launch bond is reclaimed at the end).`);
  }

  let createArgs;
  let signature;
  const symbol = `OB${Math.floor(Math.random() * 900 + 100)}`;
  if (signerUrl) {
    const resp = await fetch(`${signerUrl.replace(/\/$/, "")}/api/sign-launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        expectedPayer: userAcc.address,
        presetId: 9200002,
        name: `OpenBell CLI ${symbol}`,
        symbol,
        preparation: 35,
        window: 60,
      }),
    });
    if (!resp.ok) throw new Error(`Signer service HTTP ${resp.status}: ${await resp.text()}`);
    const j = await resp.json();
    createArgs = j.createArgs;
    signature = j.signature;
  } else {
    const skRaw = args["signer-key"] || process.env.CORE_SIGNER_KEY ||
      (fs.existsSync(path.join(REPO_ROOT, ".local/v2-deployer.key"))
        ? fs.readFileSync(path.join(REPO_ROOT, ".local/v2-deployer.key"), "utf8").trim()
        : null);
    if (!skRaw) {
      throw new Error("Provide --signer-url <sandbox-signer-worker> or --signer-key <fork-core-signer-pk>.");
    }
    const { walletClient: signerWc } = makeClients(rpcUrl, skRaw.startsWith("0x") ? skRaw : `0x${skRaw}`);
    const tradeParams = encodeAbiParameters(
      [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
      [35, 60, deploy.contracts.auction, userAcc.address],
    );
    const s = await signOpenFourCreate({
      signerWalletClient: signerWc,
      chainId: 97n,
      caller: deploy.contracts.launcher,
      requestId: BigInt(Date.now()),
      presetId: 9200002n,
      name: `OpenBell CLI ${symbol}`,
      symbol,
      maxSupply: 10_000_000_000n * 10n ** 18n,
      saleAmount: 8_000_000_000n * 10n ** 18n,
      raiseAmount: parseEther("0.1"),
      quoteAsset: WBNB_97,
      tradeParams,
    });
    createArgs = s.createArgs;
    signature = s.signature;
  }

  // 1. Atomic launch
  const launchTx = await userWc.writeContract({
    address: deploy.contracts.launcher,
    abi: OPENING_LAUNCHER_ABI,
    functionName: "launch",
    args: [createArgs, signature, BONDING_V1_SUPPLY_TABLE],
    value: BOND_WEI,
    gas: 11_000_000n,
    gasPrice: await gasPrice(),
  });
  const launchRcpt = await waitTx(publicClient, launchTx, "OpeningLauncher.launch");
  let tokenAddr, bookAddr, wrapperAddr;
  for (const log of launchRcpt.logs) {
    if (log.address.toLowerCase() !== deploy.contracts.auction.toLowerCase()) continue;
    try {
      const d = decodeEventLog({ abi: OPENING_AUCTION_ABI, data: log.data, topics: log.topics });
      if (d.eventName === "Registered") {
        tokenAddr = d.args.token;
        bookAddr = d.args.instance;
        wrapperAddr = d.args.wrapper;
      }
    } catch {}
  }
  const opensAt = Number(await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "opensAt" }));
  const info = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const closeAt = Number(info[1]);
  const ladderId = info[3];

  // 2. Two ephemeral co-bidders to reach m=3 quorum
  const bots = [generatePrivateKey(), generatePrivateKey()].map((pk) => ({ pk, ...makeClients(rpcUrl, pk) }));
  for (let i = 0; i < bots.length; i++) {
    const h = await userWc.sendTransaction({ to: bots[i].account.address, value: parseEther("0.0025"), gasPrice: await gasPrice() });
    await waitTx(publicClient, h, `fund co-bidder-${i + 1}`);
  }

  const participants = [
    { label: "judge", wc: userWc, addr: userAcc.address, lots: 2, level: 3 },
    { label: "co-bidder-1", wc: bots[0].walletClient, addr: bots[0].account.address, lots: 2, level: 2 },
    { label: "co-bidder-2", wc: bots[1].walletClient, addr: bots[1].account.address, lots: 1, level: 2 },
  ];

  const wrapWei = parseEther("0.0012");
  for (const p of participants) {
    await waitTx(publicClient, await p.wc.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "deposit", value: wrapWei, gasPrice: await gasPrice() }), `${p.label} WBNB.deposit`);
    await waitTx(publicClient, await p.wc.writeContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "approve", args: [deploy.contracts.currency, wrapWei], gasPrice: await gasPrice() }), `${p.label} WBNB.approve`);
    await waitTx(publicClient, await p.wc.writeContract({ address: deploy.contracts.currency, abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [p.addr, wrapWei], gas: 1_500_000n, gasPrice: await gasPrice() }), `${p.label} cWBNB.wrap`);
    await waitTx(publicClient, await p.wc.writeContract({ address: deploy.contracts.currency, abi: ERC7984_WRAPPER_ABI, functionName: "setOperator", args: [bookAddr, closeAt + 3600], gasPrice: await gasPrice() }), `${p.label} setOperator`);
  }

  // 3. Encrypt & submit 3 sealed bids
  const fheChain = { ...fheBscTestnet, network: rpcUrl, relayerUrl };
  const sdk = new ZamaSDK(createZamaViemConfig({ chains: [fheChain], publicClient, walletClient: userWc, relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) } }));
  const encs = [];
  for (const p of participants) {
    const r = await sdk.encrypt({ values: [{ type: "euint64", value: BigInt(p.lots) }, { type: "euint8", value: BigInt(p.level) }], contractAddress: bookAddr, userAddress: p.addr }, { timeout: 120_000 });
    encs.push(r);
  }
  sdk.dispose();

  while (Number((await publicClient.getBlock()).timestamp) < opensAt) await sleep(3000);
  const submitTxs = [];
  for (let i = 0; i < participants.length; i++) {
    const p = participants[i];
    const h = await p.wc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "submitBuy", args: [ladderId, 1n, encs[i].encryptedValues[0], encs[i].encryptedValues[1], encs[i].inputProof], value: ORDER_FEE_WEI, gas: 9_000_000n, gasPrice: await gasPrice() });
    await waitTx(publicClient, h, `${p.label} submitBuy`);
    submitTxs.push(h);
  }

  // 4. Clear, settle, unwrap, execute
  while (Number((await publicClient.getBlock()).timestamp) <= closeAt + 1) await sleep(4000);
  for (let s = 1; s <= 6; s++) {
    await waitTx(publicClient, await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "clearStep", args: [1n], gas: 8_000_000n, gasPrice: await gasPrice() }), `clearStep #${s}`);
  }
  const handles = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
  const dec1 = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl, handles });
  const settledTuple = decodeBatchTuple(dec1.cleartexts);
  const settleTx = await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "settle", args: [1n, dec1.cleartexts, dec1.proof], gas: 2_500_000n, gasPrice: await gasPrice() });
  await waitTx(publicClient, settleTx, "settle");

  await waitTx(publicClient, await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "requestUnwrap", gas: 3_000_000n, gasPrice: await gasPrice() }), "requestUnwrap");
  const reqId = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "requestId" });
  const dec2 = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl, handles: [reqId] });
  await waitTx(publicClient, await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "finalizeUnwrap", args: [dec2.proof], gas: 2_500_000n, gasPrice: await gasPrice() }), "finalizeUnwrap");
  const execTx = await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "execute", gas: 4_000_000n, gasPrice: await gasPrice() });
  await waitTx(publicClient, execTx, "execute (OpenFourCore.buy)");

  // 5. Claim order 0, unwrap LotWrapper, sell 1 lot
  await waitTx(publicClient, await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "prepareClaim", args: [0n], gas: 6_000_000n, gasPrice: await gasPrice() }), "prepareClaim(0)");
  const claimTx = await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "claim", args: [[0n]], gas: 8_000_000n, gasPrice: await gasPrice() });
  await waitTx(publicClient, claimTx, "claim([0])");

  const encBal = await publicClient.readContract({ address: wrapperAddr, abi: ERC7984_WRAPPER_ABI, functionName: "confidentialBalanceOf", args: [userAcc.address] });
  const unwrapTx = await userWc.writeContract({ address: wrapperAddr, abi: ERC7984_WRAPPER_ABI, functionName: "unwrap", args: [userAcc.address, userAcc.address, encBal], gas: 3_000_000n, gasPrice: await gasPrice() });
  const unwrapRcpt = await waitTx(publicClient, unwrapTx, "LotWrapper.unwrap");
  let lotReqId;
  for (const log of unwrapRcpt.logs) {
    if (log.address.toLowerCase() !== wrapperAddr.toLowerCase()) continue;
    try {
      const d = decodeEventLog({ abi: ERC7984_WRAPPER_ABI, data: log.data, topics: log.topics });
      if (d.eventName === "UnwrapRequested") lotReqId = d.args.unwrapRequestId;
    } catch {}
  }
  const dec3 = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl, handles: [lotReqId] });
  const [lotsUnwrapped] = decodeAbiParameters([{ type: "uint64" }], dec3.cleartexts);
  const finLotTx = await userWc.writeContract({ address: wrapperAddr, abi: ERC7984_WRAPPER_ABI, functionName: "finalizeUnwrap", args: [lotReqId, lotsUnwrapped, dec3.proof], gas: 2_000_000n, gasPrice: await gasPrice() });
  await waitTx(publicClient, finLotTx, `LotWrapper.finalizeUnwrap(${lotsUnwrapped} lots)`);

  await waitTx(publicClient, await userWc.writeContract({ address: tokenAddr, abi: ERC20_ABI, functionName: "approve", args: [deploy.openFour.core, LOT], gasPrice: await gasPrice() }), "token.approve(Core)");
  const sellTx = await userWc.writeContract({ address: deploy.openFour.core, abi: OPENFOUR_CORE_ABI, functionName: "sell", args: [tokenAddr, LOT, 0n, 0n, "0x"], gas: 2_000_000n, gasPrice: await gasPrice() });
  await waitTx(publicClient, sellTx, "OpenFourCore.sell(1 lot)");

  // 6. Reclaim launch bond + keeper credits
  let withdrawTx = null;
  const creds = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "credits", args: [userAcc.address] });
  if (creds > 0n) {
    withdrawTx = await userWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "withdraw", args: [userAcc.address], gasPrice: await gasPrice() });
    await waitTx(publicClient, withdrawTx, "withdraw launch bond + keeper credits");
  }

  console.log(
    JSON.stringify(
      {
        chainId: 97,
        presetId: 9200002,
        token: tokenAddr,
        book: bookAddr,
        wrapper: wrapperAddr,
        settledTuple,
        lotsUnwrapped: Number(lotsUnwrapped),
        kmsTimingsMs: { settle: dec1.elapsedMs, bookUnwrap: dec2.elapsedMs, lotUnwrap: dec3.elapsedMs },
        txs: { launch: launchTx, submitBuy: submitTxs, settle: settleTx, execute: execTx, claim: claimTx, lotUnwrap: unwrapTx, lotFinalizeUnwrap: finLotTx, postOpenSell: sellTx, withdraw: withdrawTx },
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error("CLI DEMO FAILED:", e?.message || e);
  process.exit(1);
});
