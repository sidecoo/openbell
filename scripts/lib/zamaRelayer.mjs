import {
  createPublicClient,
  createWalletClient,
  decodeAbiParameters,
  encodeAbiParameters,
  encodePacked,
  http,
  isHex,
  keccak256,
  parseAbi,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";

export const DEFAULT_RPC_97 = "https://bsc-testnet-rpc.publicnode.com";
export const DEFAULT_RELAYER_URL = "https://relayer.testnet.zama.org";
export const DEFAULT_KMS_VERIFIER_97 = "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB";
export const DEFAULT_ACL_HOST_97 = "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36";
export const WBNB_97 = "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd";
export const BNC4_97 = "0xB179cBFdE44a9960Dd6C88bC3D163d36C65ae7C9";
export const MIN_GAS_PRICE_97 = 100_000_000n; // 0.1 gwei

// Verified 32-level bondingV1 supply table from docs/OPENFOUR-FACTS.md (T <= 79 CAP)
export const BONDING_V1_SUPPLY_TABLE = [
  0n, 8n, 17n, 25n, 33n, 40n, 46n, 51n,
  56n, 61n, 65n, 69n, 73n, 76n, 79n, 79n,
  79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n,
  79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n,
];

export const KMS_VERIFIER_ABI = parseAbi([
  "function getCurrentKmsContextId() view returns (uint256)",
]);

export const ACL_ABI = parseAbi([
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
]);

export const WBNB_ABI = parseAbi([
  "function deposit() payable",
  "function withdraw(uint256 wad)",
  "function approve(address spender, uint256 value) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
]);

export const ERC20_ABI = parseAbi([
  "function transfer(address to, uint256 value) returns (bool)",
  "function approve(address spender, uint256 value) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function symbol() view returns (string)",
]);

export const ERC7984_WRAPPER_ABI = parseAbi([
  "function wrap(address to, uint256 amount)",
  "function unwrap(address from, address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)",
  "function unwrap(address from, address to, bytes32 amount) returns (bytes32)",
  "function finalizeUnwrap(bytes32 unwrapRequestId, uint64 unwrapAmountCleartext, bytes decryptionProof)",
  "function unwrapRequester(bytes32 unwrapRequestId) view returns (address)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function rate() view returns (uint256)",
  "function underlying() view returns (address)",
  "event UnwrapRequested(address indexed receiver, bytes32 indexed unwrapRequestId, bytes32 amount)",
  "event UnwrapFinalized(address indexed receiver, bytes32 indexed unwrapRequestId, bytes32 encryptedAmount, uint64 cleartextAmount)",
]);

export const OPENING_AUCTION_ABI = parseAbi([
  "function book(address token) view returns (address)",
  "function phase(address token) view returns (uint8)",
  "function launcher() view returns (address)",
  "function currency() view returns (address)",
  "event Registered(address indexed token, address indexed instance, address wrapper, address payer)",
]);

export const OPENING_LAUNCHER_ABI = parseAbi([
  "function launch(bytes args, bytes signature, uint64[] table) payable returns (address token, address instance)",
]);

export const OPENING_BOOK_ABI = parseAbi([
  "function token() view returns (address)",
  "function base() view returns (address)",
  "function quote() view returns (address)",
  "function opensAt() view returns (uint64)",
  "function deadline() view returns (uint64)",
  "function sponsor() view returns (address)",
  "function current() view returns (uint64)",
  "function nOrders() view returns (uint256)",
  "function cost() view returns (uint64)",
  "function spentWei() view returns (uint256)",
  "function requestId() view returns (bytes32)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
  "function prices(uint64 id) view returns (uint64[])",
  "function counts(uint64 id) view returns (uint16 bids, uint16 asks)",
  "function handles(uint64 id) view returns (bytes32[])",
  "function result(uint64 id) view returns ((bool ok, uint8 k, uint64 volume, bool buyersRationed, uint64 priority, uint64 level))",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
  "function credits(address account) view returns (uint256)",
  "function submitBuy(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) payable returns (uint256)",
  "function clearStep(uint64 id)",
  "function settle(uint64 id, bytes cleartexts, bytes proof)",
  "function requestUnwrap()",
  "function finalizeUnwrap(bytes proof)",
  "function execute()",
  "function abort(uint64 id)",
  "function prepareClaim(uint256 id)",
  "function claim(uint256[] ids)",
  "function claimRefund(uint256 id)",
  "function disclose(uint256 id, address viewer)",
  "function withdraw(address to)",
  "event Submitted(uint256 indexed id, uint64 indexed batch, address indexed owner, bool buy)",
  "event Bought(uint64 lots, uint256 weiPaid, uint64 quoteCharged, uint256 dustWei)",
  "event Claimed(uint256 indexed id, bool refundOnly)",
]);

export const OPENFOUR_CORE_ABI = parseAbi([
  "function buy(address token, uint256 amount, uint256 maxPayAmount, uint256 options, bytes proof) payable",
  "function sell(address token, uint256 amount, uint256 minReceiveAmount, uint256 options, bytes proof)",
  "function migrate(address token)",
  "function signer() view returns (address)",
  "function registry() view returns (address)",
  "event TradeExecuted(address indexed token, address indexed trader, uint256 indexed presetId, bool isBuy, address quoteAsset, address vault, uint256 requestedTokenAmount, uint256 tokenAmount, uint256 curveQuoteAmount, uint256 traderQuoteAmount, uint256 lastPrice, uint256 slippageLimit, uint256 protocolFee, uint256 taxFee, uint256 devFee, uint256 antiSniperFee, uint256 totalRaised, uint256 remainingForSale)",
  "event MigrateExecuted(uint256 indexed presetId, address indexed caller, address indexed token, address vault, address migrateModule, bytes8 migrateTagId, uint256 totalRaised, uint256 remainingForSale, bytes32 hookDataHash, uint8 migratedDataVersion, bytes encodedMigratedData)",
]);

export const STOCK4_SIH_MANAGER_ABI = parseAbi([
  "event MemePoolCreated(address indexed token, address indexed quote, bytes32 poolId, uint160 sqrtPriceX96, uint128 liquidity)",
]);

export const STOCK4_TOKEN_ABI = parseAbi([
  "function buyFeeRate() view returns (uint256)",
  "function sellFeeRate() view returns (uint256)",
  "function rateFounder() view returns (uint256)",
  "function rateHolder() view returns (uint256)",
  "function taxVaultTypeId() view returns (bytes32)",
  "function founder() view returns (address)",
  "function totalTaxCollected() view returns (uint256)",
  "function feeAccumulated() view returns (uint256)",
]);

export const ACL_HOST_97 = "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36";
export const ACL_HOST_ABI = parseAbi([
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
]);

export const STOCK4_SUPPLY_TABLE = [
  0n, 5n, 14n, 23n, 31n, 38n, 44n, 50n, 55n, 60n, 64n, 68n, 72n, 75n, 78n, 79n,
  79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n,
];

export const TRADE_MODULE_ABI = parseAbi([
  "function evaluate((address token, address trader, uint256 amount, bool isBuy, uint256 timestamp, uint256 blockNumber, uint256 remainingForSale, uint256 totalRaised, uint256 curveQuote, bytes proof) ctx) view returns ((bool allowed, uint256 minAmount, uint256 maxAmount, (address recipient, uint16 bps)[] fees, bytes revertData))",
]);

export function encodeKmsExtraDataV1(contextId) {
  if (contextId === 0n) {
    return { requestExtraData: "0x00", proofExtraData: "0x" };
  }
  const hex = `0x01${contextId.toString(16).padStart(64, "0")}`;
  return { requestExtraData: hex, proofExtraData: hex };
}

export function assemblePublicDecryptionProof(signatures, proofExtraData) {
  if (!Array.isArray(signatures) || signatures.length === 0 || signatures.length > 255) {
    throw new Error(`Invalid KMS signature count: ${signatures?.length}`);
  }
  const countHex = signatures.length.toString(16).padStart(2, "0");
  const sigsHex = signatures
    .map((s) => {
      const clean = String(s).startsWith("0x") ? String(s).slice(2) : String(s);
      if (clean.length !== 130 || !/^[0-9a-fA-F]+$/.test(clean)) {
        throw new Error(`Invalid KMS signature length (${clean.length})`);
      }
      return clean;
    })
    .join("");
  const extraClean = proofExtraData.startsWith("0x") ? proofExtraData.slice(2) : proofExtraData;
  return `0x${countHex}${sigsHex}${extraClean}`;
}

export async function getKmsExtraData(publicClient, kmsVerifier = DEFAULT_KMS_VERIFIER_97) {
  try {
    const ctxId = await publicClient.readContract({
      address: kmsVerifier,
      abi: KMS_VERIFIER_ABI,
      functionName: "getCurrentKmsContextId",
    });
    return encodeKmsExtraDataV1(ctxId);
  } catch {
    return encodeKmsExtraDataV1(0n);
  }
}

export async function fetchRelayerV2PublicDecrypt({
  publicClient,
  relayerUrl = DEFAULT_RELAYER_URL,
  handles,
  timeoutMs = 360_000,
  pollIntervalMs = 3_000,
}) {
  const t0 = Date.now();
  const { requestExtraData, proofExtraData } = await getKmsExtraData(publicClient);
  const endpoint = `${relayerUrl.replace(/\/$/, "")}/v2/public-decrypt`;
  const deadlineAt = Date.now() + timeoutMs;

  const sleep = async (ms) => {
    const rem = deadlineAt - Date.now();
    if (rem <= 0) throw new Error("Relayer v2 public-decrypt timeout");
    await new Promise((r) => setTimeout(r, Math.min(ms, rem)));
  };

  while (Date.now() < deadlineAt) {
    let jobId = null;
    let attempt = 0;
    while (Date.now() < deadlineAt && !jobId) {
      attempt++;
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(Math.min(20_000, Math.max(2_000, deadlineAt - Date.now()))),
        body: JSON.stringify({
          ciphertextHandles: [...handles],
          extraData: requestExtraData,
        }),
      });
      if (resp.status === 202) {
        const body = await resp.json();
        jobId = body?.result?.jobId;
        if (!jobId) throw new Error("Relayer 202 missing jobId");
        await sleep(pollIntervalMs);
        break;
      }
      if (resp.status === 429 || resp.status === 503 || resp.status === 400 || resp.status === 500) {
        const txt = await resp.text().catch(() => "");
        if (resp.status === 400 && attempt > 15) {
          throw new Error(`Relayer v2 POST 400 after ${attempt} tries: ${txt.slice(0, 200)}`);
        }
        await sleep(Math.min(6_000, pollIntervalMs * Math.min(attempt, 3)));
        continue;
      }
      const errText = await resp.text().catch(() => "");
      throw new Error(`Relayer v2 POST HTTP ${resp.status}: ${errText.slice(0, 200)}`);
    }
    if (!jobId) throw new Error("Relayer v2 timeout before jobId");

    const jobUrl = `${endpoint}/${encodeURIComponent(jobId)}`;
    let retryNewJob = false;
    while (Date.now() < deadlineAt) {
      const resp = await fetch(jobUrl, {
        method: "GET",
        signal: AbortSignal.timeout(Math.min(20_000, Math.max(2_000, deadlineAt - Date.now()))),
      });
      if (resp.status === 200) {
        const body = await resp.json();
        const res = body?.result;
        if (body?.status !== "succeeded" || !res?.decryptedValue || !Array.isArray(res?.signatures)) {
          throw new Error(`Relayer v2 unexpected 200 payload: ${JSON.stringify(body).slice(0, 200)}`);
        }
        const cleartexts = res.decryptedValue.startsWith("0x")
          ? res.decryptedValue
          : `0x${res.decryptedValue}`;
        if (!isHex(cleartexts)) throw new Error("Malformed cleartexts");
        const proof = assemblePublicDecryptionProof(res.signatures, proofExtraData);
        return { cleartexts, proof, elapsedMs: Date.now() - t0, jobId };
      }
      if (resp.status === 202 || resp.status === 429 || resp.status === 503) {
        await sleep(pollIntervalMs);
        continue;
      }
      const errText = await resp.text().catch(() => "");
      if (errText.includes("readiness_check_timed_out") || resp.status === 500 || resp.status === 504) {
        await sleep(4_000);
        retryNewJob = true;
        break;
      }
      throw new Error(`Relayer v2 GET HTTP ${resp.status}: ${errText.slice(0, 200)}`);
    }
    if (!retryNewJob) {
      throw new Error(`Relayer v2 timeout polling job ${jobId}`);
    }
  }
  throw new Error("Relayer v2 public-decrypt timeout");
}

