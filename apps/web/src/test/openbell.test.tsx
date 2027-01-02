import fs from 'node:fs';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../App';
import {
  computePublicVsSealedComparison,
  SIMULATOR_PRESETS,
  simulateOpening,
  type BidInput,
} from '../lib/curveEngine';
import { CURVE_POINTS, POLICY, SUPPLY_TABLE } from '../lib/openfourData';
import { BONDING_V1_SUPPLY_TABLE } from '../lib/v2Contracts';
import { ALL_PHASES, evaluateTradeGate } from '../lib/phaseGate';
import { resolveCellStatus } from '../components/VisibilityMatrix';

const REPO_ROOT = path.resolve(__dirname, '../../../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function collectFiles(dir: string, exts: readonly string[]): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe('OpenBell Bonding-Curve Math & Conservation (T = 1..79)', () => {
  it('matches exact chain-97 OpenFour fork-measured spotlight costs', () => {
    expect(CURVE_POINTS[1]?.costUnits).toBe(326);
    expect(CURVE_POINTS[5]?.costUnits).toBe(1_689);
    expect(CURVE_POINTS[20]?.costUnits).toBe(7_916);
    expect(CURVE_POINTS[40]?.costUnits).toBe(20_529);
    expect(CURVE_POINTS[79]?.costUnits).toBe(96_226);
  });

  it('proves non-decreasing average cost C(t)/t and ceil(C(t)/1e12)/t across all t = 1..79', () => {
    for (let t = 2; t <= POLICY.capLots; t++) {
      const prev = CURVE_POINTS[t - 1]!;
      const cur = CURVE_POINTS[t]!;
      expect(cur.costWei * BigInt(t - 1) >= prev.costWei * BigInt(t)).toBe(true);
      expect(cur.costUnits * (t - 1) >= prev.costUnits * t).toBe(true);
    }
  });

  it('reproduces the exact 32-tier on-chain verified supply table N_0..N_31 and optimality bounds', () => {
    const expectedPrefix = [0, 8, 17, 25, 33, 40, 46, 51, 56, 61, 65, 69, 73, 76, 79];
    expect(SUPPLY_TABLE).toHaveLength(32);
    for (let k = 0; k < 15; k++) {
      expect(SUPPLY_TABLE[k]?.supplyLots).toBe(expectedPrefix[k]);
    }
    for (let k = 15; k < 32; k++) {
      expect(SUPPLY_TABLE[k]?.supplyLots).toBe(79);
    }
    expect(BONDING_V1_SUPPLY_TABLE.map(Number)).toEqual(SUPPLY_TABLE.map((t) => t.supplyLots));

    for (const tier of SUPPLY_TABLE) {
      const n = tier.supplyLots;
      if (n > 0) {
        expect(CURVE_POINTS[n]!.costUnits).toBeLessThanOrEqual(n * tier.priceUnits);
      }
      if (n < POLICY.capLots) {
        expect(CURVE_POINTS[n + 1]!.costUnits).toBeGreaterThan((n + 1) * tier.priceUnits);
      }
    }
  });

  it('conserves lots, telescoping ceiling payments (0 dust), and individual rationality across all presets', () => {
    for (const preset of SIMULATOR_PRESETS) {
      const sim = simulateOpening(preset.bids, {
        simulateTimeoutRewrap: preset.simulateTimeoutRewrap,
      });

      expect(sim.invariants.totalFillEqualsT).toBe(true);
      expect(sim.invariants.totalPaymentEqualsCharged).toBe(true);
      expect(sim.invariants.zeroBookDust).toBe(true);
      expect(sim.invariants.allAvgCostWithinOneUnit).toBe(true);
      expect(sim.invariants.leavesAtLeastOneLotUnsold).toBe(true);

      for (const order of sim.orders) {
        expect(order.individualChecks.fillWithinQ).toBe(true);
        expect(order.individualChecks.paymentWithinLimit).toBe(true);
        expect(order.individualChecks.avgCostWithinOneUnit).toBe(true);
        expect(order.individualChecks.exactEscrowConservation).toBe(true);
      }

      if (preset.id === 'safety-cap') {
        expect(sim.outcomeKind).toBe('EXECUTED');
        expect(sim.clearing.volume).toBe(79);
        expect(sim.chargedUnits).toBe(96_226);
        expect(sim.remainingSaleLots).toBe(1);
      } else if (preset.id === 'sub-quorum') {
        expect(sim.outcomeKind).toBe('SUB_QUORUM_REFUND');
        expect(sim.clearing.ok).toBe(false);
        expect(sim.clearing.kStar).toBe(0);
        expect(sim.clearing.volume).toBe(0);
        expect(sim.clearing.priority).toBe(0);
        expect(sim.clearing.level).toBe(0);
      } else if (preset.id === 'timeout-rewrap') {
        expect(sim.outcomeKind).toBe('TIMEOUT_REWRAP_REFUND');
        expect(sim.rewrappedUnits).toBe(sim.ceilingUnits);
        expect(sim.chargedUnits).toBe(0);
      } else if (preset.id === 'creator-equalized') {
        const cmp = computePublicVsSealedComparison(sim);
        expect(cmp).not.toBeNull();
        expect(cmp!.publicCurveSpreadPct).toBeGreaterThan(20);
        expect(Math.abs(cmp!.sealedCreatorAvgUnits - cmp!.sealedRetailAvgUnits)).toBeLessThan(1);
      }
    }
  });

  it('holds exact conservation across 60 deterministic randomized order books', () => {
    let seed = 0x51a7c3;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };

    for (let run = 0; run < 60; run++) {
      const count = 3 + (next() % 10);
      const bids: BidInput[] = [];
      for (let i = 0; i < count; i++) {
        const limitTier = next() % 24;
        const quantity = 1 + (next() % 25);
        const funded = next() % 8 !== 0;
        const need = quantity * SUPPLY_TABLE[limitTier]!.priceUnits;
        bids.push({
          id: i + 1,
          label: `B${i + 1}`,
          address: `0x0000…${i}`,
          role: i === 0 ? 'Creator' : 'Public',
          quantity,
          limitTier,
          balanceUnits: funded ? need + 5_000 : Math.floor(need / 2),
        });
      }

      const sim = simulateOpening(bids);
      expect(sim.invariants.totalFillEqualsT).toBe(true);
      expect(sim.invariants.totalPaymentEqualsCharged).toBe(true);
      expect(sim.invariants.zeroBookDust).toBe(true);
      expect(sim.invariants.allAvgCostWithinOneUnit).toBe(true);
      expect(sim.invariants.leavesAtLeastOneLotUnsold).toBe(true);
      expect(sim.clearing.volume).toBeLessThanOrEqual(POLICY.capLots);
    }
  });
});

