import {
  createPublicClient,
  createWalletClient,
  decodeAbiParameters,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  fallback,
  http,
  isAddress,
  isHex,
  keccak256,
  maxUint256,
  parseAbi,
  parseAbiItem,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bsc, bscTestnet } from "viem/chains";

interface Env {
  CORE_SIGNER_PRIVATE_KEY: string;
  CHAIN_ID: string;
  OPENING_AUCTION: string;
  OPENING_LAUNCHER: string;
  WBNB_97: string;
  BNC4_97: string;
  ALLOWED_ORIGINS?: string;
  MAX_REQ_PER_MIN?: string;
  GUEST_DRIP_TBNB?: string;
  GUEST_DAILY_CAP_COUNT?: string;
  GUEST_IP_COOLDOWN_SEC?: string;
  RPC_URL_97?: string;
  RPC_URL_56?: string;
}

const WORKER_VERSION = "5.4.0";
const DEFAULT_GUEST_PREP_SEC = 30;
const DEFAULT_GUEST_WINDOW_SEC = 90;
const ROLLING_PUBLIC_WINDOW_SEC = 3600;
const MIN_ROLLING_SIGNER_BAL_WEI = parseEther("0.035");
const LOW_FAUCET_WARNING_TBNB = 0.05;
// Reliable per-round cWBNB top-up for Demo Counterparties #1 (2@L3=848) & #2 (1@L2=385)
// Prevents silent depletion into unfunded ghost bids regardless of isolate restarts
const DEMO_CP_WRAP_PER_ROUND_WEI = parseEther("0.0015"); // 1,500 cWBNB units per round

// Matches vendor/callbook/src/Clearing.sol enum State
const ENGINE_STATE = {
  NONE: 0,
  OPEN: 1,
  CLEARING: 2,
  DECRYPTING: 3,
  PRICED: 4,
  UNWRAP_REQUESTED: 5,
  UNWRAPPED: 6,
  ABORTING: 7,
  REFUNDING: 8,
  SETTLED: 9,
} as const;

const BONDING_V1_TABLE = [
  0, 8, 17, 25, 33, 40, 46, 51, 56, 61, 65, 69, 73, 76, 79, 79,
  79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79,
];
const STOCK4_TABLE = [
  0, 5, 14, 23, 31, 38, 44, 50, 55, 60, 64, 68, 72, 75, 78, 79,
  79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79,
];
const ZERO_BYTES32 = "0x0000000000000000000000000000000000000000000000000000000000000000" as Hex;
const ZERO_ADDR = "0x0000000000000000000000000000000000000000" as Address;
const LAUNCH_BOND_WEI = parseEther("0.005");
const ORDER_FEE_WEI = 100_000_000_000_000n; // 0.0001 tBNB
const MIN_GAS_PRICE_97 = 100_000_000n; // 0.1 gwei (BSC testnet floor for efficient 24/7 rolling rounds)
const DEFAULT_RPC_97 = "https://bsc-testnet-rpc.publicnode.com";
const FALLBACK_RPC_97 = "https://bsc-testnet.drpc.org";
const FALLBACK_RPC_97_B = "https://bnb-testnet.api.onfinality.io/public";
const DEFAULT_RPC_56 = "https://bsc.blockrazor.xyz";
const FALLBACK_RPC_56 = "https://bsc-rpc.publicnode.com";
const ZAMA_RELAYER_URL = "https://relayer.testnet.zama.org";
const KMS_VERIFIER_97 = "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB" as Address;
const CWBNB_97 = "0x041021fed78108e845321156f9108B1301040fCf" as Address;
const FOUR_TM2_56 = "0x5c952063c7fc8610FFDB798152D69F0B9550762b" as Address;
const OPENFOUR_CORE_56 = "0xebe7b6C1089D9F72aD07f34E36d898e44E5e27f3" as Address;

const LAUNCHER_ABI = parseAbi([
  "function launch(bytes args, bytes signature, uint64[] table) payable returns (address token, address instance)",
]);
const AUCTION_ABI = parseAbi([
  "function book(address token) view returns (address)",
  "function phase(address token) view returns (uint8)",
  "event Registered(address indexed token, address indexed instance, address wrapper, address payer)",
]);
const BOOK_ABI = parseAbi([
  "function token() view returns (address)",
  "function opensAt() view returns (uint64)",
  "function deadline() view returns (uint64)",
  "function bondLeft() view returns (uint256)",
  "function nOrders() view returns (uint256)",
  "function cost() view returns (uint64)",
  "function spentWei() view returns (uint256)",
  "function requestId() view returns (bytes32)",
  "function credits(address account) view returns (uint256)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
  "function handles(uint64 id) view returns (bytes32[])",
  "function result(uint64 id) view returns ((bool ok, uint8 k, uint64 volume, bool buyersRationed, uint64 priority, uint64 level))",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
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
  "function withdraw(address to)",
]);
const WBNB_ABI = parseAbi([
  "function deposit() payable",
  "function approve(address spender, uint256 value) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
]);
const CWBNB_ABI = parseAbi([
  "function wrap(address to, uint256 amount)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
]);
const KMS_VERIFIER_ABI = parseAbi(["function getCurrentKmsContextId() view returns (uint256)"]);
const TM2_ABI = parseAbi([
  "event TokenCreate(address creator, address token, uint256 requestId, string name, string symbol, uint256 totalSupply, uint256 launchTime, uint256 launchFee)",
  "event TokenPurchase(address token, address account, uint256 price, uint256 amount, uint256 cost, uint256 fee, uint256 offers, uint256 funds)",
]);
const OF_56_ABI = parseAbi([
  "event TradeExecuted(address indexed token, address indexed trader, uint256 indexed presetId, bool isBuy, address quoteAsset, address vault, uint256 requestedTokenAmount, uint256 tokenAmount, uint256 curveQuoteAmount, uint256 traderQuoteAmount, uint256 lastPrice, uint256 slippageLimit, uint256 protocolFee, uint256 taxFee, uint256 devFee, uint256 antiSniperFee, uint256 totalRaised, uint256 remainingForSale)",
]);

const AUCTION_PHASES = [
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
] as const;

// Edge best-effort per-isolate rate limiting, guest drip guards & expired bond tracker
// (Candid disclosure: Cloudflare Workers isolates do not share in-memory Maps globally;
// edge Cache API is additionally used on /api/bsc-xray and per-book on-chain state checks enforce safety.)
const ipBuckets = new Map<string, number[]>();
const guestIpLastDrip = new Map<string, number>();
const guestIpDailyCount = new Map<string, { day: string; count: number }>();
const guestAddrDaily = new Map<string, string>();
let globalDripDay = "";
let globalDripCount = 0;

interface CachedGuestBook {
  book: Address;
  token: Address;
  opensAt: number;
  closeAt: number;
  launchTxHash?: Hex;
}
let cachedGuestBook: CachedGuestBook | null = null;
let cachedRollingBook: CachedGuestBook | null = null;
const trackedBondBooks = new Map<string, CachedGuestBook>();
let guestBookLaunchLock: Promise<CachedGuestBook> | null = null;
let rollingBookLaunchLock: Promise<CachedGuestBook> | null = null;
let cachedHealthBal: { ts: number; tbnb: number; addr: Address } | null = null;
let guestBookDay = "";
let guestBookDailyLaunches = 0;
let lastGuestBookLaunchMs = 0;

function utcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const allowOrigin = allowed.length === 0 || allowed.includes(origin) ? (origin || "*") : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json; charset=utf-8",
    Vary: "Origin",
  };
}

function checkRateLimit(ip: string, maxPerMin: number): boolean {
  const now = Date.now();
  if (ipBuckets.size > 512) {
    for (const [k, ts] of ipBuckets.entries()) {
      const fresh = ts.filter((t) => now - t < 60_000);
      if (fresh.length === 0) ipBuckets.delete(k);
      else ipBuckets.set(k, fresh);
    }
  }
  const prev = (ipBuckets.get(ip) || []).filter((t) => now - t < 60_000);
  if (prev.length >= maxPerMin) {
    ipBuckets.set(ip, prev);
    return false;
  }
  prev.push(now);
  ipBuckets.set(ip, prev);
  return true;
}

function getRawSignerPk(env: Env): Hex {
  const rawPk = env.CORE_SIGNER_PRIVATE_KEY.trim();
  return rawPk.startsWith("0x") ? (rawPk as Hex) : (`0x${rawPk}` as Hex);
}

function getSignerAccount(env: Env) {
  return privateKeyToAccount(getRawSignerPk(env));
}

// Deterministically derive two labeled Demo Counterparty testnet accounts from CORE_SIGNER_PRIVATE_KEY
function getDemoCounterpartyAccounts(env: Env) {
  const rootPk = getRawSignerPk(env);
  const pk1 = keccak256(encodePacked(["string", "bytes32"], ["openbell-v6-demo-counterparty-1", rootPk]));
  const pk2 = keccak256(encodePacked(["string", "bytes32"], ["openbell-v6-demo-counterparty-2", rootPk]));
  return [privateKeyToAccount(pk1), privateKeyToAccount(pk2)] as const;
}

function getTestnetTransport(env: Env) {
  const primary = env.RPC_URL_97?.trim() || DEFAULT_RPC_97;
  return fallback([
    http(primary, { timeout: 15_000, retryCount: 0 }),
    http(FALLBACK_RPC_97, { timeout: 15_000, retryCount: 0 }),
    http(FALLBACK_RPC_97_B, { timeout: 15_000, retryCount: 0 }),
  ]);
}

function getClients(env: Env) {
  const account = getSignerAccount(env);
  const transport = getTestnetTransport(env);
  const publicClient = createPublicClient({
    chain: bscTestnet,
    transport,
    batch: { multicall: true },
    pollingInterval: 4_000,
  });
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport });
  return { account, publicClient, walletClient, transport };
}

async function getGasPrice97(publicClient: ReturnType<typeof getClients>["publicClient"]): Promise<bigint> {
  try {
    const p = await publicClient.getGasPrice();
    return p > MIN_GAS_PRICE_97 ? p : MIN_GAS_PRICE_97;
  } catch {
    return MIN_GAS_PRICE_97;
  }
}

async function assertReceiptSuccess(
  publicClient: ReturnType<typeof getClients>["publicClient"],
  hash: Hex,
  label: string,
  timeout = 45_000,
) {
  const deadline = Date.now() + timeout;
  // Lightweight direct receipt poller (1 subrequest per poll vs viem's 3-4 subrequest waitForTransactionReceipt)
  await new Promise((r) => setTimeout(r, 2_500));
  while (true) {
    try {
      const rcpt = await publicClient.getTransactionReceipt({ hash });
      if (rcpt.status !== "success") {
        throw new Error(`${label} transaction reverted on-chain (${hash}).`);
      }
      return rcpt;
    } catch (e) {
      if (e instanceof Error && e.message.includes("reverted on-chain")) throw e;
      if (Date.now() >= deadline) {
        throw new Error(`${label} receipt timeout after ${timeout}ms (${hash}).`);
      }
      await new Promise((r) => setTimeout(r, 2_500));
    }
  }
}

async function verifyRegisteredOpeningBook(
  env: Env,
  publicClient: ReturnType<typeof getClients>["publicClient"],
  bookAddr: Address,
  expectedToken?: Address,
): Promise<{ valid: true; token: Address } | { valid: false; reason: string }> {
  try {
    const tok =
      expectedToken ??
      ((await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "token" })) as Address);
    if (!isAddress(tok) || tok.toLowerCase() === ZERO_ADDR) {
      return { valid: false, reason: "Target contract did not return a valid token address." };
    }
    const regBook = (await publicClient.readContract({
      address: env.OPENING_AUCTION as Address,
      abi: AUCTION_ABI,
      functionName: "book",
      args: [tok],
    })) as Address;
    if (regBook.toLowerCase() !== bookAddr.toLowerCase()) {
      return { valid: false, reason: "Book address is not registered on OpeningAuction." };
    }
    return { valid: true, token: tok };
  } catch {
    return { valid: false, reason: "Book address failed OpeningAuction registration verification." };
  }
}

async function tryReclaimBookBond(
  env: Env,
  bookAddr: Address,
  tokenAddr?: Address,
): Promise<{
  reclaimed: boolean;
  invalidBook?: boolean;
  abortTxHash?: Hex;
  refundTxs?: Hex[];
  txHash?: Hex;
  engineState?: number;
  reason?: string;
}> {
  const { account, publicClient, walletClient } = getClients(env);
  try {
    const reg = await verifyRegisteredOpeningBook(env, publicClient, bookAddr, tokenAddr);
    if (!reg.valid) {
      return { reclaimed: false, invalidBook: true, reason: reg.reason };
    }
    const tok = reg.token;
    const [info, credits, bondLeft, deadlineBig, nOrdersBig, latestBlk] = await Promise.all([
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "info", args: [1n] }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "credits", args: [account.address] }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "bondLeft" }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "deadline" }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "nOrders" }),
      publicClient.getBlock({ blockTag: "latest" }),
    ]);
    let engineState = Number(info[0]);
    const closeAt = Number(info[1]);
    const deadlineSec = Number(deadlineBig || 1800n);
    const nOrders = Number(nOrdersBig);
    const chainNow = Number(latestBlk.timestamp);
    const gp = await getGasPrice97(publicClient);
    let abortTxHash: Hex | undefined;
    const refundTxs: Hex[] = [];

    // Use actual engine state info[0] (NOT OpeningBook.phase(), which returns REFUNDING upon expiry even while state==OPEN)
    const isPreTerminal =
      engineState !== ENGINE_STATE.NONE &&
      engineState !== ENGINE_STATE.SETTLED &&
      engineState !== ENGINE_STATE.REFUNDING;
    if (isPreTerminal && chainNow > closeAt + deadlineSec) {
      abortTxHash = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 1_200_000n,
        gasPrice: gp,
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "abort", args: [1n] }),
      });
      await assertReceiptSuccess(publicClient, abortTxHash, "abort(1)", 45_000);
      const refreshedInfo = await publicClient.readContract({
        address: bookAddr,
        abi: BOOK_ABI,
        functionName: "info",
        args: [1n],
      });
      engineState = Number(refreshedInfo[0]);
    }

    // If book is now in engine REFUNDING with unclaimed orders (e.g. Demo Counterparties), release escrowed cWBNB & earn CLAIM_SHARE
    if (engineState === ENGINE_STATE.REFUNDING && nOrders > 0 && nOrders <= 6) {
      for (let i = 0; i < nOrders; i++) {
        const rec = await publicClient.readContract({
          address: bookAddr,
          abi: BOOK_ABI,
          functionName: "receipt",
          args: [BigInt(i)],
        });
        if (rec.claimed) continue;
        const hr = await walletClient.sendTransaction({
          account,
          to: bookAddr,
          gas: 4_000_000n,
          gasPrice: gp,
          data: encodeFunctionData({ abi: BOOK_ABI, functionName: "claimRefund", args: [BigInt(i)] }),
        });
        await assertReceiptSuccess(publicClient, hr, `claimRefund(${i})`, 45_000);
        refundTxs.push(hr);
      }
    }

    const updatedCredits =
      abortTxHash || refundTxs.length > 0
        ? await publicClient.readContract({
            address: bookAddr,
            abi: BOOK_ABI,
            functionName: "credits",
            args: [account.address],
          })
        : credits;

    if (updatedCredits > 0n) {
      const wHash = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 200_000n,
        gasPrice: gp,
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "withdraw", args: [account.address] }),
      });
      await assertReceiptSuccess(publicClient, wHash, "withdraw", 45_000);
      trackedBondBooks.delete(bookAddr.toLowerCase());
      return { reclaimed: true, abortTxHash, refundTxs: refundTxs.length ? refundTxs : undefined, txHash: wHash, engineState };
    }

    const updatedBondLeft = abortTxHash
      ? await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "bondLeft" })
      : bondLeft;
    // Only stop tracking once the book is genuinely terminal with zero remaining bond & credits
    if (
      updatedBondLeft === 0n &&
      updatedCredits === 0n &&
      (engineState === ENGINE_STATE.SETTLED || engineState === ENGINE_STATE.REFUNDING)
    ) {
      trackedBondBooks.delete(bookAddr.toLowerCase());
    }
    return {
      reclaimed: false,
      abortTxHash,
      refundTxs: refundTxs.length ? refundTxs : undefined,
      engineState,
      reason: `credits=0 bondLeft=${updatedBondLeft.toString()} engineState=${engineState} token=${tok}`,
    };
  } catch (e) {
    return { reclaimed: false, reason: e instanceof Error ? e.message.slice(0, 160) : "reclaim error" };
  }
}

