import { CURVE_POINTS, POLICY, SUPPLY_TABLE } from './openfourData';

export type BidderRole = 'Creator' | 'Public' | 'Sniper Bot' | 'Fund';

export interface BidInput {
  readonly id: number;
  readonly label: string;
  readonly address: string;
  readonly role: BidderRole;
  readonly quantity: number; // lots (1 lot = 100M tokens)
  readonly limitTier: number; // 0..31
  readonly balanceUnits: number; // cWBNB balance available before order submission
}

export interface ClearingResult {
  readonly ok: boolean;
  readonly kStar: number;
  readonly volume: number; // T lots
  readonly buyersRationed: boolean;
  readonly priority: number; // A_p
  readonly level: number; // A_lvl
  readonly fundedCount: number;
}

export interface OrderOutcome {
  readonly id: number;
  readonly label: string;
  readonly address: string;
  readonly role: BidderRole;
  readonly requestedQ: number;
  readonly clampedQ: number;
  readonly clampedLimit: number;
  readonly limitPriceUnits: number;
  readonly needUnits: number;
  readonly escrowUnits: number;
  readonly isFunded: boolean;
  readonly effectiveQ: number;
  readonly startLots: number; // X_{i-1}
  readonly endLots: number; // X_i
  readonly fillLots: number; // x_i = endLots - startLots
  readonly paymentUnits: number; // ceil(C * X_i / T) - ceil(C * X_{i-1} / T)
  readonly refundUnits: number; // escrow - payment
  readonly avgCostUnitsPerLot: number | null;
  readonly cipherHandle: string;
  readonly individualChecks: {
    readonly fillWithinQ: boolean;
    readonly paymentWithinLimit: boolean;
    readonly avgCostWithinOneUnit: boolean;
    readonly exactEscrowConservation: boolean;
  };
}

export interface SettlementSimulation {
  readonly outcomeKind: 'EXECUTED' | 'SUB_QUORUM_REFUND' | 'ZERO_VOLUME_REFUND' | 'TIMEOUT_REWRAP_REFUND';
  readonly clearing: ClearingResult;
  readonly demandCurve: readonly number[]; // DL_0..DL_31
  readonly flags: readonly boolean[]; // DL_k >= N_k
  readonly countFlags: number;
  readonly grossCostWei: bigint;
  readonly chargedUnits: number; // ceil(C(T) / 1e12)
  readonly ceilingUnits: number; // T * p_{k*}
  readonly rewrappedUnits: number; // ceiling - charged (or full ceiling on timeout rewrap)
  readonly dustWei: bigint; // charged * 1e12 - gross
  readonly batchAvgUnitsPerLot: number;
  readonly remainingSaleLots: number; // 80 - T (always >= 1)
  readonly orders: readonly OrderOutcome[];
  readonly invariants: {
    readonly totalFillEqualsT: boolean;
    readonly totalPaymentEqualsCharged: boolean;
    readonly zeroBookDust: boolean;
    readonly allAvgCostWithinOneUnit: boolean;
    readonly leavesAtLeastOneLotUnsold: boolean;
  };
}

export interface PublicCurveComparison {
  readonly creatorLots: number;
  readonly publicLots: number;
  readonly publicCurveCreatorCostUnits: number;
  readonly publicCurveCreatorAvgUnits: number;
  readonly publicCurveRetailCostUnits: number;
  readonly publicCurveRetailAvgUnits: number;
  readonly publicCurveSpreadPct: number;
  readonly sealedUniformAvgUnits: number;
  readonly sealedCreatorAvgUnits: number;
  readonly sealedRetailAvgUnits: number;
}

export interface SimulatorPreset {
  readonly id: string;
  readonly name: string;
  readonly badge: string;
  readonly description: string;
  readonly simulateTimeoutRewrap?: boolean;
  readonly bids: readonly BidInput[];
}

const MAX_Q = 1 << 30;

function ceilDiv(num: bigint, den: bigint): bigint {
  return (num + den - 1n) / den;
}

