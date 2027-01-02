export type EvmAddress = `0x${string}`;
export type EvmHex = `0x${string}`;

export const ROLLING_PUBLIC_WINDOW_SEC = 3600;
export const ROLLING_ROLLOVER_BUFFER_SEC = 420; // 7-min advance buffer for */5 * * * * cron
export const ROLLING_READ_MIN_LEFT_SEC = 15;
export const ROLLING_MIN_LAUNCH_INTERVAL_SEC = 300; // anti-double-launch guard across consecutive 5m ticks
export const ROLLING_EXPIRY_DEADLINE_SEC = 1800;

export interface RollingBookRecord {
  book: EvmAddress;
  token: EvmAddress;
  opensAt: number;
  closeAt: number;
  launchTxHash?: EvmHex;
}

export interface RollingBookStatusCheck {
  phaseName: string;
  nOrders: number;
}

export interface RollingDiscoveryResult {
  books: RollingBookRecord[];
  succeededChunks: number;
  totalChunks: number;
}

export interface RollingEnsureResult {
  book: RollingBookRecord | null;
  reused: boolean;
  phaseName: string;
  nOrders: number;
  secondsLeft: number;
  reclaimedBonds: string[];
  skippedLowBalance?: boolean;
  rpcUnavailable?: boolean;
}

export interface RollingCoordinatorDeps {
  nowSec: () => number;
  minSignerBalWei: bigint;
  loadCachedBook: () => Promise<RollingBookRecord | null>;
  saveCachedBook: (book: RollingBookRecord) => Promise<void>;
  readBookStatus: (book: RollingBookRecord) => Promise<RollingBookStatusCheck | null>;
  discoverRecentBooks: (fastRecheck?: boolean) => Promise<RollingDiscoveryResult>;
  sweepExpiredBonds: (nowSec: number, discovered?: RollingBookRecord[]) => Promise<string[]>;
  getSignerBalance: () => Promise<bigint>;
  launchRollingBook: () => Promise<RollingBookRecord>;
}

