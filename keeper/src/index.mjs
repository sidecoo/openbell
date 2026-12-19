/**
 * OpenBell v2 — Event-Driven Sandbox Keeper & Randomized Co-Bidder Daemon (Chain 97)
 *
 * Replaces always-on 24/7 token launching with zero-waste on-demand handling:
 *  - Listens for `OpeningAuction.Registered(token, book, wrapper, payer)` events
 *  - When a judge launches a new test token, submits 2 CSPRNG-randomized co-bids (lots in [1..3], limit in [2..5])
 *    so a single judge order satisfies `m = 3` without hardcoded public parameters
 *  - Once `closeAt` passes, permissionlessly drives `clearStep x6 -> KMS settle -> requestUnwrap -> KMS finalizeUnwrap -> execute`
 *    and single-order `prepareClaim(i) + claim([i])` (respecting the 20M HCU per-tx cap).
 *  - Idempotent: if the user drives any step manually via Browser Keeper buttons, this daemon skips completed steps cleanly.
 */
import crypto from "node:crypto";
import { decodeEventLog, parseEther } from "viem";
import { ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet as fheBscTestnet } from "@zama-fhe/sdk/chains";
import { createConfig as createZamaViemConfig } from "@zama-fhe/sdk/viem";
import { node as nodeRelayer } from "@zama-fhe/sdk/node";
import {
  DEFAULT_RELAYER_URL,
  DEFAULT_RPC_97,
  ERC20_ABI,
  ERC7984_WRAPPER_ABI,
  MIN_GAS_PRICE_97,
  OPENING_AUCTION_ABI,
  OPENING_BOOK_ABI,
  WBNB_97,
  WBNB_ABI,
  decodeBatchTuple,
  fetchRelayerV2PublicDecrypt,
  makeClients,
} from "../scripts/lib/zamaRelayer.mjs";

const RPC_URL = process.env.RPC97 || DEFAULT_RPC_97;
const RELAYER_URL = process.env.RELAYER_URL || DEFAULT_RELAYER_URL;
const AUCTION_ADDR = process.env.OPENING_AUCTION || "0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F";
const CWBNB_ADDR = process.env.CWBNB_ADDR || "0x041021fed78108e845321156f9108B1301040fCf";

const KEEPER_KEY = process.env.KEEPER_PRIVATE_KEY;
const BOT1_KEY = process.env.BOT1_PRIVATE_KEY;
const BOT2_KEY = process.env.BOT2_PRIVATE_KEY;
const POLL_MS = Number(process.env.POLL_MS || 8_000);

if (!KEEPER_KEY) {
  console.error("Missing KEEPER_PRIVATE_KEY env var.");
  process.exit(1);
}

const { publicClient, walletClient: keeperWc, account: keeperAcc } = makeClients(RPC_URL, KEEPER_KEY);
const bots = [BOT1_KEY, BOT2_KEY].filter(Boolean).map((k, idx) => ({
  label: `bot-${idx + 1}`,
  ...makeClients(RPC_URL, k),
}));

const fheChain = { ...fheBscTestnet, network: RPC_URL, relayerUrl: RELAYER_URL };
const sdk = new ZamaSDK(
  createZamaViemConfig({
    chains: [fheChain],
    publicClient,
    walletClient: keeperWc,
    relayers: { [fheChain.id]: nodeRelayer({ timeout: 120_000 }) },
  }),
);

const handledBooks = new Set();

async function gasPrice() {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE_97 ? p : MIN_GAS_PRICE_97;
  } catch {
    return MIN_GAS_PRICE_97;
  }
}

async function safeTx(fn, label) {
  try {
    const hash = await fn();
    const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    console.log(`[keeper] ${label}: ${hash} (${r.status})`);
    return r;
  } catch (e) {
    console.warn(`[keeper] ${label} skipped/failed: ${e?.shortMessage || e?.message || e}`);
    return null;
  }
}

function randomInt(min, maxInclusive) {
  return min + (crypto.randomBytes(4).readUInt32BE(0) % (maxInclusive - min + 1));
}