async function sweepTrackedExpiredBonds(env: Env): Promise<string[]> {
  if (trackedBondBooks.size === 0) {
    const { account, publicClient } = getClients(env);
    await discoverRecentSignerBooks(env, publicClient, account.address, 24_000n);
  }
  const reclaimedTxs: string[] = [];
  const entries = [...trackedBondBooks.values()].slice(0, 6);
  for (const item of entries) {
    const res = await tryReclaimBookBond(env, item.book, item.token);
    if (res.reclaimed && res.txHash) reclaimedTxs.push(res.txHash);
  }
  return reclaimedTxs;
}

async function buildSignedLaunchPayload(
  env: Env,
  opts: {
    expectedPayer: Address;
    presetId: 9200002 | 9200003;
    preparation: number;
    windowSec: number;
    name: string;
    symbol: string;
  },
) {
  const isStock4 = opts.presetId === 9200003;
  const tradeParams = encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
    [opts.preparation, opts.windowSec, env.OPENING_AUCTION as Address, opts.expectedPayer],
  );

  const tokenParams: Hex = isStock4
    ? encodeAbiParameters(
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
            founder: opts.expectedPayer,
            buyFeeRate: 300n,
            sellFeeRate: 300n,
            rateFounder: 50n,
            rateHolder: 0n,
            rateBurn: 25n,
            rateLiquidity: 25n,
            minShare: 10_000n * 10n ** 18n,
            taxVaultTypeId: ZERO_BYTES32,
            taxVaultInitParams: "0x",
          },
        ],
      )
    : "0x";

  const requestId = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
  const validTimestamp = BigInt(Math.floor(Date.now() / 1000) + 1800);
  const chainId = BigInt(env.CHAIN_ID || "97");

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
        requestId,
        presetId: BigInt(opts.presetId),
        validTimestamp,
        createFee: 0n,
        presaleQuote: 0n,
        antiSniperEnabled: false,
        partner: ZERO_ADDR,
        initParams: {
          name: opts.name,
          symbol: opts.symbol,
          tokenUri: "",
          maxSupply: (isStock4 ? 1_000_000_000n : 10_000_000_000n) * 10n ** 18n,
          saleAmount: (isStock4 ? 800_000_000n : 8_000_000_000n) * 10n ** 18n,
          raiseAmount: parseEther("0.1"),
          quoteAsset: (isStock4 ? env.BNC4_97 : env.WBNB_97) as Address,
          tokenSalt: ZERO_BYTES32,
          tokenParams,
          vaultParams: "0x",
          curveParams: "0x",
          tradeParams,
          migrateParams: "0x",
          customDataParams: "0x",
        },
      },
    ],
  );

  const signer = getSignerAccount(env);
  const digest = keccak256(
    encodePacked(
      ["string", "uint256", "address", "bytes32"],
      ["createOpenFourToken", chainId, env.OPENING_LAUNCHER as Address, keccak256(createArgs)],
    ),
  );
  const signature = await signer.signMessage({ message: { raw: digest } });

  return {
    chainId: Number(chainId),
    requestId,
    validTimestamp,
    createArgs,
    signature,
    supplyTable: isStock4 ? STOCK4_TABLE : BONDING_V1_TABLE,
  };
}

async function ensureActiveGuestBook(
  env: Env,
  opts?: { readOnly?: boolean; windowSec?: number },
): Promise<{ book: CachedGuestBook | null; reused: boolean; phaseName: string; reclaimedBonds: string[] }> {
  const { account, publicClient, walletClient } = getClients(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const targetWindow = Math.max(60, Math.min(180, Math.floor(opts?.windowSec ?? DEFAULT_GUEST_WINDOW_SEC)));

  if (cachedGuestBook && cachedGuestBook.closeAt > nowSec + 35) {
    try {
      const [ph, nOrders] = await Promise.all([
        publicClient.readContract({
          address: env.OPENING_AUCTION as Address,
          abi: AUCTION_ABI,
          functionName: "phase",
          args: [cachedGuestBook.token],
        }),
        publicClient.readContract({
          address: cachedGuestBook.book,
          abi: BOOK_ABI,
          functionName: "nOrders",
        }),
      ]);
      const phaseName = AUCTION_PHASES[Number(ph)] ?? `PHASE_${ph}`;
      if ((phaseName === "PREPARING" || phaseName === "OPEN") && Number(nOrders) < 3) {
        return { book: cachedGuestBook, reused: true, phaseName, reclaimedBonds: [] };
      }
    } catch {
      // Fall through
    }
  }

  // Read-only probe (e.g. Hero Step 1 sniper check): never spend Worker tBNB launching a new book
  if (opts?.readOnly) {
    return { book: null, reused: true, phaseName: "NONE", reclaimedBonds: [] };
  }

  if (guestBookLaunchLock) {
    const b = await guestBookLaunchLock;
    return {
      book: b,
      reused: true,
      phaseName: Math.floor(Date.now() / 1000) >= b.opensAt ? "OPEN" : "PREPARING",
      reclaimedBonds: [],
    };
  }

  // Acquire launch lock synchronously BEFORE any async RPC / bond sweep to eliminate concurrent double-launch race
  let reclaimedBondsOut: string[] = [];
  let reusedInsideLock = false;
  guestBookLaunchLock = (async () => {
    reclaimedBondsOut = await sweepTrackedExpiredBonds(env);

    const today = utcDayKey();
    if (guestBookDay !== today) {
      guestBookDay = today;
      guestBookDailyLaunches = 0;
    }
    if (guestBookDailyLaunches >= 24) {
      throw new Error("Daily shared guest book cap reached (24/day). Use Recorded Live Run Fallback or connect MetaMask.");
    }
    if (Date.now() - lastGuestBookLaunchMs < 25_000 && cachedGuestBook) {
      reusedInsideLock = true;
      return cachedGuestBook;
    }

    const signerBal = await publicClient.getBalance({ address: account.address });
    if (signerBal < parseEther("0.007")) {
      throw new Error("Sandbox signer balance low for launching a new guest book.");
    }
    const payload = await buildSignedLaunchPayload(env, {
      expectedPayer: account.address,
      presetId: 9200002,
      preparation: DEFAULT_GUEST_PREP_SEC,
      windowSec: targetWindow,
      name: "OpenBell Fast Bell",
      symbol: "OB90S",
    });

    const hash = await walletClient.sendTransaction({
      account,
      to: env.OPENING_LAUNCHER as Address,
      value: LAUNCH_BOND_WEI,
      gas: 10_500_000n,
      gasPrice: await getGasPrice97(publicClient),
      data: encodeFunctionData({
        abi: LAUNCHER_ABI,
        functionName: "launch",
        args: [payload.createArgs, payload.signature, payload.supplyTable.map((x) => BigInt(x))],
      }),
    });

    const rcpt = await assertReceiptSuccess(publicClient, hash, "Guest book launch", 45_000);
    let bookAddr: Address | null = null;
    let tokenAddr: Address | null = null;
    for (const log of rcpt.logs) {
      if (log.address.toLowerCase() !== env.OPENING_AUCTION.toLowerCase()) continue;
      try {
        const dec = decodeEventLog({ abi: AUCTION_ABI, data: log.data, topics: log.topics });
        if (dec.eventName === "Registered") {
          bookAddr = dec.args.instance;
          tokenAddr = dec.args.token;
          break;
        }
      } catch {
        // Skip
      }
    }
    if (!bookAddr || !tokenAddr) {
      throw new Error("Guest book launch confirmed but Registered event was not found.");
    }
    const [opensAt, info] = await Promise.all([
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "opensAt" }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "info", args: [1n] }),
    ]);

    const next: CachedGuestBook = {
      book: bookAddr,
      token: tokenAddr,
      opensAt: Number(opensAt),
      closeAt: Number(info[1]),
      launchTxHash: hash,
    };
    cachedGuestBook = next;
    trackedBondBooks.set(bookAddr.toLowerCase(), next);
    guestBookDailyLaunches += 1;
    lastGuestBookLaunchMs = Date.now();
    return next;
  })();

  try {
    const launched = await guestBookLaunchLock;
    return {
      book: launched,
      reused: reusedInsideLock,
      phaseName: Math.floor(Date.now() / 1000) >= launched.opensAt ? "OPEN" : "PREPARING",
      reclaimedBonds: reclaimedBondsOut,
    };
  } finally {
    guestBookLaunchLock = null;
  }
}

function encodeKmsExtraDataV1(contextId: bigint) {
  if (contextId === 0n) return { requestExtraData: "0x00" as Hex, proofExtraData: "0x" as Hex };
  const hex = `0x01${contextId.toString(16).padStart(64, "0")}` as Hex;
  return { requestExtraData: hex, proofExtraData: hex };
}

function assemblePublicDecryptionProof(signatures: string[], proofExtraData: Hex): Hex {
  const countHex = signatures.length.toString(16).padStart(2, "0");
  const sigsHex = signatures
    .map((s) => (s.startsWith("0x") ? s.slice(2) : s))
    .join("");
  const extraClean = proofExtraData.startsWith("0x") ? proofExtraData.slice(2) : proofExtraData;
  return `0x${countHex}${sigsHex}${extraClean}` as Hex;
}

async function pollZamaRelayerPublicDecrypt(
  publicClient: ReturnType<typeof getClients>["publicClient"],
  handles: readonly Hex[],
  existingJobId?: string | null,
  maxWaitMs = 12_000,
): Promise<
  | { ready: true; cleartexts: Hex; proof: Hex; jobId: string }
  | { ready: false; jobId: string }
> {
  let ctxId = 0n;
  try {
    ctxId = await publicClient.readContract({
      address: KMS_VERIFIER_97,
      abi: KMS_VERIFIER_ABI,
      functionName: "getCurrentKmsContextId",
    });
  } catch {
    ctxId = 0n;
  }
  const { requestExtraData, proofExtraData } = encodeKmsExtraDataV1(ctxId);
  const endpoint = `${ZAMA_RELAYER_URL}/v2/public-decrypt`;
  const deadline = Date.now() + maxWaitMs;

  let jobId = existingJobId || "";
  if (!jobId) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ciphertextHandles: [...handles], extraData: requestExtraData }),
      });
      if (resp.status === 202) {
        const j = (await resp.json()) as { result?: { jobId?: string } };
        if (j.result?.jobId) {
          jobId = j.result.jobId;
          break;
        }
      }
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500));
      else throw new Error(`Zama Relayer POST HTTP ${resp.status}`);
    }
  }

  while (Date.now() < deadline) {
    const resp = await fetch(`${endpoint}/${encodeURIComponent(jobId)}`);
    if (resp.status === 200) {
      const body = (await resp.json()) as {
        status?: string;
        result?: { decryptedValue?: string; signatures?: string[] };
      };
      if (body.status === "succeeded" && body.result?.decryptedValue && Array.isArray(body.result.signatures)) {
        const cleartexts = (
          body.result.decryptedValue.startsWith("0x") ? body.result.decryptedValue : `0x${body.result.decryptedValue}`
        ) as Hex;
        if (!isHex(cleartexts)) throw new Error("Malformed KMS cleartexts");
        const proof = assemblePublicDecryptionProof(body.result.signatures, proofExtraData);
        return { ready: true, cleartexts, proof, jobId };
      }
    }
    if (Date.now() + 2000 >= deadline) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { ready: false, jobId };
}

const ERC20_META_ABI = parseAbi([
  "function name() view returns (string)",
  "function symbol() view returns (string)",
]);
const OPENFOUR_CORE_META_ABI = parseAbi([
  "function tokens(address) view returns (uint32,address,uint256,address,string,string,uint256,uint256,uint256,address,address,address,address,address,address,address,uint256,bool,bool,bool)",
]);
const KNOWN_BSC_LAUNCHES: Record<
  string,
  { createBlock: number; isOpenFour: boolean; quoteSymbol: string; creator?: string; name?: string; symbol?: string }
> = {
  "0x3a97ad1053ead008984bec3ceb5a66141c1effff": {
    createBlock: 142710717,
    isOpenFour: false,
    quoteSymbol: "BNB",
    name: "不丹CZ",
    symbol: "不丹CZ",
  },
  "0x87e4632f0635a286bedd7b0f5da3ef7f23474444": {
    createBlock: 142680895,
    isOpenFour: false,
    quoteSymbol: "BNB",
    name: "如7️⃣而至",
    symbol: "如7️⃣而至",
  },
  "0x8f62231967e84fffb7025fda779c4f85b202ffff": {
    createBlock: 141394741,
    isOpenFour: true,
    quoteSymbol: "ZEC",
    creator: "0x295f729af123113a85c0b8ccf919b4a7e83ac65e",
    name: "4ZKore",
    symbol: "4ZKORE",
  },
  "0xdb08af50f5616c22d7e79a70fe24320b91684444": {
    createBlock: 139864552,
    isOpenFour: false,
    quoteSymbol: "BNB",
  },
  "0x945556494772526333af1187a842fe7a86144444": {
    createBlock: 142387224,
    isOpenFour: false,
    quoteSymbol: "qBNB",
    name: "KoalaBear",
    symbol: "KoalaBear",
  },
  "0xe839b982ab1e9e0511143eca154e76bcb914ffff": {
    createBlock: 142347322,
    isOpenFour: false,
    quoteSymbol: "BNB",
    name: "Q4",
    symbol: "Q4",
  },
  "0x17201a2813facc64c7a9a20fead686ce4077ffff": {
    createBlock: 142385321,
    isOpenFour: false,
    quoteSymbol: "qBNB",
    name: "Q币",
    symbol: "Q币",
  },
  "0xcd28bd4c00de7c60258f62f5f820287f9e42ffff": {
    createBlock: 142126500,
    isOpenFour: false,
    quoteSymbol: "BNB",
    name: "造浪",
    symbol: "造浪",
  },
  "0x14eb8864d4a84a9bdf41e0fd05fd35a693f3ffff": {
    createBlock: 139638325,
    isOpenFour: false,
    quoteSymbol: "BNB",
  },
  "0x227289e6f9810e27ab567562d6b4ea3a4415ffff": {
    createBlock: 140019808,
    isOpenFour: false,
    quoteSymbol: "BNB",
  },
  "0x457feb29f5119e9dd498bb27676e9cb0a2dfffff": {
    createBlock: 140019829,
    isOpenFour: false,
    quoteSymbol: "BNB",
  },
  "0xae006ca1425a3548ad732d74a6f8684ebaf1ffff": {
    createBlock: 140019830,
    isOpenFour: false,
    quoteSymbol: "BNB",
  },
};

