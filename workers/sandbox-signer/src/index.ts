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
  parseAbi,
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

const WORKER_VERSION = "5.1.0";
const DEFAULT_GUEST_PREP_SEC = 30;
const DEFAULT_GUEST_WINDOW_SEC = 90;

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
const MIN_GAS_PRICE_97 = 200_000_000n; // 0.2 gwei (fast inclusion on public Chain-97 RPCs)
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
const trackedBondBooks = new Map<string, CachedGuestBook>();
let guestBookLaunchLock: Promise<CachedGuestBook> | null = null;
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
    http(primary, { timeout: 15_000, retryCount: 1 }),
    http(FALLBACK_RPC_97, { timeout: 15_000, retryCount: 1 }),
    http(FALLBACK_RPC_97_B, { timeout: 15_000, retryCount: 1 }),
  ]);
}

function getClients(env: Env) {
  const account = getSignerAccount(env);
  const transport = getTestnetTransport(env);
  const publicClient = createPublicClient({ chain: bscTestnet, transport, pollingInterval: 4_000 });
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

async function tryReclaimBookBond(
  env: Env,
  bookAddr: Address,
  tokenAddr?: Address,
): Promise<{ reclaimed: boolean; txHash?: Hex; reason?: string }> {
  const { account, publicClient, walletClient } = getClients(env);
  try {
    const tok =
      tokenAddr ??
      ((await publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "token" })) as Address);
    const [phaseNum, info, credits] = await Promise.all([
      publicClient.readContract({ address: env.OPENING_AUCTION as Address, abi: AUCTION_ABI, functionName: "phase", args: [tok] }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "info", args: [1n] }),
      publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "credits", args: [account.address] }),
    ]);
    const phaseName = AUCTION_PHASES[Number(phaseNum)] ?? "";
    const closeAt = Number(info[1]);
    const nowSec = Math.floor(Date.now() / 1000);

    // If strict expiry (> closeAt + 1800s) has passed and book is still stuck pre-terminal, abort(1) first to credit bond
    if (phaseName !== "EXECUTED" && phaseName !== "REFUNDING" && nowSec > closeAt + 1805) {
      const abortHash = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 1_200_000n,
        gasPrice: await getGasPrice97(publicClient),
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "abort", args: [1n] }),
      });
      await publicClient.waitForTransactionReceipt({ hash: abortHash, timeout: 30_000 });
    }

    const updatedCredits =
      credits > 0n
        ? credits
        : await publicClient.readContract({
            address: bookAddr,
            abi: BOOK_ABI,
            functionName: "credits",
            args: [account.address],
          });

    if (updatedCredits > 0n) {
      const wHash = await walletClient.sendTransaction({
        account,
        to: bookAddr,
        gas: 200_000n,
        gasPrice: await getGasPrice97(publicClient),
        data: encodeFunctionData({ abi: BOOK_ABI, functionName: "withdraw", args: [account.address] }),
      });
      await publicClient.waitForTransactionReceipt({ hash: wHash, timeout: 30_000 });
      trackedBondBooks.delete(bookAddr.toLowerCase());
      return { reclaimed: true, txHash: wHash };
    }
    if (phaseName === "EXECUTED" || phaseName === "REFUNDING") {
      trackedBondBooks.delete(bookAddr.toLowerCase());
    }
    return { reclaimed: false, reason: `credits=0 (phase=${phaseName})` };
  } catch (e) {
    return { reclaimed: false, reason: e instanceof Error ? e.message.slice(0, 120) : "reclaim error" };
  }
}

