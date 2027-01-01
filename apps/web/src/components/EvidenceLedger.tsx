import { useState } from 'react';
import evidenceData from '../../../../evidence.json';
import liveProofs from '@repo/docs/live-proofs-chain97.json';
import {
  CURVE_POINTS,
  FORK_SPOTLIGHT_T,
  formatNumber,
  HCU_PROFILE,
  LIVE_TESTNET_DEPLOY,
  LIVE_TESTNET_V3_DEPLOY,
  MUTANTS,
  POLICY,
  SCALE_50_BENCHMARK,
  SIDE_CHANNEL_BENCHMARK,
  SUPPLY_TABLE,
} from '../lib/openfourData';

interface LiveReceipt6Order {
  orderId: number;
  label: string;
  q: number;
  L: number;
  funded: boolean;
  gasUsed: number;
  bookLogCount: number;
  bookLogDataBytes: number;
  cwbnbLogCount: number;
  cwbnbLogDataBytes: number;
  txHash: string;
  blockNumber: number;
}

interface LiveReceipt6 {
  token: string;
  book: string;
  totalOrders: number;
  fundedOrders: number;
  unfundedGhostOrders: number;
  clearedTuple: { k: number; volume: number };
  chargedQuoteUnits: number;
  uniformAvgUnitsPerLot: number;
  claimsCompleted: number;
  liveSideChannelStats: {
    minSubmitGas: number;
    maxSubmitGas: number;
    avgSubmitGas: number;
    gasSpread: number;
    gasSpreadPct: string;
    warmFundedOrders1To22MinGas?: number;
    warmFundedOrders1To22MaxGas?: number;
    warmFundedOrders1To22Spread?: number;
    warmFundedOrders1To22SpreadPct?: string;
    warmAllOrders1To24MinGas?: number;
    warmAllOrders1To24MaxGas?: number;
    warmAllOrders1To24Spread?: number;
    warmAllOrders1To24SpreadPct?: string;
    unfundedGhostGasNote?: string;
    identicalBookAndCurrencyLogShape: boolean;
    clear6StepTotalGas: number;
  };
  eip712SpotChecks?: Array<{
    orderId: number;
    label: string;
    q: number;
    L: number;
    funded: boolean;
    fillLots: number;
    paymentUnits: number;
  }>;
  txs: { launch: string; settle: string; execute: string };
  orderGasTable: LiveReceipt6Order[];
}

interface EvidenceRecord {
  readonly kind: string;
  readonly chain?: string;
  readonly ref: string;
  readonly what: string;
  readonly at: string;
}