const TM2_TOKEN_CREATE_EVENT = parseAbiItem(
  "event TokenCreate(address creator, address token, uint256 requestId, string name, string symbol, uint256 totalSupply, uint256 launchTime, uint256 launchFee)",
);

interface RecentLaunchItem {
  address: Address;
  symbol: string;
  name: string;
  creator: Address;
  createBlock: number | null;
  ageSec: number | null;
  buysInFirst20Blocks: number;
  devOrBlock0Buys?: number;
  fcfsSpreadMultiplier?: number;
  h24Buys?: number;
  volumeQuote: number;
  volumeUsd24h?: number;
  quoteSymbol: string;
  venue: string;
  isLiveScan: boolean;
  xrayVerified?: boolean;
  note?: string;
}

const FALLBACK_RECENT_LAUNCHES: readonly RecentLaunchItem[] = [
  {
    address: "0xdb08af50f5616c22d7e79a70fe24320b91684444",
    symbol: "0xdb08…4444",
    name: "Flagship 4.775x Snipe (Verified N=20)",
    creator: "0x0000000000000000000000000000000000000000",
    createBlock: 139864552,
    ageSec: null,
    buysInFirst20Blocks: 21,
    devOrBlock0Buys: 1,
    fcfsSpreadMultiplier: 4.775,
    volumeQuote: 8.055,
    quoteSymbol: "BNB",
    venue: "Four.meme TokenManager2",
    isLiveScan: false,
    xrayVerified: true,
    note: "4.775x max/min · 20 external buys save 43.8% / 3.528 BNB",
  },
  {
    address: "0x8f62231967e84fffb7025fda779c4f85b202ffff",
    symbol: "4ZKORE",
    name: "4ZKore (OpenFour V12 · PrivacyNote)",
    creator: "0x295f729af123113a85c0b8ccf919b4a7e83ac65e",
    createBlock: 141394741,
    ageSec: null,
    buysInFirst20Blocks: 20,
    devOrBlock0Buys: 20,
    fcfsSpreadMultiplier: 3.875,
    volumeQuote: 73.28,
    quoteSymbol: "ZEC",
    venue: "OpenFourCore (V12)",
    isLiveScan: false,
    xrayVerified: true,
    note: "20 linked blk-0 wallets bought 51.0% supply despite wallet privacy",
  },
  {
    address: "0x87e4632f0635a286bedd7b0f5da3ef7f23474444",
    symbol: "如7️⃣而至",
    name: "如7️⃣而至 / BNB (Jan 1 Four.meme Live)",
    creator: "0x0000000000000000000000000000000000000000",
    createBlock: 142680895,
    ageSec: null,
    buysInFirst20Blocks: 31,
    devOrBlock0Buys: 30,
    fcfsSpreadMultiplier: 3.569,
    volumeQuote: 5.8,
    quoteSymbol: "BNB",
    venue: "Four.meme TokenManager2",
    isLiveScan: false,
    xrayVerified: true,
    note: "31 buys in first 20 blocks (30 at blk 0) · 3.569x FCFS jump",
  },
  {
    address: "0x3a97ad1053ead008984bec3ceb5a66141c1effff",
    symbol: "不丹CZ",
    name: "不丹CZ / BNB (Jan 1 Four.meme Live)",
    creator: "0x0000000000000000000000000000000000000000",
    createBlock: 142710717,
    ageSec: null,
    buysInFirst20Blocks: 31,
    devOrBlock0Buys: 30,
    fcfsSpreadMultiplier: 3.536,
    volumeQuote: 5.6,
    quoteSymbol: "BNB",
    venue: "Four.meme TokenManager2",
    isLiveScan: false,
    xrayVerified: true,
    note: "31 buys in first 20 blocks (30 at blk 0) · 3.536x FCFS jump",
  },
  {
    address: "0x945556494772526333af1187a842fe7a86144444",
    symbol: "KoalaBear",
    name: "KoalaBear / qBNB (Four.meme Live)",
    creator: "0x0000000000000000000000000000000000000000",
    createBlock: 142387224,
    ageSec: null,
    buysInFirst20Blocks: 40,
    devOrBlock0Buys: 12,
    fcfsSpreadMultiplier: 3.09,
    volumeQuote: 5.5,
    quoteSymbol: "qBNB",
    venue: "Four.meme TokenManager2",
    isLiveScan: false,
    xrayVerified: true,
    note: "qBNB-quoted launch · 40 buys in first 20 blocks · 3.090x FCFS jump",
  },
  {
    address: "0xcd28bd4c00de7c60258f62f5f820287f9e42ffff",
    symbol: "造浪",
    name: "Dec 29 Launch 造浪",
    creator: "0x0000000000000000000000000000000000000000",
    createBlock: 142126500,
    ageSec: null,
    buysInFirst20Blocks: 22,
    fcfsSpreadMultiplier: 2.71,
    volumeQuote: 6.4,
    quoteSymbol: "BNB",
    venue: "Four.meme TokenManager2",
    isLiveScan: false,
    xrayVerified: true,
    note: "22 buys in first 20 blocks · 2.710x FCFS jump",
  },
  {
    address: "0xe839b982ab1e9e0511143eca154e76bcb914ffff",
    symbol: "Q4",
    name: "Q4 / BNB (Four.meme Live)",
    creator: "0x0000000000000000000000000000000000000000",
    createBlock: 142347322,
    ageSec: null,
    buysInFirst20Blocks: 25,
    fcfsSpreadMultiplier: 2.576,
    volumeQuote: 7.2,
    quoteSymbol: "BNB",
    venue: "Four.meme TokenManager2",
    isLiveScan: false,
    xrayVerified: true,
    note: "25 buys in first 20 blocks · 2.576x FCFS jump",
  },
  {
    address: "0x17201a2813facc64c7a9a20fead686ce4077ffff",
    symbol: "Q币",
    name: "Q币 / qBNB (Four.meme Live)",
    creator: "0x0000000000000000000000000000000000000000",
    createBlock: 142385321,
    ageSec: null,
    buysInFirst20Blocks: 12,
    fcfsSpreadMultiplier: 1.849,
    volumeQuote: 2.1,
    quoteSymbol: "qBNB",
    venue: "Four.meme TokenManager2",
    isLiveScan: false,
    xrayVerified: true,
    note: "qBNB-quoted launch · 12 buys in first 20 blocks · 1.849x FCFS jump",
  },
];

// =========================================================================
// Live BSC Mainnet Recent Four.meme Launches (GET /api/bsc-recent-launches)
// =========================================================================
async function fetchBscRecentLaunches(env: Env) {
  const t0 = Date.now();
  const rpc56 = env.RPC_URL_56?.trim() || DEFAULT_RPC_56;
  const pc56 = createPublicClient({
    chain: bsc,
    transport: http(rpc56, { timeout: 5_000, retryCount: 0 }),
  });
  const browserHeaders = {
    accept: "application/json;version=20230302,application/json",
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  };

  // Multi-source live discovery in parallel:
  // 1) GeckoTerminal Four.meme active BSC pools (includes qBNB & BNB pairs)
  // 2) DexScreener Four.meme BSC search (captures newly indexed launches within minutes)
  // 3) Direct BSC Mainnet RPC block height + latest 24-block TokenCreate tail
  const [gtResp, dsResp, dsQbnbResp, latestBlk] = await Promise.all([
    fetch("https://api.geckoterminal.com/api/v2/networks/bsc/dexes/four-meme/pools?page=1", {
      headers: browserHeaders,
    }).catch(() => null),
    fetch("https://api.dexscreener.com/latest/dex/search?q=fourmeme", {
      headers: { accept: "application/json", "user-agent": browserHeaders["user-agent"] },
    }).catch(() => null),
    fetch("https://api.dexscreener.com/latest/dex/search?q=qBNB", {
      headers: { accept: "application/json", "user-agent": browserHeaders["user-agent"] },
    }).catch(() => null),
    pc56.getBlock({ blockTag: "latest" }).catch(() => null),
  ]);

  const diag: string[] = [
    `gt=${gtResp ? gtResp.status : "err"}`,
    `ds=${dsResp ? dsResp.status : "err"}`,
    `dsQ=${dsQbnbResp ? dsQbnbResp.status : "err"}`,
    `blk=${latestBlk ? Number(latestBlk.number) : "err"}`,
  ];

  const latestNum = latestBlk ? Number(latestBlk.number) : null;
  const nowMs = Date.now();
  const items: RecentLaunchItem[] = [];
  const seenAddr = new Set<string>();
  let gtLiveCount = 0;
  let dsLiveCount = 0;

  if (gtResp && gtResp.ok) {
    try {
      const gtJson = (await gtResp.json()) as {
        data?: Array<{
          attributes?: {
            address?: string;
            name?: string;
            pool_created_at?: string;
            transactions?: { h24?: { buys?: number } };
            volume_usd?: { h24?: string };
          };
          relationships?: {
            base_token?: { data?: { id?: string } };
          };
        }>;
      };

      for (const p of gtJson.data || []) {
        const a = p.attributes;
        if (!a) continue;
        const baseId = p.relationships?.base_token?.data?.id || "";
        const rawAddr = baseId.startsWith("bsc_") ? baseId.slice(4) : (a.address || "");
        if (!isAddress(rawAddr) || seenAddr.has(rawAddr.toLowerCase())) continue;
        seenAddr.add(rawAddr.toLowerCase());
        const pairName = (a.name || "").trim();
        const [symRaw, quoteRaw] = pairName.split("/").map((s) => s.trim());
        const sym = (symRaw || "TOKEN").slice(0, 24);
        const quoteSym = (quoteRaw || "BNB").replace(/\s+\d+(\.\d+)?%$/, "").replace(/^WBNB$/i, "BNB");
        const createdMs = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
        const ageSec = Number.isFinite(createdMs) ? Math.max(0, Math.floor((nowMs - createdMs) / 1000)) : null;
        const h24Buys = Number(a.transactions?.h24?.buys ?? 0);
        const volUsd = Number(a.volume_usd?.h24 ?? 0);

        items.push({
          address: rawAddr as Address,
          symbol: sym,
          name: pairName || sym,
          creator: ZERO_ADDR,
          createBlock: null,
          ageSec,
          buysInFirst20Blocks: 0,
          h24Buys: Number.isFinite(h24Buys) ? h24Buys : 0,
          volumeQuote: 0,
          volumeUsd24h: Number.isFinite(volUsd) ? Math.round(volUsd) : 0,
          quoteSymbol: quoteSym,
          venue: "Four.meme TokenManager2",
          isLiveScan: true,
        });
        gtLiveCount += 1;
      }
    } catch {
      diag.push("gt=parse_err");
    }
  }

  // Merge DexScreener Four.meme BSC pairs (always fast & resilient on Cloudflare Workers)
  for (const resp of [dsResp, dsQbnbResp]) {
    if (!resp || !resp.ok) continue;
    try {
      const dsJson = (await resp.json()) as {
        pairs?: Array<{
          chainId?: string;
          dexId?: string;
          pairCreatedAt?: number;
          baseToken?: { address?: string; name?: string; symbol?: string };
          quoteToken?: { symbol?: string };
          txns?: { h24?: { buys?: number } };
          volume?: { h24?: number };
        }>;
      };
      for (const p of dsJson.pairs || []) {
        if (p.chainId !== "bsc") continue;
        const dex = (p.dexId || "").toLowerCase();
        const addr = p.baseToken?.address || "";
        const isFourAddr = addr.toLowerCase().endsWith("4444") || addr.toLowerCase().endsWith("ffff");
        if (dex !== "fourmeme" && !isFourAddr) continue;
        if (!isAddress(addr) || seenAddr.has(addr.toLowerCase())) continue;
        // Prefer recent active launches (within 7 days or > 20 buys)
        const createdMs = Number(p.pairCreatedAt || 0);
        const ageSec = createdMs > 0 ? Math.max(0, Math.floor((nowMs - createdMs) / 1000)) : null;
        const h24Buys = Number(p.txns?.h24?.buys ?? 0);
        if (ageSec !== null && ageSec > 7 * 86_400 && h24Buys < 50) continue;
        seenAddr.add(addr.toLowerCase());
        const sym = String(p.baseToken?.symbol || "TOKEN").trim().slice(0, 24) || "TOKEN";
        const quoteSym = String(p.quoteToken?.symbol || "BNB").replace(/^WBNB$/i, "BNB");
        items.push({
          address: addr as Address,
          symbol: sym,
          name: `${String(p.baseToken?.name || sym).trim().slice(0, 40)} / ${quoteSym}`,
          creator: ZERO_ADDR,
          createBlock: null,
          ageSec,
          buysInFirst20Blocks: 0,
          h24Buys: Number.isFinite(h24Buys) ? h24Buys : 0,
          volumeQuote: 0,
          volumeUsd24h: Number.isFinite(Number(p.volume?.h24 ?? 0)) ? Math.round(Number(p.volume?.h24 ?? 0)) : 0,
          quoteSymbol: quoteSym,
          venue: "Four.meme TokenManager2",
          isLiveScan: true,
        });
        dsLiveCount += 1;
      }
    } catch {
      diag.push("ds=parse_err");
    }
  }

  // Also grab brand-new TokenCreate logs from the latest 48 BSC Mainnet blocks (2x24 chunks on Blockrazor)
  if (latestBlk) {
    try {
      const b0 = latestBlk.number > 23n ? latestBlk.number - 23n : 1n;
      const b1 = b0 > 24n ? b0 - 24n : 1n;
      const [c0, c1] = await Promise.all([
        pc56.getLogs({ address: FOUR_TM2_56, event: TM2_TOKEN_CREATE_EVENT, fromBlock: b0, toBlock: latestBlk.number }),
        b0 > 1n
          ? pc56.getLogs({ address: FOUR_TM2_56, event: TM2_TOKEN_CREATE_EVENT, fromBlock: b1, toBlock: b0 - 1n })
          : Promise.resolve([]),
      ]);
      const freshCreates = [...c1, ...c0];
      diag.push(`rpcCreates=${freshCreates.length}`);
      for (const log of freshCreates.reverse().slice(0, 3)) {
        const tok = log.args.token;
        if (!tok || seenAddr.has(tok.toLowerCase())) continue;
        seenAddr.add(tok.toLowerCase());
        const blkNum = Number(log.blockNumber);
        const cleanSym = String(log.args.symbol || "NEW").trim().slice(0, 24) || "NEW";
        items.push({
          address: tok,
          symbol: cleanSym,
          name: `${String(log.args.name || cleanSym).trim().slice(0, 40)} (Just Launched)`,
          creator: (log.args.creator || ZERO_ADDR) as Address,
          createBlock: blkNum,
          ageSec: Math.max(0, Math.round((Number(latestBlk.number) - blkNum) * 0.75)),
          buysInFirst20Blocks: 0,
          h24Buys: 0,
          volumeQuote: 0,
          quoteSymbol: "BNB",
          venue: "Four.meme TokenManager2",
          isLiveScan: true,
        });
      }
    } catch {
      diag.push("rpcCreates=err");
    }
  }

  // Pre-filter live candidates: probe top 3 unverified high-buy live tokens for >= 2 buys in first 20 blocks
  const deduped = new Map<string, RecentLaunchItem>();
  for (const item of items) {
    const key = `${item.symbol.toLowerCase()}::${item.quoteSymbol.toLowerCase()}`;
    const prev = deduped.get(key);
    if (!prev || (item.h24Buys ?? 0) > (prev.h24Buys ?? 0)) {
      deduped.set(key, item);
    }
  }

  const rpcFreshCreates: RecentLaunchItem[] = [];
  const candidatesToVerify: RecentLaunchItem[] = [];
  const verifiedMultiBuy: RecentLaunchItem[] = [];
  const verifiedAddrs = new Set<string>();
  let liveVerifiedCount = 0;

  for (const item of deduped.values()) {
    const low = item.address.toLowerCase();
    const knownFallback = FALLBACK_RECENT_LAUNCHES.find((f) => f.address.toLowerCase() === low);
    if (knownFallback && knownFallback.buysInFirst20Blocks >= 2) {
      verifiedMultiBuy.push({
        ...item,
        createBlock: knownFallback.createBlock,
        buysInFirst20Blocks: knownFallback.buysInFirst20Blocks,
        devOrBlock0Buys: knownFallback.devOrBlock0Buys,
        fcfsSpreadMultiplier: knownFallback.fcfsSpreadMultiplier,
        isLiveScan: true,
        xrayVerified: true,
        note: knownFallback.note,
      });
      verifiedAddrs.add(low);
      liveVerifiedCount += 1;
    } else if (item.createBlock !== null && (item.h24Buys ?? 0) === 0) {
      rpcFreshCreates.push(item);
    } else if ((item.h24Buys ?? 0) >= 20) {
      candidatesToVerify.push(item);
    }
  }

  // Probe up to 3 top live unverified candidates in parallel (bounded subrequests) to filter out 1-buy noise
  const topUnverified = candidatesToVerify
    .sort((a, b) => (b.h24Buys ?? 0) - (a.h24Buys ?? 0))
    .slice(0, 3);
  await Promise.all(
    topUnverified.map(async (cand) => {
      try {
        const xr = await runBscMainnetXray(env, cand.address, cand.createBlock);
        if (xr.eligibleForCounterfactual && xr.metrics.buysInFirst20Blocks >= 2) {
          verifiedMultiBuy.push({
            ...cand,
            createBlock: xr.token.createBlock,
            buysInFirst20Blocks: xr.metrics.buysInFirst20Blocks,
            devOrBlock0Buys: xr.metrics.devOrBlock0Buys,
            fcfsSpreadMultiplier: xr.metrics.fcfsMaxToMinRatio,
            volumeQuote: xr.metrics.totalVolumeQuote,
            isLiveScan: true,
            xrayVerified: true,
            note: `${xr.metrics.buysInFirst20Blocks} buys in first 20 blocks · ${xr.metrics.fcfsMaxToMinRatio.toFixed(3)}x FCFS jump`,
          });
          verifiedAddrs.add(cand.address.toLowerCase());
          liveVerifiedCount += 1;
        }
      } catch {
        // Drop single-buy or unindexed noise from primary X-Ray list
      }
    }),
  );

  // Backfill verified multi-buy launches so at least 7 high-spread tokens (>= 2 buys in 20 blocks) are always clickable
  for (const fb of FALLBACK_RECENT_LAUNCHES) {
    if (!verifiedAddrs.has(fb.address.toLowerCase()) && fb.buysInFirst20Blocks >= 2) {
      verifiedMultiBuy.push({ ...fb, isLiveScan: false });
      verifiedAddrs.add(fb.address.toLowerCase());
    }
  }

  // Sort verified multi-buy launches strictly by FCFS spread multiplier descending
  verifiedMultiBuy.sort(
    (a, b) => (b.fcfsSpreadMultiplier ?? 1) - (a.fcfsSpreadMultiplier ?? 1) || b.buysInFirst20Blocks - a.buysInFirst20Blocks,
  );

  // Reserve 2 slots at the end for brand-new RPC TokenCreate launches (explicitly marked as newly created)
  const launches = [...verifiedMultiBuy.slice(0, 8), ...rpcFreshCreates.slice(0, 2)];
  const qbnbCount = launches.filter((l) => l.quoteSymbol.toLowerCase() === "qbnb").length;
  const upstreamFeedCount = gtLiveCount + dsLiveCount;
  const upstreamRateLimitedOrDown =
    (!gtResp || !gtResp.ok) && (!dsResp || !dsResp.ok) && (!dsQbnbResp || !dsQbnbResp.ok);
  const isFallback = upstreamRateLimitedOrDown || upstreamFeedCount === 0 || liveVerifiedCount === 0;
  diag.push(`liveVerified=${liveVerifiedCount}`);

  return {
    ok: true,
    chainId: 56,
    fallback: isFallback,
    source: isFallback
      ? rpcFreshCreates.length > 0
        ? "Curated verified Four.meme launches + BSC RPC latest creates (DexScreener/GeckoTerminal rate-limited or no new multi-buy launches)"
        : "Curated verified Four.meme launches (DexScreener/GeckoTerminal rate-limited or no new multi-buy launches)"
      : "DexScreener + GeckoTerminal + BSC RPC (pre-filtered >= 2 buys in first 20 blocks, sorted by FCFS spread)",
    diag: diag.join(", "),
    latestBlock: latestNum,
    scannedBlocks: 48,
    totalTokenCreatesSeen: items.length,
    liveVerifiedCount,
    qbnbQuotedCount: qbnbCount,
    queryMs: Date.now() - t0,
    updatedAt: new Date().toISOString(),
    launches,
    flagshipPresets: FALLBACK_RECENT_LAUNCHES.slice(0, 4),
    ecosystemContext: {
      qbnbNote:
        "Four.meme qBNB (1:1 BNB quantum-resistant wrapper) + $4ZKORE (PrivacyNote) cover signing and wallet privacy; OpenBell closes the opening FCFS pricing gap and is quote-asset agnostic across ERC-7984 wrappers (cWBNB, cBNC4, or future cqBNB).",
    },
  };
}

