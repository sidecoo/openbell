import { describe, expect, it } from "vitest";
import type { Address, Hex } from "viem";
import {
  createRollingAuctionCoordinator,
  ROLLING_EXPIRY_DEADLINE_SEC,
  ROLLING_PUBLIC_WINDOW_SEC,
  ROLLING_ROLLOVER_BUFFER_SEC,
  type RollingBookRecord,
} from "@repo/workers/sandbox-signer/src/rolling";

const BOND_WEI = 5_000_000_000_000_000n; // 0.005 tBNB
const FLOOR_WEI = 35_000_000_000_000_000n; // 0.035 tBNB

function makeAddr(n: number): Address {
  return `0x${n.toString(16).padStart(40, "0")}` as Address;
}

function makeHash(n: number): Hex {
  return `0x${n.toString(16).padStart(64, "0")}` as Hex;
}

function createSimHarness(opts?: { initialBalWei?: bigint; rpcFail?: boolean; launchDelayMs?: number }) {
  let clockSec = 1_800_000_000;
  let signerBalWei = opts?.initialBalWei ?? 100_000_000_000_000_000n; // 0.10 tBNB
  let cachedBook: RollingBookRecord | null = null;
  let seq = 0;
  let launchCount = 0;
  let totalBondDeductedWei = 0n;
  let totalBondReclaimedWei = 0n;
  let rpcFail = Boolean(opts?.rpcFail);
  const onChainBooks: Array<RollingBookRecord & { bondLocked: boolean }> = [];

  const coordinator = createRollingAuctionCoordinator({
    nowSec: () => clockSec,
    minSignerBalWei: FLOOR_WEI,
    loadCachedBook: async () => cachedBook,
    saveCachedBook: async (b) => {
      cachedBook = b;
    },
    readBookStatus: async (b) => {
      if (rpcFail) return null;
      if (clockSec < b.opensAt) return { phaseName: "PREPARING", nOrders: 0 };
      if (clockSec <= b.closeAt) return { phaseName: "OPEN", nOrders: 0 };
      if (clockSec <= b.closeAt + ROLLING_EXPIRY_DEADLINE_SEC) return { phaseName: "CLEARING", nOrders: 0 };
      return { phaseName: "REFUNDING", nOrders: 0 };
    },
    discoverRecentBooks: async () => {
      if (rpcFail) return { books: [], succeededChunks: 0, totalChunks: 4 };
      return {
        books: [...onChainBooks].reverse().slice(0, 24),
        succeededChunks: 4,
        totalChunks: 4,
      };
    },
    sweepExpiredBonds: async (now) => {
      const reclaimed: string[] = [];
      for (const b of onChainBooks) {
        if (b.bondLocked && now > b.closeAt + ROLLING_EXPIRY_DEADLINE_SEC) {
          b.bondLocked = false;
          signerBalWei += BOND_WEI;
          totalBondReclaimedWei += BOND_WEI;
          reclaimed.push(makeHash(9000 + reclaimed.length));
        }
      }
      return reclaimed;
    },
    getSignerBalance: async () => {
      if (rpcFail) throw new Error("RPC down");
      return signerBalWei;
    },
    launchRollingBook: async () => {
      if (opts?.launchDelayMs) {
        await new Promise((r) => setTimeout(r, opts.launchDelayMs));
      }
      seq += 1;
      launchCount += 1;
      signerBalWei -= BOND_WEI;
      totalBondDeductedWei += BOND_WEI;
      const rec: RollingBookRecord & { bondLocked: boolean } = {
        book: makeAddr(seq),
        token: makeAddr(1000 + seq),
        opensAt: clockSec + 30,
        closeAt: clockSec + 30 + ROLLING_PUBLIC_WINDOW_SEC,
        launchTxHash: makeHash(seq),
        bondLocked: true,
      };
      onChainBooks.push(rec);
      return rec;
    },
  });

  return {
    coordinator,
    advanceSec: (delta: number) => {
      clockSec += delta;
    },
    clearCache: () => {
      cachedBook = null;
    },
    setRpcFail: (v: boolean) => {
      rpcFail = v;
    },
    addExpiredLockedBook: (closedAgoSec: number) => {
      seq += 1;
      onChainBooks.push({
        book: makeAddr(5000 + seq),
        token: makeAddr(6000 + seq),
        opensAt: clockSec - closedAgoSec - ROLLING_PUBLIC_WINDOW_SEC,
        closeAt: clockSec - closedAgoSec,
        launchTxHash: makeHash(5000 + seq),
        bondLocked: true,
      });
    },
    stats: () => ({
      clockSec,
      signerBalWei,
      launchCount,
      totalBondDeductedWei,
      totalBondReclaimedWei,
      activeBooksCount: onChainBooks.filter((b) => clockSec <= b.closeAt).length,
      onChainBooks,
    }),
  };
}