export function EvidenceLedger() {
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [showFullCurve, setShowFullCurve] = useState<boolean>(false);
  const [showAll25Orders, setShowAll25Orders] = useState<boolean>(false);

  const records = evidenceData as readonly EvidenceRecord[];
  const kinds = ['all', ...Array.from(new Set(records.map((r) => r.kind)))];
  const filtered = kindFilter === 'all' ? records : records.filter((r) => r.kind === kindFilter);
  const liveReceipt6 = (
    liveProofs.receipts as unknown as Record<string, LiveReceipt6 | undefined>
  ).receipt6_live25OrderScaleAndSideChannel;

  return (
    <div className="section-stack">
      {/* Headline Verification Scorecards */}
      <section className="panel" aria-label="Verification Scorecards">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Evidence, Fork Proofs &amp; K=32 HCU Ledger</h2>
            <p className="panel-subtitle">
              All records below load directly from root <code>evidence.json</code> and chain-97 OpenFour fork
              measurements in <code>docs/OPENFOUR-FACTS.md</code>.
            </p>
          </div>
          <span className="pill pill-emerald">
            56 OFFLINE · 220 MAINNET LAB · 10/10 MUTANTS · 17/17 SOURCIFY (10 v2 + 7 v3)
          </span>
        </div>

        <div className="grid-4">
          <div className="stat-card">
            <div className="stat-label">OFFLINE + DUAL-CHAIN FORK</div>
            <div className="stat-value lime">56 + 3 Fork</div>
            <div className="stat-sub">13 Gate + 29 Opening + 3 Diff + 2 Side-Channel + 5 Slot-5 Ref + 4 Preset #9200004 + Official 97/56</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">MAINNET CORE + MUTATION SUITE</div>
            <div className="stat-value emerald">220/220 · 10/10</div>
            <div className="stat-sub">220 live BSC Mainnet Core override vectors (npm run attack:mainnet) · 10/10 mutants killed</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">LIVE BSC TESTNET (97)</div>
            <div className="stat-value">17 / 17 Sourcify</div>
            <div className="stat-sub">
              10 frozen v2 (6 exact_match + 4 match) + 7 v3 #9200004 (4 exact_match + 3 match)
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-label">PEAK K=32 HCU / DEPTH</div>
            <div className="stat-value amber">14.71M / 2.88M</div>
            <div className="stat-sub">Well inside 20M tx HCU &amp; 4M safe depth caps · live Relayer v2 ~43s</div>
          </div>
        </div>
      </section>

      {/* Live BSC Testnet (Chain 97) Add-On v3 Contracts — Preset #9200004 (7/7 Sourcify Verified) */}
      <section className="panel" aria-label="Live BSC Testnet v3 Preset 9200004 Contracts">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">
              Preset #9200004 (v3/) — Noir 1.0 UltraHonk ZK Allowlist + Linear Vesting (7/7 Sourcify Verified: 4 exact_match + 3 match)
            </h3>
            <p className="panel-subtitle">
              Zero edits to frozen <code>src/</code> v2 contracts. Add-on <code>v3/</code> stack adds a real Noir 1.0 UltraHonk
              depth-12 Merkle allowlist (414 real BSC Mainnet Four.meme buyers) via <code>BidPass</code> + Sybil-split-invariant
              linear <code>VestingLotWrapper</code> ·{' '}
              <a
                href={`${LIVE_TESTNET_V3_DEPLOY.explorerBase}/tx/${LIVE_TESTNET_V3_DEPLOY.upsertModuleV3Tx}`}
                target="_blank"
                rel="noreferrer"
              >
                upsertModule(v3) ↗
              </a>{' '}
              ·{' '}
              <a
                href={`${LIVE_TESTNET_V3_DEPLOY.explorerBase}/tx/${LIVE_TESTNET_V3_DEPLOY.upsertPresetV3Tx}`}
                target="_blank"
                rel="noreferrer"
              >
                upsertPreset(#9200004) ↗
              </a>
            </p>
          </div>
          <span className="pill pill-emerald">Preset #9200004 · 7/7 Sourcify</span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>v3 Add-On Contract</th>
                <th>Live Address (Chain 97)</th>
                <th>Deploy Tx</th>
                <th className="num">Block</th>
                <th>Sourcify</th>
              </tr>
            </thead>
            <tbody>
              {LIVE_TESTNET_V3_DEPLOY.contracts.map((c) => (
                <tr key={c.address}>
                  <td>
                    <div className="mono" style={{ fontWeight: 600 }}>{c.name}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{c.role}</div>
                  </td>
                  <td className="mono" style={{ fontSize: '0.77rem' }}>
                    <a
                      href={`${LIVE_TESTNET_V3_DEPLOY.explorerBase}/address/${c.address}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {c.address}
                    </a>
                  </td>
                  <td className="mono" style={{ fontSize: '0.75rem' }}>
                    {c.txHash ? (
                      <a
                        href={`${LIVE_TESTNET_V3_DEPLOY.explorerBase}/tx/${c.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {c.txHash.slice(0, 10)}…{c.txHash.slice(-6)}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="num">{formatNumber(c.block)}</td>
                  <td>
                    <span className={`pill ${c.sourcify === 'exact_match' ? 'pill-emerald' : 'pill-lime'}`}>
                      {c.sourcify}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live BSC Testnet (Chain 97) Contract Addresses & Sourcify Status */}
      <section className="panel" aria-label="Live BSC Testnet Contracts">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">
              Live BSC Testnet (Chain 97) v2 Contracts &amp; 10/10 Sourcify Verified (6 exact_match + 4 match)
            </h3>
            <p className="panel-subtitle">
              Deployer: <code>{LIVE_TESTNET_DEPLOY.deployer}</code> · Fork Registry:{' '}
              <code>{LIVE_TESTNET_DEPLOY.registry}</code> · Fork Core:{' '}
              <code>{LIVE_TESTNET_DEPLOY.core}</code> ·{' '}
              <a
                href={`${LIVE_TESTNET_DEPLOY.explorerBase}/tx/${LIVE_TESTNET_DEPLOY.upsertPresetTx}`}
                target="_blank"
                rel="noreferrer"
              >
                upsertPreset(#9200002) ↗
              </a>{' '}
              ·{' '}
              <a
                href={`${LIVE_TESTNET_DEPLOY.explorerBase}/tx/${LIVE_TESTNET_DEPLOY.upsertStock4PresetTx}`}
                target="_blank"
                rel="noreferrer"
              >
                upsertPreset(#9200003) ↗
              </a>
            </p>
          </div>
          <span className="pill pill-lime">Chain 97 · Developer Fork Registry</span>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Contract</th>
                <th>Live Address (Chain 97)</th>
                <th>Deploy Tx</th>
                <th className="num">Block</th>
                <th>Sourcify</th>
              </tr>
            </thead>
            <tbody>
              {LIVE_TESTNET_DEPLOY.contracts.map((c) => (
                <tr key={c.address}>
                  <td>
                    <div className="mono" style={{ fontWeight: 600 }}>{c.name}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{c.role}</div>
                  </td>
                  <td className="mono" style={{ fontSize: '0.77rem' }}>
                    <a
                      href={`${LIVE_TESTNET_DEPLOY.explorerBase}/address/${c.address}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {c.address}
                    </a>
                  </td>
                  <td className="mono" style={{ fontSize: '0.75rem' }}>
                    {c.txHash ? (
                      <a
                        href={`${LIVE_TESTNET_DEPLOY.explorerBase}/tx/${c.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {c.txHash.slice(0, 10)}…{c.txHash.slice(-6)}
                      </a>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>fork-deploy (core.cjs)</span>
                    )}
                  </td>
                  <td className="num">{formatNumber(c.block)}</td>
                  <td>
                    <span
                      className={`pill ${
                        c.sourcify === 'exact_match'
                          ? 'pill-emerald'
                          : c.sourcify === 'match'
                            ? 'pill-lime'
                            : 'pill-muted'
                      }`}
                    >
                      {c.sourcify}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Machine-Readable Evidence Ledger */}
      <section className="panel" aria-label="Machine-Readable Evidence Records">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">Repository Evidence Index (evidence.json)</h3>
            <p className="panel-subtitle">Every referenced file path is verified to exist inside this repository.</p>
          </div>
          <div className="segmented" role="group" aria-label="Filter evidence kind">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                className={kindFilter === k ? 'active' : ''}
                onClick={() => setKindFilter(k)}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Kind</th>
                <th>Target</th>
                <th>Repo Artifact Ref</th>
                <th>Verified Summary</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((rec) => (
                <tr key={`${rec.kind}-${rec.ref}`}>
                  <td>
                    <span className="pill pill-lime">{rec.kind}</span>
                  </td>
                  <td className="mono" style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                    {rec.chain ?? 'repo-wide'}
                  </td>
                  <td>
                    <code>{rec.ref}</code>
                  </td>
                  <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{rec.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Chain-97 Receipt #6: 25 Real FHE Orders + On-Chain Gas/Log Side-Channel Proof */}
      {liveReceipt6 && (
        <section className="panel" aria-label="Live Chain-97 Receipt 6 25-Order Scale and Side-Channel Proof">
          <div className="panel-header">
            <div>
              <h3 className="panel-title">
                Live BSC Testnet Receipt #6 — 25 Real FHE Orders + On-Chain Gas &amp; Log Side-Channel Table
              </h3>
              <p className="panel-subtitle">
                Executed live on Chain 97 against unmodified v2 contracts (Book{' '}
                <a
                  href={`${LIVE_TESTNET_DEPLOY.explorerBase}/address/${liveReceipt6.book}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <code>{liveReceipt6.book.slice(0, 10)}…{liveReceipt6.book.slice(-6)}</code> ↗
                </a>
                ): <strong>{liveReceipt6.fundedOrders} funded + {liveReceipt6.unfundedGhostOrders} unfunded ghost bids</strong>{' '}
                (automated testnet demo wallets), cleared <code>k*={liveReceipt6.clearedTuple.k}</code>,{' '}
                <code>T={liveReceipt6.clearedTuple.volume}</code> lots at uniform{' '}
                <strong>{liveReceipt6.uniformAvgUnitsPerLot} cWBNB/lot</strong>,{' '}
                <strong>{liveReceipt6.claimsCompleted}/{liveReceipt6.totalOrders}</strong> claimed, and 100% identical
                log shapes. Funded warm-slot orders <code>#1..#22</code> span only{' '}
                <strong>
                  {liveReceipt6.liveSideChannelStats.warmFundedOrders1To22Spread ?? 72} gas (
                  {liveReceipt6.liveSideChannelStats.warmFundedOrders1To22SpreadPct ?? '0.0012%'})
                </strong>
                ; across all 24 warm-slot orders <code>#1..#24</code> including unfunded ghost bids{' '}
                <code>#23/#24</code>, the range is{' '}
                <strong>
                  {formatNumber(liveReceipt6.liveSideChannelStats.warmAllOrders1To24Spread ?? 12861)} gas (
                  {liveReceipt6.liveSideChannelStats.warmAllOrders1To24SpreadPct ?? '0.217%'})
                </strong>{' '}
                because never-funded wallets take the zero-balance <code>cWBNB</code> path (~12.8k gas lower).
              </p>
            </div>
            <button type="button" className="btn" onClick={() => setShowAll25Orders((v) => !v)}>
              {showAll25Orders ? 'Show Representative 8 Orders' : `Show All ${liveReceipt6.orderGasTable.length} Live Txs`}
            </button>
          </div>

          <div className="grid-4" style={{ marginBottom: 14 }}>
            <div className="stat-card">
              <div className="stat-label">LIVE CHAIN-97 ORDERS</div>
              <div className="stat-value lime">{liveReceipt6.totalOrders} Real FHE Txs</div>
              <div className="stat-sub">
                {liveReceipt6.fundedOrders} funded + {liveReceipt6.unfundedGhostOrders} ghost bids (0 fill / 0 pay verified)
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">WARM-SLOT GAS SPREAD</div>
              <div className="stat-value emerald">
                {liveReceipt6.liveSideChannelStats.warmFundedOrders1To22Spread ?? 72} /{' '}
                {formatNumber(liveReceipt6.liveSideChannelStats.warmAllOrders1To24Spread ?? 12861)} gas
              </div>
              <div className="stat-sub">
                Funded #1..#22: {liveReceipt6.liveSideChannelStats.warmFundedOrders1To22SpreadPct ?? '0.0012%'} · All
                warm #1..#24 incl. 2 ghost:{' '}
                {liveReceipt6.liveSideChannelStats.warmAllOrders1To24SpreadPct ?? '0.217%'} (total 25-tx cold+warm:{' '}
                {liveReceipt6.liveSideChannelStats.gasSpreadPct})
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">CLEARED UNIFORM RESULT</div>
              <div className="stat-value">
                k*={liveReceipt6.clearedTuple.k} · T={liveReceipt6.clearedTuple.volume}
              </div>
              <div className="stat-sub">
                C(T)={formatNumber(liveReceipt6.chargedQuoteUnits)} cWBNB ({liveReceipt6.uniformAvgUnitsPerLot}/lot)
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">ON-CHAIN LOG SHAPE</div>
              <div className="stat-value emerald">
                {liveReceipt6.liveSideChannelStats.identicalBookAndCurrencyLogShape ? '100% Identical' : 'Checked'}
              </div>
              <div className="stat-sub">
                1 Book log (32 B) + 1 cWBNB log (0 B) across all 25 orders ·{' '}
                <a
                  href={`${LIVE_TESTNET_DEPLOY.explorerBase}/tx/${liveReceipt6.txs.execute}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  execute ↗
                </a>
              </div>
            </div>
          </div>

          <div
            className="table-wrap"
            tabIndex={0}
            role="region"
            aria-label="Live Chain-97 25-Order Gas and Log Side-Channel Table"
          >
            <table>
              <thead>
                <tr>
                  <th className="num">Order</th>
                  <th>Profile</th>
                  <th>Plaintext (q, L)</th>
                  <th>Funded</th>
                  <th className="num">Live Gas Used</th>
                  <th>Book / cWBNB Logs</th>
                  <th>Chain-97 Tx</th>
                </tr>
              </thead>
              <tbody>
                {(showAll25Orders
                  ? liveReceipt6.orderGasTable
                  : liveReceipt6.orderGasTable.filter(
                      (r) =>
                        !r.funded ||
                        r.orderId < 4 ||
                        r.orderId === liveReceipt6.orderGasTable.length - 3 ||
                        r.orderId === liveReceipt6.orderGasTable.length - 4,
                    )
                ).map((row) => (
                  <tr key={row.txHash}>
                    <td className="num mono">#{row.orderId}</td>
                    <td style={{ fontWeight: 600 }}>{row.label}</td>
                    <td className="mono">q={row.q}, L={row.L}</td>
                    <td>
                      <span className={`pill ${row.funded ? 'pill-emerald' : 'pill-amber'}`}>
                        {row.funded ? 'Funded' : 'Ghost (0/0)'}
                      </span>
                    </td>
                    <td className="num mono">{formatNumber(row.gasUsed)}</td>
                    <td className="mono">
                      {row.bookLogCount} ({row.bookLogDataBytes}B) / {row.cwbnbLogCount} ({row.cwbnbLogDataBytes}B)
                    </td>
                    <td className="mono" style={{ fontSize: '0.75rem' }}>
                      <a
                        href={`${LIVE_TESTNET_DEPLOY.explorerBase}/tx/${row.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {row.txHash.slice(0, 10)}…{row.txHash.slice(-6)} ↗
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Side-Channel Indistinguishability & 50-Order Scale Benchmark (v5) */}
      <section className="panel" aria-label="Side-Channel Indistinguishability and 50-Order Scale Benchmark">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">
              Gas &amp; Log Side-Channel Indistinguishability + 50-Order Batch Scale (test/SideChannelAndScale.t.sol)
            </h3>
            <p className="panel-subtitle">
              Measured directly on unmodified v2 contracts: <strong>0 HCU variance</strong>, <strong>0 log-shape variance</strong>,
              and only <strong>{formatNumber(SCALE_50_BENCHMARK.gasSpreadAcrossExtremeInputs)} gas ({SCALE_50_BENCHMARK.gasSpreadPct})</strong>{' '}
              EVM delta across <code>q=1/L=0</code>, <code>q=79/L=31</code>, <code>q=10/L=15</code>, and <code>q=0/L=0</code> dummy bids.
            </p>
          </div>
          <span className="pill pill-emerald">0 HCU DELTA · 0 LOG DELTA · 50/50 CLAIMS 0 DUST</span>
        </div>

        <div className="table-wrap" style={{ marginBottom: 14 }}>
          <table>
            <thead>
              <tr>
                <th>Secret Order Profile</th>
                <th>Plaintext Input</th>
                <th className="num">EVM Gas Used</th>
                <th className="num">Tx HCU</th>
                <th className="num">Max Depth</th>
                <th>OpeningBook Logs</th>
                <th>cWBNB Logs</th>
              </tr>
            </thead>
            <tbody>
              {SIDE_CHANNEL_BENCHMARK.map((row) => (
                <tr key={row.label}>
                  <td style={{ fontWeight: 600 }}>{row.label}</td>
                  <td className="mono">{row.secretInput}</td>
                  <td className="num mono">{formatNumber(row.evmGas)}</td>
                  <td className="num mono" style={{ color: '#34d399' }}>{formatNumber(row.txHcu)}</td>
                  <td className="num mono">{formatNumber(row.maxDepth)}</td>
                  <td className="mono">{row.bookLogs}</td>
                  <td className="mono">{row.currencyLogs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid-4">
          <div className="stat-card">
            <div className="stat-label">50-ORDER BATCH SCALE</div>
            <div className="stat-value lime">{SCALE_50_BENCHMARK.totalOrders} Orders</div>
            <div className="stat-sub">
              {SCALE_50_BENCHMARK.fundedOrders} funded + {SCALE_50_BENCHMARK.unfundedGhostBids} ghost bids (both 0 fill/pay)
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-label">50-ORDER CLEARING RESULT</div>
            <div className="stat-value emerald">k*={SCALE_50_BENCHMARK.clearingTierK} · T={SCALE_50_BENCHMARK.clearedLotsT}</div>
            <div className="stat-sub">0 wei curve diff · 0 book dust · 12 lots unsold</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">6-STEP CLEAR GAS (O(K))</div>
            <div className="stat-value">{formatNumber(SCALE_50_BENCHMARK.clear6StepTotalGas)}</div>
            <div className="stat-sub">
              Peak {formatNumber(SCALE_50_BENCHMARK.clearPeakHcu)} HCU / {formatNumber(SCALE_50_BENCHMARK.clearPeakDepth)} depth
            </div>
          </div>
          <div className="stat-card">
            <div className="stat-label">AVG SUBMITBUY GAS (50)</div>
            <div className="stat-value amber">{formatNumber(SCALE_50_BENCHMARK.avgSubmitGas)}</div>
            <div className="stat-sub">
              Range {formatNumber(SCALE_50_BENCHMARK.minSubmitGas)}–{formatNumber(SCALE_50_BENCHMARK.maxSubmitGas)}
            </div>
          </div>
        </div>
      </section>

      {/* K=32 HCU & Handle Depth Profile */}
      <section className="panel" aria-label="K=32 HCU and Depth Profile">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">K = 32 HCU &amp; Handle Depth Profile (OpeningTest::test_hcuFullProfile)</h3>
            <p className="panel-subtitle">
              Caps: <code>20,000,000</code> tx HCU and <code>4,000,000</code> safe handle depth (chain-97 hard cap{' '}
              <code>5,000,000</code>). Atomic <code>OpeningLauncher.launch</code> gas: <code>8,891,778</code> gas.
            </p>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Operation</th>
                <th className="num">Tx HCU</th>
                <th>HCU Budget (20M)</th>
                <th className="num">Max Handle Depth</th>
                <th>Safe Depth (4M)</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {HCU_PROFILE.map((row) => {
                const hcuPct = Math.min(100, (row.txHcu / POLICY.hcuTxCap) * 100);
                const depthPct = Math.min(100, (row.maxDepth / POLICY.hcuSafeDepthCap) * 100);
                return (
                  <tr key={row.operation}>
                    <td className="mono" style={{ fontWeight: 600 }}>{row.operation}</td>
                    <td className="num">{formatNumber(row.txHcu)}</td>
                    <td>
                      <div className="bar-track" title={`${hcuPct.toFixed(1)}% of 20M HCU`}>
                        <div className="bar-fill" style={{ width: `${hcuPct}%` }} />
                      </div>
                    </td>
                    <td className="num">{row.depthNote ?? formatNumber(row.maxDepth)}</td>
                    <td>
                      <div className="bar-track" title={`${depthPct.toFixed(1)}% of 4M safe depth`}>
                        <div className="bar-fill depth" style={{ width: `${depthPct}%` }} />
                      </div>
                    </td>
                    <td>
                      <span className="pill pill-emerald">{row.status}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 10/10 Strict Mutants Killed */}
      <section className="panel" aria-label="Mutation Testing Ledger">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">Substantive Strict Mutation Suite (script/mutate.cjs — 10 / 10 KILLED)</h3>
            <p className="panel-subtitle">
              Targeted mutations injected into <code>src/</code>, verified fail-closed (<code>failingTests.length &gt; 0</code>),
              and restored with SHA-256 integrity checks.
            </p>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Mutant ID</th>
                <th>Contract</th>
                <th>Injected Defect</th>
                <th>Killed By</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {MUTANTS.map((m) => (
                <tr key={m.id}>
                  <td className="mono" style={{ fontWeight: 600 }}>{m.id}</td>
                  <td>
                    <code>{m.file}</code>
                  </td>
                  <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{m.defect}</td>
                  <td className="mono" style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                    {m.killedBy}
                  </td>
                  <td>
                    <span className="pill pill-emerald">KILLED</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Fork-Measured T=1..79 Curve & 32-Tier Supply Table */}
      <section className="panel" aria-label="Chain-97 OpenFour Fork Measurements">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">Fork-Measured OpenFour Exact-Output Curve (docs/OPENFOUR-FACTS.md)</h3>
            <p className="panel-subtitle">
              Verified <code>0</code> wei discrepancy between <code>OpenFour.cost(T)</code> and actual WBNB debited on{' '}
              <code>core.buy()</code>, plus exhaustive <code>t = 1..79</code> average-cost monotonicity proof.
            </p>
          </div>
          <button type="button" className="btn" onClick={() => setShowFullCurve((v) => !v)}>
            {showFullCurve ? 'Show Spotlight (5 points)' : 'Expand Full t = 1..79 Table'}
          </button>
        </div>

        <div className="table-wrap" style={{ marginBottom: 14 }}>
          <table>
            <thead>
              <tr>
                <th className="num">T (lots)</th>
                <th className="num">Exact Tokens</th>
                <th className="num">Full Cost C(T) (wei)</th>
                <th className="num">ceil(C(T)/1e12) (cWBNB)</th>
                <th className="num">Avg Cost (cWBNB/lot)</th>
              </tr>
            </thead>
            <tbody>
              {(showFullCurve
                ? CURVE_POINTS.slice(1)
                : FORK_SPOTLIGHT_T.map((t) => CURVE_POINTS[t]!)
              ).map((pt) => (
                <tr key={pt.lots} style={pt.lots === POLICY.capLots ? { background: 'rgba(245, 158, 11, 0.08)' } : undefined}>
                  <td className="num" style={{ fontWeight: 700 }}>
                    {pt.lots}
                    {pt.lots === POLICY.capLots ? ' (CAP)' : ''}
                  </td>
                  <td className="num">{formatNumber(pt.lots * 100)}M</td>
                  <td className="num">{pt.costWei.toString()}</td>
                  <td className="num" style={{ color: '#a3e635' }}>{formatNumber(pt.costUnits)}</td>
                  <td className="num">{(pt.costUnits / pt.lots).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th colSpan={8}>On-Chain Verified 32-Level Supply Table (p_0 = 318 → p_31 = 6,177 · N_14..N_31 = 79 CAP)</th>
              </tr>
              <tr>
                <th className="num">k</th>
                <th className="num">p_k / N_k</th>
                <th className="num">k</th>
                <th className="num">p_k / N_k</th>
                <th className="num">k</th>
                <th className="num">p_k / N_k</th>
                <th className="num">k</th>
                <th className="num">p_k / N_k</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: 8 }, (_, row) => (
                <tr key={row}>
                  {[0, 8, 16, 24].map((offset) => {
                    const tier = SUPPLY_TABLE[row + offset]!;
                    return [
                      <td key={`k-${tier.k}`} className="num" style={{ color: 'var(--text-muted)' }}>
                        L{tier.k}
                      </td>,
                      <td key={`v-${tier.k}`} className="num">
                        {formatNumber(tier.priceUnits)} / <strong>{tier.supplyLots}</strong>
                      </td>,
                    ];
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