// =========================================================================
// Live BSC Mainnet Four.meme / OpenFour Snipe X-Ray (GET /api/bsc-xray?token=0x...)
// =========================================================================
async function runBscMainnetXray(env: Env, tokenAddr: Address, createBlockHint?: number | null) {
  const t0 = Date.now();
  const rpc56 = env.RPC_URL_56?.trim() || DEFAULT_RPC_56;
  const pc56 = createPublicClient({
    chain: bsc,
    transport: fallback([
      http(rpc56, { timeout: 10_000, retryCount: 1 }),
      http(FALLBACK_RPC_56, { timeout: 10_000, retryCount: 1 }),
    ]),
  });

  const lowerTok = tokenAddr.toLowerCase();
  const known = KNOWN_BSC_LAUNCHES[lowerTok];

  // 1. Always verify token metadata on-chain (zero API rate limits)
  const [onchainName, onchainSym, openFourInfo] = await Promise.all([
    pc56.readContract({ address: tokenAddr, abi: ERC20_META_ABI, functionName: "name" }).catch(() => ""),
    pc56.readContract({ address: tokenAddr, abi: ERC20_META_ABI, functionName: "symbol" }).catch(() => ""),
    pc56
      .readContract({ address: OPENFOUR_CORE_56, abi: OPENFOUR_CORE_META_ABI, functionName: "tokens", args: [tokenAddr] })
      .catch(() => null),
  ]);

  const openFourPresetId = openFourInfo ? Number(openFourInfo[2]) : 0;
  let isOpenFour = known?.isOpenFour ?? openFourPresetId > 0;
  let tokenName = known?.name || onchainName || (openFourInfo ? String(openFourInfo[4]) : "") || "Unknown";
  let tokenSym = known?.symbol || onchainSym || (openFourInfo ? String(openFourInfo[5]) : "") || "TOKEN";
  let quoteSymbol = known?.quoteSymbol || "BNB";
  let creatorAddr = (known?.creator || (openFourInfo ? String(openFourInfo[3]) : ZERO_ADDR)).toLowerCase();
  let venueLabel = isOpenFour ? "OpenFourCore (V12)" : "Four.meme TokenManager2";
  let launchTsSec = 0;
  let knownCreateBlock: bigint | null = known
    ? BigInt(known.createBlock)
    : createBlockHint && Number.isInteger(createBlockHint) && createBlockHint > 0
      ? BigInt(createBlockHint)
      : null;

  // 2. For arbitrary tokens not in KNOWN_BSC_LAUNCHES, resolve launch timestamp via GeckoTerminal -> DexScreener -> Four.meme API
  const diagParts: string[] = [];
  if (knownCreateBlock === null) {
    try {
      const gtResp = await fetch(
        `https://api.geckoterminal.com/api/v2/networks/bsc/tokens/${tokenAddr}/pools?page=1`,
        { headers: { accept: "application/json" } },
      );
      diagParts.push(`gt=${gtResp.status}`);
      if (gtResp.ok) {
        const gtJson = (await gtResp.json()) as {
          data?: Array<{
            id?: string;
            attributes?: { name?: string; pool_created_at?: string };
            relationships?: { dex?: { data?: { id?: string } } };
          }>;
        };
        const pools = gtJson.data || [];
        const fourPool = pools.find((p) => (p.relationships?.dex?.data?.id || "").includes("four"));
        const earliestPool =
          fourPool ||
          pools
            .filter((p) => p.attributes?.pool_created_at)
            .sort(
              (a, b) =>
                Date.parse(a.attributes!.pool_created_at!) - Date.parse(b.attributes!.pool_created_at!),
            )[0];
        if (earliestPool?.attributes?.pool_created_at) {
          launchTsSec = Math.floor(Date.parse(earliestPool.attributes.pool_created_at) / 1000);
          const pairName = earliestPool.attributes.name || "";
          const parts = pairName.split("/").map((s) => s.trim());
          if (parts.length === 2 && parts[1]) {
            quoteSymbol = parts[1].replace(/\s+\d+(\.\d+)?%$/, "").replace(/^WBNB$/i, "BNB");
          }
        }
      }
    } catch {
      diagParts.push("gt=err");
    }

    if (launchTsSec <= 0) {
      try {
        const dsResp = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${tokenAddr}`, {
          headers: { accept: "application/json" },
        });
        diagParts.push(`ds=${dsResp.status}`);
        if (dsResp.ok) {
          const dsJson = (await dsResp.json()) as {
            pairs?: Array<{ pairCreatedAt?: number; quoteToken?: { symbol?: string } }> | null;
          };
          const pairs = (dsJson.pairs || []).filter((p) => p.pairCreatedAt).sort((a, b) => a.pairCreatedAt! - b.pairCreatedAt!);
          if (pairs[0]?.pairCreatedAt) {
            launchTsSec = Math.floor(pairs[0].pairCreatedAt / 1000);
            if (pairs[0].quoteToken?.symbol) {
              quoteSymbol = pairs[0].quoteToken.symbol.replace(/^WBNB$/i, "BNB");
            }
          }
        }
      } catch {
        diagParts.push("ds=err");
      }
    }

    if (launchTsSec <= 0) {
      try {
        const fmResp = await fetch(
          `https://four.meme/meme-api/v1/private/token/get/v2?address=${tokenAddr}`,
          {
            headers: {
              accept: "application/json",
              "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            },
          },
        );
        diagParts.push(`fm=${fmResp.status}`);
        if (fmResp.ok) {
          const fmJson = (await fmResp.json()) as {
            data?: {
              name?: string;
              shortName?: string;
              symbol?: string;
              userAddress?: string;
              version?: string;
              launchTime?: number;
              createDate?: number;
            };
          };
          if (fmJson.data) {
            tokenName = fmJson.data.name || tokenName;
            tokenSym = fmJson.data.shortName || tokenSym;
            quoteSymbol = fmJson.data.symbol || quoteSymbol;
            if (fmJson.data.userAddress) creatorAddr = fmJson.data.userAddress.toLowerCase();
            const verNum = Number(String(fmJson.data.version || "V2").replace(/^V/i, "")) || 2;
            isOpenFour = isOpenFour || verNum >= 10;
            venueLabel = isOpenFour ? `OpenFourCore (${fmJson.data.version})` : `Four.meme TokenManager2 (${fmJson.data.version || "V2"})`;
            launchTsSec = Math.floor(Number(fmJson.data.createDate || fmJson.data.launchTime) / 1000);
          }
        }
      } catch {
        diagParts.push("fm=err");
      }
    }
  }

  // 3. Locate scan window on BSC Mainnet
  const latestBlk = await pc56.getBlock({ blockTag: "latest" });
  if (knownCreateBlock !== null && knownCreateBlock > latestBlk.number) {
    knownCreateBlock = null;
  }
  let startScan: bigint;
  let endScan: bigint;

  if (knownCreateBlock !== null) {
    startScan = knownCreateBlock;
    endScan = knownCreateBlock + 23n > latestBlk.number ? latestBlk.number : knownCreateBlock + 23n;
    if (launchTsSec <= 0) {
      const cb = await pc56.getBlock({ blockNumber: knownCreateBlock }).catch(() => null);
      if (cb) launchTsSec = Number(cb.timestamp);
    }
  } else if (launchTsSec > 0) {
    let hi = latestBlk.number;
    let hiTs = Number(latestBlk.timestamp);
    const diffSec = Math.max(0, hiTs - launchTsSec);
    let lo = hi > BigInt(Math.ceil(diffSec * 2.6 + 600)) ? hi - BigInt(Math.ceil(diffSec * 2.6 + 600)) : 1n;
    let loTs = Number((await pc56.getBlock({ blockNumber: lo })).timestamp);
    let steps = 0;
    while (hi - lo > 3n && steps < 16) {
      steps++;
      const ratio = (launchTsSec - loTs) / Math.max(1, hiTs - loTs);
      const clamped = Math.max(0.05, Math.min(0.95, ratio));
      const mid = lo + BigInt(Math.floor(Number(hi - lo) * clamped));
      const midTs = Number((await pc56.getBlock({ blockNumber: mid })).timestamp);
      if (midTs < launchTsSec) {
        lo = mid;
        loTs = midTs;
      } else {
        hi = mid;
        hiTs = midTs;
      }
    }
    startScan = lo > 48n ? lo - 48n : 1n;
    endScan = lo + 71n > latestBlk.number ? latestBlk.number : lo + 71n;
  } else {
    // Brand-new token not yet indexed: scan most recent 120 blocks
    startScan = latestBlk.number > 120n ? latestBlk.number - 120n : 1n;
    endScan = latestBlk.number;
  }

  // 4. Query historical logs in 24-block parallel chunks directly from BSC Mainnet RPC
  const contractAddr = isOpenFour ? OPENFOUR_CORE_56 : FOUR_TM2_56;
  const tokTopic = (`0x000000000000000000000000${tokenAddr.slice(2).toLowerCase()}`) as Hex;
  const ranges: [bigint, bigint][] = [];
  for (let b = startScan; b <= endScan; b += 24n) {
    ranges.push([b, b + 23n > endScan ? endScan : b + 23n]);
  }
  const rawChunks = await Promise.all(
    ranges.map(([fromBlock, toBlock]) =>
      pc56.getLogs({
        address: contractAddr,
        fromBlock,
        toBlock,
        ...(isOpenFour ? { topics: [null, tokTopic] } : {}),
      }),
    ),
  );
  const allLogs = rawChunks.flat();
  const lowTok = tokenAddr.slice(2).toLowerCase();
  const matchedLogs = allLogs.filter(
    (l) => l.data.toLowerCase().includes(lowTok) || l.topics.some((t) => t.toLowerCase().includes(lowTok)),
  );

  interface ParsedBuy {
    idx: number;
    blockNumber: number;
    txHash: Hex;
    buyer: Address;
    tokens: number;
    costQuote: number;
    unitPrice: number;
    isCreator: boolean;
    isBlock0: boolean;
  }

  let createBlock: number | null = knownCreateBlock ? Number(knownCreateBlock) : null;
  const rawBuys: Omit<ParsedBuy, "idx" | "isCreator" | "isBlock0">[] = [];

  for (const log of matchedLogs) {
    try {
      const dec = decodeEventLog({
        abi: isOpenFour ? OF_56_ABI : TM2_ABI,
        data: log.data,
        topics: log.topics,
      });
      if (dec.eventName === "TokenCreate") {
        createBlock = Number(log.blockNumber);
        creatorAddr = dec.args.creator.toLowerCase();
      } else if (dec.eventName === "TokenPurchase") {
        if (createBlock === null) createBlock = Number(log.blockNumber);
        const tokens = Number(dec.args.amount) / 1e18;
        const costQuote = Number(dec.args.cost + dec.args.fee) / 1e18;
        if (tokens > 0 && costQuote > 0) {
          rawBuys.push({
            blockNumber: Number(log.blockNumber),
            txHash: log.transactionHash,
            buyer: dec.args.account,
            tokens,
            costQuote,
            unitPrice: costQuote / tokens,
          });
        }
      } else if (dec.eventName === "TradeExecuted") {
        if (createBlock === null) createBlock = Number(log.blockNumber);
        if (dec.args.isBuy) {
          const tokens = Number(dec.args.tokenAmount) / 1e18;
          const costQuote = Number(dec.args.traderQuoteAmount) / 1e18;
          if (tokens > 0 && costQuote > 0) {
            rawBuys.push({
              blockNumber: Number(log.blockNumber),
              txHash: log.transactionHash,
              buyer: dec.args.trader,
              tokens,
              costQuote,
              unitPrice: costQuote / tokens,
            });
          }
        }
      }
    } catch {
      // Ignore non-matching events
    }
  }

  if (rawBuys.length === 0) {
    throw new Error(
      `No Four.meme / OpenFour curve buy logs found for ${tokenSym} (${tokenAddr.slice(0, 10)}…) in blocks ${startScan}..${endScan} [${diagParts.join(",")} ts=${launchTsSec}]. Verify this is a Four.meme bonding-curve token on BSC Mainnet.`,
    );
  }

  const winBuysRaw =
    createBlock !== null
      ? rawBuys.filter((b) => b.blockNumber >= createBlock! && b.blockNumber <= createBlock! + 20)
      : rawBuys;

  const buys: ParsedBuy[] = winBuysRaw.map((b, i) => ({
    ...b,
    idx: i + 1,
    isCreator: b.buyer.toLowerCase() === creatorAddr || (i === 0 && b.blockNumber === createBlock),
    isBlock0: createBlock !== null && b.blockNumber === createBlock,
  }));

  const totalCostQuote = buys.reduce((s, b) => s + b.costQuote, 0);
  const totalTokens = buys.reduce((s, b) => s + b.tokens, 0);
  const uniformPrice = totalTokens > 0 ? totalCostQuote / totalTokens : 0;
  const prices = buys.map((b) => b.unitPrice);
  const minPrice = prices.length ? Math.min(...prices) : 0;
  const maxPrice = prices.length ? Math.max(...prices) : 0;
  const fcfsMaxToMinRatio = minPrice > 0 ? maxPrice / minPrice : 1;

  const devBuys = buys.filter((b) => b.isCreator || b.isBlock0);
  const extBuys = buys.filter((b) => !b.isCreator && !b.isBlock0);
  const devCost = devBuys.reduce((s, b) => s + b.costQuote, 0);
  const devTok = devBuys.reduce((s, b) => s + b.tokens, 0);
  const extCost = extBuys.reduce((s, b) => s + b.costQuote, 0);
  const extTok = extBuys.reduce((s, b) => s + b.tokens, 0);
  const devAvgPrice = devTok > 0 ? devCost / devTok : minPrice;
  const extAvgPrice = extTok > 0 ? extCost / extTok : null;
  const extToDevRatio = devAvgPrice > 0 && extAvgPrice !== null ? extAvgPrice / devAvgPrice : null;

  const orderingRentQuote = buys.reduce(
    (s, b) => (b.unitPrice > uniformPrice ? s + (b.unitPrice - uniformPrice) * b.tokens : s),
    0,
  );
  const rentPctOfVolume = totalCostQuote > 0 ? (orderingRentQuote / totalCostQuote) * 100 : 0;
  const retailSavingPct =
    extAvgPrice !== null && extAvgPrice > 0 && uniformPrice > 0 && extAvgPrice > uniformPrice
      ? ((extAvgPrice - uniformPrice) / extAvgPrice) * 100
      : null;

  const priceSeries = buys.slice(0, 40).map((b) => ({
    idx: b.idx,
    blockOffset: createBlock !== null ? b.blockNumber - createBlock : 0,
    fcfsPriceNorm: minPrice > 0 ? Number((b.unitPrice / minPrice).toFixed(4)) : 1,
    uniformPriceNorm: minPrice > 0 ? Number((uniformPrice / minPrice).toFixed(4)) : 1,
    costQuote: Number(b.costQuote.toFixed(5)),
    isCreatorOrBlock0: b.isCreator || b.isBlock0,
    buyer: b.buyer,
    txHash: b.txHash,
  }));

  return {
    ok: true,
    chainId: 56,
    source: "Live BSC Mainnet RPC (historical counterfactual replay)",
    queryMs: Date.now() - t0,
    token: {
      address: tokenAddr,
      name: tokenName,
      symbol: tokenSym,
      quoteSymbol,
      creator: creatorAddr as Address,
      venue: venueLabel,
      createBlock,
      launchTimestamp: launchTsSec,
    },
    windowBlocks: 20,
    eligibleForCounterfactual: buys.length >= 2,
    metrics: {
      buysInFirst20Blocks: buys.length,
      devOrBlock0Buys: devBuys.length,
      externalLaterBuys: extBuys.length,
      totalVolumeQuote: Number(totalCostQuote.toFixed(5)),
      orderingRentQuote: Number(orderingRentQuote.toFixed(5)),
      rentPctOfVolume: Number(rentPctOfVolume.toFixed(2)),
      fcfsMaxToMinRatio: Number(fcfsMaxToMinRatio.toFixed(3)),
      extToDevRatio: extToDevRatio !== null ? Number(extToDevRatio.toFixed(3)) : null,
      retailOverpaySavedPct: retailSavingPct !== null ? Number(retailSavingPct.toFixed(1)) : null,
      openBellIntraBatchSpreadPct: 0,
    },
    priceSeries,
  };
}