describe("Worker v5.5 Rolling Public Auction (*/5 * * * * Cron & Zero Double-Bond Invariants)", () => {
  it("runs 36 consecutive 5-minute ticks (3 hours) with zero double-launches, zero gaps, and automatic bond reclaim", async () => {
    const h = createSimHarness({ initialBalWei: 100_000_000_000_000_000n });
    const launchesAtTick: number[] = [];

    for (let tick = 0; tick < 36; tick++) {
      // Simulate cold Cloudflare colo every 4th tick (cache cleared)
      if (tick % 4 === 0) h.clearCache();

      const cronRes = await h.coordinator({ readOnly: false });
      expect(cronRes.book).not.toBeNull();
      expect(cronRes.secondsLeft).toBeGreaterThan(ROLLING_ROLLOVER_BUFFER_SEC);
      if (!cronRes.reused) launchesAtTick.push(tick);

      // Read-only GET must always see an active book with zero gap across all 36 ticks
      const readRes = await h.coordinator({ readOnly: true });
      expect(readRes.book).not.toBeNull();
      expect(readRes.secondsLeft).toBeGreaterThan(0);

      h.advanceSec(300); // 5 minutes
    }

    const s = h.stats();
    // Over 3 hours (180 min) with 55-min rollover cadence (3630 - 420 = 3210s -> rolls at tick 0, 11, 22, 33)
    expect(launchesAtTick).toEqual([0, 11, 22, 33]);
    expect(s.launchCount).toBe(4);
    expect(s.totalBondDeductedWei).toBe(4n * BOND_WEI);
    // Books #1 (tick 0) and #2 (tick 11) expired past closeAt+1800s and were reclaimed automatically!
    expect(s.totalBondReclaimedWei).toBe(2n * BOND_WEI);
    expect(s.signerBalWei).toBe(100_000_000_000_000_000n - 2n * BOND_WEI);
  });

  it("prevents double-book creation and double-bond deduction under overlapping concurrent ticks at rollover boundary", async () => {
    const h = createSimHarness({ launchDelayMs: 25 });
    // First launch at t=0
    const first = await h.coordinator({ readOnly: false });
    expect(first.reused).toBe(false);
    expect(h.stats().launchCount).toBe(1);

    // Advance into the rollover window (3300s elapsed -> 330s left <= 420s buffer)
    h.advanceSec(3300);

    // Fire 5 overlapping cron/POST triggers simultaneously
    const results = await Promise.all([
      h.coordinator({ readOnly: false }),
      h.coordinator({ readOnly: false }),
      h.coordinator({ readOnly: false }),
      h.coordinator({ readOnly: false }),
      h.coordinator({ readOnly: false }),
    ]);

    const freshLaunches = results.filter((r) => !r.reused);
    expect(freshLaunches).toHaveLength(1);
    const uniqueBookAddrs = new Set(results.map((r) => r.book?.book));
    expect(uniqueBookAddrs.size).toBe(1);
    expect(h.stats().launchCount).toBe(2);
    expect(h.stats().totalBondDeductedWei).toBe(2n * BOND_WEI);
  });

  it("prevents cross-colo double-launch on cold cache immediately after another colo rolled over", async () => {
    const h = createSimHarness();
    const a = await h.coordinator({ readOnly: false });
    expect(a.reused).toBe(false);

    // Different Cloudflare colo wakes up 5 seconds later with an empty isolate cache
    h.advanceSec(5);
    h.clearCache();
    const b = await h.coordinator({ readOnly: false });
    expect(b.reused).toBe(true);
    expect(b.book?.book).toBe(a.book?.book);
    expect(h.stats().launchCount).toBe(1);
    expect(h.stats().totalBondDeductedWei).toBe(BOND_WEI);
  });

  it("fails closed with zero launches when on-chain discovery RPC is completely unreachable", async () => {
    const h = createSimHarness({ rpcFail: true });
    const cronRes = await h.coordinator({ readOnly: false });
    expect(cronRes.book).toBeNull();
    expect(cronRes.phaseName).toBe("RPC_UNAVAILABLE");
    expect(cronRes.rpcUnavailable).toBe(true);
    expect(h.stats().launchCount).toBe(0);
    expect(h.stats().totalBondDeductedWei).toBe(0n);

    const readRes = await h.coordinator({ readOnly: true });
    expect(readRes.book).toBeNull();
    expect(readRes.phaseName).toBe("RPC_UNAVAILABLE");
    expect(readRes.rpcUnavailable).toBe(true);
  });

  it("reclaims expired bonds BEFORE checking the 0.035 tBNB reserve floor, and degrades honestly when truly low", async () => {
    // Start just below floor (0.032 tBNB), with 1 expired book holding 0.005 tBNB -> after sweep 0.037 tBNB >= 0.035!
    const h1 = createSimHarness({ initialBalWei: 32_000_000_000_000_000n });
    h1.addExpiredLockedBook(2000); // closed 2000s ago (> 1800s deadline)
    const r1 = await h1.coordinator({ readOnly: false });
    expect(r1.book).not.toBeNull();
    expect(r1.reclaimedBonds).toHaveLength(1);
    expect(h1.stats().launchCount).toBe(1);

    // Truly low reserve (0.020 tBNB, no expired bonds) -> skips launch & GET reports LOW_FAUCET_RESERVE honestly
    const h2 = createSimHarness({ initialBalWei: 20_000_000_000_000_000n });
    const r2 = await h2.coordinator({ readOnly: false });
    expect(r2.book).toBeNull();
    expect(r2.skippedLowBalance).toBe(true);
    expect(r2.phaseName).toBe("LOW_FAUCET_RESERVE");
    expect(h2.stats().launchCount).toBe(0);

    const r2Read = await h2.coordinator({ readOnly: true });
    expect(r2Read.book).toBeNull();
    expect(r2Read.skippedLowBalance).toBe(true);
    expect(r2Read.phaseName).toBe("LOW_FAUCET_RESERVE");
  });

  it("read-only GET reports active during the final 7-min window (>15s left) and honestly inactive once expired", async () => {
    const h = createSimHarness();
    await h.coordinator({ readOnly: false });

    // Advance to 200s before closeAt (inside 420s cron rollover buffer, but still genuinely OPEN on-chain)
    h.advanceSec(3430);
    const liveRead = await h.coordinator({ readOnly: true });
    expect(liveRead.book).not.toBeNull();
    expect(liveRead.phaseName).toBe("OPEN");
    expect(liveRead.secondsLeft).toBe(200);
    expect(h.stats().launchCount).toBe(1); // read-only never launches

    // Advance past closeAt -> read-only must NEVER report stale active book
    h.advanceSec(210);
    const expiredRead = await h.coordinator({ readOnly: true });
    expect(expiredRead.book).toBeNull();
    expect(expiredRead.phaseName).toBe("NONE");
    expect(expiredRead.secondsLeft).toBe(0);
    expect(h.stats().launchCount).toBe(1);
  });
});
