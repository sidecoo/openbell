import {
  encodeAbiParameters,
  encodePacked,
  isAddress,
  keccak256,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

interface Env {
  CORE_SIGNER_PRIVATE_KEY: string;
  CHAIN_ID: string;
  OPENING_AUCTION: string;
  OPENING_LAUNCHER: string;
  WBNB_97: string;
  BNC4_97: string;
  ALLOWED_ORIGINS?: string;
  MAX_REQ_PER_MIN?: string;
}

const BONDING_V1_TABLE = [
  0, 8, 16, 23, 29, 34, 40, 44, 49, 53, 56, 60, 63, 66, 68, 71,
  73, 75, 77, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79,
];
const STOCK4_TABLE = [
  0, 5, 14, 23, 31, 38, 44, 50, 55, 60, 64, 68, 72, 75, 78, 79,
  79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79, 79,
];
const ZERO_BYTES32 = "0x0000000000000000000000000000000000000000000000000000000000000000" as Hex;
const ZERO_ADDR = "0x0000000000000000000000000000000000000000" as Address;

const ipBuckets = new Map<string, number[]>();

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
  // Prune expired buckets to bound memory in long-lived isolates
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
    if (req.method === "GET" && url.pathname === "/health") {
      return new Response(
        JSON.stringify({
          ok: true,
          service: "openbell-sandbox-signer",
          version: "3.0.0",
          chainId: Number(env.CHAIN_ID || 97),
          auction: env.OPENING_AUCTION,
          launcher: env.OPENING_LAUNCHER,
          presets: [9200002, 9200003],
          defaults: { preparation: 35, window: 1800, maxWindow: 3600 },
          configured: Boolean(env.CORE_SIGNER_PRIVATE_KEY),
        }),
        { status: 200, headers },
      );
    }

    if (req.method !== "POST" || url.pathname !== "/api/sign-launch") {
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers });
    }

    const ip = req.headers.get("cf-connecting-ip") || "unknown";
    if (!checkRateLimit(ip, Number(env.MAX_REQ_PER_MIN || 6))) {
      return new Response(JSON.stringify({ error: "Rate limit exceeded; retry in 60s." }), { status: 429, headers });
    }
    if (!env.CORE_SIGNER_PRIVATE_KEY) {
      return new Response(JSON.stringify({ error: "Sandbox signer secret not configured" }), { status: 503, headers });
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
    const isStock4 = presetId === 9200003;

    const tradeParams = encodeAbiParameters(
      [{ type: "uint32" }, { type: "uint32" }, { type: "address" }, { type: "address" }],
      [preparation, windowSec, env.OPENING_AUCTION as Address, expectedPayer as Address],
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
              founder: expectedPayer as Address,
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
          presetId: BigInt(presetId),
          validTimestamp,
          createFee: 0n,
          presaleQuote: 0n,
          antiSniperEnabled: false,
          partner: ZERO_ADDR,
          initParams: {
            name,
            symbol,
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

    const rawPk = env.CORE_SIGNER_PRIVATE_KEY.trim();
    const pk = rawPk.startsWith("0x") ? (rawPk as Hex) : (`0x${rawPk}` as Hex);
    let signature: Hex;
    try {
      const signer = privateKeyToAccount(pk);
      const digest = keccak256(
        encodePacked(
          ["string", "uint256", "address", "bytes32"],
          ["createOpenFourToken", chainId, env.OPENING_LAUNCHER as Address, keccak256(createArgs)],
        ),
      );
      signature = await signer.signMessage({ message: { raw: digest } });
    } catch {
      return new Response(
        JSON.stringify({ error: "Sandbox signing failed" }),
        { status: 500, headers },
      );
    }

    return new Response(
      JSON.stringify({
        chainId: Number(chainId),
        presetId,
        launcher: env.OPENING_LAUNCHER,
        auction: env.OPENING_AUCTION,
        expectedPayer,
        requestId: requestId.toString(),
        validTimestamp: Number(validTimestamp),
        preparation,
        window: windowSec,
        createArgs,
        signature,
        supplyTable: isStock4 ? STOCK4_TABLE : BONDING_V1_TABLE,
      }),
      { status: 200, headers },
    );
}