// =========================================================================
// Continuous Rolling Public Auction (3,600s always-open #9200002 round)
// =========================================================================
const ROLLING_CACHE_KEY = "https://openbell-xray-cache.internal/rolling-book/v1";
const REGISTERED_EVENT_TOPIC0 =
  "0x80f14537f293579e836d1dd2a841c8bd34883f234c60e5603dba99c52bdc2a0c" as Hex;

async function discoverRecentSignerBooks(
  env: Env,
  publicClient: ReturnType<typeof getClients>["publicClient"],
  signerAddr: Address,
  lookbackBlocks = 24_000n,
): Promise<CachedGuestBook[]> {
  const discovered: CachedGuestBook[] = [];
  try {
    const head = await publicClient.getBlockNumber();
    const start = head > lookbackBlocks ? head - lookbackBlocks : 0n;
    const chunkSize = 8_000n;
    const signerLower = signerAddr.toLowerCase();
    const rawLogs: Array<{ topics: readonly Hex[]; data: Hex; transactionHash: Hex }> = [];
    for (let from = start; from <= head; from += chunkSize) {
      const to = from + chunkSize - 1n < head ? from + chunkSize - 1n : head;
      try {
        const logs = await publicClient.request({
          method: "eth_getLogs",
          params: [
            {
              address: env.OPENING_AUCTION as Address,
              topics: [REGISTERED_EVENT_TOPIC0],
              fromBlock: `0x${from.toString(16)}`,
              toBlock: `0x${to.toString(16)}`,
            },
          ],
        });
        if (Array.isArray(logs)) {
          for (const l of logs as Array<{ topics?: Hex[]; data?: Hex; transactionHash?: Hex }>) {
            if (l.topics && l.topics.length >= 3 && l.data && l.data.length >= 130) {
              rawLogs.push({
                topics: l.topics,
                data: l.data,
                transactionHash: (l.transactionHash || ZERO_BYTES32) as Hex,
              });
            }
          }
        }
      } catch {
        // Older chunk may be pruned on public RPC; keep scanning newer chunks
      }
    }
    const seen = new Set<string>();
    for (let i = rawLogs.length - 1; i >= 0 && discovered.length < 8; i--) {
      const l = rawLogs[i];
      const token = (`0x${l.topics[1].slice(26)}`) as Address;
      const book = (`0x${l.topics[2].slice(26)}`) as Address;
      const payer = `0x${l.data.slice(90, 130)}`.toLowerCase();
      if (payer !== signerLower || seen.has(book.toLowerCase())) continue;
      seen.add(book.toLowerCase());
      try {
        const [opensAt, info] = await Promise.all([
          publicClient.readContract({ address: book, abi: BOOK_ABI, functionName: "opensAt" }),
          publicClient.readContract({ address: book, abi: BOOK_ABI, functionName: "info", args: [1n] }),
        ]);
        const entry: CachedGuestBook = {
          book,
          token,
          opensAt: Number(opensAt),
          closeAt: Number(info[1]),
          launchTxHash: l.transactionHash,
        };
        discovered.push(entry);
        trackedBondBooks.set(book.toLowerCase(), entry);
      } catch {}
    }
  } catch {}
  return discovered;
}

async function loadCachedRollingBook(): Promise<CachedGuestBook | null> {
  if (cachedRollingBook) return cachedRollingBook;
  const cache = (caches as unknown as { default?: Cache }).default;
  if (!cache) return null;
  try {
    const hit = await cache.match(new Request(ROLLING_CACHE_KEY));
    if (hit) {
      const j = (await hit.json()) as CachedGuestBook;
      if (j?.book && j?.token && j?.closeAt) {
        cachedRollingBook = j;
        trackedBondBooks.set(j.book.toLowerCase(), j);
        return j;
      }
    }
  } catch {}
  return null;
}

async function saveCachedRollingBook(book: CachedGuestBook): Promise<void> {
  cachedRollingBook = book;
  trackedBondBooks.set(book.book.toLowerCase(), book);
  const cache = (caches as unknown as { default?: Cache }).default;
  if (!cache) return;
  try {
    await cache.put(
      new Request(ROLLING_CACHE_KEY),
      new Response(JSON.stringify(book), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
      }),
    );
  } catch {}
}