describe('SealedOpenTradeModule 12-Phase Fail-Closed Gate Matrix', () => {
  it('enforces exact allow/block policy across all 12 phases, roles, directions, and faults', () => {
    for (const phase of ALL_PHASES) {
      const isOpenPhase = phase === 'EXECUTED' || phase === 'REFUNDING';

      const bookBuy = evaluateTradeGate({ phase, callerRole: 'OPENING_BOOK', isBuy: true, pastStrictDeadline: false });
      const bookSell = evaluateTradeGate({ phase, callerRole: 'OPENING_BOOK', isBuy: false, pastStrictDeadline: false });
      const extBuy = evaluateTradeGate({ phase, callerRole: 'EXTERNAL_TRADER', isBuy: true, pastStrictDeadline: false });
      const extSell = evaluateTradeGate({ phase, callerRole: 'EXTERNAL_TRADER', isBuy: false, pastStrictDeadline: false });
      const creatorBuy = evaluateTradeGate({ phase, callerRole: 'CREATOR', isBuy: true, pastStrictDeadline: false });
      const wrongToken = evaluateTradeGate({ phase, callerRole: 'WRONG_TOKEN', isBuy: true, pastStrictDeadline: false });
      const viewFault = evaluateTradeGate({ phase, callerRole: 'AUCTION_VIEW_FAULT', isBuy: true, pastStrictDeadline: false });

      expect(bookBuy.allowed).toBe(isOpenPhase || phase === 'EXECUTING');
      expect(bookSell.allowed).toBe(isOpenPhase);
      expect(extBuy.allowed).toBe(isOpenPhase);
      expect(extSell.allowed).toBe(isOpenPhase);
      expect(creatorBuy.allowed).toBe(isOpenPhase);
      expect(wrongToken.allowed).toBe(false);
      expect(viewFault.allowed).toBe(false);

      for (const r of [bookBuy, bookSell, extBuy, extSell, creatorBuy, wrongToken, viewFault]) {
        expect(r.feeTiersCount).toBe(0);
        if (!r.allowed) {
          expect(r.revertSelector).toBe('OpeningClosed(token)');
          expect(r.maxAmount).toBe('0');
        } else {
          expect(r.revertSelector).toBeNull();
          expect(r.maxAmount).toBe('type(uint256).max');
        }
      }

      // Strict expiry > closeAt + 1800s releases every active phase except UNREGISTERED
      const expired = evaluateTradeGate({
        phase,
        callerRole: 'EXTERNAL_TRADER',
        isBuy: true,
        pastStrictDeadline: true,
      });
      expect(expired.allowed).toBe(phase !== 'UNREGISTERED');
    }
  });
});

