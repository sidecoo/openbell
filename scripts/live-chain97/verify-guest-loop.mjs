/**
 * OpenBell v6 — Live End-to-End 3-Minute Zero-MetaMask Guest Loop Verifier
 *
 * Exercises the exact live Cloudflare Sandbox Signer Worker v5.2 flow a judge runs in the browser:
 *   1. Ephemeral wallet -> POST /api/guest-drip (0.003 tBNB)
 *   2. POST /api/guest-book (90s fast window + Demo Counterparty addresses)
 *   3. Fixed 0.0012 tBNB wrap -> cWBNB + setOperator
 *   4. Wait for OPEN -> real Zama FHE encrypt + submitBuy() from ephemeral wallet
 *   5. Encrypt 2 Demo Counterparty bids -> POST /api/guest-cobid (m = 3)
 *   6. Poll POST /api/guest-settle -> clearStep x6 -> KMS #1 settle -> KMS #2 finalizeUnwrap -> execute -> claim -> bond reclaim
 *   7. Real EIP-712 userDecrypt on ephemeral guest wallet receipt
 */
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  fallback,
  http,
  parseEther,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import { ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheBscTestnet } from "@zama-fhe/sdk/chains";
import { createConfig as createZamaViemConfig } from "@zama-fhe/sdk/viem";
import { node as nodeRelayer } from "@zama-fhe/sdk/node";
import {
  DEFAULT_RELAYER_URL,
  DEFAULT_RPC_97,
  ERC20_ABI,
  ERC7984_WRAPPER_ABI,
  OPENING_AUCTION_ABI,
  OPENING_BOOK_ABI,
  WBNB_97,
  WBNB_ABI,
} from "../lib/zamaRelayer.mjs";