async function handleLaunch(bookAddr) {
  if (handledBooks.has(bookAddr.toLowerCase())) return;
  handledBooks.add(bookAddr.toLowerCase());
  console.log(`[keeper] tracking new book ${bookAddr}`);

  const opensAt = Number(await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "opensAt" }));
  const info = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  const closeAt = Number(info[1]);
  const ladderId = info[3];
  const quoteAddr = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "quote" });

  // Submit 2 CSPRNG-randomized co-bids on WBNB books if bot keys are configured
  if (bots.length >= 2 && quoteAddr.toLowerCase() === CWBNB_ADDR.toLowerCase()) {
    const wrapWei = parseEther("0.0012");
    for (const bot of bots) {
      await safeTx(
        async () =>
          bot.walletClient.writeContract({ address: CWBNB_ADDR, abi: ERC7984_WRAPPER_ABI, functionName: "setOperator", args: [bookAddr, closeAt + 3600], gasPrice: await gasPrice() }),
        `${bot.label} setOperator`,
      );
      const wBal = await publicClient.readContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "balanceOf", args: [bot.account.address] });
      if (wBal < wrapWei) {
        await safeTx(
          async () => bot.walletClient.writeContract({ address: WBNB_97, abi: WBNB_ABI, functionName: "deposit", value: wrapWei, gasPrice: await gasPrice() }),
          `${bot.label} WBNB.deposit`,
        );
      }
      await safeTx(
        async () => bot.walletClient.writeContract({ address: WBNB_97, abi: ERC20_ABI, functionName: "approve", args: [CWBNB_ADDR, wrapWei], gasPrice: await gasPrice() }),
        `${bot.label} approve`,
      );
      await safeTx(
        async () => bot.walletClient.writeContract({ address: CWBNB_ADDR, abi: ERC7984_WRAPPER_ABI, functionName: "wrap", args: [bot.account.address, wrapWei], gas: 1_500_000n, gasPrice: await gasPrice() }),
        `${bot.label} wrap`,
      );
    }

    while (Number((await publicClient.getBlock()).timestamp) < opensAt) {
      await new Promise((r) => setTimeout(r, 3_000));
    }
    for (const bot of bots) {
      const lots = randomInt(1, 3);
      const level = randomInt(2, 5);
      const enc = await sdk.encrypt(
        {
          values: [
            { type: "euint64", value: BigInt(lots) },
            { type: "euint8", value: BigInt(level) },
          ],
          contractAddress: bookAddr,
          userAddress: bot.account.address,
        },
        { timeout: 120_000 },
      );
      await safeTx(
        async () =>
          bot.walletClient.writeContract({
            address: bookAddr,
            abi: OPENING_BOOK_ABI,
            functionName: "submitBuy",
            args: [ladderId, 1n, enc.encryptedValues[0], enc.encryptedValues[1], enc.inputProof],
            value: 100_000_000_000_000n,
            gas: 9_000_000n,
            gasPrice: await gasPrice(),
          }),
        `${bot.label} submitBuy(randomized)`,
      );
    }
  }

  // Wait for window close then advance state machine idempotently
  while (Number((await publicClient.getBlock()).timestamp) <= closeAt + 2) {
    await new Promise((r) => setTimeout(r, 4_000));
  }

  for (let step = 0; step < 8; step++) {
    const [st] = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
    if (Number(st) >= 3) break; // DECRYPTING or later
    await safeTx(
      async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "clearStep", args: [1n], gas: 8_000_000n, gasPrice: await gasPrice() }),
      `clearStep(${step + 1})`,
    );
  }

  let [st] = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  if (Number(st) === 3) {
    const handles = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "handles", args: [1n] });
    const dec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles });
    console.log(`[keeper] KMS settled:`, decodeBatchTuple(dec.cleartexts));
    await safeTx(
      async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "settle", args: [1n, dec.cleartexts, dec.proof], gas: 2_500_000n, gasPrice: await gasPrice() }),
      "settle(1)",
    );
  }

  [st] = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  if (Number(st) === 4) {
    await safeTx(
      async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "requestUnwrap", gas: 3_000_000n, gasPrice: await gasPrice() }),
      "requestUnwrap()",
    );
  }

  [st] = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  if (Number(st) === 5) {
    const reqId = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "requestId" });
    const dec = await fetchRelayerV2PublicDecrypt({ publicClient, relayerUrl: RELAYER_URL, handles: [reqId] });
    await safeTx(
      async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "finalizeUnwrap", args: [dec.proof], gas: 2_500_000n, gasPrice: await gasPrice() }),
      "finalizeUnwrap()",
    );
  }

  [st] = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  if (Number(st) === 6) {
    await safeTx(
      async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "execute", gas: 5_000_000n, gasPrice: await gasPrice() }),
      "execute()",
    );
  }

  const nOrders = Number(await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "nOrders" }));
  [st] = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "info", args: [1n] });
  for (let i = 0; i < nOrders; i++) {
    const o = await publicClient.readContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "receipt", args: [BigInt(i)] });
    if (o.claimed) continue;
    if (Number(st) === 7) {
      await safeTx(
        async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "prepareClaim", args: [BigInt(i)], gas: 6_000_000n, gasPrice: await gasPrice() }),
        `prepareClaim(${i})`,
      );
      await safeTx(
        async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "claim", args: [[BigInt(i)]], gas: 8_000_000n, gasPrice: await gasPrice() }),
        `claim([${i}])`,
      );
    } else if (Number(st) === 9) {
      await safeTx(
        async () => keeperWc.writeContract({ address: bookAddr, abi: OPENING_BOOK_ABI, functionName: "claimRefund", args: [BigInt(i)], gas: 4_000_000n, gasPrice: await gasPrice() }),
        `claimRefund(${i})`,
      );
    }
  }
}

async function pollLoop() {
  let lastBlock = await publicClient.getBlockNumber();
  console.log(`[keeper] listening on ${AUCTION_ADDR} from block ${lastBlock} (keeper=${keeperAcc.address}, bots=${bots.length})`);
  while (true) {
    try {
      const tip = await publicClient.getBlockNumber();
      if (tip > lastBlock) {
        const logs = await publicClient.getLogs({
          address: AUCTION_ADDR,
          fromBlock: lastBlock + 1n,
          toBlock: tip,
        });
        for (const log of logs) {
          try {
            const dec = decodeEventLog({ abi: OPENING_AUCTION_ABI, data: log.data, topics: log.topics });
            if (dec.eventName === "Registered") {
              void handleLaunch(dec.args.instance);
            }
          } catch {}
        }
        lastBlock = tip;
      }
    } catch (e) {
      console.warn(`[keeper] poll error: ${e?.message || e}`);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

pollLoop();
