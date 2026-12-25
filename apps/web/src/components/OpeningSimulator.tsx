import { useMemo, useState } from 'react';
import {
  computePublicVsSealedComparison,
  SIMULATOR_PRESETS,
  simulateOpening,
  type BidderRole,
  type BidInput,
} from '../lib/curveEngine';
import { formatCwBnbAsBnb, formatNumber, POLICY, SUPPLY_TABLE } from '../lib/openfourData';
import { CurveChart } from './CurveChart';

type Perspective = 'public' | 'winner' | 'audit';

export function OpeningSimulator() {
  const [presetId, setPresetId] = useState<string>(SIMULATOR_PRESETS[0]!.id);
  const [bids, setBids] = useState<BidInput[]>(() => [...SIMULATOR_PRESETS[0]!.bids]);
  const [simulateTimeout, setSimulateTimeout] = useState<boolean>(false);
  const [perspective, setPerspective] = useState<Perspective>('public');
  const [selectedOrderId, setSelectedOrderId] = useState<number>(SIMULATOR_PRESETS[0]!.bids[0]!.id);

  const activePreset = SIMULATOR_PRESETS.find((p) => p.id === presetId) ?? SIMULATOR_PRESETS[0]!;

  const simulation = useMemo(
    () => simulateOpening(bids, { simulateTimeoutRewrap: simulateTimeout }),
    [bids, simulateTimeout],
  );

  const comparison = useMemo(() => computePublicVsSealedComparison(simulation), [simulation]);

  const applyPreset = (id: string) => {
    const found = SIMULATOR_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setPresetId(found.id);
    setBids([...found.bids]);
    setSimulateTimeout(Boolean(found.simulateTimeoutRewrap));
    if (found.bids[0]) setSelectedOrderId(found.bids[0].id);
  };

  const updateBid = (id: number, patch: Partial<BidInput>) => {
    setBids((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const removeBid = (id: number) => {
    setBids((prev) => prev.filter((b) => b.id !== id));
  };

  const addBid = () => {
    const nextId = bids.reduce((m, b) => Math.max(m, b.id), 0) + 1;
    const hex = (0x4000 + nextId * 137).toString(16);
    setBids((prev) => [
      ...prev,
      {
        id: nextId,
        label: `Bidder #${nextId}`,
        address: `0x${hex}…${(0x9000 + nextId * 53).toString(16)}`,
        role: 'Public',
        quantity: 10,
        limitTier: 8,
        balanceUnits: 15_000,
      },
    ]);
    setSelectedOrderId(nextId);
  };

  const selectedOutcome =
    simulation.orders.find((o) => o.id === selectedOrderId) ?? simulation.orders[0];

  const statusBadge = () => {
    switch (simulation.outcomeKind) {
      case 'EXECUTED':
        return <span className="pill pill-emerald">EXECUTED · UNIFORM COST</span>;
      case 'SUB_QUORUM_REFUND':
        return <span className="pill pill-red">REFUNDING · &lt; 3 FUNDED (MASKED)</span>;
      case 'ZERO_VOLUME_REFUND':
        return <span className="pill pill-red">REFUNDING · T = 0 (MASKED)</span>;
      case 'TIMEOUT_REWRAP_REFUND':
        return <span className="pill pill-amber">ABORTING → REWRAP → REFUNDING</span>;
    }
  };

  return (
    <div className="section-stack">
      {/* Presets */}
      <section className="panel" aria-label="Opening Auction Scenarios">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Sealed Bonding-Curve Opening Simulator (T = 1..79 Real Fork Math)</h2>
            <p className="panel-subtitle">
              Exact TypeScript mirror of <code>Clearing.sol</code>, <code>Orders.sol</code> (<code>Mode.Curve</code>),
              and <code>OpeningBook.sol</code> using chain-97 OpenFour fork-measured costs <code>C(t)</code> and 32-tier
              verified supply <code>N_0..N_31</code>.
            </p>
          </div>
          {statusBadge()}
        </div>

        <div className="preset-strip" role="group" aria-label="Scenario presets">
          {SIMULATOR_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`preset-btn ${presetId === preset.id ? 'active' : ''}`}
              onClick={() => applyPreset(preset.id)}
            >
              <span className="preset-badge">{preset.badge}</span>
              <span className="preset-name">{preset.name}</span>
            </button>
          ))}
        </div>

        <div className="callout lime" style={{ marginTop: 12 }}>
          <strong>{activePreset.name}:</strong> {activePreset.description}
        </div>
      </section>

      {/* Chart + Settlement Summary */}
      <div className="sim-layout">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h3 className="panel-title">32-Tier Demand vs. Verified Curve Supply (N_k)</h3>
              <p className="panel-subtitle">
                Price grid <code>p_0 = 318</code> → <code>p_31 = 6,177</code> cWBNB/lot (+10%/tier, 19.4× discovery
                range). Supply caps at <code>N_14..N_31 = 79</code> lots.
              </p>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', fontFamily: 'var(--font-mono)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={simulateTimeout}
                onChange={(e) => setSimulateTimeout(e.target.checked)}
              />
              Simulate expiry &gt; closeAt + 1800s
            </label>
          </div>
          <CurveChart simulation={simulation} />
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h3 className="panel-title">On-Chain Settlement Readout</h3>
              <p className="panel-subtitle">Public 6-field KMS tuple &amp; single OpenFour Core execution</p>
            </div>
          </div>

          <div className="grid-2" style={{ gap: 10 }}>
            <div className="stat-card">
              <div className="stat-label">CLEARING VOLUME (T)</div>
              <div className="stat-value lime">
                {simulation.outcomeKind === 'EXECUTED'
                  ? `${simulation.clearing.volume} lots`
                  : simulation.outcomeKind === 'TIMEOUT_REWRAP_REFUND'
                    ? `${simulation.clearing.volume} → 0`
                    : '0 lots'}
              </div>
              <div className="stat-sub">
                {simulation.outcomeKind === 'EXECUTED'
                  ? `${formatNumber(simulation.clearing.volume * 100)}M tokens · ${simulation.remainingSaleLots} lot(s) unsold`
                  : `Funded orders: ${simulation.clearing.fundedCount} / min ${POLICY.minFundedOrders}`}
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">CLEARING TIER (k* · p_k*)</div>
              <div className="stat-value">
                {simulation.clearing.ok
                  ? `L${simulation.clearing.kStar} · ${formatNumber(SUPPLY_TABLE[simulation.clearing.kStar]!.priceUnits)}`
                  : 'MASKED (0)'}
              </div>
              <div className="stat-sub">
                {simulation.clearing.ok
                  ? simulation.clearing.buyersRationed
                    ? `Buyers rationed (A_p=${simulation.clearing.priority}, A_lvl=${simulation.clearing.level})`
                    : `Full buyer fill (A_p=${simulation.clearing.priority}, A_lvl=${simulation.clearing.level})`
                  : 'ok = false · all fields masked to 0'}
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">EXACT CURVE COST C(T)</div>
              <div className="stat-value emerald">
                {formatNumber(simulation.chargedUnits)} cWBNB
              </div>
              <div className="stat-sub">
                {simulation.outcomeKind === 'EXECUTED'
                  ? `${formatCwBnbAsBnb(simulation.chargedUnits)} · avg ${simulation.batchAvgUnitsPerLot.toFixed(2)}/lot`
                  : 'Zero curve spend; escrow refunded'}
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">UNWRAP CEILING / REWRAP</div>
              <div className="stat-value amber">
                {formatNumber(simulation.ceilingUnits)} / {formatNumber(simulation.rewrappedUnits)}
              </div>
              <div className="stat-sub">
                {simulation.outcomeKind === 'TIMEOUT_REWRAP_REFUND'
                  ? `100% (${formatNumber(simulation.rewrappedUnits)} cWBNB) rewrapped to refund pool`
                  : `Dust to sponsor: ${simulation.dustWei.toString()} wei (< 1e12)`}
              </div>
            </div>
          </div>

          <div className="callout" style={{ marginTop: 12, fontFamily: 'var(--font-mono)', fontSize: '0.76rem' }}>
            <div>
              <strong>Published KMS Tuple:</strong>{' '}
              <code>
                (ok={String(simulation.clearing.ok)}, k*={simulation.clearing.kStar}, T={simulation.clearing.volume},
                buyersRationed={String(simulation.clearing.buyersRationed)}, A_p={simulation.clearing.priority}, A_lvl=
                {simulation.clearing.level})
              </code>
            </div>
            {simulation.outcomeKind === 'EXECUTED' && (
              <div style={{ marginTop: 6 }}>
                <strong>Bought Event:</strong>{' '}
                <code>
                  lots={simulation.clearing.volume}, weiPaid={simulation.grossCostWei.toString()}, quoteCharged=
                  {simulation.chargedUnits}, dustWei={simulation.dustWei.toString()}
                </code>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Creator Self-Buy Public vs Sealed Comparison Card (shown whenever Creator + Public both fill) */}
      {comparison && (
        <section className="panel" aria-label="Creator Self-Buy Public vs Sealed Comparison">
          <div className="panel-header">
            <div>
              <h3 className="panel-title">Creator Self-Buy Equalized: Open Bonding Curve vs. OpenBell Sealed Opening</h3>
              <p className="panel-subtitle">
                Same total curve purchase ({simulation.clearing.volume} lots = {formatNumber(simulation.chargedUnits)}{' '}
                cWBNB) comparing block-0 sequential creator buy vs. uniform sealed clearing.
              </p>
            </div>
            <span className="pill pill-lime">+{comparison.publicCurveSpreadPct.toFixed(1)}% OPEN-CURVE SPREAD ELIMINATED</span>
          </div>

          <div className="grid-2">
            <div className="callout amber">
              <strong>Open Curve (Block-0 Creator Self-Buy — 65.6% of four.meme launches)</strong>
              <p style={{ margin: '6px 0 0' }}>
                Creator grabs first <code>{comparison.creatorLots}</code> lots at{' '}
                <code>{comparison.publicCurveCreatorAvgUnits.toFixed(2)}</code> cWBNB/lot (
                {formatNumber(comparison.publicCurveCreatorCostUnits)} cWBNB). Public buyers arriving immediately after
                pay <code>{comparison.publicCurveRetailAvgUnits.toFixed(2)}</code> cWBNB/lot (
                {formatNumber(comparison.publicCurveRetailCostUnits)} cWBNB) — a{' '}
                <strong>+{comparison.publicCurveSpreadPct.toFixed(1)}%</strong> instant penalty on block 0.
              </p>
            </div>
            <div className="callout emerald">
              <strong>OpenBell Sealed Opening (Uniform Batch Average Cost)</strong>
              <p style={{ margin: '6px 0 0' }}>
                Creator and public submit encrypted orders together while <code>SealedOpenTradeModule</code> keeps the
                curve closed. Both pay <code>{comparison.sealedUniformAvgUnits.toFixed(2)}</code> cWBNB/lot (Creator avg{' '}
                <code>{comparison.sealedCreatorAvgUnits.toFixed(2)}</code>, Public avg{' '}
                <code>{comparison.sealedRetailAvgUnits.toFixed(2)}</code>, differing by &lt; 1 cWBNB unit ceiling
                rounding).
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Interactive Bidder Editor */}
      <section className="panel" aria-label="Live Interactive Bidder Editor">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">Interactive Order Book Editor (Encrypted Pre-Submit Inputs)</h3>
            <p className="panel-subtitle">
              Edit quantities, limit tiers (<code>0..31</code>), or cWBNB balances (set balance below{' '}
              <code>q × p_L</code> to test OZ silent-0 unfunded ghost-bid filtering).
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={addBid}>
              + Add Sealed Bid
            </button>
            <button type="button" className="btn" onClick={() => applyPreset(presetId)}>
              Reset Preset
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Participant</th>
                <th>Role</th>
                <th>Lots (q)</th>
                <th>Limit Tier (L · p_L)</th>
                <th>cWBNB Balance</th>
                <th className="num">Required Escrow</th>
                <th>Funding Gate</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {bids.map((bid) => {
                const outcome = simulation.orders.find((o) => o.id === bid.id);
                return (
                  <tr key={bid.id}>
                    <td className="mono">{bid.id}</td>
                    <td>
                      <input
                        aria-label={`Label for bid ${bid.id}`}
                        className="input-sm"
                        style={{ minWidth: 110 }}
                        value={bid.label}
                        onChange={(e) => updateBid(bid.id, { label: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        aria-label={`Role for bid ${bid.id}`}
                        className="input-sm"
                        style={{ minWidth: 96 }}
                        value={bid.role}
                        onChange={(e) => updateBid(bid.id, { role: e.target.value as BidderRole })}
                      >
                        <option value="Creator">Creator</option>
                        <option value="Public">Public</option>
                        <option value="Sniper Bot">Sniper Bot</option>
                        <option value="Fund">Fund</option>
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label={`Quantity for bid ${bid.id}`}
                        type="number"
                        min={0}
                        max={200}
                        className="input-sm"
                        style={{ width: 68 }}
                        value={bid.quantity}
                        onChange={(e) => updateBid(bid.id, { quantity: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </td>
                    <td>
                      <select
                        aria-label={`Limit tier for bid ${bid.id}`}
                        className="input-sm"
                        style={{ minWidth: 116 }}
                        value={bid.limitTier}
                        onChange={(e) => updateBid(bid.id, { limitTier: Number(e.target.value) })}
                      >
                        {SUPPLY_TABLE.map((t) => (
                          <option key={t.k} value={t.k}>
                            L{t.k} ({t.priceUnits} · N={t.supplyLots})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label={`Balance for bid ${bid.id}`}
                        type="number"
                        min={0}
                        step={1000}
                        className="input-sm"
                        style={{ width: 92 }}
                        value={bid.balanceUnits}
                        onChange={(e) =>
                          updateBid(bid.id, { balanceUnits: Math.max(0, Number(e.target.value) || 0) })
                        }
                      />
                    </td>
                    <td className="num">{formatNumber(outcome?.needUnits ?? 0)}</td>
                    <td>
                      {outcome?.isFunded ? (
                        <span className="pill pill-emerald">FUNDED</span>
                      ) : (
                        <span className="pill pill-red">GHOST (0)</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => removeBid(bid.id)}
                        disabled={bids.length <= 1}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3-Perspective Viewer */}
      <section className="panel" aria-label="Three-Perspective Confidentiality Viewer">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">Three-Perspective Settlement &amp; Audit Viewer</h3>
            <p className="panel-subtitle">
              Inspect exactly what an external observer sees, what a single bidder decrypts, or verify every formula in
              a self-disclosed judge replay.
            </p>
          </div>
          <div className="segmented" role="tablist" aria-label="Viewer Perspective">
            <button
              type="button"
              role="tab"
              aria-selected={perspective === 'public'}
              className={perspective === 'public' ? 'active' : ''}
              onClick={() => setPerspective('public')}
            >
              Public Observer
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={perspective === 'winner'}
              className={perspective === 'winner' ? 'active' : ''}
              onClick={() => setPerspective('winner')}
            >
              Individual Winner
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={perspective === 'audit'}
              className={perspective === 'audit' ? 'active' : ''}
              onClick={() => setPerspective('audit')}
            >
              Self-Disclosed Audit Replay
            </button>
          </div>
        </div>

        {perspective === 'winner' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <label htmlFor="winner-select" className="mono" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Decrypting wallet (owner / disclosed viewer ACL):
            </label>
            <select
              id="winner-select"
              className="input-sm"
              style={{ width: 'auto', minWidth: 210 }}
              value={selectedOutcome?.id ?? ''}
              onChange={(e) => setSelectedOrderId(Number(e.target.value))}
            >
              {simulation.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  #{o.id} · {o.label} ({o.address})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Wallet (Public)</th>
                <th>Role</th>
                <th>Order (q, L)</th>
                <th className="num">Escrow (cWBNB)</th>
                {perspective === 'audit' && <th className="num">Prefix [X_i-1, X_i]</th>}
                <th className="num">Filled Lots (x_i)</th>
                <th className="num">Payment (cWBNB)</th>
                <th className="num">Refund (cWBNB)</th>
                <th className="num">Avg / Lot</th>
              </tr>
            </thead>
            <tbody>
              {simulation.orders.map((o) => {
                const canDecrypt =
                  perspective === 'audit' || (perspective === 'winner' && selectedOutcome?.id === o.id);
                return (
                  <tr key={o.id} style={canDecrypt && perspective === 'winner' ? { background: 'rgba(163, 230, 53, 0.06)' } : undefined}>
                    <td className="mono">{o.id}</td>
                    <td className="mono">
                      <div>{o.label}</div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>{o.address}</div>
                    </td>
                    <td>
                      <span className="pill">{o.role}</span>
                    </td>
                    {canDecrypt ? (
                      <>
                        <td className="mono">
                          q={o.effectiveQ} · L{o.clampedLimit} ({o.limitPriceUnits})
                          {!o.isFunded && <span className="pill pill-red" style={{ marginLeft: 6 }}>UNFUNDED</span>}
                        </td>
                        <td className="num">{formatNumber(o.escrowUnits)}</td>
                        {perspective === 'audit' && (
                          <td className="num">
                            [{o.startLots}, {o.endLots}]
                          </td>
                        )}
                        <td className="num" style={{ color: o.fillLots > 0 ? '#a3e635' : 'var(--text-muted)' }}>
                          {o.fillLots}
                        </td>
                        <td className="num">{formatNumber(o.paymentUnits)}</td>
                        <td className="num">{formatNumber(o.refundUnits)}</td>
                        <td className="num">
                          {o.avgCostUnitsPerLot !== null ? o.avgCostUnitsPerLot.toFixed(2) : '—'}
                        </td>
                      </>
                    ) : (
                      <>
                        <td>
                          <span className="pill pill-muted">HIDDEN (FHE)</span>{' '}
                          <code style={{ fontSize: '0.72rem' }}>{o.cipherHandle}</code>
                        </td>
                        <td className="num" style={{ color: 'var(--text-muted)' }}>euint64</td>
                        <td className="num" style={{ color: 'var(--text-muted)' }}>2× ERC-7984</td>
                        <td className="num" style={{ color: 'var(--text-muted)' }}>euint64</td>
                        <td className="num" style={{ color: 'var(--text-muted)' }}>euint64</td>
                        <td className="num" style={{ color: 'var(--text-muted)' }}>sealed</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Participant self-verification panel */}
        {perspective === 'winner' && selectedOutcome && (
          <div className="callout emerald" style={{ marginTop: 12 }}>
            <strong>Participant Self-Verification (#{selectedOutcome.id} · {selectedOutcome.label}):</strong>{' '}
            <code>fill ({selectedOutcome.fillLots}) &lt;= q ({selectedOutcome.effectiveQ})</code> [
            {selectedOutcome.individualChecks.fillWithinQ ? 'PASS' : 'FAIL'}] ·{' '}
            <code>
              payment ({selectedOutcome.paymentUnits}) &lt;= fill × p_L (
              {selectedOutcome.fillLots * selectedOutcome.limitPriceUnits})
            </code>{' '}
            [{selectedOutcome.individualChecks.paymentWithinLimit ? 'PASS' : 'FAIL'}] ·{' '}
            <code>|pay × T - fill × C| &lt; T</code> [
            {selectedOutcome.individualChecks.avgCostWithinOneUnit ? 'PASS' : 'FAIL'}] ·{' '}
            <code>refund == escrow - payment</code> [
            {selectedOutcome.individualChecks.exactEscrowConservation ? 'PASS' : 'FAIL'}]
          </div>
        )}

        {/* Audit replay telescoping proof */}
        {perspective === 'audit' && (
          <div style={{ marginTop: 12 }}>
            <div className="callout lime" style={{ marginBottom: 10 }}>
              <strong>Self-Disclosed Judge Audit Formula:</strong> Every winning order pays{' '}
              <code>pay_i = ceil(C × X_i / T) − ceil(C × X_(i-1) / T)</code>, telescoping identically to{' '}
              <code>sum(pay_i) == C</code> with zero dust in the book while bounding individual cost variance to{' '}
              <code>&lt; 1 cWBNB</code> unit (<code>1e12</code> wei).
            </div>
            <div className="invariant-grid">
              <div className={`inv-card ${simulation.invariants.totalFillEqualsT ? '' : 'fail'}`}>
                <div className="inv-title">Σ fill_i == T</div>
                <div className="inv-val">
                  {simulation.invariants.totalFillEqualsT ? 'PASS' : 'FAIL'} ({simulation.clearing.volume})
                </div>
              </div>
              <div className={`inv-card ${simulation.invariants.totalPaymentEqualsCharged ? '' : 'fail'}`}>
                <div className="inv-title">Σ pay_i == C(T)</div>
                <div className="inv-val">
                  {simulation.invariants.totalPaymentEqualsCharged ? 'PASS' : 'FAIL'} (
                  {formatNumber(simulation.chargedUnits)})
                </div>
              </div>
              <div className={`inv-card ${simulation.invariants.zeroBookDust ? '' : 'fail'}`}>
                <div className="inv-title">BOOK DUST</div>
                <div className="inv-val">
                  {simulation.invariants.zeroBookDust ? '0 UNITS' : 'MISMATCH'}
                </div>
              </div>
              <div className={`inv-card ${simulation.invariants.allAvgCostWithinOneUnit ? '' : 'fail'}`}>
                <div className="inv-title">UNIFORM COST</div>
                <div className="inv-val">
                  {simulation.invariants.allAvgCostWithinOneUnit ? 'PASS (< 1 UNIT)' : 'FAIL'}
                </div>
              </div>
              <div className={`inv-card ${simulation.invariants.leavesAtLeastOneLotUnsold ? '' : 'fail'}`}>
                <div className="inv-title">ANTI-MIGRATION</div>
                <div className="inv-val">
                  {simulation.invariants.leavesAtLeastOneLotUnsold
                    ? `PASS (${simulation.remainingSaleLots} LEFT)`
                    : 'FAIL'}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
