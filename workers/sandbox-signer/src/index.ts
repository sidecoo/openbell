import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  fallback,
  http,
  isAddress,
  keccak256,
  parseAbi,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";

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
}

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
const DEFAULT_RPC_97 = "https://bsc-testnet-rpc.publicnode.com";
const FALLBACK_RPC_97 = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";

const LAUNCHER_ABI = parseAbi([
  "function launch(bytes args, bytes signature, uint64[] table) payable returns (address token, address instance)",
]);
const AUCTION_ABI = parseAbi([
  "function phase(address token) view returns (uint8)",
  "event Registered(address indexed token, address indexed instance, address wrapper, address payer)",
]);
const BOOK_ABI = parseAbi([
  "function opensAt() view returns (uint64)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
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

// In-isolate rate limiting & guest drip guards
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

function getSignerAccount(env: Env) {
  const rawPk = env.CORE_SIGNER_PRIVATE_KEY.trim();
  const pk = rawPk.startsWith("0x") ? (rawPk as Hex) : (`0x${rawPk}` as Hex);
  return privateKeyToAccount(pk);
}

function getClients(env: Env) {
  const account = getSignerAccount(env);
  const primary = env.RPC_URL_97?.trim() || DEFAULT_RPC_97;
  const transport = fallback([
    http(primary, { timeout: 15_000, retryCount: 1 }),
    http(FALLBACK_RPC_97, { timeout: 15_000, retryCount: 1 }),
  ]);
  const publicClient = createPublicClient({ chain: bscTestnet, transport });
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport });
  return { account, publicClient, walletClient };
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

async function ensureActiveGuestBook(env: Env): Promise<{ book: CachedGuestBook; reused: boolean; phaseName: string }> {
  const { account, publicClient, walletClient } = getClients(env);
  const nowSec = Math.floor(Date.now() / 1000);

  if (cachedGuestBook && cachedGuestBook.closeAt > nowSec + 180) {
    try {
      const ph = Number(
        await publicClient.readContract({
          address: env.OPENING_AUCTION as Address,
          abi: AUCTION_ABI,
          functionName: "phase",
          args: [cachedGuestBook.token],
        }),
      );
      const phaseName = AUCTION_PHASES[ph] ?? `PHASE_${ph}`;
      if (phaseName === "PREPARING" || phaseName === "OPEN") {
        return { book: cachedGuestBook, reused: true, phaseName };
      }
    } catch {
      // Fall through to launch a fresh shared guest book
    }
  }

  if (guestBookLaunchLock) {
    const b = await guestBookLaunchLock;
    return { book: b, reused: true, phaseName: Math.floor(Date.now() / 1000) >= b.opensAt ? "OPEN" : "PREPARING" };
  }

  const today = utcDayKey();
  if (guestBookDay !== today) {
    guestBookDay = today;
    guestBookDailyLaunches = 0;
  }
  if (guestBookDailyLaunches >= 10) {
    throw new Error("Daily shared guest book cap reached (10/day). Use Recorded Live Run Fallback or connect MetaMask.");
  }
  if (Date.now() - lastGuestBookLaunchMs < 90_000 && cachedGuestBook) {
    return { book: cachedGuestBook, reused: true, phaseName: "PREPARING" };
  }

  guestBookLaunchLock = (async () => {
    const signerBal = await publicClient.getBalance({ address: account.address });
    if (signerBal < parseEther("0.007")) {
      throw new Error("Sandbox signer balance low for launching a new guest book.");
    }
    const payload = await buildSignedLaunchPayload(env, {
      expectedPayer: account.address,
      presetId: 9200002,
      preparation: 30,
      windowSec: 1800,
      name: "OpenBell Guest Round",
      symbol: "OBGST",
    });

    const hash = await walletClient.sendTransaction({
      account,
      to: env.OPENING_LAUNCHER as Address,
      value: LAUNCH_BOND_WEI,
      gas: 10_500_000n,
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
        // Skip non-matching logs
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
    };
  } finally {
    guestBookLaunchLock = null;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const headers = corsHeaders(req, env);
    try {
      return await handleRequest(req, env, headers);
    } catch {
      return new Response(
        JSON.stringify({ error: "Internal sandbox signer error" }),
        { status: 500, headers },
      );
    }
  },
};

async function handleRequest(req: Request, env: Env, headers: Record<string, string>): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });

  const url = new URL(req.url);
  const dripTbnb = env.GUEST_DRIP_TBNB?.trim() || "0.003";
  const dailyCapCount = Number(env.GUEST_DAILY_CAP_COUNT || 20);
  const ipCooldownSec = Number(env.GUEST_IP_COOLDOWN_SEC || 300);

  if (req.method === "GET" && url.pathname === "/health") {
    return new Response(
      JSON.stringify({
        ok: true,
        service: "openbell-sandbox-signer",
        version: "5.0.0",
        chainId: Number(env.CHAIN_ID || 97),
        auction: env.OPENING_AUCTION,
        launcher: env.OPENING_LAUNCHER,
        presets: [9200002, 9200003],
        defaults: { preparation: 35, window: 1800, maxWindow: 3600 },
        guestDrip: {
          enabled: Boolean(env.CORE_SIGNER_PRIVATE_KEY),
          amountTbnb: dripTbnb,
          ipCooldownSec,
          maxPerIpPerDay: 2,
          dailyCapCount,
        },
        configured: Boolean(env.CORE_SIGNER_PRIVATE_KEY),
      }),
      { status: 200, headers },
    );
  }

  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (!checkRateLimit(ip, Number(env.MAX_REQ_PER_MIN || 12))) {
    return new Response(JSON.stringify({ error: "Rate limit exceeded; retry in 60s." }), { status: 429, headers });
  }
  if (!env.CORE_SIGNER_PRIVATE_KEY) {
    return new Response(JSON.stringify({ error: "Sandbox signer secret not configured" }), { status: 503, headers });
  }

  if (req.method === "POST" && url.pathname === "/api/guest-drip") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON body" }), { status: 400, headers });
    }
    const addrRaw = String(body.address || "").trim();
    if (!isAddress(addrRaw) || addrRaw.toLowerCase() === ZERO_ADDR) {
      return new Response(JSON.stringify({ error: "address must be a valid non-zero EVM address" }), { status: 400, headers });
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

    // If this guest address is already funded (e.g. page retry), return immediately without burning another drip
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
    if (ipCountToday >= 2) {
      return new Response(
        JSON.stringify({ error: "Daily per-IP guest drip limit reached (2/day)." }),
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

  if (req.method === "POST" && url.pathname === "/api/guest-book") {
    try {
      const { book, reused, phaseName } = await ensureActiveGuestBook(env);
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
    return new Response(JSON.stringify({ error: "expectedPayer must be a valid non-zero EVM address" }), { status: 400, headers });
  }

  const presetId = Number(body.presetId ?? 9200002);
  if (presetId !== 9200002 && presetId !== 9200003) {
    return new Response(JSON.stringify({ error: "Unsupported presetId (allowed: 9200002, 9200003)" }), { status: 400, headers });
  }

  const preparation = Math.floor(Number(body.preparation ?? 35));
  const windowSec = Math.floor(Number(body.window ?? 1800));
  if (
    !Number.isFinite(preparation) ||
    !Number.isFinite(windowSec) ||
    preparation < 30 ||
    preparation > 3600 ||
    windowSec < 30 ||
    windowSec > 3600
  ) {
    return new Response(JSON.stringify({ error: "preparation and window must be in [30, 3600]" }), { status: 400, headers });
  }

  const name = String(body.name || "OpenBell Sandbox").trim().slice(0, 32) || "OpenBell Sandbox";
  const symbol = String(body.symbol || "OBSB").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10) || "OBSB";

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
    return new Response(
      JSON.stringify({ error: "Sandbox signing failed" }),
      { status: 500, headers },
    );
  }
}