async function sweepTrackedExpiredBonds(env: Env): Promise<string[]> {
  const reclaimedTxs: string[] = [];
  const entries = [...trackedBondBooks.values()].slice(0, 4);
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
  opts?: { forceFresh?: boolean; windowSec?: number },
): Promise<{ book: CachedGuestBook; reused: boolean; phaseName: string; reclaimedBonds: string[] }> {
  const { account, publicClient, walletClient } = getClients(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const targetWindow = Math.max(60, Math.min(180, Math.floor(opts?.windowSec ?? DEFAULT_GUEST_WINDOW_SEC)));

  if (!opts?.forceFresh && cachedGuestBook && cachedGuestBook.closeAt > nowSec + 35) {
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
      // Fall through to launch a fresh fast guest book
    }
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

  // Reclaim any expired / settled launch bonds before spending 0.005 tBNB on a new book
  const reclaimedBonds = await sweepTrackedExpiredBonds(env);

  const today = utcDayKey();
  if (guestBookDay !== today) {
    guestBookDay = today;
    guestBookDailyLaunches = 0;
  }
  if (guestBookDailyLaunches >= 24) {
    throw new Error("Daily shared guest book cap reached (24/day). Use Recorded Live Run Fallback or connect MetaMask.");
  }
  if (!opts?.forceFresh && Date.now() - lastGuestBookLaunchMs < 25_000 && cachedGuestBook) {
    return { book: cachedGuestBook, reused: true, phaseName: "PREPARING", reclaimedBonds };
  }

  guestBookLaunchLock = (async () => {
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

    const rcpt = await publicClient.waitForTransactionReceipt({ hash, timeout: 45_000 });
    if (rcpt.status !== "success") {
      throw new Error(`Guest book launch tx reverted on-chain (${hash}).`);
    }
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
      reused: false,
      phaseName: Math.floor(Date.now() / 1000) >= launched.opensAt ? "OPEN" : "PREPARING",
      reclaimedBonds,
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

// =========================================================================
// Live BSC Mainnet Four.meme / OpenFour Snipe X-Ray (GET /api/bsc-xray?token=0x...)
// =========================================================================
async function runBscMainnetXray(env: Env, tokenAddr: Address) {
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
  let knownCreateBlock: bigint | null = known ? BigInt(known.createBlock) : null;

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
      pc56
        .getLogs({
          address: contractAddr,
          fromBlock,
          toBlock,
          ...(isOpenFour ? { topics: [null, tokTopic] } : {}),
        })
        .catch(() => []),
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
  const extAvgPrice = extTok > 0 ? extCost / extTok : maxPrice;
  const extToDevRatio = devAvgPrice > 0 && extTok > 0 ? extAvgPrice / devAvgPrice : fcfsMaxToMinRatio;

  const orderingRentQuote = buys.reduce(
    (s, b) => (b.unitPrice > uniformPrice ? s + (b.unitPrice - uniformPrice) * b.tokens : s),
    0,
  );
  const rentPctOfVolume = totalCostQuote > 0 ? (orderingRentQuote / totalCostQuote) * 100 : 0;
  const retailSavingPct =
    extAvgPrice > 0 && uniformPrice > 0 && extAvgPrice > uniformPrice
      ? ((extAvgPrice - uniformPrice) / extAvgPrice) * 100
      : 0;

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
      extToDevRatio: Number(extToDevRatio.toFixed(3)),
      retailOverpaySavedPct: Number(retailSavingPct.toFixed(1)),
      openBellIntraBatchSpreadPct: 0,
    },
    priceSeries,
  };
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
    return new Response(
      JSON.stringify({
        ok: true,
        service: "openbell-sandbox-signer",
        version: WORKER_VERSION,
        chainId: Number(env.CHAIN_ID || 97),
        auction: env.OPENING_AUCTION,
        launcher: env.OPENING_LAUNCHER,
        presets: [9200002, 9200003],
        defaults: {
          preparation: DEFAULT_GUEST_PREP_SEC,
          window: DEFAULT_GUEST_WINDOW_SEC,
          maxWindow: 3600,
        },
        demoCounterparties,
        rateLimitPolicy: "edge-best-effort-per-isolate + cache-api",
        features: [
          "guest-90s-full-round",
          "demo-counterparty-cobid",
          "auto-settle-kms",
          "auto-reclaim-bond",
          "live-bsc-xray",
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
    const cacheKey = new Request(`https://openbell-xray-cache.internal/v1/${tokenAddr.toLowerCase()}`);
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
      const result = await runBscMainnetXray(env, tokenAddr);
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
  if (req.method === "POST" && (url.pathname === "/api/guest-book" || url.pathname === "/api/guest-fast-round")) {
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    try {
      const forceFresh = Boolean(body.forceFresh);
      const reqWindow = Number(body.window ?? DEFAULT_GUEST_WINDOW_SEC);
      const { book, reused, phaseName, reclaimedBonds } = await ensureActiveGuestBook(env, {
        forceFresh,
        windowSec: Number.isFinite(reqWindow) ? reqWindow : DEFAULT_GUEST_WINDOW_SEC,
      });
      const [co1, co2] = getDemoCounterpartyAccounts(env);
      return new Response(
        JSON.stringify({
          ok: true,
          chainId: Number(env.CHAIN_ID || 97),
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
    const gp = await getGasPrice97(publicClient);
    const coBidResults: Array<{ role: string; address: Address; txHash: Hex; explorerUrl: string }> = [];

    // Pre-fetch sponsor nonce once so funding both Demo Counterparties never collides
    let sponsorNonce = await publicClient.getTransactionCount({ address: sponsorAcc.address, blockTag: "pending" });

    for (let i = 0; i < 2; i++) {
      const bIn = bidsRaw[i] as { address?: string; qHandle?: string; lHandle?: string; inputProof?: string };
      const coAcc = coAccounts[i];
      if (
        !bIn?.address ||
        bIn.address.toLowerCase() !== coAcc.address.toLowerCase() ||
        !isHex(bIn.qHandle) ||
        !isHex(bIn.lHandle) ||
        !isHex(bIn.inputProof)
      ) {
        return new Response(
          JSON.stringify({ error: `Malformed Demo Counterparty #${i + 1} encrypted payload.` }),
          { status: 400, headers },
        );
      }

      const coWc = createWalletClient({ account: coAcc, chain: bscTestnet, transport });
      const [nativeBal, encBal, isOp, coStartNonce] = await Promise.all([
        publicClient.getBalance({ address: coAcc.address }),
        publicClient.readContract({ address: CWBNB_97, abi: CWBNB_ABI, functionName: "confidentialBalanceOf", args: [coAcc.address] }),
        publicClient.readContract({ address: CWBNB_97, abi: CWBNB_ABI, functionName: "isOperator", args: [coAcc.address, bookAddr] }),
        publicClient.getTransactionCount({ address: coAcc.address, blockTag: "pending" }),
      ]);
      let coNonce = coStartNonce;

      const minNative = encBal === ZERO_BYTES32 ? parseEther("0.0055") : parseEther("0.0018");
      if (nativeBal < minNative) {
        const topup = minNative - nativeBal + parseEther("0.0012");
        const hFund = await sponsorWc.sendTransaction({
          account: sponsorAcc,
          to: coAcc.address,
          value: topup,
          gas: 21_000n,
          gasPrice: gp,
          nonce: sponsorNonce++,
        });
        await publicClient.waitForTransactionReceipt({ hash: hFund, timeout: 30_000 });
      }

      // Pipeline wrap + setOperator with explicit sequential nonces, waiting only on the final prep tx (cuts Worker subrequests 4x!)
      let lastPrepHash: Hex | null = null;
      if (encBal === ZERO_BYTES32) {
        const wrapAmt = parseEther("0.003"); // 3,000 cWBNB units (reusable across multiple guest rounds)
        await coWc.sendTransaction({
          account: coAcc,
          to: env.WBNB_97 as Address,
          value: wrapAmt,
          gas: 80_000n,
          gasPrice: gp,
          nonce: coNonce++,
          data: encodeFunctionData({ abi: WBNB_ABI, functionName: "deposit" }),
        });
        await coWc.sendTransaction({
          account: coAcc,
          to: env.WBNB_97 as Address,
          gas: 80_000n,
          gasPrice: gp,
          nonce: coNonce++,
          data: encodeFunctionData({ abi: WBNB_ABI, functionName: "approve", args: [CWBNB_97, wrapAmt] }),
        });
        lastPrepHash = await coWc.sendTransaction({
          account: coAcc,
          to: CWBNB_97,
          gas: 1_500_000n,
          gasPrice: gp,
          nonce: coNonce++,
          data: encodeFunctionData({ abi: CWBNB_ABI, functionName: "wrap", args: [coAcc.address, wrapAmt] }),
        });
      }

      if (!isOp) {
        lastPrepHash = await coWc.sendTransaction({
          account: coAcc,
          to: CWBNB_97,
          gas: 120_000n,
          gasPrice: gp,
          nonce: coNonce++,
          data: encodeFunctionData({ abi: CWBNB_ABI, functionName: "setOperator", args: [bookAddr, closeAt + 3600] }),
        });
      }

      if (lastPrepHash) {
        await publicClient.waitForTransactionReceipt({ hash: lastPrepHash, timeout: 45_000 });
      }

      const hBid = await coWc.sendTransaction({
        account: coAcc,
        to: bookAddr,
        value: ORDER_FEE_WEI,
        gas: 7_200_000n,
        gasPrice: gp,
        nonce: coNonce++,
        data: encodeFunctionData({
          abi: BOOK_ABI,
          functionName: "submitBuy",
          args: [ladderId, 1n, bIn.qHandle as Hex, bIn.lHandle as Hex, bIn.inputProof as Hex],
        }),
      });
      await publicClient.waitForTransactionReceipt({ hash: hBid, timeout: 45_000 });
      coBidResults.push({
        role: `Demo Counterparty #${i + 1} (Automated Testnet Wallet)`,
        address: coAcc.address,
        txHash: hBid,
        explorerUrl: `https://testnet.bscscan.com/tx/${hBid}`,
      });
    }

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
        await publicClient.waitForTransactionReceipt({ hash: h, timeout: 45_000 });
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
      await publicClient.waitForTransactionReceipt({ hash: h, timeout: 45_000 });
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
      await publicClient.waitForTransactionReceipt({ hash: h, timeout: 45_000 });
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
      await publicClient.waitForTransactionReceipt({ hash: h, timeout: 45_000 });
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
      await publicClient.waitForTransactionReceipt({ hash: h, timeout: 45_000 });
      const [spentWei, costUnits, resTuple] = await Promise.all([
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "spentWei" }),
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "cost" }),
        publicClient.readContract({ address: bookAddr, abi: BOOK_ABI, functionName: "result", args: [1n] }),
      ]);
      return new Response(
        JSON.stringify({
          ok: true,
          done: false,
          phaseName: "EXECUTED",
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
        await publicClient.waitForTransactionReceipt({ hash: hp, timeout: 45_000 });
        const hc = await walletClient.sendTransaction({
          account,
          to: bookAddr,
          gas: 8_000_000n,
          gasPrice: gp,
          nonce: nonceStart + 1,
          data: encodeFunctionData({ abi: BOOK_ABI, functionName: "claim", args: [[BigInt(i)]] }),
        });
        await publicClient.waitForTransactionReceipt({ hash: hc, timeout: 45_000 });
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

    // Step G: REFUNDING -> claimRefund + reclaim bond
    if (phaseName === "REFUNDING") {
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
        await publicClient.waitForTransactionReceipt({ hash: hr, timeout: 45_000 });
        refundTxs.push(hr);
      }
      const reclaim = await tryReclaimBookBond(env, bookAddr, tokenAddr);
      return new Response(
        JSON.stringify({
          ok: true,
          done: true,
          refunded: true,
          phaseName: "REFUNDING",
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

  // 5. Explicit bond reclaim endpoint for any expired/settled guest book
  if (req.method === "POST" && url.pathname === "/api/reclaim-bond") {
    let body: Record<string, unknown> = {};
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    if (typeof body.book === "string" && isAddress(body.book)) {
      const res = await tryReclaimBookBond(env, body.book as Address);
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