async function ensureRollingPublicAuction(
  env: Env,
  opts?: { readOnly?: boolean },
): Promise<{
  book: CachedGuestBook | null;
  reused: boolean;
  phaseName: string;
  nOrders: number;
  secondsLeft: number;
  reclaimedBonds: string[];
  skippedLowBalance?: boolean;
}> {
  const { account, publicClient, walletClient } = getClients(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const existing = await loadCachedRollingBook();

  const tryReuseBook = async (candidate: CachedGuestBook | null) => {
    if (!candidate || candidate.closeAt <= nowSec + 180) return null;
    try {
      const [ph, nOrdersBig] = await Promise.all([
        publicClient.readContract({
          address: env.OPENING_AUCTION as Address,
          abi: AUCTION_ABI,
          functionName: "phase",
          args: [candidate.token],
        }),
        publicClient.readContract({ address: candidate.book, abi: BOOK_ABI, functionName: "nOrders" }),
      ]);
      const phaseName = AUCTION_PHASES[Number(ph)] ?? `PHASE_${ph}`;
      if (phaseName === "PREPARING" || phaseName === "OPEN") {
        return {
          book: candidate,
          reused: true,
          phaseName,
          nOrders: Number(nOrdersBig),
          secondsLeft: Math.max(0, candidate.closeAt - nowSec),
          reclaimedBonds: [] as string[],
        };
      }
    } catch {}
    return null;
  };

  const cachedLive = await tryReuseBook(existing);
  if (cachedLive) return cachedLive;

  // Cold-colo / isolate-restart recovery: discover recent signer-launched books directly on-chain
  // so every colo sees the live rolling auction and every cron cycle reclaims prior 0.005 tBNB bonds.
  const discovered = await discoverRecentSignerBooks(env, publicClient, account.address, 24_000n);
  for (const item of discovered) {
    const live = await tryReuseBook(item);
    if (live) {
      await saveCachedRollingBook(item);
      return live;
    }
  }

  if (opts?.readOnly) {
    return { book: null, reused: true, phaseName: "NONE", nOrders: 0, secondsLeft: 0, reclaimedBonds: [] };
  }

  if (rollingBookLaunchLock) {
    const b = await rollingBookLaunchLock;
    return {
      book: b,
      reused: true,
      phaseName: Math.floor(Date.now() / 1000) >= b.opensAt ? "OPEN" : "PREPARING",
      nOrders: 0,
      secondsLeft: Math.max(0, b.closeAt - Math.floor(Date.now() / 1000)),
      reclaimedBonds: [],
    };
  }

  let reclaimedBondsOut: string[] = [];
  let skippedLowBalance = false;
  rollingBookLaunchLock = (async () => {
    reclaimedBondsOut = await sweepTrackedExpiredBonds(env);
    const signerBal = await publicClient.getBalance({ address: account.address });
    if (signerBal < MIN_ROLLING_SIGNER_BAL_WEI) {
      skippedLowBalance = true;
      return existing ?? ({ book: ZERO_ADDR, token: ZERO_ADDR, opensAt: 0, closeAt: 0 } as CachedGuestBook);
    }

    const payload = await buildSignedLaunchPayload(env, {
      expectedPayer: account.address,
      presetId: 9200002,
      preparation: DEFAULT_GUEST_PREP_SEC,
      windowSec: ROLLING_PUBLIC_WINDOW_SEC,
      name: "OpenBell Public Bell",
      symbol: "OBPUB",
    });

    const hash = await walletClient.sendTransaction({
      account,
      to: env.OPENING_LAUNCHER as Address,
      value: LAUNCH_BOND_WEI,
      gas: 10_500_000n,
      gasPrice: await getGasPrice97(publicClient),
      data: encodeFunctionData({
        abi: LAUNCHER_ABI,
        functionName: "launch",
        args: [payload.createArgs, payload.signature, payload.supplyTable.map((x) => BigInt(x))],
      }),
    });

    const rcpt = await assertReceiptSuccess(publicClient, hash, "Rolling public auction launch", 45_000);
    let bookAddr: Address | null = null;
    let tokenAddr: Address | null = null;
    for (const log of rcpt.logs) {
      if (log.address.toLowerCase() !== env.OPENING_AUCTION.toLowerCase()) continue;
      try {
        const dec = decodeEventLog({ abi: AUCTION_ABI, data: log.data, topics: log.topics });
        if (dec.eventName === "Registered") {
          bookAddr = dec.args.instance;
          tokenAddr = dec.args.token;
          break;
        }
      } catch {}
    }
    if (!bookAddr || !tokenAddr) {
      throw new Error("Rolling public auction confirmed without Registered event.");
    }
    const [opensAt, info] = await Promise.all([
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "opensAt" }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "info", args: [1n] }),
    ]);

    const next: CachedGuestBook = {
      book: bookAddr,
      token: tokenAddr,
      opensAt: Number(opensAt),
      closeAt: Number(info[1]),
      launchTxHash: hash,
    };
    await saveCachedRollingBook(next);
    return next;
  })();

  try {
    const launched = await rollingBookLaunchLock;
    if (skippedLowBalance || launched.book === ZERO_ADDR) {
      return {
        book: null,
        reused: false,
        phaseName: "LOW_FAUCET_RESERVE",
        nOrders: 0,
        secondsLeft: 0,
        reclaimedBonds: reclaimedBondsOut,
        skippedLowBalance: true,
      };
    }
    const t = Math.floor(Date.now() / 1000);
    return {
      book: launched,
      reused: false,
      phaseName: t >= launched.opensAt ? "OPEN" : "PREPARING",
      nOrders: 0,
      secondsLeft: Math.max(0, launched.closeAt - t),
      reclaimedBonds: reclaimedBondsOut,
    };
  } finally {
    rollingBookLaunchLock = null;
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const headers = corsHeaders(req, env);
    try {
      return await handleRequest(req, env, ctx, headers);
    } catch (e) {
      return new Response(
        JSON.stringify({
          error: e instanceof Error ? e.message.slice(0, 180) : "Internal sandbox signer error",
        }),
        { status: 500, headers },
      );
    }
  },
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.CORE_SIGNER_PRIVATE_KEY) return;
    ctx.waitUntil(
      ensureRollingPublicAuction(env, { readOnly: false }).catch(() => {
        // Non-fatal cron tick; retried next cycle
      }),
    );
  },
};