export function createRollingAuctionCoordinator(deps: RollingCoordinatorDeps) {
  let inFlightLaunch: Promise<RollingEnsureResult> | null = null;

  async function tryReuseBook(
    candidate: RollingBookRecord | null,
    nowSec: number,
    minLeftSec: number,
  ): Promise<RollingEnsureResult | null> {
    if (!candidate || candidate.closeAt <= nowSec + minLeftSec) return null;
    const status = await deps.readBookStatus(candidate);
    if (!status) return null;
    if (status.phaseName === "PREPARING" || status.phaseName === "OPEN") {
      return {
        book: candidate,
        reused: true,
        phaseName: status.phaseName,
        nOrders: status.nOrders,
        secondsLeft: Math.max(0, candidate.closeAt - nowSec),
        reclaimedBonds: [],
      };
    }
    return null;
  }

  function sortNewestFirst(books: RollingBookRecord[]): RollingBookRecord[] {
    return [...books].sort((a, b) => b.closeAt - a.closeAt || b.opensAt - a.opensAt);
  }

  return async function ensureRollingPublicAuction(opts?: {
    readOnly?: boolean;
  }): Promise<RollingEnsureResult> {
    const readOnly = Boolean(opts?.readOnly);
    const nowSec = deps.nowSec();
    const minLeftSec = readOnly ? ROLLING_READ_MIN_LEFT_SEC : ROLLING_ROLLOVER_BUFFER_SEC;

    const existing = await deps.loadCachedBook();
    const cachedLive = await tryReuseBook(existing, nowSec, minLeftSec);
    if (cachedLive) {
      if (!readOnly) {
        cachedLive.reclaimedBonds = await deps.sweepExpiredBonds(nowSec).catch(() => []);
      }
      return cachedLive;
    }

    // Cold-colo / isolate-restart recovery: scan recent signer-launched books on-chain
    const discovery = await deps.discoverRecentBooks(false);
    const ordered = sortNewestFirst(discovery.books);
    for (const item of ordered) {
      const live = await tryReuseBook(item, nowSec, minLeftSec);
      if (live) {
        await deps.saveCachedBook(item);
        if (!readOnly) {
          live.reclaimedBonds = await deps.sweepExpiredBonds(nowSec, ordered).catch(() => []);
        }
        return live;
      }
    }

    if (readOnly) {
      if (discovery.succeededChunks === 0) {
        return {
          book: null,
          reused: true,
          phaseName: "RPC_UNAVAILABLE",
          nOrders: 0,
          secondsLeft: 0,
          reclaimedBonds: [],
          rpcUnavailable: true,
        };
      }
      try {
        const signerBal = await deps.getSignerBalance();
        if (signerBal < deps.minSignerBalWei) {
          return {
            book: null,
            reused: true,
            phaseName: "LOW_FAUCET_RESERVE",
            nOrders: 0,
            secondsLeft: 0,
            reclaimedBonds: [],
            skippedLowBalance: true,
          };
        }
      } catch {
        return {
          book: null,
          reused: true,
          phaseName: "RPC_UNAVAILABLE",
          nOrders: 0,
          secondsLeft: 0,
          reclaimedBonds: [],
          rpcUnavailable: true,
        };
      }
      return {
        book: null,
        reused: true,
        phaseName: "NONE",
        nOrders: 0,
        secondsLeft: 0,
        reclaimedBonds: [],
      };
    }

    // Fail closed on write/cron if on-chain discovery completely failed (prevents blind duplicate launches on RPC outage)
    if (discovery.succeededChunks === 0 && !existing) {
      return {
        book: null,
        reused: false,
        phaseName: "RPC_UNAVAILABLE",
        nOrders: 0,
        secondsLeft: 0,
        reclaimedBonds: [],
        rpcUnavailable: true,
      };
    }

    // Single-flight lock deduplicates concurrent cron ticks / POST requests inside the same isolate
    if (inFlightLaunch) {
      const inflightRes = await inFlightLaunch;
      return { ...inflightRes, reused: true };
    }

    inFlightLaunch = (async (): Promise<RollingEnsureResult> => {
      const lockNow = deps.nowSec();
      const reclaimedBonds = await deps.sweepExpiredBonds(lockNow, ordered).catch(() => []);

      // Cross-colo double-launch guard: re-check newest on-chain books inside the lock right before spending bond
      const recheck = await deps.discoverRecentBooks(true);
      if (recheck.succeededChunks === 0) {
        return {
          book: null,
          reused: false,
          phaseName: "RPC_UNAVAILABLE",
          nOrders: 0,
          secondsLeft: 0,
          reclaimedBonds,
          rpcUnavailable: true,
        };
      }
      const newestOrdered = sortNewestFirst(recheck.books);
      for (const item of newestOrdered) {
        const recentlyOpened =
          lockNow - item.opensAt < ROLLING_MIN_LAUNCH_INTERVAL_SEC &&
          item.closeAt > lockNow + ROLLING_READ_MIN_LEFT_SEC;
        const effectiveMin = recentlyOpened ? ROLLING_READ_MIN_LEFT_SEC : ROLLING_ROLLOVER_BUFFER_SEC;
        const live = await tryReuseBook(item, lockNow, effectiveMin);
        if (live) {
          await deps.saveCachedBook(item);
          live.reclaimedBonds = reclaimedBonds;
          return live;
        }
      }

      const signerBal = await deps.getSignerBalance();
      if (signerBal < deps.minSignerBalWei) {
        return {
          book: null,
          reused: false,
          phaseName: "LOW_FAUCET_RESERVE",
          nOrders: 0,
          secondsLeft: 0,
          reclaimedBonds,
          skippedLowBalance: true,
        };
      }

      const launched = await deps.launchRollingBook();
      await deps.saveCachedBook(launched);
      const afterSec = deps.nowSec();
      return {
        book: launched,
        reused: false,
        phaseName: afterSec >= launched.opensAt ? "OPEN" : "PREPARING",
        nOrders: 0,
        secondsLeft: Math.max(0, launched.closeAt - afterSec),
        reclaimedBonds,
      };
    })();

    try {
      return await inFlightLaunch;
    } finally {
      inFlightLaunch = null;
    }
  };
}