export function decodeBatchTuple(cleartexts) {
  const [ok, k, volume, buyersRationed, priority, level] = decodeAbiParameters(
    [
      { type: "bool" },
      { type: "uint8" },
      { type: "uint64" },
      { type: "bool" },
      { type: "uint64" },
      { type: "uint64" },
    ],
    cleartexts,
  );
  return {
    ok,
    k: Number(k),
    volume: Number(volume),
    buyersRationed,
    priority: Number(priority),
    level: Number(level),
  };
}

export function makeClients(rpcUrl = DEFAULT_RPC_97, privateKey = null) {
  const publicClient = createPublicClient({
    chain: bscTestnet,
    transport: http(rpcUrl, { timeout: 25_000, retryCount: 3 }),
  });
  if (!privateKey) return { publicClient };
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({
    account,
    chain: bscTestnet,
    transport: http(rpcUrl, { timeout: 25_000, retryCount: 2 }),
  });
  return { publicClient, walletClient, account };
}

export async function signOpenFourCreate({
  signerWalletClient,
  chainId = 97n,
  caller,
  requestId,
  presetId,
  name,
  symbol,
  tokenUri = "",
  maxSupply,
  saleAmount,
  raiseAmount,
  quoteAsset,
  tokenParams = "0x",
  tradeParams,
  migrateParams = "0x",
}) {
  const validTimestamp = BigInt(Math.floor(Date.now() / 1000) + 3600);
  const createArgs = encodeAbiParameters(
    [
      {
        type: "tuple",
        components: [
          { name: "requestId", type: "uint256" },
          { name: "presetId", type: "uint256" },
          { name: "validTimestamp", type: "uint256" },
          { name: "createFee", type: "uint256" },
          { name: "presaleQuote", type: "uint256" },
          { name: "antiSniperEnabled", type: "bool" },
          { name: "partner", type: "address" },
          {
            name: "initParams",
            type: "tuple",
            components: [
              { name: "name", type: "string" },
              { name: "symbol", type: "string" },
              { name: "tokenUri", type: "string" },
              { name: "maxSupply", type: "uint256" },
              { name: "saleAmount", type: "uint256" },
              { name: "raiseAmount", type: "uint256" },
              { name: "quoteAsset", type: "address" },
              { name: "tokenSalt", type: "bytes32" },
              { name: "tokenParams", type: "bytes" },
              { name: "vaultParams", type: "bytes" },
              { name: "curveParams", type: "bytes" },
              { name: "tradeParams", type: "bytes" },
              { name: "migrateParams", type: "bytes" },
              { name: "customDataParams", type: "bytes" },
            ],
          },
        ],
      },
    ],
    [
      {
        requestId: BigInt(requestId),
        presetId: BigInt(presetId),
        validTimestamp,
        createFee: 0n,
        presaleQuote: 0n,
        antiSniperEnabled: false,
        partner: "0x0000000000000000000000000000000000000000",
        initParams: {
          name,
          symbol,
          tokenUri,
          maxSupply: BigInt(maxSupply),
          saleAmount: BigInt(saleAmount),
          raiseAmount: BigInt(raiseAmount),
          quoteAsset,
          tokenSalt: "0x0000000000000000000000000000000000000000000000000000000000000000",
          tokenParams,
          vaultParams: "0x",
          curveParams: "0x",
          tradeParams,
          migrateParams,
          customDataParams: "0x",
        },
      },
    ],
  );

  const digest = keccak256(
    encodePacked(
      ["string", "uint256", "address", "bytes32"],
      ["createOpenFourToken", chainId, caller, keccak256(createArgs)],
    ),
  );
  const signature = await signerWalletClient.signMessage({
    message: { raw: digest },
  });
  return { createArgs, signature };
}