function deterministicHandle(orderId: number, q: number, limit: number, escrow: number): string {
  // Deterministic 32-byte display handle for simulated ciphertext visualization (non-cryptographic preview)
  let h1 = (0x9e3779b9 ^ (orderId * 0x85ebca6b) ^ (q * 0xc2b2ae35) ^ (limit * 0x27d4eb2d)) >>> 0;
  let h2 = (0x165667b1 ^ (escrow * 0x1b873593) ^ (orderId * 0x45d9f3b)) >>> 0;
  const part = (v: number) => v.toString(16).padStart(8, '0');
  return `0x${part(h1)}${part(h2)}…${part((h1 ^ h2) >>> 0)}`;
}

/**
 * Exact TypeScript mirror of Callbook Clearing.sol + Orders.sol (Mode.Curve) + OpeningBook.sol
 * over the real chain-97 OpenFour fork-measured curve C(t) (t=1..79) and supply table N_0..N_31.
 */
export function simulateOpening(
  bids: readonly BidInput[],
  options?: { readonly simulateTimeoutRewrap?: boolean },
): SettlementSimulation {
  const K = SUPPLY_TABLE.length;
  const runningTotals = new Array<number>(K).fill(0);
  const snapshots: number[][] = [];
  let fundedCount = 0;

  const admitted = bids.map((b) => {
    const clampedLimit = Math.max(0, Math.min(K - 1, Math.floor(b.limitTier)));
    const clampedQ = Math.max(0, Math.min(MAX_Q, Math.floor(b.quantity)));
    const limitPriceUnits = SUPPLY_TABLE[clampedLimit]!.priceUnits;
    const needUnits = clampedQ * limitPriceUnits;
    // Mirror OZ ERC7984 silent zero transfer when balance < need
    const escrowUnits = b.balanceUnits >= needUnits && needUnits > 0 ? needUnits : 0;
    const isFunded = clampedQ > 0 && needUnits > 0 && escrowUnits === needUnits;
    const effectiveQ = isFunded ? clampedQ : 0;

    // Record pre-order cumulative snapshot o.snap[k]
    snapshots.push([...runningTotals]);
    if (isFunded) {
      fundedCount += 1;
      for (let k = 0; k <= clampedLimit; k++) {
        runningTotals[k] = runningTotals[k]! + effectiveQ;
      }
    }

    return {
      ...b,
      clampedQ,
      clampedLimit,
      limitPriceUnits,
      needUnits,
      escrowUnits,
      isFunded,
      effectiveQ,
    };
  });

  // Clearing phase 0: flags[k] = DL_k >= N_k
  const flags = SUPPLY_TABLE.map((tier, k) => runningTotals[k]! >= tier.supplyLots);
  const countFlags = flags.filter(Boolean).length;

  // Clearing phase 1: edge candidates a = N_{count-1}, b = DL_{count}
  const a = countFlags > 0 ? SUPPLY_TABLE[countFlags - 1]!.supplyLots : 0;
  const bVol = countFlags < K ? runningTotals[countFlags]! : 0;

  // Clearing phase 2: left = (a >= b), volume = left ? a : b, k = left ? count-1 : count
  const left = a >= bVol;
  const rawVolume = left ? a : bVol;
  const rawK = left ? Math.max(0, countFlags - 1) : Math.min(K - 1, countFlags);
  const ok = fundedCount >= POLICY.minFundedOrders && rawVolume > 0;
  const buyersRationed = ok && left;

  let priority = 0;
  let level = 0;
  if (ok) {
    if (buyersRationed) {
      priority = rawK < K - 1 ? runningTotals[rawK + 1]! : 0;
      level = runningTotals[rawK]!;
    } else {
      priority = rawK > 0 ? SUPPLY_TABLE[rawK - 1]!.supplyLots : 0;
      level = SUPPLY_TABLE[rawK]!.supplyLots;
    }
  }

  const clearing: ClearingResult = {
    ok,
    kStar: ok ? rawK : 0,
    volume: ok ? rawVolume : 0,
    buyersRationed,
    priority: ok ? priority : 0,
    level: ok ? level : 0,
    fundedCount,
  };

  // Timeout rewrap path: batch cleared & unwrapped ceiling, then expired strictly past closeAt + 1800s
  if (options?.simulateTimeoutRewrap && ok) {
    const ceilingUnits = clearing.volume * SUPPLY_TABLE[clearing.kStar]!.priceUnits;
    const orders: OrderOutcome[] = admitted.map((o) => ({
      id: o.id,
      label: o.label,
      address: o.address,
      role: o.role,
      requestedQ: o.quantity,
      clampedQ: o.clampedQ,
      clampedLimit: o.clampedLimit,
      limitPriceUnits: o.limitPriceUnits,
      needUnits: o.needUnits,
      escrowUnits: o.escrowUnits,
      isFunded: o.isFunded,
      effectiveQ: o.effectiveQ,
      startLots: 0,
      endLots: 0,
      fillLots: 0,
      paymentUnits: 0,
      refundUnits: o.escrowUnits,
      avgCostUnitsPerLot: null,
      cipherHandle: deterministicHandle(o.id, o.clampedQ, o.clampedLimit, o.escrowUnits),
      individualChecks: {
        fillWithinQ: true,
        paymentWithinLimit: true,
        avgCostWithinOneUnit: true,
        exactEscrowConservation: true,
      },
    }));

    return {
      outcomeKind: 'TIMEOUT_REWRAP_REFUND',
      clearing,
      demandCurve: runningTotals,
      flags,
      countFlags,
      grossCostWei: 0n,
      chargedUnits: 0,
      ceilingUnits,
      rewrappedUnits: ceilingUnits,
      dustWei: 0n,
      batchAvgUnitsPerLot: 0,
      remainingSaleLots: POLICY.saleTokens / POLICY.lotTokens,
      orders,
      invariants: {
        totalFillEqualsT: true,
        totalPaymentEqualsCharged: true,
        zeroBookDust: true,
        allAvgCostWithinOneUnit: true,
        leavesAtLeastOneLotUnsold: true,
      },
    };
  }

  if (!ok) {
    const outcomeKind = fundedCount < POLICY.minFundedOrders ? 'SUB_QUORUM_REFUND' : 'ZERO_VOLUME_REFUND';
    const orders: OrderOutcome[] = admitted.map((o) => ({
      id: o.id,
      label: o.label,
      address: o.address,
      role: o.role,
      requestedQ: o.quantity,
      clampedQ: o.clampedQ,
      clampedLimit: o.clampedLimit,
      limitPriceUnits: o.limitPriceUnits,
      needUnits: o.needUnits,
      escrowUnits: o.escrowUnits,
      isFunded: o.isFunded,
      effectiveQ: o.effectiveQ,
      startLots: 0,
      endLots: 0,
      fillLots: 0,
      paymentUnits: 0,
      refundUnits: o.escrowUnits,
      avgCostUnitsPerLot: null,
      cipherHandle: deterministicHandle(o.id, o.clampedQ, o.clampedLimit, o.escrowUnits),
      individualChecks: {
        fillWithinQ: true,
        paymentWithinLimit: true,
        avgCostWithinOneUnit: true,
        exactEscrowConservation: true,
      },
    }));

    return {
      outcomeKind,
      clearing,
      demandCurve: runningTotals,
      flags,
      countFlags,
      grossCostWei: 0n,
      chargedUnits: 0,
      ceilingUnits: 0,
      rewrappedUnits: 0,
      dustWei: 0n,
      batchAvgUnitsPerLot: 0,
      remainingSaleLots: POLICY.saleTokens / POLICY.lotTokens,
      orders,
      invariants: {
        totalFillEqualsT: true,
        totalPaymentEqualsCharged: true,
        zeroBookDust: true,
        allAvgCostWithinOneUnit: true,
        leavesAtLeastOneLotUnsold: true,
      },
    };
  }

  // Execute exact-output buy on OpenFour Core for T = clearing.volume lots
  const curvePoint = CURVE_POINTS[clearing.volume]!;
  const grossCostWei = curvePoint.costWei;
  const chargedUnits = curvePoint.costUnits;
  const ceilingUnits = clearing.volume * SUPPLY_TABLE[clearing.kStar]!.priceUnits;
  const rewrappedUnits = ceilingUnits - chargedUnits;
  const dustWei = BigInt(chargedUnits) * POLICY.unitWei - grossCostWei;

  const isRationed = clearing.buyersRationed && clearing.volume < clearing.level;
  const quota = clearing.volume - clearing.priority;
  const denom = clearing.level - clearing.priority;
  const T = BigInt(clearing.volume);
  const C = BigInt(chargedUnits);

  let totalFill = 0;
  let totalPayment = 0;

  const orders: OrderOutcome[] = admitted.map((o, idx) => {
    const snap = snapshots[idx]!;
    let startLots = 0;
    let endLots = 0;

    if (!isRationed) {
      const all = snap[clearing.kStar]!;
      const eligible = o.clampedLimit >= clearing.kStar;
      startLots = all;
      endLots = all + (eligible ? o.effectiveQ : 0);
    } else {
      const all = snap[clearing.kStar]!;
      const prior = clearing.kStar < K - 1 ? snap[clearing.kStar + 1]! : 0;
      const prefix = all - prior;
      const w = o.clampedLimit === clearing.kStar ? o.effectiveQ : 0;
      const better = o.clampedLimit > clearing.kStar ? o.effectiveQ : 0;
      const cumStart = denom === 0 ? 0 : Math.floor((quota * prefix) / denom);
      const cumEnd = denom === 0 ? 0 : Math.floor((quota * (prefix + w)) / denom);
      startLots = prior + cumStart;
      endLots = prior + better + cumEnd;
    }

    const fillLots = endLots - startLots;
    const payBig = ceilDiv(BigInt(endLots) * C, T) - ceilDiv(BigInt(startLots) * C, T);
    const paymentUnits = Number(payBig);
    const refundUnits = o.escrowUnits - paymentUnits;

    totalFill += fillLots;
    totalPayment += paymentUnits;

    const avgCostWithinOneUnit =
      Math.abs(paymentUnits * clearing.volume - fillLots * chargedUnits) < clearing.volume;

    return {
      id: o.id,
      label: o.label,
      address: o.address,
      role: o.role,
      requestedQ: o.quantity,
      clampedQ: o.clampedQ,
      clampedLimit: o.clampedLimit,
      limitPriceUnits: o.limitPriceUnits,
      needUnits: o.needUnits,
      escrowUnits: o.escrowUnits,
      isFunded: o.isFunded,
      effectiveQ: o.effectiveQ,
      startLots,
      endLots,
      fillLots,
      paymentUnits,
      refundUnits,
      avgCostUnitsPerLot: fillLots > 0 ? paymentUnits / fillLots : null,
      cipherHandle: deterministicHandle(o.id, o.clampedQ, o.clampedLimit, o.escrowUnits),
      individualChecks: {
        fillWithinQ: fillLots <= o.effectiveQ,
        paymentWithinLimit: paymentUnits <= fillLots * o.limitPriceUnits,
        avgCostWithinOneUnit,
        exactEscrowConservation: refundUnits === o.escrowUnits - paymentUnits && refundUnits >= 0,
      },
    };
  });

  const remainingSaleLots = POLICY.saleTokens / POLICY.lotTokens - clearing.volume;

  return {
    outcomeKind: 'EXECUTED',
    clearing,
    demandCurve: runningTotals,
    flags,
    countFlags,
    grossCostWei,
    chargedUnits,
    ceilingUnits,
    rewrappedUnits,
    dustWei,
    batchAvgUnitsPerLot: chargedUnits / clearing.volume,
    remainingSaleLots,
    orders,
    invariants: {
      totalFillEqualsT: totalFill === clearing.volume,
      totalPaymentEqualsCharged: totalPayment === chargedUnits,
      zeroBookDust: totalPayment === chargedUnits && dustWei >= 0n && dustWei < POLICY.unitWei,
      allAvgCostWithinOneUnit: orders.every((o) => o.individualChecks.avgCostWithinOneUnit),
      leavesAtLeastOneLotUnsold: remainingSaleLots >= 1,
    },
  };
}

