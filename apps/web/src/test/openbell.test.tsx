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
    expect(previewHtml).toContain('0x8CBA800d6b19C9e6165839b319d485d4662B9C58');
    expect(previewHtml).toContain('0xEd9f5D7570b8c6d5927AFdd38b57Fbc5d7e8e532');

    const readme = readRepoFile('README.md');
    expect(readme).toContain(POLICY.githubUrl);
    expect(readme).toContain(POLICY.liveUrl);
    expect(readme).toContain('callbook');
    expect(readme).toContain('MIT');
    // Judge Rubric Quick Map (30/25/20/15/10) + 2027-01-13 deadline + BSC PBS + $4ZKORE + Side-Channel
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
    expect(readme).toContain('2136141727337722198');
    expect(readme).toContain('8c4Vwzf3Mo0');

    // v5 submit pack sync & CI workflow checks (deployed contractsGitRev unchanged)
    const submitPack = JSON.parse(readRepoFile('docs/openfour-submit-pack.json')) as {
      release?: string;
      contractsGitRev?: string;
      gitRev?: string;
      links?: { xAnnouncement?: string; demoVideo?: string; liveConsole?: string; previewUi?: string };
    };
    expect(submitPack.release).toBe('v5');
    expect(submitPack.gitRev).toBeUndefined();
    expect(submitPack.contractsGitRev).toBe('63e81cefec2c7dc082642a3a2f1e9248736bbba0');
    expect(submitPack.links?.xAnnouncement).toBe('https://x.com/sidecoo_ai/status/2136141727337722198');
    expect(submitPack.links?.demoVideo).toBe('https://youtu.be/8c4Vwzf3Mo0');
    expect(fs.existsSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'))).toBe(true);
    expect(readRepoFile('docs/OPENFOUR-BOOST-INTEGRATION.md')).toContain('(OpenBell v5)');
    expect(readRepoFile('workers/sandbox-signer/src/index.ts')).toContain('version: "5.0.0"');
    expect(readRepoFile('workers/sandbox-signer/src/index.ts')).toContain('/api/guest-drip');

    // v4 Threat Model precision checks: Sybil/allowlist composition + commit-reveal comparison (arXiv:2606.14939v1)
    const tm = readRepoFile('THREAT-MODEL.md');
    expect(tm).toContain('arXiv:2606.14939v1');
    expect(tm).toContain('last-revealer abort');
    expect(tm).toContain('allowlist');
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
      path.join(REPO_ROOT, 'apps/web/public/llms.txt'),
      path.join(REPO_ROOT, 'apps/openfour-preview/index.html'),
      path.join(REPO_ROOT, 'apps/web/index.html'),
      path.join(REPO_ROOT, 'workers/sandbox-signer/src/index.ts'),
      ...collectFiles(path.join(REPO_ROOT, 'apps/web/src'), ['.ts', '.tsx', '.css']).filter(
        (f) => !f.endsWith('openbell.test.tsx'),
      ),
    ];

    const forbiddenPatterns: readonly { label: string; regex: RegExp }[] = [
      { label: 'external CDN', regex: /(fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh)/i },
      { label: 'local path', regex: /([A-Z]:\\(?:AI|Users)\\|\/Users\/[a-z0-9_-]+\/)/i },
      { label: 'AI attribution', regex: /(Co-Authored-By|Anthropic|\bOpenAI\b|ChatGPT|Claude\s?(3|4|Sonnet|Opus|Code)|Gemini\s?(1\.5|2|3|Pro|Flash)|Antigravity)/i },
      { label: 'retracted paper arXiv:2607.02795', regex: /2607\.02795/ },
      { label: 'forbidden claim: mainnet ready', regex: /\bmainnet[\s-]ready\b/i },
      { label: 'forbidden claim: zero leaks', regex: /\bzero[\s-]leaks\b/i },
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

describe('OpenBell Console UI Rendering & Navigation', () => {
  it('renders header/footer links, Privacy Boundary Card, BSC telemetry, all 6 tabs, and v2 verification data', async () => {
    const user = userEvent.setup();
    render(<App />);

    // Header & Footer links
    const githubLinks = screen.getAllByRole('link', { name: /openbell/i });
    expect(githubLinks.some((a) => a.getAttribute('href') === POLICY.githubUrl)).toBe(true);
    expect(screen.getByRole('link', { name: /OpenFour Review UI/i })).toHaveAttribute('href', '/preview');

    // Above-the-Fold v5 3-Step Zero-Wallet Judge Experience (ONLY live cWBNB / cBNC4 assets; NO $oOPENAI/$ZEC hero tags)
    const heroStrip = screen.getByRole('region', { name: /3-Step Zero-Wallet Judge Experience/i });
    expect(within(heroStrip).getByText(/ZERO-WALLET 3-STEP JUDGE TOUR/i)).toBeInTheDocument();
    expect(within(heroStrip).getByRole('button', { name: /Verify Sniper Revert/i })).toBeInTheDocument();
    expect(within(heroStrip).getByLabelText(/Select real sniped four\.meme token/i)).toBeInTheDocument();
    expect(within(heroStrip).getAllByText(/cWBNB/i).length).toBeGreaterThan(0);
    expect(within(heroStrip).getAllByText(/cBNC4/i).length).toBeGreaterThan(0);
    expect(within(heroStrip).queryByText(/\$oOPENAI/i)).toBeNull();
    expect(within(heroStrip).queryByText(/\$ZEC/i)).toBeNull();
    expect(
      within(heroStrip).getByRole('button', { name: /No MetaMask\? Try Live with Ephemeral Testnet Wallet/i }),
    ).toBeInTheDocument();

    // Interactive Step 2 window toggle (N=20 -> N=40) & Step 3 Receipt #1 zero-wallet clearing check
    await user.click(within(heroStrip).getByRole('button', { name: 'N=40' }));
    await user.click(within(heroStrip).getByRole('button', { name: /Verify Receipt #1 Clearing/i }));
    expect(await within(heroStrip).findByText(/PASS · Receipt #1: k\*=1, T=5 lots, C\(5\)=1,689 cWBNB/i)).toBeInTheDocument();

    // Collapsed Secondary Privacy Boundary & Telemetry Disclosures
    expect(screen.getByText(/Transparent Privacy Boundary/i)).toBeInTheDocument();
    expect(screen.getByText(/m = 3 is a clearing quorum threshold/i)).toBeInTheDocument();
    expect(screen.getByText('65.6%')).toBeInTheDocument();
    expect(screen.getByText('26.36 / 34.46 BNB')).toBeInTheDocument();

    // Tab 1 (default): Zero-MetaMask Guest Live Round + Recorded Live Run Fallback + Sandbox Signer v5
    expect(screen.getByText(/ZERO-METAMASK GUEST LIVE ROUND/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Recorded Live Run Fallback/i })).toBeInTheDocument();
    expect(screen.getByText(/Run Zero-Gas Sniper Block eth_call/i)).toBeInTheDocument();
    expect(screen.getByText(/openbell-sandbox-signer\.sidecoo-b20-guard-worker\.workers\.dev/i)).toBeInTheDocument();

    // Toggle Recorded Live Run Fallback explicitly
    await user.click(screen.getByRole('button', { name: /Recorded Live Run Fallback/i }));
    expect(screen.getByText(/RECORDED LIVE RUN FALLBACK · Verified BSC Testnet/i)).toBeInTheDocument();

    // Tab 2: 9,367-Token Mainnet Replay (Top-20 interactive + N=0/20/40 + Dec 25 $4ZKORE + BSC PBS arXiv:2602.15395)
    await user.click(screen.getByRole('tab', { name: /9,367-Token Mainnet Replay/i }));
    expect(screen.getByText(/Counterfactual Uniform-Price Opening Replay/i)).toBeInTheDocument();
    expect(screen.getByText(/20 Verified Mainnet Tokens/i)).toBeInTheDocument();
    expect(screen.getAllByText(/arXiv:2602\.15395/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$4ZKORE/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/arXiv:2609\.10246/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/arXiv:2610\.39458/i).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'N = 40' }));
    expect(screen.getAllByText(/34\.46 BNB/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/ELIGIBLE COHORT \(N40\)/i)).toBeInTheDocument();

    // Tab 3: Opening Simulator (T=1..79) — confirms 1800s expiry copy (zero stale 600s)
    await user.click(screen.getByRole('tab', { name: /Opening Simulator/i }));
    expect(screen.getByText(/Simulate expiry > closeAt \+ 1800s/i)).toBeInTheDocument();
    expect(screen.queryByText(/closeAt \+ 600s/i)).toBeNull();
    await user.click(screen.getByRole('button', { name: /Creator Self-Buy Equalized/i }));
    expect(screen.getByText(/OPEN-CURVE SPREAD ELIMINATED/i)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Self-Disclosed Audit Replay/i }));
    expect(screen.getByText(/Self-Disclosed Judge Audit Formula/i)).toBeInTheDocument();

    // Tab 4: OpenFour Presets & Gate (live cWBNB & cBNC4)
    await user.click(screen.getByRole('tab', { name: /OpenFour Presets & Gate/i }));
    expect(screen.getByText(/Open Partner Form Question/i)).toBeInTheDocument();
    expect(screen.getByText(/Live Fail-Closed Phase Gate Tester/i)).toBeInTheDocument();
    expect(screen.getByText(/Why OpenBell disables built-in/i)).toBeInTheDocument();
    expect(screen.getAllByText(/cWBNB/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/cBNC4/i).length).toBeGreaterThan(0);

    // Tab 5: Selective Visibility Matrix
    await user.click(screen.getByRole('tab', { name: /Selective Visibility Matrix/i }));
    const matrixPanel = screen.getByRole('region', { name: /Selective Visibility Matrix/i });
    expect(within(matrixPanel).getAllByText('HIDDEN (FHE)').length).toBeGreaterThan(0);
    expect(within(matrixPanel).getAllByText('NOT VISIBLE').length).toBeGreaterThan(0);
    expect(within(matrixPanel).getAllByText('GRANTED (ACL)').length).toBeGreaterThan(0);

    // Tab 6: Evidence, Side-Channel & 50-Order Scale
    await user.click(screen.getByRole('tab', { name: /Evidence, Side-Channel & 50-Order/i }));
    expect(screen.getByText('47 + 3 Fork')).toBeInTheDocument();
    expect(screen.getByText('10 / 10 KILLED')).toBeInTheDocument();
    expect(screen.getByText('10 / 10 Sourcify')).toBeInTheDocument();
    expect(screen.getByText(/Gas & Log Side-Channel Indistinguishability/i)).toBeInTheDocument();
    expect(screen.getByText('50 Orders')).toBeInTheDocument();
    expect(screen.getByText('6,436,033')).toBeInTheDocument();
    expect(screen.getAllByText('0x8CBA800d6b19C9e6165839b319d485d4662B9C58').length).toBeGreaterThan(0);
    expect(screen.getAllByText('0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F').length).toBeGreaterThan(0);
    expect(screen.getAllByText('0x413a0C6b9Caa23aC0aF76597A3Fd6aEb438AdF1C').length).toBeGreaterThan(0);
  });
});