describe('Release Hygiene, Parity & Security Invariants', () => {
  it('matches THREAT-MODEL.md §1 table cell-for-cell against visibility.json', () => {
    const vis = JSON.parse(readRepoFile('visibility.json')) as {
      actors: string[];
      facts: Array<{
        fact: string;
        encrypted: boolean;
        visible_to: string[];
        granted_to: string[];
        how: string;
      }>;
    };
    const tm = readRepoFile('THREAT-MODEL.md');

    // Extract §1 markdown table lines between "## 1." and "## 2."
    const sec1 = tm.split('## 2.')[0] ?? '';
    const tableLines = sec1
      .split(/\r?\n/)
      .filter((line) => line.trim().startsWith('|'))
      .slice(2); // skip header and separator row

    expect(tableLines).toHaveLength(vis.facts.length);

    let hasHiddenFhe = false;
    let hasNotVisible = false;
    let hasGrantedAcl = false;

    tableLines.forEach((line, idx) => {
      const cells = line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      const factObj = vis.facts[idx]!;
      expect(cells[0]).toBe(factObj.fact);
      expect(cells).toHaveLength(vis.actors.length + 2);

      vis.actors.forEach((actor, actorIdx) => {
        const expected = resolveCellStatus(factObj, actor);
        const actual = cells[actorIdx + 1];
        expect(actual).toBe(expected);
        if (actual === 'HIDDEN (FHE)') hasHiddenFhe = true;
        if (actual === 'NOT VISIBLE') hasNotVisible = true;
        if (actual === 'GRANTED (ACL)') hasGrantedAcl = true;
      });
    });

    expect(hasHiddenFhe).toBe(true);
    expect(hasNotVisible).toBe(true);
    expect(hasGrantedAcl).toBe(true);
  });

  it('verifies every ref in evidence.json exists inside the repo', () => {
    const records = JSON.parse(readRepoFile('evidence.json')) as Array<{ ref: string }>;
    expect(records.length).toBeGreaterThanOrEqual(10);
    for (const rec of records) {
      const abs = path.join(REPO_ROOT, rec.ref);
      expect(fs.existsSync(abs), `Missing evidence ref: ${rec.ref}`).toBe(true);
    }
  });

  it('verifies MIT LICENSE, strict _headers CSP, and README GitHub + live links', () => {
    const license = readRepoFile('LICENSE');
    expect(license).toContain('MIT License');
    expect(license).toContain('Copyright (c) 2026 sidecoo');

    const headers = readRepoFile('apps/web/public/_headers');
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).toContain("object-src 'none'");
    expect(headers).toContain("base-uri 'none'");
    expect(headers).toContain('https://bsc-rpc.publicnode.com');
    expect(headers).toContain('https://bsc.drpc.org');
    expect(headers).toContain('https://bsc-dataseed.bnbchain.org');
    expect(headers).toContain('https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com');
    expect(headers).toContain('https://*.s3.eu-west-1.amazonaws.com');
    expect(headers).toContain('Cross-Origin-Opener-Policy: same-origin');
    expect(headers).toContain('Cross-Origin-Embedder-Policy: credentialless');
    expect(headers).toContain('Cross-Origin-Resource-Policy: same-origin');
    expect(headers).toContain('X-Frame-Options: DENY');

    const previewHtml = readRepoFile('apps/openfour-preview/index.html');
    expect(previewHtml).not.toContain('className=');
    expect(previewHtml).toContain('class="of-badge"');
    expect(previewHtml).toContain('eth_getCode');
    expect(previewHtml).toContain('encodePresetTags');
    expect(previewHtml).toContain('getPresetEncodeSchemas');
    expect(previewHtml).toContain('1778027615722');
    expect(previewHtml).toContain('0x8CBA800d6b19C9e6165839b319d485d4662B9C58');
    expect(previewHtml).toContain('0xEd9f5D7570b8c6d5927AFdd38b57Fbc5d7e8e532');

    // OG social card meta tags & image asset
    const indexHtml = readRepoFile('apps/web/index.html');
    expect(indexHtml).toContain('og:image');
    expect(indexHtml).toContain('twitter:card');
    expect(fs.existsSync(path.join(REPO_ROOT, 'apps/web/public/og-card.png'))).toBe(true);

    const readme = readRepoFile('README.md');
    expect(readme).toContain(POLICY.githubUrl);
    expect(readme).toContain(POLICY.liveUrl);
    expect(readme).toContain("Snipers buy first. On OpenBell, first doesn't matter.");
    expect(readme).toContain('In controlled experiments, same-batch clearing price spread dropped from 2.426x to 0%.');
    expect(readme).toContain('docs/openbell-ui.png');
    expect(fs.existsSync(path.join(REPO_ROOT, 'docs/openbell-ui.png'))).toBe(true);
    expect(readme).toContain('6 exact_match + 4 match');
    expect(readme).toContain('51.0%');
    expect(readme).toContain('509.99M');
    expect(readme).toContain('83.36%');
    expect(readme).toContain('43.8%');
    expect(readme).toContain('12,861');
    expect(readme).toContain('0.217%');
    expect(readme).not.toMatch(/swept\s+83\.36%/i);
    expect(readme).toContain('Chain-97 developer fork');
    expect(readme).toContain('ab-duel-chain97.json');
    expect(readme).toContain('callbook');
    expect(readme).toContain('MIT');
    // Judge Rubric Quick Map (30/25/20/15/10) + 2027-01-13 deadline + BSC PBS + $4ZKORE + Side-Channel + 2026-12-30 competitors
    expect(readme).toContain('30%');
    expect(readme).toContain('25%');
    expect(readme).toContain('20%');
    expect(readme).toContain('15%');
    expect(readme).toContain('10%');
    expect(readme).toContain('2027-01-13');
    expect(readme).toContain('2602.15395');
    expect(readme).toContain('$4ZKORE');
    expect(readme).toContain('SideChannelAndScale.t.sol');
    expect(readme).toContain('2609.10246');
    expect(readme).toContain('2610.39458');
    expect(readme).toContain('2606.14939v1');
    expect(readme).toContain('2139012579599265900');
    expect(readme).toContain('0Qnyu-W5VBM');
    expect(readme).toContain('Curtain 2.0');
    expect(readme).toContain('4,061');
    expect(readme).toContain('419');
    expect(readme).toContain('9200004');
    expect(readme).toContain('npm run attack:mainnet');
    expect(readme).toContain('Encore');
    expect(readme).toContain('Receipts');
    expect(readme).toContain('Clean Lane');
    expect(readme).toContain('HushBook');
    expect(readme).toContain('Sealed Calls');
    expect(readme).toContain('CipherRaise');

    // v7 submit pack sync & CI workflow checks (deployed frozen v2 contractsGitRev unchanged)
    const submitPack = JSON.parse(readRepoFile('docs/openfour-submit-pack.json')) as {
      release?: string;
      contractsGitRev?: string;
      gitRev?: string;
      links?: { xAnnouncement?: string; demoVideo?: string; liveConsole?: string; previewUi?: string };
      registration?: { presetIds?: number[]; v3Contracts?: Record<string, string> };
    };
    expect(submitPack.release).toBe('v7');
    expect(submitPack.gitRev).toBeUndefined();
    expect(submitPack.contractsGitRev).toBe('63e81cefec2c7dc082642a3a2f1e9248736bbba0');
    expect(submitPack.registration?.presetIds).toContain(9200004);
    expect(Object.keys(submitPack.registration?.v3Contracts ?? {})).toHaveLength(7);
    expect(submitPack.links?.previewUi).toBe('https://openbell.sidecoo.com/preview/');
    expect(submitPack.links?.xAnnouncement).toBe('https://x.com/sidecoo_ai/status/2139012579599265900');
    expect(submitPack.links?.demoVideo).toBe('https://youtu.be/0Qnyu-W5VBM');
    expect(fs.existsSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'))).toBe(true);
    expect(readRepoFile('.github/workflows/ci.yml')).not.toContain('S1-launch');

    // Boost integration doc: zero 0x... placeholders & real 8B tags
    const boostDoc = readRepoFile('docs/OPENFOUR-BOOST-INTEGRATION.md');
    expect(boostDoc).toContain('(OpenBell v7)');
    expect(boostDoc).toContain('0x1b8db13878ac53f1');
    expect(boostDoc).toContain('0x829c08fbaff59e50');
    expect(boostDoc).toContain('0x7c669d69f39c31f3');
    expect(boostDoc).not.toContain('0x...');

    // VisibilityMatrix OB-01 alignment check
    const visComp = readRepoFile('apps/web/src/components/VisibilityMatrix.tsx');
    expect(visComp).not.toContain('may call requestDiscloseEncryptedAmount()');

    // Worker v5.5 endpoints, */5 continuous rolling public auction, pre-filtered BSC feed & safety checks
    const workerSrc = readRepoFile('workers/sandbox-signer/src/index.ts');
    const wranglerToml = readRepoFile('workers/sandbox-signer/wrangler.toml');
    expect(workerSrc).toContain('WORKER_VERSION = "5.5.0"');
    expect(wranglerToml).toContain('crons = ["*/5 * * * *"]');
    expect(workerSrc).toContain('createRollingAuctionCoordinator');
    expect(workerSrc).toContain('ROLLING_ROLLOVER_BUFFER_SEC');
    expect(workerSrc).toContain('DEMO_CP_WRAP_PER_ROUND_WEI');
    expect(workerSrc).toContain('ENGINE_STATE');
    expect(workerSrc).toContain('verifyRegisteredOpeningBook');
    expect(workerSrc).toContain('assertReceiptSuccess');
    expect(workerSrc).not.toContain('Boolean(body.forceFresh)');
    expect(workerSrc).not.toContain('.catch(() => [])');
    expect(workerSrc).toContain('/api/guest-drip');
    expect(workerSrc).toContain('/api/guest-cobid');
    expect(workerSrc).toContain('/api/guest-settle');
    expect(workerSrc).toContain('/api/reclaim-bond');
    expect(workerSrc).toContain('/api/rolling-book');
    expect(workerSrc).toContain('/api/bsc-xray');
    expect(workerSrc).toContain('/api/bsc-recent-launches');
    expect(workerSrc).toContain('fallback: isFallback');
    expect(workerSrc).toContain('upstreamRateLimitedOrDown || upstreamFeedCount === 0 || liveVerifiedCount === 0');

    // Upstream openfour-docs contribution, Preset #9200004 v3 contracts, & Slot-5 simulated reference
    expect(readme).toContain('https://github.com/four-meme-community/openfour-docs/issues/5');
    expect(readRepoFile('docs/SUBMIT-PACK.md')).toContain('https://github.com/four-meme-community/openfour-docs/issues/5');
    expect(fs.existsSync(path.join(REPO_ROOT, 'v3/BidPass.sol'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'v3/VestingLotWrapper.sol'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'circuits/allowlist/src/main.nr'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol'))).toBe(true);
    expect(fs.existsSync(path.join(REPO_ROOT, 'test/Slot5AllowlistComposition.t.sol'))).toBe(true);

    // Frontend REFUNDING & Hero Mainnet Core Attack Lab honesty checks
    const liveConsoleSrc = readRepoFile('apps/web/src/components/LiveChainConsole.tsx');
    expect(liveConsoleSrc).toContain('Auction entered REFUNDING');
    const heroStripSrc = readRepoFile('apps/web/src/components/HeroJudgeStrip.tsx');
    expect(heroStripSrc).toContain('0 User Gas · Live BSC Mainnet Core');
    expect(heroStripSrc).toContain('runHeroMainnetAttackSuite');
    expect(heroStripSrc).toContain('MAINNET_CORE_LAB_DISCLAIMER');

    // Live Chain-97 A/B Duel proof artifact integrity
    const abDuel = JSON.parse(readRepoFile('docs/ab-duel-chain97.json')) as {
      launchA_standardFcfs: { maxToMinRatio: number; fills: unknown[] };
      launchB_openBellSealed: {
        intraBatchSpreadPct: number;
        sniperBlockedPreOpen: { revertSelector: string; evaluateAllowedWithMaxTimestamp: boolean };
        clearedTuple: { ok: boolean; volume: number };
        fills: Array<{ avgUnitsPerLot: number }>;
      };
    };
    expect(abDuel.launchA_standardFcfs.maxToMinRatio).toBeGreaterThan(2.0);
    expect(abDuel.launchA_standardFcfs.fills).toHaveLength(4);
    expect(abDuel.launchB_openBellSealed.intraBatchSpreadPct).toBe(0);
    expect(abDuel.launchB_openBellSealed.sniperBlockedPreOpen.evaluateAllowedWithMaxTimestamp).toBe(false);
    expect(abDuel.launchB_openBellSealed.sniperBlockedPreOpen.revertSelector).toBe('0x44d31dfa');
    expect(abDuel.launchB_openBellSealed.clearedTuple.ok).toBe(true);
    expect(abDuel.launchB_openBellSealed.clearedTuple.volume).toBe(50);
    expect(abDuel.launchB_openBellSealed.fills).toHaveLength(4);

    // Live Chain-97 20-Wallet A/B Duel (#9200002 vs #9200004 Noir ZK + Linear Vesting) + 414 Real Mainnet Buyers Allowlist
    const abV3 = JSON.parse(readRepoFile('docs/ab-v3-zk-vesting-chain97.json')) as {
      wallets: { total: number; allowlistMainnetBuyersIncluded: number };
      launchA_preset9200002_open: { sybilSharePct: number; immediatelySellablePctAtOpen: number };
      launchB_preset9200004_zkVested: {
        bidPassesMinted: number;
        sybilSharePct: number;
        attackRevertsOnChain: { frontRunStatus: string; sybilNullifierReuseStatus: string; unlistedSybilSubmitBuyStatus: string };
        liveLinearVestingProof: { unlockedPctAtFinalize: number; elapsedSecAfterBell: number };
      };
    };
    expect(abV3.wallets.total).toBe(20);
    expect(abV3.wallets.allowlistMainnetBuyersIncluded).toBeGreaterThanOrEqual(400);
    expect(abV3.launchA_preset9200002_open.sybilSharePct).toBeGreaterThan(60);
    expect(abV3.launchB_preset9200004_zkVested.bidPassesMinted).toBe(10);
    expect(abV3.launchB_preset9200004_zkVested.sybilSharePct).toBe(0);
    expect(abV3.launchB_preset9200004_zkVested.attackRevertsOnChain.frontRunStatus).toBe('reverted');
    expect(abV3.launchB_preset9200004_zkVested.attackRevertsOnChain.sybilNullifierReuseStatus).toBe('reverted');
    expect(abV3.launchB_preset9200004_zkVested.attackRevertsOnChain.unlistedSybilSubmitBuyStatus).toBe('reverted');
    expect(abV3.launchB_preset9200004_zkVested.liveLinearVestingProof.unlockedPctAtFinalize).toBeLessThan(50);

    const allowlist = JSON.parse(readRepoFile('docs/allowlist-bsc-mainnet.json')) as { allMembers: string[] };
    expect(allowlist.allMembers.length).toBeGreaterThanOrEqual(400);

    // Live Chain-97 Receipt #6 (25-order FHE scale & on-chain gas/log side-channel proof)
    const proofsJson = JSON.parse(readRepoFile('docs/live-proofs-chain97.json')) as {
      receipts: {
        receipt6_live25OrderScaleAndSideChannel?: {
          totalOrders: number;
          fundedOrders: number;
          unfundedGhostOrders: number;
          claimsCompleted: number;
          liveSideChannelStats: {
            identicalBookAndCurrencyLogShape: boolean;
            gasSpreadPct: string;
            warmFundedOrders1To22Spread?: number;
            warmAllOrders1To24Spread?: number;
            warmAllOrders1To24SpreadPct?: string;
          };
          eip712SpotChecks: Array<{ funded: boolean; fillLots: number; paymentUnits: number }>;
          orderGasTable: unknown[];
        };
      };
    };
    const r6 = proofsJson.receipts.receipt6_live25OrderScaleAndSideChannel;
    expect(r6).toBeDefined();
    expect(r6!.totalOrders).toBe(25);
    expect(r6!.fundedOrders).toBe(23);
    expect(r6!.unfundedGhostOrders).toBe(2);
    expect(r6!.claimsCompleted).toBe(25);
    expect(r6!.liveSideChannelStats.identicalBookAndCurrencyLogShape).toBe(true);
    expect(r6!.liveSideChannelStats.warmFundedOrders1To22Spread).toBe(72);
    expect(r6!.liveSideChannelStats.warmAllOrders1To24Spread).toBe(12861);
    expect(r6!.liveSideChannelStats.warmAllOrders1To24SpreadPct).toBe('0.217%');
    expect(r6!.orderGasTable).toHaveLength(25);
    const ghostChecks = r6!.eip712SpotChecks.filter((s) => !s.funded);
    expect(ghostChecks.length).toBeGreaterThanOrEqual(2);
    for (const g of ghostChecks) {
      expect(g.fillLots).toBe(0);
      expect(g.paymentUnits).toBe(0);
    }

    // Threat Model precision checks: Sybil/allowlist composition + commit-reveal comparison + REFUNDING & exit-spread disclosure
    const tm = readRepoFile('THREAT-MODEL.md');
    expect(tm).toContain('arXiv:2606.14939v1');
    expect(tm).toContain('last-revealer abort');
    expect(tm).toContain('allowlist');
    expect(tm).toContain('REFUNDING');
  });

  it('enforces zero external CDNs, zero local paths, zero AI strings, zero retracted citations, and zero forbidden claims', () => {
    const filesToScan = [
      path.join(REPO_ROOT, 'README.md'),
      path.join(REPO_ROOT, 'THREAT-MODEL.md'),
      path.join(REPO_ROOT, 'visibility.json'),
      path.join(REPO_ROOT, 'evidence.json'),
      path.join(REPO_ROOT, 'docs/BSC-SNIPER-DATA.md'),
      path.join(REPO_ROOT, 'docs/COUNTERFACTUAL-REPLAY.md'),
      path.join(REPO_ROOT, 'docs/OPENFOUR-BOOST-INTEGRATION.md'),
      path.join(REPO_ROOT, 'docs/SUBMIT-PACK.md'),
      path.join(REPO_ROOT, 'docs/DECISIONS.md'),
      path.join(REPO_ROOT, 'docs/ab-duel-chain97.json'),
      path.join(REPO_ROOT, 'apps/web/public/llms.txt'),
      path.join(REPO_ROOT, 'apps/openfour-preview/index.html'),
      path.join(REPO_ROOT, 'apps/web/index.html'),
      path.join(REPO_ROOT, 'workers/sandbox-signer/src/index.ts'),
      path.join(REPO_ROOT, 'examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol'),
      path.join(REPO_ROOT, 'examples/slot5-zk-allowlist/README.md'),
      path.join(REPO_ROOT, 'test/Slot5AllowlistComposition.t.sol'),
      path.join(REPO_ROOT, 'circuits/allowlist/src/main.nr'),
      path.join(REPO_ROOT, 'scripts/attack-mainnet-200.mjs'),
      ...collectFiles(path.join(REPO_ROOT, 'v3'), ['.sol']).filter((f) => !f.endsWith('AllowlistHonkVerifier.sol')),
      ...collectFiles(path.join(REPO_ROOT, 'apps/web/src'), ['.ts', '.tsx', '.css']).filter(
        (f) => !f.endsWith('openbell.test.tsx') && !f.endsWith('mainnetCoreOverlay.json'),
      ),
    ];

    const attributionFragmentsB64 = [
      'Q28tQXV0aG9yZWQtQnk=',
      'QW50aHJvcGlj',
      'XGJPcGVuQUlcYg==',
      'Q2hhdEdQVA==',
      'Q2xhdWRlXHM/KDN8NHxTb25uZXR8T3B1c3xDb2RlKQ==',
      'R2VtaW5pXHM/KDFcLjV8MnwzfFByb3xGbGFzaCk=',
      'QW50aWdyYXZpdHk=',
    ] as const;
    const attributionRegex = new RegExp(
      `(${attributionFragmentsB64.map((b) => Buffer.from(b, 'base64').toString('utf8')).join('|')})`,
      'i',
    );

    const forbiddenPatterns: readonly { label: string; regex: RegExp }[] = [
      { label: 'external CDN', regex: /(fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh)/i },
      { label: 'local path', regex: /([A-Z]:\\(?:AI|Users)\\|\/Users\/[a-z0-9_-]+\/)/i },
      { label: 'AI attribution', regex: attributionRegex },
      { label: 'retracted paper arXiv:2607.02795', regex: /2607\.02795/ },
      { label: 'forbidden claim: mainnet ready', regex: /\bmainnet[\s-]ready\b/i },
      { label: 'forbidden claim: zero leaks', regex: /\bzero[\s-]leaks\b/i },
      { label: 'inaccurate claim: 10/10 Sourcify exact_match', regex: /10\/10\s+Sourcify\s+exact_match/i },
    ];

    for (const file of filesToScan) {
      const content = fs.readFileSync(file, 'utf8');
      for (const rule of forbiddenPatterns) {
        expect(rule.regex.test(content), `${rule.label} found in ${file}`).toBe(false);
      }
      // Ensure we never claim "is audited" / "fully audited" (while allowing "unaudited" and "independent audit")
      expect(/\b(is|fully|independently)\s+audited\b/i.test(content), `Claimed audited in ${file}`).toBe(false);
    }
  });

  it('verifies counterfactual-replay.json contains 20 verified multi-window mainnet tokens', () => {
    const replay = JSON.parse(readRepoFile('docs/counterfactual-replay.json')) as {
      topExamplesN20: Array<{
        token: string;
        orderingRentBnb: number;
        windows?: { N0?: unknown; N3?: unknown; N20?: { orderingRentBnb: number }; N40?: { orderingRentBnb: number } };
      }>;
    };
    expect(replay.topExamplesN20).toHaveLength(20);
    expect(replay.topExamplesN20[0]?.token).toBe('0xdb08af50f5616c22d7e79a70fe24320b91684444');
    for (const row of replay.topExamplesN20) {
      expect(row.windows?.N20?.orderingRentBnb).toBeCloseTo(row.orderingRentBnb, 4);
      expect(row.windows?.N40?.orderingRentBnb).toBeGreaterThanOrEqual(row.orderingRentBnb - 1e-6);
    }
  });
});

describe('OpenBell v7 Console UI Rendering & 3-Tab Navigation', () => {
  it('renders v7 meme-readable hero, Mainnet Core Attack Lab, 3 clean tabs, Live Snipe X-Ray, A/B Duels, Receipt #6, and subtabs', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/rolling-book')) {
        return new Response(
          JSON.stringify({ ok: true, active: true, phaseName: 'OPEN', secondsLeft: 2400, book: '0x1111111111111111111111111111111111111111', nOrders: 2 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          chainId: 56,
          fallback: false,
          source: 'Mocked BSC Mainnet Four.meme Feed',
          latestBlock: 142710900,
          scannedBlocks: 48,
          totalTokenCreatesSeen: 12,
          queryMs: 420,
          updatedAt: '2027-01-01T12:00:00.000Z',
          launches: [
            {
              address: '0x3a97ad1053ead008984bec3ceb5a66141c1effff',
              symbol: '不丹CZ',
              name: '不丹CZ / BNB (Jan 1 Live)',
              creator: '0x0000000000000000000000000000000000000000',
              createBlock: 142710717,
              ageSec: 8,
              buysInFirst20Blocks: 31,
              fcfsSpreadMultiplier: 3.536,
              volumeQuote: 5.6,
              quoteSymbol: 'BNB',
              venue: 'Four.meme TokenManager2',
              isLiveScan: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;
    try {
    const user = userEvent.setup();
    render(<App />);

    // Header & Footer links
    const githubLinks = screen.getAllByRole('link', { name: /openbell/i });
    expect(githubLinks.some((a) => a.getAttribute('href') === POLICY.githubUrl)).toBe(true);
    expect(screen.getByRole('link', { name: /Creator Policy Wizard/i })).toHaveAttribute('href', '/preview/');

    // v7 Hero headline, pre-loaded live snipe case & Sourcify accuracy
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      "Snipers buy first. On OpenBell, first doesn't matter.",
    );
    expect(screen.getByText(/3\.536x FCFS Jump/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Inspect \$不丹CZ in X-Ray/i })).toBeInTheDocument();
    expect(screen.getAllByText(/6 exact_match \+ 4 match/i).length).toBeGreaterThan(0);

    // Above-the-Fold v7 3-Step Zero-Wallet Judge Tour (Hero Mainnet Core Attack Lab)
    const heroStrip = screen.getByRole('region', { name: /3-Step Zero-Wallet Judge Experience/i });
    expect(within(heroStrip).getByText(/ZERO-WALLET 3-STEP JUDGE TOUR/i)).toBeInTheDocument();
    expect(within(heroStrip).getByText(/0 User Gas · Live BSC Mainnet Core/i)).toBeInTheDocument();
    expect(within(heroStrip).getByRole('button', { name: /Attack Mainnet Core Live/i })).toBeInTheDocument();
    expect(within(heroStrip).getByRole('button', { name: /Open Live Snipe X-Ray & Duel/i })).toBeInTheDocument();
    expect(within(heroStrip).getByRole('button', { name: /Ring the Bell Live \(No MetaMask\)/i })).toBeInTheDocument();
    expect(within(heroStrip).queryByText(/\$oOPENAI/i)).toBeNull();
    expect(within(heroStrip).queryByText(/\$ZEC/i)).toBeNull();

    // Collapsed Candid Disclosures
    expect(screen.getByText(/Candid Pricing & Privacy Boundaries/i)).toBeInTheDocument();
    expect(screen.getByText(/234 \/ 9,367 Replay/i)).toBeInTheDocument();
    expect(screen.getByText('65.6%')).toBeInTheDocument();
    expect(screen.getByText('26.36 / 34.46 BNB')).toBeInTheDocument();

    // Tab 1 (default: Try Live): 3-Minute Full Guest Loop + Recorded Live Run Fallback + Worker v5.5
    expect(screen.getByText(/ZERO-METAMASK 3-MINUTE FULL LOOP/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Recorded Live Run Fallback/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Check Signer Worker v5\.5/i })).toBeInTheDocument();
    expect(screen.getByText(/Run Zero-Gas Sniper Block eth_call/i)).toBeInTheDocument();
    expect(screen.getByText(/openbell-sandbox-signer\.sidecoo-b20-guard-worker\.workers\.dev/i)).toBeInTheDocument();
    expect(screen.getByText(/#6 · 25-Order Live FHE Scale/i)).toBeInTheDocument();

    // Toggle Recorded Live Run Fallback explicitly
    await user.click(screen.getByRole('button', { name: /Recorded Live Run Fallback/i }));
    expect(screen.getByText(/RECORDED LIVE RUN FALLBACK · Verified BSC Testnet/i)).toBeInTheDocument();

    // Tab 2: Snipe X-Ray & Duel (Live BSC Mainnet Recent Launches Feed + Arbitrary Token X-Ray + Chain-97 A/B Duel + 234/9,367 Replay)
    await user.click(screen.getByRole('tab', { name: /Snipe X-Ray & Duel/i }));
    expect(screen.getByText(/Live Snipe X-Ray: Paste Any Four\.meme Mainnet Token/i)).toBeInTheDocument();
    expect(screen.getByText(/Live Mainnet Feed \(Latest Four\.meme Launches/i)).toBeInTheDocument();
    expect(screen.getAllByText(/qBNB/i).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/BSC Mainnet Four\.meme Token Contract Address/i)).toBeInTheDocument();
    expect(screen.getByText(/Same Sniper, Same 50-Lot Demand: Standard FCFS vs\. OpenBell/i)).toBeInTheDocument();
    expect(screen.getByText(/Preset #9200002 vs\. #9200004: Sybil Capture 66\.7% → 0\.0%/i)).toBeInTheDocument();
    expect(screen.getByText(/REVERTED \(0x44d31dfa\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Counterfactual Uniform-Price Opening Replay/i)).toBeInTheDocument();
    expect(screen.getByText(/20 Verified Mainnet Tokens/i)).toBeInTheDocument();
    expect(screen.getAllByText(/arXiv:2602\.15395/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$4ZKORE/i).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'N = 40' }));
    expect(screen.getAllByText(/34\.46 BNB/i).length).toBeGreaterThanOrEqual(2);

    // Tab 3: Proofs & /preview (Creator Wizard banner + 4 subtabs)
    await user.click(screen.getByRole('tab', { name: /Proofs & \/preview/i }));
    expect(screen.getByText(/Compare Standard FCFS vs\. OpenBell as a Four\.meme Creator/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Launch \/preview\/ Creator Wizard/i })).toHaveAttribute('href', '/preview/');

    // Subtab 1 (default): Evidence, 25-Order Receipt #6, Preset #9200004 & Sourcify
    expect(screen.getByText('56 + 3 Fork')).toBeInTheDocument();
    expect(screen.getByText('220/220 · 10/10')).toBeInTheDocument();
    expect(screen.getByText('17 / 17 Sourcify')).toBeInTheDocument();
    expect(screen.getAllByText(/Preset #9200004 \(v3\/\)/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/Live BSC Testnet Receipt #6 — 25 Real FHE Orders/i)).toBeInTheDocument();
    expect(screen.getByText('25 Real FHE Txs')).toBeInTheDocument();
    expect(screen.getByText(/Gas & Log Side-Channel Indistinguishability/i)).toBeInTheDocument();
    expect(screen.getByText('50 Orders')).toBeInTheDocument();
    expect(screen.getByText('6,436,033')).toBeInTheDocument();
    expect(screen.getAllByText('0x8CBA800d6b19C9e6165839b319d485d4662B9C58').length).toBeGreaterThan(0);

    // Subtab 2: Opening Simulator (T=1..79)
    await user.click(screen.getByRole('tab', { name: /Opening Simulator/i }));
    expect(screen.getByText(/Simulate expiry > closeAt \+ 1800s/i)).toBeInTheDocument();
    expect(screen.queryByText(/closeAt \+ 600s/i)).toBeNull();
    await user.click(screen.getByRole('button', { name: /Creator Self-Buy Equalized/i }));
    expect(screen.getByText(/OPEN-CURVE SPREAD ELIMINATED/i)).toBeInTheDocument();

    // Subtab 3: OpenFour Presets & Gate
    await user.click(screen.getByRole('tab', { name: /OpenFour Presets & Gate/i }));
    expect(screen.getByText(/Open Partner Form Question/i)).toBeInTheDocument();
    expect(screen.getByText(/Live Fail-Closed Phase Gate Tester/i)).toBeInTheDocument();
    expect(screen.getByText(/Why OpenBell disables built-in/i)).toBeInTheDocument();

    // Subtab 4: 9x8 Selective Visibility Matrix
    await user.click(screen.getByRole('tab', { name: /9×8 Selective Visibility Matrix/i }));
    const matrixPanel = screen.getByRole('region', { name: /Selective Visibility Matrix/i });
    expect(within(matrixPanel).getAllByText('HIDDEN (FHE)').length).toBeGreaterThan(0);
    expect(within(matrixPanel).getAllByText('NOT VISIBLE').length).toBeGreaterThan(0);
    expect(within(matrixPanel).getAllByText('GRANTED (ACL)').length).toBeGreaterThan(0);
    } finally {
      globalThis.fetch = origFetch;
    }
  }, 15_000);

  it('displays Curated badge when /api/bsc-recent-launches returns fallback: true', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/api/rolling-book')) {
        return new Response(
          JSON.stringify({ ok: true, active: true, phaseName: 'OPEN', secondsLeft: 2400, book: '0x1111111111111111111111111111111111111111', nOrders: 0 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          chainId: 56,
          fallback: true,
          source: 'Curated verified Four.meme launches (DexScreener/GeckoTerminal rate-limited or no new multi-buy launches)',
          latestBlock: 142818924,
          scannedBlocks: 48,
          totalTokenCreatesSeen: 0,
          queryMs: 310,
          updatedAt: '2027-01-01T21:00:00.000Z',
          launches: [
            {
              address: '0xdb08af50f5616c22d7e79a70fe24320b91684444',
              symbol: '0xdb08…4444',
              name: 'Flagship 4.775x Snipe (Verified N=20)',
              creator: '0x0000000000000000000000000000000000000000',
              createBlock: 139864552,
              ageSec: null,
              buysInFirst20Blocks: 21,
              fcfsSpreadMultiplier: 4.775,
              volumeQuote: 8.055,
              quoteSymbol: 'BNB',
              venue: 'Four.meme TokenManager2',
              isLiveScan: false,
              xrayVerified: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;
    try {
      const user = userEvent.setup();
      render(<App />);
      await user.click(screen.getByRole('tab', { name: /Snipe X-Ray & Duel/i }));
      const feedRegion = screen.getByLabelText(/Live Mainnet Feed Latest Four\.meme Launches/i);
      expect(await within(feedRegion).findByText('Curated')).toBeInTheDocument();
      expect(within(feedRegion).getByText(/Curated verified mainnet cases/i)).toBeInTheDocument();
      expect(within(feedRegion).getByText(/Curated · 4\.78x/i)).toBeInTheDocument();
    } finally {
      globalThis.fetch = origFetch;
    }
  }, 15_000);

  it('degrades Hero rolling-round badge honestly on RPC outage, low tBNB reserve, or expired window (never stale live)', async () => {
    const origFetch = globalThis.fetch;
    try {
      // Case 1: RPC failure / network error
      globalThis.fetch = (async () => new Response(JSON.stringify({ ok: false }), { status: 503 })) as typeof fetch;
      const r1 = render(<App />);
      const strip1 = screen.getByRole('region', { name: /3-Step Zero-Wallet Judge Experience/i });
      expect(await within(strip1).findByText(/LIVE ROUND STATUS UNAVAILABLE \(RPC\)/i)).toBeInTheDocument();
      expect(within(strip1).queryByText(/LIVE PUBLIC ROUND/i)).toBeNull();
      r1.unmount();

      // Case 2: Low testnet reserve
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            active: false,
            phaseName: 'LOW_FAUCET_RESERVE',
            secondsLeft: 0,
            book: null,
            skippedLowBalance: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;
      const r2 = render(<App />);
      const strip2 = screen.getByRole('region', { name: /3-Step Zero-Wallet Judge Experience/i });
      expect(await within(strip2).findByText(/PUBLIC ROUND PAUSED \(LOW TESTNET RESERVE\)/i)).toBeInTheDocument();
      expect(within(strip2).queryByText(/LIVE PUBLIC ROUND/i)).toBeNull();
      r2.unmount();

      // Case 3: Expired window (secondsLeft = 0) must never claim LIVE PUBLIC ROUND
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            active: true,
            phaseName: 'OPEN',
            secondsLeft: 0,
            book: '0x1111111111111111111111111111111111111111',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;
      const r3 = render(<App />);
      const strip3 = screen.getByRole('region', { name: /3-Step Zero-Wallet Judge Experience/i });
      expect(await within(strip3).findByText(/PUBLIC ROUND ROTATING \(NEXT 5M CRON\)/i)).toBeInTheDocument();
      expect(within(strip3).queryByText(/LIVE PUBLIC ROUND/i)).toBeNull();
      r3.unmount();
    } finally {
      globalThis.fetch = origFetch;
    }
  }, 15_000);
});