/**
 * Compares sequential public-curve block-0 creator self-buy vs. OpenBell uniform sealed opening.
 */
export function computePublicVsSealedComparison(sim: SettlementSimulation): PublicCurveComparison | null {
  if (sim.outcomeKind !== 'EXECUTED') return null;
  const creatorFill = sim.orders
    .filter((o) => o.role === 'Creator')
    .reduce((acc, o) => acc + o.fillLots, 0);
  const publicFill = sim.clearing.volume - creatorFill;
  if (creatorFill <= 0 || publicFill <= 0) return null;

  const totalUnits = CURVE_POINTS[sim.clearing.volume]!.costUnits;
  const creatorPublicUnits = CURVE_POINTS[creatorFill]!.costUnits;
  const retailPublicUnits = totalUnits - creatorPublicUnits;
  const creatorPublicAvg = creatorPublicUnits / creatorFill;
  const retailPublicAvg = retailPublicUnits / publicFill;
  const spreadPct = ((retailPublicAvg - creatorPublicAvg) / creatorPublicAvg) * 100;

  const creatorSealedPay = sim.orders
    .filter((o) => o.role === 'Creator')
    .reduce((acc, o) => acc + o.paymentUnits, 0);
  const retailSealedPay = sim.chargedUnits - creatorSealedPay;

  return {
    creatorLots: creatorFill,
    publicLots: publicFill,
    publicCurveCreatorCostUnits: creatorPublicUnits,
    publicCurveCreatorAvgUnits: creatorPublicAvg,
    publicCurveRetailCostUnits: retailPublicUnits,
    publicCurveRetailAvgUnits: retailPublicAvg,
    publicCurveSpreadPct: spreadPct,
    sealedUniformAvgUnits: sim.batchAvgUnitsPerLot,
    sealedCreatorAvgUnits: creatorSealedPay / creatorFill,
    sealedRetailAvgUnits: retailSealedPay / publicFill,
  };
}

