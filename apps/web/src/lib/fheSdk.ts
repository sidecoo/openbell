import { decodeAbiParameters, type Address, type Hex } from "viem";
import { CHAIN_97_V2, ZERO_HANDLE } from "./v2Contracts";
import { getActiveEip1193Provider, getActiveWalletClient, getPublicTestnetClient } from "./wallet";

export interface DecodedBatchTuple {
  ok: boolean;
  k: number;
  volume: number;
  buyersRationed: boolean;
  priority: number;
  level: number;
}

export interface BrowserFheSession {
  sdkVersion: string;
  chainId: number;
  relayerUrl: string;
  signerAddress: Address | null;
  initMs: number;
  usedCachedKey: boolean;
  encryptOrder(params: {
    bookAddress: Address;
    traderAddress: Address;
    lots: number;
    limitLevel: number;
  }): Promise<{
    encryptedQuantity: Hex;
    encryptedLimit: Hex;
    inputProof: Hex;
    encryptMs: number;
  }>;
  publicDecryptBatch(handles: readonly Hex[]): Promise<{
    cleartexts: Hex;
    proof: Hex;
    decryptMs: number;
    decoded: DecodedBatchTuple;
  }>;
  publicDecryptUint64(handle: Hex): Promise<{
    value: bigint;
    cleartexts: Hex;
    proof: Hex;
    decryptMs: number;
  }>;
  userDecryptHandles(
    pairs: readonly { encryptedValue: Hex; contractAddress: Address }[],
  ): Promise<{
    values: Record<string, bigint | boolean | null>;
    decryptMs: number;
  }>;
  clearPermits(): Promise<void>;
  dispose(): void;
}

const BYTES32_HEX_RE = /^0x[0-9a-fA-F]{64}$/;
const NON_EMPTY_HEX_RE = /^0x[0-9a-fA-F]{2,}$/;
const KEY_CACHE_DB = "openbell-fhe-key-cache";
const KEY_CACHE_KEY = "bsc97-fhe-key-v2";
const KEY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const SEPOLIA_KEY_VERIFICATION_RPCS = [
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://sepolia.drpc.org",
  "https://rpc.sepolia.org",
] as const;

interface CachedKeyEntry {
  savedAt: number;
  relayerUrl: string;
  keyBytes: unknown;
}

function openKeyCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(KEY_CACHE_DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("kv")) req.result.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetKey(): Promise<CachedKeyEntry | null> {
  try {
    const db = await openKeyCacheDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction("kv", "readonly").objectStore("kv").get(KEY_CACHE_KEY);
      req.onsuccess = () => resolve((req.result as CachedKeyEntry | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSetKey(entry: CachedKeyEntry): Promise<void> {
  try {
    const db = await openKeyCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(entry, KEY_CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Best-effort cache
  }
}

async function idbClearKey(): Promise<void> {
  try {
    const db = await openKeyCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").delete(KEY_CACHE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export function decodeClearedBatchTuple(abiEncodedClearValues: Hex): DecodedBatchTuple | undefined {
  try {
    const [ok, k, volume, buyersRationed, priority, level] = decodeAbiParameters(
      [
        { type: "bool" },
        { type: "uint8" },
        { type: "uint64" },
        { type: "bool" },
        { type: "uint64" },
        { type: "uint64" },
      ],
      abiEncodedClearValues,
    );
    return {
      ok,
      k: Number(k),
      volume: Number(volume),
      buyersRationed,
      priority: Number(priority),
      level: Number(level),
    };
  } catch {
    return undefined;
  }
}

function unwrapClearValue(raw: unknown): bigint | boolean | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean" || typeof raw === "bigint") return raw;
  if (typeof raw === "number") return BigInt(raw);
  if (typeof raw === "string") return BigInt(raw);
  if (typeof raw === "object" && "value" in raw) return unwrapClearValue((raw as { value: unknown }).value);
  return null;
}

export interface FhePreloadSnapshot {
  state: "idle" | "preloading" | "ready" | "error";
  detail: string;
  initMs?: number;
  usedCachedKey?: boolean;
}

let preloadedKeyCache: { relayerUrl: string; keyBytes: unknown } | null = null;
let preloadPromise: Promise<FhePreloadSnapshot> | null = null;
let preloadSnapshot: FhePreloadSnapshot = {
  state: "idle",
  detail: "Queued for idle background preload (@zama-fhe/sdk@3.9.2 + /encrypt.worker.js)",
};
const preloadListeners = new Set<(snap: FhePreloadSnapshot) => void>();

function setPreloadSnapshot(next: FhePreloadSnapshot) {
  preloadSnapshot = next;
  for (const fn of preloadListeners) fn(next);
}

export function getFhePreloadSnapshot(): FhePreloadSnapshot {
  return preloadSnapshot;
}

export function subscribeFhePreload(listener: (snap: FhePreloadSnapshot) => void): () => void {
  preloadListeners.add(listener);
  listener(preloadSnapshot);
  return () => {
    preloadListeners.delete(listener);
  };
}

/**
 * Warms `/encrypt.worker.js`, dynamic `@zama-fhe/sdk` chunks, and the verified 4.6 MB Chain-97 FHE key
 * into memory + IndexedDB during browser idle time, then disposes the temporary bootstrap instance.
 * Every caller of `initializeBrowserZamaSdk({ walletAddress })` gets its own independent lifecycle
 * (never sharing a disposable SDK instance across mounts) and initializes almost instantaneously.
 * Automatically skipped in headless jsdom unit test runs.
 */
export function startBackgroundFhePreload(): Promise<FhePreloadSnapshot> {
  if (preloadPromise) return preloadPromise;
  if (typeof window === "undefined" || typeof navigator === "undefined" || /jsdom/i.test(navigator.userAgent)) {
    return Promise.resolve(preloadSnapshot);
  }
  setPreloadSnapshot({
    state: "preloading",
    detail: "Background preloading /encrypt.worker.js & verifying Chain-97 FHE key (4.6 MB, 24h IDB cache)…",
  });
  preloadPromise = (async () => {
    try {
      void fetch("/encrypt.worker.js", { credentials: "same-origin" }).catch(() => {});
      const sess = await initializeBrowserZamaSdk({ walletAddress: null });
      const initMs = sess.initMs;
      const usedCachedKey = sess.usedCachedKey;
      const sdkVersion = sess.sdkVersion;
      sess.dispose();
      const ready: FhePreloadSnapshot = {
        state: "ready",
        initMs,
        usedCachedKey,
        detail: `Key & Worker preloaded · ${sdkVersion} (${initMs}ms, cached=${usedCachedKey}) — instant wallet-bound init ready`,
      };
      setPreloadSnapshot(ready);
      return ready;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const errSnap: FhePreloadSnapshot = {
        state: "error",
        detail: `Background preload deferred (${msg.slice(0, 90)}); click Init Zama FHE SDK to retry`,
      };
      setPreloadSnapshot(errSnap);
      preloadPromise = null;
      return errSnap;
    }
  })();
  return preloadPromise;
}

/**
 * Initializes official `@zama-fhe/sdk@3.9.2` in the browser for BSC Testnet (Chain 97).
 * - Enforces OpenBell bounds: lots in [1, 79], limitLevel in [0, 31], bound to per-launch OpeningBook clone.
 * - Supports all 3 KMS public decrypt paths (settle 6-handle, book finalizeUnwrap 1-handle, LotWrapper/cWBNB unwrap 1-handle).
 * - Caches the 4.6 MB FHE public key in IndexedDB with automatic eviction/refetch on verification mismatch.
 */
export async function initializeBrowserZamaSdk(options?: {
  rpcUrl?: string;
  relayerUrl?: string;
  walletAddress?: Address | null;
}): Promise<BrowserFheSession> {
  const startedAt = performance.now();
  const rpcUrl = options?.rpcUrl ?? CHAIN_97_V2.rpcUrl;
  const signerAddress = options?.walletAddress ?? null;

  const [
    { createConfig, ZamaSDK },
    { bscTestnet: bscTestnetFhe },
    { createConfig: createViemConfig, ViemProvider },
    { web },
  ] = await Promise.all([
    import("@zama-fhe/sdk"),
    import("@zama-fhe/sdk/chains"),
    import("@zama-fhe/sdk/viem"),
    import("@zama-fhe/sdk/web"),
  ]);

  const relayerUrl = options?.relayerUrl?.trim() || bscTestnetFhe.relayerUrl;
  const publicClient = getPublicTestnetClient(rpcUrl);

  const buildSdkInstance = (sepoliaRpc: string, cachedKeyBytes?: unknown) => {
    const baseKeyVerif = (bscTestnetFhe as unknown as {
      keyVerification?: { chain?: Record<string, unknown> };
    }).keyVerification;
    const fheChain = {
      ...bscTestnetFhe,
      network: rpcUrl,
      relayerUrl,
      ...(baseKeyVerif?.chain
        ? {
            keyVerification: {
              ...baseKeyVerif,
              chain: { ...baseKeyVerif.chain, network: sepoliaRpc },
            },
          }
        : {}),
    };

    const relayerCfg = web({
      offloadEncrypt: "auto",
      offloadWorker: "/encrypt.worker.js",
      timeout: 120_000,
      ...(cachedKeyBytes ? { fheEncryptionKey: cachedKeyBytes as never } : {}),
    });

    if (signerAddress) {
      const walletClient = getActiveWalletClient(signerAddress);
      const ethereum = getActiveEip1193Provider();
      return new ZamaSDK(
        createViemConfig({
          chains: [fheChain as typeof bscTestnetFhe],
          publicClient,
          walletClient,
          ...(ethereum ? { ethereum: ethereum as never } : {}),
          permitTTL: 1,
          transportKeyPairTTL: 86_400,
          clearCredentialsOnWalletChange: true,
          relayers: { [fheChain.id]: relayerCfg },
        }),
      );
    }

    return new ZamaSDK(
      createConfig({
        chains: [fheChain as typeof bscTestnetFhe],
        provider: new ViemProvider({ publicClient }),
        permitTTL: 1,
        transportKeyPairTTL: 86_400,
        relayers: { [fheChain.id]: relayerCfg },
      }),
    );
  };

  const memCached = preloadedKeyCache && preloadedKeyCache.relayerUrl === relayerUrl ? preloadedKeyCache.keyBytes : null;
  const cached = memCached ? null : await idbGetKey();
  const hasValidCache =
    memCached !== null ||
    (cached !== null && cached.relayerUrl === relayerUrl && Date.now() - cached.savedAt < KEY_CACHE_TTL_MS);
  const cachedKeyBytes = memCached ?? cached?.keyBytes;

  const attempts: Array<{ useCache: boolean; sepoliaRpc: string }> = [];
  if (hasValidCache) attempts.push({ useCache: true, sepoliaRpc: SEPOLIA_KEY_VERIFICATION_RPCS[0] });
  for (const sepoliaRpc of SEPOLIA_KEY_VERIFICATION_RPCS) attempts.push({ useCache: false, sepoliaRpc });

  let sdk: InstanceType<typeof ZamaSDK> | null = null;
  let usedCachedKey = false;
  let lastError: unknown = null;

  for (const attempt of attempts) {
    const candidate = buildSdkInstance(attempt.sepoliaRpc, attempt.useCache ? cachedKeyBytes : undefined);
    try {
      const keyBytes = await Promise.race([
        candidate.relayer.fetchFheEncryptionKeyBytes(),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error("Timed out after 60s verifying Chain-97 Zama FHE key.")), 60_000),
        ),
      ]);
      sdk = candidate;
      usedCachedKey = attempt.useCache;
      if (keyBytes) preloadedKeyCache = { relayerUrl, keyBytes };
      if (!attempt.useCache && keyBytes) void idbSetKey({ savedAt: Date.now(), relayerUrl, keyBytes });
      break;
    } catch (err) {
      lastError = err;
      candidate.dispose();
      if (attempt.useCache) {
        preloadedKeyCache = null;
        await idbClearKey();
      }
    }
  }

  if (!sdk) {
    throw lastError instanceof Error ? lastError : new Error("Failed to initialize @zama-fhe/sdk on Chain 97.");
  }

  const activeSdk = sdk;
  const initMs = Math.round(performance.now() - startedAt);

  return {
    sdkVersion: "@zama-fhe/sdk@3.9.2",
    chainId: CHAIN_97_V2.chainId,
    relayerUrl,
    signerAddress,
    initMs,
    usedCachedKey,
    async encryptOrder({ bookAddress, traderAddress, lots, limitLevel }) {
      if (!Number.isInteger(lots) || lots < 1 || lots > CHAIN_97_V2.capLots) {
        throw new Error(`OpenBell order lots must be an integer in [1, ${CHAIN_97_V2.capLots}] (received ${lots}).`);
      }
      if (!Number.isInteger(limitLevel) || limitLevel < 0 || limitLevel > CHAIN_97_V2.maxLimitLevel) {
        throw new Error(
          `OpenBell limitLevel must be an integer in [0, ${CHAIN_97_V2.maxLimitLevel}] (received ${limitLevel}).`,
        );
      }
      const t0 = performance.now();
      const result = await activeSdk.encrypt(
        {
          values: [
            { type: "euint64", value: BigInt(lots) },
            { type: "euint8", value: BigInt(limitLevel) },
          ],
          contractAddress: bookAddress,
          userAddress: traderAddress,
        },
        { timeout: 120_000 },
      );
      const encryptMs = Math.round(performance.now() - t0);
      const [encryptedQuantity, encryptedLimit] = result.encryptedValues;
      if (
        !encryptedQuantity ||
        !encryptedLimit ||
        !BYTES32_HEX_RE.test(encryptedQuantity) ||
        !BYTES32_HEX_RE.test(encryptedLimit)
      ) {
        throw new Error("Zama SDK returned malformed ciphertext handles.");
      }
      if (!NON_EMPTY_HEX_RE.test(result.inputProof)) {
        throw new Error("Zama SDK returned empty inputProof.");
      }
      return { encryptedQuantity, encryptedLimit, inputProof: result.inputProof, encryptMs };
    },
    async publicDecryptBatch(handles) {
      if (handles.length !== 6) throw new Error(`Expected 6 clearing handles, received ${handles.length}.`);
      const t0 = performance.now();
      const res = await activeSdk.decryption.decryptPublicValues([...handles], { timeout: 90_000 });
      const decryptMs = Math.round(performance.now() - t0);
      const decoded = decodeClearedBatchTuple(res.abiEncodedClearValues);
      if (!decoded) throw new Error("Failed to decode 6-field clearing tuple.");
      return { cleartexts: res.abiEncodedClearValues, proof: res.decryptionProof, decryptMs, decoded };
    },
    async publicDecryptUint64(handle) {
      if (!BYTES32_HEX_RE.test(handle) || handle === ZERO_HANDLE) {
        throw new Error("Invalid unwrap request handle.");
      }
      const t0 = performance.now();
      const res = await activeSdk.decryption.decryptPublicValues([handle], { timeout: 90_000 });
      const decryptMs = Math.round(performance.now() - t0);
      const [val] = decodeAbiParameters([{ type: "uint64" }], res.abiEncodedClearValues);
      return { value: val, cleartexts: res.abiEncodedClearValues, proof: res.decryptionProof, decryptMs };
    },
    async userDecryptHandles(pairs) {
      if (!signerAddress) throw new Error("Connect a BSC Testnet wallet before EIP-712 userDecrypt.");
      const values: Record<string, bigint | boolean | null> = {};
      const valid = pairs.filter((p) => p.encryptedValue && p.encryptedValue !== ZERO_HANDLE);
      for (const p of pairs) {
        if (!p.encryptedValue || p.encryptedValue === ZERO_HANDLE) values[p.encryptedValue] = null;
      }
      if (valid.length === 0) return { values, decryptMs: 0 };
      const t0 = performance.now();
      const clearMap = await activeSdk.decryption.decryptValues(valid, { timeout: 60_000 });
      const decryptMs = Math.round(performance.now() - t0);
      for (const p of valid) values[p.encryptedValue] = unwrapClearValue(clearMap[p.encryptedValue]);
      return { values, decryptMs };
    },
    async clearPermits() {
      await activeSdk.permits.clear();
      await idbClearKey();
    },
    dispose() {
      activeSdk.dispose();
    },
  };
}