async function handleRequest(
  req: Request,
  env: Env,
  ctx: ExecutionContext,
  headers: Record<string, string>,
): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });

  const url = new URL(req.url);
  const dripTbnb = env.GUEST_DRIP_TBNB?.trim() || "0.003";
  const dailyCapCount = Number(env.GUEST_DAILY_CAP_COUNT || 24);
  const ipCooldownSec = Number(env.GUEST_IP_COOLDOWN_SEC || 180);

  if (req.method === "GET" && url.pathname === "/health") {
    const demoCounterparties = env.CORE_SIGNER_PRIVATE_KEY
      ? getDemoCounterpartyAccounts(env).map((a) => a.address)
      : [];
    let faucetBalanceTbnb: number | null = null;
    let signerAddress: Address | null = null;
    if (env.CORE_SIGNER_PRIVATE_KEY) {
      if (cachedHealthBal && Date.now() - cachedHealthBal.ts < 60_000) {
        faucetBalanceTbnb = cachedHealthBal.tbnb;
        signerAddress = cachedHealthBal.addr;
      } else {
        try {
          const { account, publicClient } = getClients(env);
          const bal = await publicClient.getBalance({ address: account.address });
          faucetBalanceTbnb = Number((Number(bal) / 1e18).toFixed(4));
          signerAddress = account.address;
          cachedHealthBal = { ts: Date.now(), tbnb: faucetBalanceTbnb, addr: signerAddress };
        } catch {}
      }
    }
    return new Response(
      JSON.stringify({
        ok: true,
        service: "openbell-sandbox-signer",
        version: WORKER_VERSION,
        chainId: Number(env.CHAIN_ID || 97),
        auction: env.OPENING_AUCTION,
        launcher: env.OPENING_LAUNCHER,
        signerAddress,
        faucetBalanceTbnb,
        lowBalanceWarning: faucetBalanceTbnb !== null ? faucetBalanceTbnb < LOW_FAUCET_WARNING_TBNB : false,
        targetFaucetTbnb: 0.5,
        presets: [9200002, 9200003, 9200004],
        defaults: {
          preparation: DEFAULT_GUEST_PREP_SEC,
          window: DEFAULT_GUEST_WINDOW_SEC,
          rollingWindow: ROLLING_PUBLIC_WINDOW_SEC,
          maxWindow: 3600,
        },
        rollingAuction: {
          enabled: Boolean(env.CORE_SIGNER_PRIVATE_KEY),
          presetId: 9200002,
          windowSec: ROLLING_PUBLIC_WINDOW_SEC,
          cron: "*/55 * * * *",
          minSignerReserveTbnb: 0.035,
        },
        demoCounterparties,
        rateLimitPolicy: "edge-best-effort-per-isolate + cache-api",
        features: [
          "guest-90s-full-round",
          "rolling-3600s-public-auction",
          "demo-counterparty-cobid",
          "auto-settle-kms",
          "auto-reclaim-bond",
          "live-bsc-xray",
          "live-bsc-recent-launches-prefiltered",
        ],
        guestDrip: {
          enabled: Boolean(env.CORE_SIGNER_PRIVATE_KEY),
          amountTbnb: dripTbnb,
          ipCooldownSec,
          maxPerIpPerDay: 3,
          dailyCapCount,
        },
        configured: Boolean(env.CORE_SIGNER_PRIVATE_KEY),
      }),
      { status: 200, headers },
    );
  }

  // Continuous Rolling Public Auction status & on-demand renewal (GET = read-only, POST = ensure live 3600s round)
  if ((req.method === "GET" || req.method === "POST") && url.pathname === "/api/rolling-book") {
    if (!env.CORE_SIGNER_PRIVATE_KEY) {
      return new Response(JSON.stringify({ error: "Sandbox signer secret not configured" }), { status: 503, headers });
    }
    const ensureLive = req.method === "POST" || url.searchParams.get("ensure") === "1";
    const res = await ensureRollingPublicAuction(env, { readOnly: !ensureLive });
    return new Response(
      JSON.stringify({
        ok: true,
        chainId: Number(env.CHAIN_ID || 97),
        presetId: 9200002,
        windowSec: ROLLING_PUBLIC_WINDOW_SEC,
        active: Boolean(res.book),
        reused: res.reused,
        phaseName: res.phaseName,
        nOrders: res.nOrders,
        secondsLeft: res.secondsLeft,
        book: res.book?.book ?? null,
        token: res.book?.token ?? null,
        opensAt: res.book?.opensAt ?? null,
        closeAt: res.book?.closeAt ?? null,
        launchTxHash: res.book?.launchTxHash ?? null,
        reclaimedBonds: res.reclaimedBonds,
        skippedLowBalance: Boolean(res.skippedLowBalance),
      }),
      { status: 200, headers },
    );
  }

  // Public read-only BSC Mainnet Recent Four.meme Launches Feed (cached 90s at Cloudflare edge)
  if (req.method === "GET" && url.pathname === "/api/bsc-recent-launches") {
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const cacheKey = new Request("https://openbell-xray-cache.internal/recent-launches/v1");
    const cache = (caches as unknown as { default?: Cache }).default;
    if (cache && !forceRefresh) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const bodyTxt = await cached.text();
        return new Response(bodyTxt, {
          status: 200,
          headers: { ...headers, "X-OpenBell-Cache": "HIT" },
        });
      }
    }
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    if (!checkRateLimit(`recent:${ip}`, 24)) {
      return new Response(JSON.stringify({ error: "Recent launches rate limit exceeded; retry in 60s." }), {
        status: 429,
        headers,
      });
    }
    try {
      const payload = await fetchBscRecentLaunches(env);
      const bodyStr = JSON.stringify(payload);
      if (cache) {
        ctx.waitUntil(
          cache.put(
            cacheKey,
            new Response(bodyStr, {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": payload.fallback ? "public, max-age=30" : "public, max-age=90",
              },
            }),
          ),
        );
      }
      return new Response(bodyStr, {
        status: 200,
        headers: { ...headers, "X-OpenBell-Cache": payload.fallback ? "FALLBACK" : "MISS" },
      });
    } catch (e) {
      const fallbackPayload = {
        ok: true,
        chainId: 56,
        fallback: true,
        source: "Verified flagship fallback (live BSC RPC temporarily unavailable)",
        warning: e instanceof Error ? e.message.slice(0, 140) : "RPC unavailable",
        latestBlock: null,
        scannedBlocks: 0,
        totalTokenCreatesSeen: 0,
        queryMs: 0,
        updatedAt: new Date().toISOString(),
        launches: FALLBACK_RECENT_LAUNCHES,
        flagshipPresets: FALLBACK_RECENT_LAUNCHES.slice(0, 3),
        ecosystemContext: {
          qbnbNote:
            "Four.meme qBNB (1:1 BNB quantum-resistant wrapper) + $4ZKORE (PrivacyNote) cover signing and wallet privacy; OpenBell closes the opening FCFS pricing gap and is quote-asset agnostic across ERC-7984 wrappers (cWBNB, cBNC4, or future cqBNB).",
        },
      };
      return new Response(JSON.stringify(fallbackPayload), {
        status: 200,
        headers: { ...headers, "X-OpenBell-Cache": "FALLBACK" },
      });
    }
  }

  // Public read-only BSC Mainnet Four.meme Live Snipe X-Ray (cached 10m at Cloudflare edge)
  if (req.method === "GET" && url.pathname === "/api/bsc-xray") {
    const tokenRaw = (url.searchParams.get("token") || "").trim();
    if (!isAddress(tokenRaw) || tokenRaw.toLowerCase() === ZERO_ADDR) {
      return new Response(JSON.stringify({ error: "Provide a valid 0x BSC Mainnet Four.meme token address." }), {
        status: 400,
        headers,
      });
    }
    const tokenAddr = tokenRaw as Address;
    const cbRaw = (url.searchParams.get("createBlock") || "").trim();
    const cbParsed = /^\d{6,12}$/.test(cbRaw) ? Number(cbRaw) : null;
    const cacheKey = new Request(
      `https://openbell-xray-cache.internal/v3/${tokenAddr.toLowerCase()}${cbParsed ? `/${cbParsed}` : ""}`,
    );
    const cache = (caches as unknown as { default?: Cache }).default;
    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const bodyTxt = await cached.text();
        return new Response(bodyTxt, {
          status: 200,
          headers: { ...headers, "X-OpenBell-Cache": "HIT" },
        });
      }
    }
    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    if (!checkRateLimit(`xray:${ip}`, 18)) {
      return new Response(JSON.stringify({ error: "X-Ray rate limit exceeded; retry in 60s." }), {
        status: 429,
        headers,
      });
    }
    try {
      const result = await runBscMainnetXray(env, tokenAddr, cbParsed);
      const bodyStr = JSON.stringify(result);
      if (cache) {
        ctx.waitUntil(
          cache.put(
            cacheKey,
            new Response(bodyStr, {
              status: 200,
              headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=600" },
            }),
          ),
        );
      }
      return new Response(bodyStr, {
        status: 200,
        headers: { ...headers, "X-OpenBell-Cache": "MISS" },
      });
    } catch (e) {
      return new Response(
        JSON.stringify({ error: e instanceof Error ? e.message : "Live BSC X-Ray lookup failed." }),
        { status: 422, headers },
      );
    }
  }

  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!checkRateLimit(ip, Number(env.MAX_REQ_PER_MIN || 30))) {
    return new Response(JSON.stringify({ error: "Rate limit exceeded; retry in 60s." }), { status: 429, headers });
  }
  if (!env.CORE_SIGNER_PRIVATE_KEY) {
    return new Response(JSON.stringify({ error: "Sandbox signer secret not configured" }), { status: 503, headers });
  }

  // 1. Guest drip (0.003 tBNB)
  if (req.method === "POST" && url.pathname === "/api/guest-drip") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
    }
    const addrRaw = String(body.address || "").trim();
    if (!isAddress(addrRaw) || addrRaw.toLowerCase() === ZERO_ADDR) {
      return new Response(JSON.stringify({ error: "address must be a valid non-zero EVM address" }), {
        status: 400,
        headers,
      });
    }
    const targetAddr = addrRaw as Address;
    const targetLower = targetAddr.toLowerCase();
    const today = utcDayKey();
    const now = Date.now();

    if (globalDripDay !== today) {
      globalDripDay = today;
      globalDripCount = 0;
      guestAddrDaily.clear();
    }

    const { account, publicClient, walletClient } = getClients(env);
    const existingBal = await publicClient.getBalance({ address: targetAddr });
    const dripWei = parseEther(dripTbnb);

    if (existingBal >= (dripWei * 8n) / 10n) {
      return new Response(
        JSON.stringify({
          ok: true,
          alreadyFunded: true,
          chainId: Number(env.CHAIN_ID || 97),
          address: targetAddr,
          balanceWei: existingBal.toString(),
          amountTbnb: dripTbnb,
        }),
        { status: 200, headers },
      );
    }

    if (guestAddrDaily.get(targetLower) === today) {
      return new Response(
        JSON.stringify({ error: "This ephemeral address already received a testnet drip today." }),
        { status: 429, headers },
      );
    }
    const lastTs = guestIpLastDrip.get(ip) || 0;
    if (now - lastTs < ipCooldownSec * 1000) {
      const waitSec = Math.ceil((ipCooldownSec * 1000 - (now - lastTs)) / 1000);
      return new Response(
        JSON.stringify({ error: `Guest drip cooldown active (${waitSec}s remaining).` }),
        { status: 429, headers },
      );
    }
    const ipDay = guestIpDailyCount.get(ip);
    const ipCountToday = ipDay && ipDay.day === today ? ipDay.count : 0;
    if (ipCountToday >= 3) {
      return new Response(
        JSON.stringify({ error: "Daily per-IP guest drip limit reached (3/day)." }),
        { status: 429, headers },
      );
    }
    if (globalDripCount >= dailyCapCount) {
      return new Response(
        JSON.stringify({ error: "Daily global testnet drip cap reached; use Recorded Live Run Fallback or connect MetaMask." }),
        { status: 429, headers },
      );
    }

    const signerBal = await publicClient.getBalance({ address: account.address });
    if (signerBal < dripWei + parseEther("0.0005")) {
      return new Response(
        JSON.stringify({ error: "Testnet faucet reserve low; use Recorded Live Run Fallback or connect MetaMask." }),
        { status: 503, headers },
      );
    }

    try {
      const txHash = await walletClient.sendTransaction({
        account,
        to: targetAddr,
        value: dripWei,
        gas: 21_000n,
        gasPrice: await getGasPrice97(publicClient),
      });
      guestIpLastDrip.set(ip, now);
      guestIpDailyCount.set(ip, { day: today, count: ipCountToday + 1 });
      guestAddrDaily.set(targetLower, today);
      globalDripCount += 1;

      return new Response(
        JSON.stringify({
          ok: true,
          alreadyFunded: false,
          chainId: Number(env.CHAIN_ID || 97),
          address: targetAddr,
          amountTbnb: dripTbnb,
          amountWei: dripWei.toString(),
          txHash,
          explorerUrl: `https://testnet.bscscan.com/tx/${txHash}`,
        }),
        { status: 200, headers },
      );
    } catch (e) {
      return new Response(
        JSON.stringify({ error: `Guest drip transfer failed: ${e instanceof Error ? e.message : "RPC error"}` }),
        { status: 502, headers },
      );
    }
  }

  // 2. Guest fast 90-second book (prep=30s, window=90s) + automatic expired bond reclaim
  // Supports readOnly=true for zero-spend live active-book lookup; public forceFresh is disabled.
  if (req.method === "POST" && (url.pathname === "/api/guest-book" || url.pathname === "/api/guest-fast-round")) {
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    try {
      const readOnly = Boolean(body.readOnly);
      const reqWindow = Number(body.window ?? DEFAULT_GUEST_WINDOW_SEC);
      const { book, reused, phaseName, reclaimedBonds } = await ensureActiveGuestBook(env, {
        readOnly,
        windowSec: Number.isFinite(reqWindow) ? reqWindow : DEFAULT_GUEST_WINDOW_SEC,
      });
      if (!book) {
        return new Response(
          JSON.stringify({
            ok: true,
            chainId: Number(env.CHAIN_ID || 97),
            active: false,
            reused: true,
            phaseName: "NONE",
            book: null,
            token: null,
          }),
          { status: 200, headers },
        );
      }
      const [co1, co2] = getDemoCounterpartyAccounts(env);
      return new Response(
        JSON.stringify({
          ok: true,
          chainId: Number(env.CHAIN_ID || 97),
          active: true,
          reused,
          phaseName,
          book: book.book,
          token: book.token,
          opensAt: book.opensAt,
          closeAt: book.closeAt,
          launchTxHash: book.launchTxHash ?? null,
          reclaimedBonds,
          demoCounterparties: [
            { role: "Demo Counterparty #1 (Automated Testnet Wallet)", address: co1.address, lots: 2, limitLevel: 3 },
            { role: "Demo Counterparty #2 (Automated Testnet Wallet)", address: co2.address, lots: 1, limitLevel: 2 },
          ],
        }),
        { status: 200, headers },
      );
    } catch (e) {
      return new Response(
        JSON.stringify({ error: e instanceof Error ? e.message : "Unable to prepare live guest book." }),
        { status: 503, headers },
      );
    }
  }

  // 3. Demo Counterparty co-bidder submission (completes m=3 quorum right after guest submits their real encrypted bid)
  if (req.method === "POST" && url.pathname === "/api/guest-cobid") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
    }
    const bookRaw = String(body.book || "").trim();
    const tokenRaw = String(body.token || "").trim();
    const bidsRaw = Array.isArray(body.bids) ? body.bids : [];
    if (!isAddress(bookRaw) || !isAddress(tokenRaw) || bidsRaw.length !== 2) {
      return new Response(
        JSON.stringify({ error: "book, token, and exactly 2 Demo Counterparty encrypted bids are required." }),
        { status: 400, headers },
      );
    }
    const bookAddr = bookRaw as Address;
    const tokenAddr = tokenRaw as Address;
    const { account: sponsorAcc, publicClient, walletClient: sponsorWc, transport } = getClients(env);

    // Verify book is genuinely registered on OpeningAuction for token and currently OPEN with >= 1 order
    const [regBook, phNum, nOrders, info] = await Promise.all([
      publicClient.readContract({ address: env.OPENING_AUCTION as Address, abi: AUCTION_ABI, functionName: "book", args: [tokenAddr] }),
      publicClient.readContract({ address: env.OPENING_AUCTION as Address, abi: AUCTION_ABI, functionName: "phase", args: [tokenAddr] }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "nOrders" }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "info", args: [1n] }),
    ]);
    if (regBook.toLowerCase() !== bookAddr.toLowerCase()) {
      return new Response(JSON.stringify({ error: "Book address does not match OpeningAuction.book(token)." }), { status: 400, headers });
    }
    const phaseName = AUCTION_PHASES[Number(phNum)] ?? `PHASE_${phNum}`;
    if (phaseName !== "OPEN") {
      return new Response(JSON.stringify({ error: `Book phase is ${phaseName} (must be OPEN for co-bids).` }), { status: 409, headers });
    }
    if (Number(nOrders) >= 3) {
      return new Response(
        JSON.stringify({ ok: true, alreadySatisfied: true, nOrders: Number(nOrders), coBids: [] }),
        { status: 200, headers },
      );
    }
    if (Number(nOrders) < 1) {
      return new Response(
        JSON.stringify({ error: "Submit the guest encrypted bid first so nOrders >= 1 before Demo Counterparty fill." }),
        { status: 400, headers },
      );
    }

    const closeAt = Number(info[1]);
    const ladderId = info[3];
    const [co1, co2] = getDemoCounterpartyAccounts(env);
    const coAccounts = [co1, co2];
    const parsedBids: Array<{ qHandle: Hex; lHandle: Hex; inputProof: Hex }> = [];
    for (let i = 0; i < 2; i++) {
      const bIn = bidsRaw[i] as { address?: string; qHandle?: string; lHandle?: string; inputProof?: string };
      if (
        !bIn?.address ||
        bIn.address.toLowerCase() !== coAccounts[i]!.address.toLowerCase() ||
        !isHex(bIn.qHandle) ||
        !isHex(bIn.lHandle) ||
        !isHex(bIn.inputProof)
      ) {
        return new Response(
          JSON.stringify({ error: `Malformed Demo Counterparty #${i + 1} encrypted payload.` }),
          { status: 400, headers },
        );
      }
      parsedBids.push({
        qHandle: bIn.qHandle as Hex,
        lHandle: bIn.lHandle as Hex,
        inputProof: bIn.inputProof as Hex,
      });
    }

    const gp = await getGasPrice97(publicClient);
    const wrapPerCp = DEMO_CP_WRAP_PER_ROUND_WEI; // 0.0015 tBNB -> 1,500 cWBNB per counterparty per round
    const totalWrapWei = wrapPerCp * 2n;
    const minCoNative = ORDER_FEE_WEI + parseEther("0.0022"); // gas + order fee (wrap is sponsored directly by sponsorAcc)

    // Batch all read state in one multicall/parallel tick to minimize Worker subrequests
    const [
      sponsorNonceStart,
      sponsorWbnbAllow,
      co1Native,
      co2Native,
      co1Op,
      co2Op,
      co1NonceStart,
      co2NonceStart,
    ] = await Promise.all([
      publicClient.getTransactionCount({ address: sponsorAcc.address, blockTag: "pending" }),
      publicClient.readContract({
        address: env.WBNB_97 as Address,
        abi: WBNB_ABI,
        functionName: "allowance",
        args: [sponsorAcc.address, CWBNB_97],
      }),
      publicClient.getBalance({ address: co1.address }),
      publicClient.getBalance({ address: co2.address }),
      publicClient.readContract({ address: CWBNB_97, abi: CWBNB_ABI, functionName: "isOperator", args: [co1.address, bookAddr] }),
      publicClient.readContract({ address: CWBNB_97, abi: CWBNB_ABI, functionName: "isOperator", args: [co2.address, bookAddr] }),
      publicClient.getTransactionCount({ address: co1.address, blockTag: "pending" }),
      publicClient.getTransactionCount({ address: co2.address, blockTag: "pending" }),
    ]);

    // Pipeline all sponsor prep txs with sequential nonces:
    // 1) WBNB.deposit(0.003) -> 2) one-time WBNB.approve(maxUint256) -> 3) CWBNB.wrap(co1, 0.0015) -> 4) CWBNB.wrap(co2, 0.0015)
    // -> 5) native gas top-ups for co1/co2 if needed.
    // Waiting only on the final sponsor tx guarantees all prior sponsor nonces have mined (cuts subrequests 4x!).
    let sponsorNonce = sponsorNonceStart;
    await sponsorWc.sendTransaction({
      account: sponsorAcc,
      to: env.WBNB_97 as Address,
      value: totalWrapWei,
      gas: 80_000n,
      gasPrice: gp,
      nonce: sponsorNonce++,
      data: encodeFunctionData({ abi: WBNB_ABI, functionName: "deposit" }),
    });
    if (sponsorWbnbAllow < totalWrapWei) {
      await sponsorWc.sendTransaction({
        account: sponsorAcc,
        to: env.WBNB_97 as Address,
        gas: 80_000n,
        gasPrice: gp,
        nonce: sponsorNonce++,
        data: encodeFunctionData({ abi: WBNB_ABI, functionName: "approve", args: [CWBNB_97, maxUint256] }),
      });
    }
    const wrapHash1 = await sponsorWc.sendTransaction({
      account: sponsorAcc,
      to: CWBNB_97,
      gas: 1_500_000n,
      gasPrice: gp,
      nonce: sponsorNonce++,
      data: encodeFunctionData({ abi: CWBNB_ABI, functionName: "wrap", args: [co1.address, wrapPerCp] }),
    });
    let lastSponsorHash = await sponsorWc.sendTransaction({
      account: sponsorAcc,
      to: CWBNB_97,
      gas: 1_500_000n,
      gasPrice: gp,
      nonce: sponsorNonce++,
      data: encodeFunctionData({ abi: CWBNB_ABI, functionName: "wrap", args: [co2.address, wrapPerCp] }),
    });
    const wrapHash2 = lastSponsorHash;

    const coNatives = [co1Native, co2Native];
    for (let i = 0; i < 2; i++) {
      if (coNatives[i]! < minCoNative) {
        const topup = minCoNative - coNatives[i]! + parseEther("0.001");
        lastSponsorHash = await sponsorWc.sendTransaction({
          account: sponsorAcc,
          to: coAccounts[i]!.address,
          value: topup,
          gas: 21_000n,
          gasPrice: gp,
          nonce: sponsorNonce++,
        });
      }
    }

    await assertReceiptSuccess(publicClient, lastSponsorHash, "Sponsor Demo Counterparty funding/wrap", 45_000);
    // Verify both cWBNB wrap receipts succeeded (already mined due to strict nonce ordering)
    const [wRcpt1, wRcpt2] = await Promise.all([
      publicClient.getTransactionReceipt({ hash: wrapHash1 }),
      lastSponsorHash === wrapHash2 ? Promise.resolve({ status: "success" as const }) : publicClient.getTransactionReceipt({ hash: wrapHash2 }),
    ]);
    if (wRcpt1.status !== "success" || wRcpt2.status !== "success") {
      throw new Error(`Demo Counterparty cWBNB wrap reverted (${wrapHash1} / ${wrapHash2}).`);
    }

    // Pipeline setOperator (if needed) + submitBuy for BOTH Demo Counterparties in parallel
    const coOps = [co1Op, co2Op];
    const coNonces = [co1NonceStart, co2NonceStart];
    const bidHashes = await Promise.all(
      [0, 1].map(async (i) => {
        const coAcc = coAccounts[i]!;
        const coWc = createWalletClient({ account: coAcc, chain: bscTestnet, transport });
        let nonce = coNonces[i]!;
        if (!coOps[i]) {
          await coWc.sendTransaction({
            account: coAcc,
            to: CWBNB_97,
            gas: 120_000n,
            gasPrice: gp,
            nonce: nonce++,
            data: encodeFunctionData({ abi: CWBNB_ABI, functionName: "setOperator", args: [bookAddr, closeAt + 3600] }),
          });
        }
        return coWc.sendTransaction({
          account: coAcc,
          to: bookAddr,
          value: ORDER_FEE_WEI,
          gas: 7_200_000n,
          gasPrice: gp,
          nonce: nonce++,
          data: encodeFunctionData({
            abi: BOOK_ABI,
            functionName: "submitBuy",
            args: [ladderId, 1n, parsedBids[i]!.qHandle, parsedBids[i]!.lHandle, parsedBids[i]!.inputProof],
          }),
        });
      }),
    );

    await Promise.all([
      assertReceiptSuccess(publicClient, bidHashes[0], "Demo Counterparty #1 submitBuy", 45_000),
      assertReceiptSuccess(publicClient, bidHashes[1], "Demo Counterparty #2 submitBuy", 45_000),
    ]);

    const coBidResults = [0, 1].map((i) => ({
      role: `Demo Counterparty #${i + 1} (Automated Testnet Wallet)`,
      address: coAccounts[i]!.address,
      txHash: bidHashes[i]!,
      explorerUrl: `https://testnet.bscscan.com/tx/${bidHashes[i]!}`,
    }));

    const finalOrders = Number(await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "nOrders" }));
    return new Response(
      JSON.stringify({
        ok: true,
        book: bookAddr,
        token: tokenAddr,
        nOrders: finalOrders,
        closeAt,
        coBids: coBidResults,
      }),
      { status: 200, headers },
    );
  }

  // 4. Idempotent stepper keeper: clearStep -> KMS #1 settle -> requestUnwrap -> KMS #2 finalizeUnwrap -> execute -> claim -> reclaim bond
  if (req.method === "POST" && url.pathname === "/api/guest-settle") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
    }
    const bookRaw = String(body.book || "").trim();
    const tokenRaw = String(body.token || "").trim();
    const kmsJobIdIn = typeof body.kmsJobId === "string" && body.kmsJobId ? body.kmsJobId : null;
    if (!isAddress(bookRaw) || !isAddress(tokenRaw)) {
      return new Response(JSON.stringify({ error: "book and token addresses are required." }), { status: 400, headers });
    }
    const bookAddr = bookRaw as Address;
    const tokenAddr = tokenRaw as Address;
    const { account, publicClient, walletClient } = getClients(env);

    const [regBook, phNum, info, nOrdersBig] = await Promise.all([
      publicClient.readContract({ address: env.OPENING_AUCTION as Address, abi: AUCTION_ABI, functionName: "book", args: [tokenAddr] }),
      publicClient.readContract({ address: env.OPENING_AUCTION as Address, abi: AUCTION_ABI, functionName: "phase", args: [tokenAddr] }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "info", args: [1n] }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "nOrders" }),
    ]);
    if (regBook.toLowerCase() !== bookAddr.toLowerCase()) {
      return new Response(JSON.stringify({ error: "Invalid book/token pair." }), { status: 400, headers });
    }

    const phaseName = AUCTION_PHASES[Number(phNum)] ?? `PHASE_${phNum}`;
    const closeAt = Number(info[1]);
    const nOrders = Number(nOrdersBig);
    const blk = await publicClient.getBlock();
    const chainNow = Number(blk.timestamp);
    const gp = await getGasPrice97(publicClient);

    if (phaseName === "PREPARING" || (phaseName === "OPEN" && chainNow <= closeAt)) {
      return new Response(
        JSON.stringify({
          ok: true,
          done: false,
          waiting: true,
          phaseName,
          secondsLeft: Math.max(1, closeAt - chainNow + 2),
          nOrders,
        }),
        { status: 200, headers },
      );
    }

    // Step A: clearStep (run up to 2 steps per HTTP request to stay well within Worker subrequest limits)
    if (phaseName === "OPEN" || phaseName === "CLEARING") {
      const clearTxs: Hex[] = [];
      let curPhase = phaseName;
      for (let i = 0; i < 2; i++) {
        const h = await walletClient.sendTransaction({
          account,
          to: bookAddr,
          gas: 8_000_000n,
          gasPrice: gp,
          data: encodeFunctionData({ abi: BOOK_ABI, functionName: "clearStep", args: [1n] }),
        });
        await assertReceiptSuccess(publicClient, h, "clearStep(1)", 45_000);
        clearTxs.push(h);
        const nextPh = Number(
          await publicClient.readContract({
            address: env.OPENING_AUCTION as Address,
            abi: AUCTION_ABI,
            functionName: "phase",
            args: [tokenAddr],
          }),
        );
        curPhase = AUCTION_PHASES[nextPh] ?? `PHASE_${nextPh}`;
        if (curPhase !== "CLEARING") break;
      }
      return new Response(
        JSON.stringify({ ok: true, done: false, phaseName: curPhase, action: "clearStep", txs: clearTxs, nOrders }),
        { status: 200, headers },
      );
    }

    // Step B: DECRYPTING -> Zama Relayer v2 KMS #1 -> settle(1)
    if (phaseName === "DECRYPTING") {
      const handles = await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "handles", args: [1n] });
      const dec = await pollZamaRelayerPublicDecrypt(publicClient, handles, kmsJobIdIn, 12_000);
      if (!dec.ready) {
        return new Response(
          JSON.stringify({
            ok: true,
            done: false,
            phaseName: "DECRYPTING",
            action: "kms_settle_polling",
            kmsJobId: dec.jobId,
          }),
          { status: 200, headers },
        );
      }
      const [okFlag, kStar, vol, buyersRationed, priority, level] = decodeAbiParameters(
        [{ type: "bool" }, { type: "uint8" }, { type: "uint64" }, { type: "bool" }, { type: "uint64" }, { type: "uint64" }],
        dec.cleartexts,
      );
      const h = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 2_500_000n,
        gasPrice: gp,
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "settle", args: [1n, dec.cleartexts, dec.proof] }),
      });
      await assertReceiptSuccess(publicClient, h, "settle(1)", 45_000);
      const nextPh = Number(
        await publicClient.readContract({
          address: env.OPENING_AUCTION as Address,
          abi: AUCTION_ABI,
          functionName: "phase",
          args: [tokenAddr],
        }),
      );
      return new Response(
        JSON.stringify({
          ok: true,
          done: false,
          phaseName: AUCTION_PHASES[nextPh] ?? `PHASE_${nextPh}`,
          action: "settle",
          txHash: h,
          clearedTuple: {
            ok: okFlag,
            k: Number(kStar),
            volume: Number(vol),
            buyersRationed,
            priority: Number(priority),
            level: Number(level),
          },
        }),
        { status: 200, headers },
      );
    }

    // Step C: PRICED -> requestUnwrap()
    if (phaseName === "PRICED") {
      const h = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 3_000_000n,
        gasPrice: gp,
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "requestUnwrap" }),
      });
      await assertReceiptSuccess(publicClient, h, "requestUnwrap()", 45_000);
      return new Response(
        JSON.stringify({ ok: true, done: false, phaseName: "UNWRAP_REQUESTED", action: "requestUnwrap", txHash: h }),
        { status: 200, headers },
      );
    }

    // Step D: UNWRAP_REQUESTED -> Zama Relayer v2 KMS #2 -> finalizeUnwrap(proof)
    if (phaseName === "UNWRAP_REQUESTED") {
      const reqId = await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "requestId" });
      const dec = await pollZamaRelayerPublicDecrypt(publicClient, [reqId], kmsJobIdIn, 12_000);
      if (!dec.ready) {
        return new Response(
          JSON.stringify({
            ok: true,
            done: false,
            phaseName: "UNWRAP_REQUESTED",
            action: "kms_unwrap_polling",
            kmsJobId: dec.jobId,
          }),
          { status: 200, headers },
        );
      }
      const h = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 2_500_000n,
        gasPrice: gp,
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "finalizeUnwrap", args: [dec.proof] }),
      });
      await assertReceiptSuccess(publicClient, h, "finalizeUnwrap()", 45_000);
      return new Response(
        JSON.stringify({ ok: true, done: false, phaseName: "UNWRAPPED", action: "finalizeUnwrap", txHash: h }),
        { status: 200, headers },
      );
    }

    // Step E: UNWRAPPED -> execute() [Rings the Bell on OpenFourCore.buy!]
    if (phaseName === "UNWRAPPED") {
      const h = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 4_500_000n,
        gasPrice: gp,
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "execute" }),
      });
      await assertReceiptSuccess(publicClient, h, "execute()", 45_000);
      const [postPhNum, spentWei, costUnits, resTuple] = await Promise.all([
        publicClient.readContract({ address: env.OPENING_AUCTION as Address, abi: AUCTION_ABI, functionName: "phase", args: [tokenAddr] }),
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "spentWei" }),
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "cost" }),
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "result", args: [1n] }),
      ]);
      const postPhase = AUCTION_PHASES[Number(postPhNum)] ?? "EXECUTED";
      return new Response(
        JSON.stringify({
          ok: true,
          done: false,
          phaseName: postPhase,
          action: "execute",
          txHash: h,
          spentWei: spentWei.toString(),
          chargedUnits: Number(costUnits),
          clearedTuple: {
            ok: resTuple.ok,
            k: Number(resTuple.k),
            volume: Number(resTuple.volume),
          },
        }),
        { status: 200, headers },
      );
    }

    // Step F: EXECUTED -> prepareClaim + single-order claim([i]) for all unclaimed orders (up to 6) + reclaim bond
    if (phaseName === "EXECUTED") {
      const claimTxs: Array<{ orderId: number; prepareTx: Hex; claimTx: Hex }> = [];
      const maxToProcess = Math.min(nOrders, 6);
      let processedThisCall = 0;
      let remainingUnclaimed = 0;

      for (let i = 0; i < maxToProcess; i++) {
        const rec = await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "receipt", args: [BigInt(i)] });
        if (rec.claimed) continue;
        if (processedThisCall >= 1) {
          remainingUnclaimed++;
          continue;
        }
        const nonceStart = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
        const hp = await walletClient.sendTransaction({
          account,
          to: bookAddr,
          gas: 6_000_000n,
          gasPrice: gp,
          nonce: nonceStart,
          data: encodeFunctionData({ abi: BOOK_ABI, functionName: "prepareClaim", args: [BigInt(i)] }),
        });
        await assertReceiptSuccess(publicClient, hp, `prepareClaim(${i})`, 45_000);
        const hc = await walletClient.sendTransaction({
          account,
          to: bookAddr,
          gas: 8_000_000n,
          gasPrice: gp,
          nonce: nonceStart + 1,
          data: encodeFunctionData({ abi: BOOK_ABI, functionName: "claim", args: [[BigInt(i)]] }),
        });
        await assertReceiptSuccess(publicClient, hc, `claim([${i}])`, 45_000);
        claimTxs.push({ orderId: i, prepareTx: hp, claimTx: hc });
        processedThisCall++;
      }

      if (remainingUnclaimed > 0) {
        return new Response(
          JSON.stringify({
            ok: true,
            done: false,
            phaseName: "EXECUTED",
            action: "claim_batch",
            claimTxs,
            remainingUnclaimed,
          }),
          { status: 200, headers },
        );
      }

      // All claimed! Reclaim 0.005 tBNB launch bond & keeper credits cleanly
      const reclaim = await tryReclaimBookBond(env, bookAddr, tokenAddr);
      const [spentWei, costUnits, resTuple] = await Promise.all([
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "spentWei" }),
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "cost" }),
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "result", args: [1n] }),
      ]);
      const vol = Number(resTuple.volume);
      const charged = Number(costUnits);
      return new Response(
        JSON.stringify({
          ok: true,
          done: true,
          phaseName: "EXECUTED",
          action: "complete",
          claimTxs,
          reclaimTx: reclaim.txHash ?? null,
          summary: {
            bidders: nOrders,
            clearedLots: vol,
            clearingTierK: Number(resTuple.k),
            spentWei: spentWei.toString(),
            chargedUnits: charged,
            uniformAvgUnitsPerLot: vol > 0 ? Number((charged / vol).toFixed(2)) : 0,
            intraBatchSpreadPct: 0,
          },
        }),
        { status: 200, headers },
      );
    }

    // Step G: REFUNDING -> ensure engine aborted if expired -> claimRefund + reclaim bond
    if (phaseName === "REFUNDING") {
      const engineState = Number(info[0]);
      const deadlineSec = Number(await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "deadline" }));
      let abortTx: Hex | null = null;
      if (engineState !== ENGINE_STATE.REFUNDING && chainNow > closeAt + deadlineSec) {
        const ha = await walletClient.sendTransaction({
          account,
          to: bookAddr,
          gas: 1_200_000n,
          gasPrice: gp,
          data: encodeFunctionData({ abi: BOOK_ABI, functionName: "abort", args: [1n] }),
        });
        await assertReceiptSuccess(publicClient, ha, "abort(1)", 45_000);
        abortTx = ha;
      }

      const refundTxs: Hex[] = [];
      for (let i = 0; i < Math.min(nOrders, 6); i++) {
        const rec = await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "receipt", args: [BigInt(i)] });
        if (rec.claimed) continue;
        const hr = await walletClient.sendTransaction({
          account,
          to: bookAddr,
          gas: 4_000_000n,
          gasPrice: gp,
          data: encodeFunctionData({ abi: BOOK_ABI, functionName: "claimRefund", args: [BigInt(i)] }),
        });
        await assertReceiptSuccess(publicClient, hr, `claimRefund(${i})`, 45_000);
        refundTxs.push(hr);
      }
      const reclaim = await tryReclaimBookBond(env, bookAddr, tokenAddr);
      const refundReason =
        abortTx !== null || chainNow > closeAt + deadlineSec
          ? "expired (> closeAt + 1800s)"
          : "sub-quorum (< 3 funded bids)";
      return new Response(
        JSON.stringify({
          ok: true,
          done: true,
          refunded: true,
          refundReason,
          phaseName: "REFUNDING",
          abortTx,
          refundTxs,
          reclaimTx: reclaim.txHash ?? null,
        }),
        { status: 200, headers },
      );
    }

    return new Response(
      JSON.stringify({ ok: true, done: false, phaseName, nOrders }),
      { status: 200, headers },
    );
  }

  // 5. Explicit bond reclaim endpoint for any expired/settled OpenBell OpeningBook
  if (req.method === "POST" && url.pathname === "/api/reclaim-bond") {
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    if (body.book !== undefined) {
      if (typeof body.book !== "string" || !isAddress(body.book) || body.book.toLowerCase() === ZERO_ADDR) {
        return new Response(JSON.stringify({ error: "book must be a valid non-zero EVM address." }), {
          status: 400,
          headers,
        });
      }
      const res = await tryReclaimBookBond(env, body.book as Address);
      if (res.invalidBook) {
        return new Response(JSON.stringify({ error: res.reason || "Book is not registered on OpeningAuction." }), {
          status: 400,
          headers,
        });
      }
      return new Response(JSON.stringify({ ok: true, ...res }), { status: 200, headers });
    }
    const swept = await sweepTrackedExpiredBonds(env);
    return new Response(JSON.stringify({ ok: true, sweptTxs: swept }), { status: 200, headers });
  }

  // 6. Standard custom launch signing (/api/sign-launch)
  if (req.method !== "POST" || url.pathname !== "/api/sign-launch") {
    return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
  }

  const expectedPayer = String(body.expectedPayer || "").trim();
  if (!isAddress(expectedPayer) || expectedPayer.toLowerCase() === ZERO_ADDR) {
    return new Response(JSON.stringify({ error: "expectedPayer must be a valid non-zero EVM address" }), {
      status: 400,
      headers,
    });
  }

  const presetId = Number(body.presetId ?? 9200002);
  if (presetId !== 9200002 && presetId !== 9200003) {
    return new Response(JSON.stringify({ error: "Unsupported presetId (allowed: 9200002, 9200003)" }), {
      status: 400,
      headers,
    });
  }

  const preparation = Math.floor(Number(body.preparation ?? DEFAULT_GUEST_PREP_SEC));
  const windowSec = Math.floor(Number(body.window ?? DEFAULT_GUEST_WINDOW_SEC));
  if (
    !Number.isFinite(preparation) ||
    !Number.isFinite(windowSec) ||
    preparation < 30 ||
    preparation > 3600 ||
    windowSec < 30 ||
    windowSec > 3600
  ) {
    return new Response(JSON.stringify({ error: "preparation and window must be in [30, 3600]" }), {
      status: 400,
      headers,
    });
  }

  const name = String(body.name || "OpenBell Sandbox").trim().slice(0, 32) || "OpenBell Sandbox";
  const symbol =
    String(body.symbol || "OBSB")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 10) || "OBSB";

  try {
    const signed = await buildSignedLaunchPayload(env, {
      expectedPayer: expectedPayer as Address,
      presetId: presetId as 9200002 | 9200003,
      preparation,
      windowSec,
      name,
      symbol,
    });
    return new Response(
      JSON.stringify({
        chainId: signed.chainId,
        presetId,
        launcher: env.OPENING_LAUNCHER,
        auction: env.OPENING_AUCTION,
        expectedPayer,
        requestId: signed.requestId.toString(),
        validTimestamp: Number(signed.validTimestamp),
        preparation,
        window: windowSec,
        createArgs: signed.createArgs,
        signature: signed.signature,
        supplyTable: signed.supplyTable,
      }),
      { status: 200, headers },
    );
  } catch {
    return new Response(JSON.stringify({ error: "Sandbox signing failed" }), { status: 500, headers });
  }
}