export const SIMULATOR_PRESETS: readonly SimulatorPreset[] = [
  {
    id: 'balanced-fork',
    name: 'Fork-Verified Opening (Balanced Demand)',
    badge: 'Rationed Marginal Tier',
    description:
      'Six sealed orders spanning tiers L=2..L=10 clear with marginal-tier pro-rata rationing and exact zero-dust telescoping ceiling payments.',
    bids: [
      { id: 1, label: 'Alpha Vault', address: '0x7a2F…91cE', role: 'Fund', quantity: 14, limitTier: 10, balanceUnits: 30_000 },
      { id: 2, label: 'Retail #1', address: '0x3c91…4bA2', role: 'Public', quantity: 12, limitTier: 8, balanceUnits: 20_000 },
      { id: 3, label: 'Builder Bot', address: '0x91e4…0fD8', role: 'Sniper Bot', quantity: 15, limitTier: 7, balanceUnits: 25_000 },
      { id: 4, label: 'Retail #2', address: '0x5b02…77a1', role: 'Public', quantity: 14, limitTier: 7, balanceUnits: 20_000 },
      { id: 5, label: 'Retail #3', address: '0x2d88…e104', role: 'Public', quantity: 10, limitTier: 5, balanceUnits: 15_000 },
      { id: 6, label: 'Low Bid', address: '0x84f1…22b9', role: 'Public', quantity: 9, limitTier: 2, balanceUnits: 10_000 },
    ],
  },
  {
    id: 'creator-equalized',
    name: 'Creator Self-Buy Equalized (Public vs Sealed)',
    badge: '65.6% BSC Issue',
    description:
      'Demonstrates the primary four.meme asymmetry: a creator buying 25 lots in block 0 on an open curve gets 419.8 cWBNB/lot while subsequent retail pays 754+ cWBNB/lot. Under OpenBell, everyone shares the exact same batch average cost.',
    bids: [
      { id: 1, label: 'Token Creator', address: '0xDeV0…4444', role: 'Creator', quantity: 25, limitTier: 12, balanceUnits: 40_000 },
      { id: 2, label: 'Early Community A', address: '0x11aB…8812', role: 'Public', quantity: 12, limitTier: 11, balanceUnits: 20_000 },
      { id: 3, label: 'Early Community B', address: '0x22cD…9934', role: 'Public', quantity: 10, limitTier: 10, balanceUnits: 20_000 },
      { id: 4, label: 'Early Community C', address: '0x33eF…1056', role: 'Public', quantity: 10, limitTier: 9, balanceUnits: 15_000 },
      { id: 5, label: 'Late Sniper', address: '0x99fA…7710', role: 'Sniper Bot', quantity: 8, limitTier: 8, balanceUnits: 15_000 },
    ],
  },
  {
    id: 'safety-cap',
    name: 'Safety Cap Hit (T = 79 CAP)',
    badge: 'Blocks Premature Migration',
    description:
      'Oversubscribed demand clears at N_14..N_31 = 79 lots (96,226 cWBNB), leaving exactly 1 full lot (100M tokens) unsold in Vault so SoldOut / PancakeSwap V2 migration cannot fire during settlement.',
    bids: [
      { id: 1, label: 'Whale Desk', address: '0xAa10…9911', role: 'Fund', quantity: 35, limitTier: 18, balanceUnits: 90_000 },
      { id: 2, label: 'Token Creator', address: '0xDeV0…4444', role: 'Creator', quantity: 20, limitTier: 16, balanceUnits: 40_000 },
      { id: 3, label: 'Momentum Bot', address: '0xBb22…7733', role: 'Sniper Bot', quantity: 25, limitTier: 15, balanceUnits: 45_000 },
      { id: 4, label: 'Retail #1', address: '0xCc33…5544', role: 'Public', quantity: 18, limitTier: 14, balanceUnits: 30_000 },
      { id: 5, label: 'Retail #2', address: '0xDd44…3322', role: 'Public', quantity: 12, limitTier: 14, balanceUnits: 20_000 },
    ],
  },
  {
    id: 'sub-quorum',
    name: 'Zero Volume / < 3 Funded → Auto Refund',
    badge: 'Masked Tuple (0)',
    description:
      'Only 2 funded orders plus 1 unfunded ghost bid (0 cWBNB transferred). Fails m = 3 funded quorum: published clearing tuple is masked to (false, 0, 0, false, 0, 0), escrow returns 100%, and direct curve trading opens.',
    bids: [
      { id: 1, label: 'Retail #1', address: '0x3c91…4bA2', role: 'Public', quantity: 10, limitTier: 6, balanceUnits: 10_000 },
      { id: 2, label: 'Retail #2', address: '0x5b02…77a1', role: 'Public', quantity: 8, limitTier: 5, balanceUnits: 10_000 },
      { id: 3, label: 'Ghost Bid (Unfunded)', address: '0x0000…bad0', role: 'Sniper Bot', quantity: 50, limitTier: 14, balanceUnits: 0 },
    ],
  },
  {
    id: 'timeout-rewrap',
    name: 'Timeout Rewrap Recovery',
    badge: 'Expiry > closeAt + 1800s',
    description:
      'Auction cleared and unwrapped T * p_{k*} cWBNB into WBNB, then stalled past strict expiry (block.timestamp > closeAt + 1800s). Permissionless abort() rewraps 100% of WBNB into cWBNB and unlocks normal curve trading simultaneously.',
    simulateTimeoutRewrap: true,
    bids: [
      { id: 1, label: 'Alpha Vault', address: '0x7a2F…91cE', role: 'Fund', quantity: 15, limitTier: 8, balanceUnits: 20_000 },
      { id: 2, label: 'Retail #1', address: '0x3c91…4bA2', role: 'Public', quantity: 12, limitTier: 7, balanceUnits: 15_000 },
      { id: 3, label: 'Retail #2', address: '0x5b02…77a1', role: 'Public', quantity: 10, limitTier: 6, balanceUnits: 15_000 },
      { id: 4, label: 'Retail #3', address: '0x2d88…e104', role: 'Public', quantity: 8, limitTier: 6, balanceUnits: 12_000 },
    ],
  },
];