const WORKER_URL = (process.env.SIGNER_URL || "https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev").replace(/\/$/, "");
const RPC_PRIMARY = process.env.RPC97 || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
const AUCTION_97 = "0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F";
const CWBNB_97 = "0x041021fed78108e845321156f9108B1301040fCf";
const ORDER_FEE_WEI = 100_000_000_000_000n;
const MIN_GP = 150_000_000n;
const PHASES = [
  "UNREGISTERED", "PREPARING", "OPEN", "CLEARING", "DECRYPTING", "PRICED",
  "UNWRAP_REQUESTED", "UNWRAPPED", "EXECUTING", "EXECUTED", "ABORTING", "REFUNDING",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const t0 = Date.now();
  const transport = fallback([
    http(RPC_PRIMARY, { timeout: 25_000, retryCount: 2 }),
    http(DEFAULT_RPC_97, { timeout: 25_000, retryCount: 2 }),
  ]);
  const pc = createPublicClient({ chain: bscTestnet, transport });

  const guestPk = generatePrivateKey();
  const guestAcc = privateKeyToAccount(guestPk);
  const guestWc = createWalletClient({ account: guestAcc, chain: bscTestnet, transport });
  const gp = async () => {
    const p = await pc.getGasPrice().catch(() => MIN_GP);
    return p > MIN_GP ? p : MIN_GP;
  };

  console.log(`Guest ephemeral wallet: ${guestAcc.address}`);

  // 1. Drip
  const dripResp = await fetch(`${WORKER_URL}/api/guest-drip`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address: guestAcc.address }),
  });
  const drip = await dripResp.json();
  if (!dripResp.ok || !drip.ok) throw new Error(`drip failed: ${JSON.stringify(drip)}`);
  console.log(`  [1/6] Drip tx: ${drip.txHash}`);
  if (drip.txHash) await pc.waitForTransactionReceipt({ hash: drip.txHash, timeout: 60_000 });

  // 2. Fast 90s Book
  const bookResp = await fetch(`${WORKER_URL}/api/guest-book`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ window: 90 }),
  });
  const bk = await bookResp.json();
  if (!bookResp.ok || !bk.ok) throw new Error(`guest-book failed: ${JSON.stringify(bk)}`);
  console.log(`  [2/6] 90s Book=${bk.book} Token=${bk.token} launchTx=${bk.launchTxHash} opensAt=${bk.opensAt} closeAt=${bk.closeAt}`);

  // 3. Fixed 0.0012 tBNB wrap + operator
  const wrapWei = parseEther("0.0012");
  const hDep = await guestWc.sendTransaction({ to: WBNB_97, value: wrapWei, gas: 80_000n, gasPrice: await gp(), data: encodeFunctionData({ abi: WBNB_ABI, functionName: "deposit" }) });
  await pc.waitForTransactionReceipt({ hash: hDep, timeout: 60_000 });
  const hApp = await guestWc.sendTransaction({ to: WBNB_97, gas: 80_000n, gasPrice: await gp(), data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [CWBNB_97, wrapWei] }) });
  await pc.waitForTransactionReceipt({ hash: hApp, timeout: 60_000 });
  const hWrap = await guestWc.sendTransaction({ to: CWBNB_97, gas: 1_500_000n, gasPrice: await gp(), data: encodeFunctionData({ abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [guestAcc.address, wrapWei] }) });
  await pc.waitForTransactionReceipt({ hash: hWrap, timeout: 60_000 });
  const hOp = await guestWc.sendTransaction({ to: CWBNB_97, gas: 120_000n, gasPrice: await gp(), data: encodeFunctionData({ abi: ERC7984_WRAPPER_ABI, functionName: "setOperator", args: [bk.book, bk.closeAt + 3600] }) });
  await pc.waitForTransactionReceipt({ hash: hOp, timeout: 60_000 });
  console.log(`  [3/6] Wrapped 0.0012 tBNB -> cWBNB (${hWrap}) & setOperator`);

  // 4. Encrypt guest bid + 2 Demo Counterparty bids using Zama SDK
  const fheChain = { ...fheBscTestnet, network: DEFAULT_RPC_97, relayerUrl: DEFAULT_RELAYER_URL };
  const sdk = new ZamaSDK(
    createZamaViemConfig({
      chains: [fheChain],
      publicClient: pc,
      walletClient: guestWc,
      relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
    }),
  );

  const encGuest = await sdk.encrypt({ values: [{ type: "euint64", value: 2n }, { type: "euint8", value: 3n }], contractAddress: bk.book, userAddress: guestAcc.address }, { timeout: 120_000 });
  const encCo1 = await sdk.encrypt({ values: [{ type: "euint64", value: BigInt(bk.demoCounterparties[0].lots) }, { type: "euint8", value: BigInt(bk.demoCounterparties[0].limitLevel) }], contractAddress: bk.book, userAddress: bk.demoCounterparties[0].address }, { timeout: 120_000 });
  const encCo2 = await sdk.encrypt({ values: [{ type: "euint64", value: BigInt(bk.demoCounterparties[1].lots) }, { type: "euint8", value: BigInt(bk.demoCounterparties[1].limitLevel) }], contractAddress: bk.book, userAddress: bk.demoCounterparties[1].address }, { timeout: 120_000 });

  // Wait for OPEN
  for (let i = 0; i < 20; i++) {
    const ph = Number(await pc.readContract({ address: AUCTION_97, abi: OPENING_AUCTION_ABI, functionName: "phase", args: [bk.token] }));
    if (PHASES[ph] === "OPEN") break;
    await sleep(3000);
  }
  const info = await pc.readContract({ address: bk.book, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const hBid = await guestWc.sendTransaction({
    to: bk.book,
    value: ORDER_FEE_WEI,
    gas: 9_000_000n,
    gasPrice: await gp(),
    data: encodeFunctionData({ abi: OPENING_BOOK_ABI, functionName: "submitBuy", args: [info[3], 1n, encGuest.encryptedValues[0], encGuest.encryptedValues[1], encGuest.inputProof] }),
  });
  const bidRcpt = await pc.waitForTransactionReceipt({ hash: hBid, timeout: 60_000 });
  let guestOrderId = 0;
  for (const l of bidRcpt.logs) {
    if (l.address.toLowerCase() !== bk.book.toLowerCase()) continue;
    try {
      const d = decodeEventLog({ abi: OPENING_BOOK_ABI, data: l.data, topics: l.topics });
      if (d.eventName === "Submitted") guestOrderId = Number(d.args.id);
    } catch {}
  }
  console.log(`  [4/6] Guest FHE submitBuy confirmed (orderId=${guestOrderId}): ${hBid}`);

  // 5. Demo Counterparty co-bids
  const coResp = await fetch(`${WORKER_URL}/api/guest-cobid`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      book: bk.book,
      token: bk.token,
      bids: [
        { address: bk.demoCounterparties[0].address, qHandle: encCo1.encryptedValues[0], lHandle: encCo1.encryptedValues[1], inputProof: encCo1.inputProof },
        { address: bk.demoCounterparties[1].address, qHandle: encCo2.encryptedValues[0], lHandle: encCo2.encryptedValues[1], inputProof: encCo2.inputProof },
      ],
    }),
  });
  const co = await coResp.json();
  if (!coResp.ok || !co.ok) throw new Error(`guest-cobid failed: ${JSON.stringify(co)}`);
  console.log(`  [5/6] 2 Demo Counterparties submitted (nOrders=${co.nOrders}):`, co.coBids.map((c) => c.txHash));

  // 6. Auto-settle loop via Worker /api/guest-settle
  let kmsJobId = null;
  const trace = { clearTxs: [], claimTxs: [] };
  let finalData = null;
  for (let poll = 0; poll < 65; poll++) {
    const sr = await fetch(`${WORKER_URL}/api/guest-settle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ book: bk.book, token: bk.token, kmsJobId }),
    });
    const sj = await sr.json();
    if (!sr.ok || !sj.ok) throw new Error(`guest-settle failed: ${JSON.stringify(sj)}`);
    if (sj.kmsJobId) kmsJobId = sj.kmsJobId;
    if (sj.action === "clearStep" && sj.txs) trace.clearTxs.push(...sj.txs);
    if (sj.action === "settle") { trace.settleTx = sj.txHash; kmsJobId = null; }
    if (sj.action === "requestUnwrap") trace.requestUnwrapTx = sj.txHash;
    if (sj.action === "finalizeUnwrap") { trace.finalizeUnwrapTx = sj.txHash; kmsJobId = null; }
    if (sj.action === "execute") trace.executeTx = sj.txHash;
    if (sj.claimTxs?.length) trace.claimTxs.push(...sj.claimTxs);
    console.log(`    [settle poll #${poll + 1}] phase=${sj.phaseName} action=${sj.action || (sj.waiting ? `wait ${sj.secondsLeft}s` : "")} done=${sj.done}`);
    if (sj.done) {
      finalData = sj;
      break;
    }
    await sleep(sj.waiting ? Math.min(8000, Math.max(3000, (sj.secondsLeft || 5) * 1000)) : 2500);
  }
  if (finalData?.refunded) {
    throw new Error(`guest-settle entered REFUNDING (${finalData.refundReason || "sub-quorum"}): ${JSON.stringify(finalData)}`);
  }
  if (!finalData?.summary) throw new Error("guest-settle did not reach EXECUTED summary");

  // 7. EIP-712 userDecrypt on guest receipt
  const rec = await pc.readContract({ address: bk.book, abi: OPENING_BOOK_ABI, functionName: "receipt", args: [BigInt(guestOrderId)] });
  const dm = await sdk.decryption.decryptValues(
    [
      { encryptedValue: rec.fill, contractAddress: bk.book },
      { encryptedValue: rec.payment, contractAddress: bk.book },
      { encryptedValue: rec.refund, contractAddress: bk.book },
    ],
    { timeout: 60_000 },
  );
  sdk.dispose();

  const elapsedSec = Math.round((Date.now() - t0) / 1000);
  const report = {
    ok: true,
    elapsedSec,
    guestAddress: guestAcc.address,
    guestOrderId,
    book: bk.book,
    token: bk.token,
    dripTx: drip.txHash,
    launchTx: bk.launchTxHash,
    wrapTx: hWrap,
    guestBidTx: hBid,
    coBids: co.coBids,
    ...trace,
    reclaimTx: finalData.reclaimTx,
    summary: finalData.summary,
    guestEip712Decrypt: {
      fillLots: Number(dm[rec.fill]?.value ?? dm[rec.fill]),
      paymentUnits: Number(dm[rec.payment]?.value ?? dm[rec.payment]),
      refundUnits: Number(dm[rec.refund]?.value ?? dm[rec.refund]),
    },
  };
  console.log("\n=== 3-MINUTE GUEST LOOP LIVE PROOF JSON ===");
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
