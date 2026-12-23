import { useState } from 'react';
import { LIVE_TESTNET_DEPLOY, OPENFOUR_SLOTS, POLICY } from '../lib/openfourData';
import {
  ALL_PHASES,
  evaluateTradeGate,
  PHASE_DESCRIPTIONS,
  type AuctionPhase,
  type CallerRole,
} from '../lib/phaseGate';

const CALLER_ROLES: readonly { value: CallerRole; label: string }[] = [
  { value: 'OPENING_BOOK', label: 'auction.book(token) — OpeningBook Clone' },
  { value: 'CREATOR', label: 'Token Creator EOA' },
  { value: 'EXTERNAL_TRADER', label: 'External Sniper / Public Wallet' },
  { value: 'WRONG_TOKEN', label: 'Wrong Token (ctx.token != boundToken)' },
  { value: 'AUCTION_VIEW_FAULT', label: 'Reverting / Malformed Auction staticcall' },
];

export function PresetExplorer() {
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number>(4); // Slot 3: SealedOpenTradeModule
  const [phase, setPhase] = useState<AuctionPhase>('OPEN');
  const [callerRole, setCallerRole] = useState<CallerRole>('EXTERNAL_TRADER');
  const [isBuy, setIsBuy] = useState<boolean>(true);
  const [pastDeadline, setPastDeadline] = useState<boolean>(false);

  const selectedSlot = OPENFOUR_SLOTS[selectedSlotIdx] ?? OPENFOUR_SLOTS[0]!;
  const gateResult = evaluateTradeGate({
    phase,
    callerRole,
    isBuy,
    pastStrictDeadline: pastDeadline,
  });

  return (
    <div className="section-stack">
      {/* Candid Fork-Deploy vs Official Approval & Partner Form Disclosure */}
      <section className="callout amber" aria-label="Deployment and Partner Review Disclosure">
        <strong>Developer Fork-Deploy vs. Official Four.meme Approval (Candid Disclosure):</strong> All OpenBell v2
        contracts are deployed live on <strong>BSC Testnet (Chain 97)</strong> and <strong>10/10 verified on Sourcify</strong>{' '}
        against our <strong>developer-owned</strong> OpenFour fork Registry (<code>{LIVE_TESTNET_DEPLOY.registry}</code>)
        and Core (<code>{LIVE_TESTNET_DEPLOY.core}</code>) with presets <code>9200002</code> (BondingV1 WBNB) and{' '}
        <code>9200003</code> (Stock4 Tax BNC4 + sandbox SIH) active. Official Four.meme Registry compatibility is also
        verified on both Chain 97 (<code>0xd6DA...85Db</code>) and BSC Mainnet Chain 56 (<code>0xebe7...7f3</code>) via
        fork tests (<code>test/OfficialCore.fork.sol</code>).{' '}
        <strong>Open Partner Form Question:</strong> Reviewers must confirm whether the official Registry permits a Trade
        module&apos;s view-only <code>evaluate()</code> to read an external <code>OpeningAuction.phase(token)</code> via{' '}
        <code>staticcall</code> (a pure-Core Slot-5 fallback specification is included in <code>docs/SUBMIT-PACK.md</code>).{' '}
        <a href="/preview/" target="_blank" rel="noreferrer">
          Open Official OpenFour Preview Widget ↗
        </a>
      </section>

      {/* OpenFour 6-Slot Architecture Map */}
      <section className="panel" aria-label="OpenFour 6-Slot Architecture Map">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">OpenFour Presets #9200002 (BondingV1) &amp; #9200003 (Stock4 Tax) — 6-Slot Composition</h2>
            <p className="panel-subtitle">
              Reuses official <code>bondingV1</code> / <code>stock4</code> slots unmodified and adds custom{' '}
              <code>SealedOpenTradeModule</code> / <code>SealedOpenStock4TradeModule</code> + preset validators,
              orchestrated by atomic <code>OpeningLauncher</code>.
            </p>
          </div>
          <span className="pill pill-lime">OpenFour Guide §24 · SealedOpen 2.0.0</span>
        </div>

        <div className="slot-grid">
          {OPENFOUR_SLOTS.map((slot, idx) => {
            const kindClass =
              slot.origin === 'New Custom Slot'
                ? 'custom'
                : slot.origin === 'Reused Official bondingV1'
                  ? 'reused'
                  : slot.origin === 'External FHE Engine'
                    ? 'external'
                    : '';
            return (
              <button
                key={slot.slotIndex}
                type="button"
                className={`slot-card ${kindClass} ${selectedSlotIdx === idx ? 'active' : ''}`}
                onClick={() => setSelectedSlotIdx(idx)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, width: '100%' }}>
                  <span className="mono" style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    {slot.slotIndex}
                  </span>
                  <span
                    className={`pill ${
                      slot.origin === 'New Custom Slot'
                        ? 'pill-lime'
                        : slot.origin === 'Reused Official bondingV1'
                          ? 'pill-emerald'
                          : slot.origin === 'External FHE Engine'
                            ? 'pill-amber'
                            : 'pill-muted'
                    }`}
                  >
                    {slot.origin}
                  </span>
                </div>
                <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{slot.implementation}</div>
                <code style={{ fontSize: '0.72rem' }}>{slot.descriptorTag}</code>
              </button>
            );
          })}
        </div>

        <div className="callout lime" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 6 }}>
            <strong>
              {selectedSlot.slotIndex} · {selectedSlot.slotName} ({selectedSlot.implementation})
            </strong>
            <code>{selectedSlot.descriptorTag}</code>
          </div>
          <p style={{ margin: '0 0 6px' }}>{selectedSlot.summary}</p>
          <div className="mono" style={{ fontSize: '0.76rem', color: '#34d399' }}>
            Verification: {selectedSlot.verification}
          </div>
        </div>
      </section>

      {/* Live Phase Gate Tester */}
      <section className="panel" aria-label="Live SealedOpenTradeModule Phase Gate Tester">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">Live Fail-Closed Phase Gate Tester (SealedOpenTradeModule.evaluate)</h3>
            <p className="panel-subtitle">
              Test every auction phase, caller role, trade direction, and strict expiry boundary (
              <code>block.timestamp &gt; closeAt + 1800s</code>). Strictly view-only, raw-word staticcall decoding.
            </p>
          </div>
          <span className={`pill ${gateResult.allowed ? 'pill-emerald' : 'pill-red'}`}>
            {gateResult.allowed ? 'ALLOWED (allowed = true)' : 'BLOCKED (allowed = false)'}
          </span>
        </div>

        <div className="grid-2">
          <div className="section-stack" style={{ gap: 12 }}>
            <div>
              <label
                htmlFor="phase-select"
                className="mono"
                style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 4 }}
              >
                AUCTION PHASE (OpeningAuction.phase(token))
              </label>
              <select
                id="phase-select"
                className="input-sm"
                style={{ padding: '7px 9px' }}
                value={phase}
                onChange={(e) => setPhase(e.target.value as AuctionPhase)}
              >
                {ALL_PHASES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 4 }}>
                {PHASE_DESCRIPTIONS[phase]}
              </div>
            </div>

            <div>
              <label
                htmlFor="caller-select"
                className="mono"
                style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 4 }}
              >
                TRADER / CONTEXT (ctx.trader, ctx.token)
              </label>
              <select
                id="caller-select"
                className="input-sm"
                style={{ padding: '7px 9px' }}
                value={callerRole}
                onChange={(e) => setCallerRole(e.target.value as CallerRole)}
              >
                {CALLER_ROLES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <div className="segmented" role="group" aria-label="Trade direction">
                <button type="button" className={isBuy ? 'active' : ''} onClick={() => setIsBuy(true)}>
                  Direction: BUY
                </button>
                <button type="button" className={!isBuy ? 'active' : ''} onClick={() => setIsBuy(false)}>
                  Direction: SELL
                </button>
              </div>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.79rem',
                  fontFamily: 'var(--font-mono)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={pastDeadline}
                  onChange={(e) => setPastDeadline(e.target.checked)}
                />
                block.timestamp &gt; closeAt + 1800s
              </label>
            </div>
          </div>

          <div className={`callout ${gateResult.allowed ? 'emerald' : ''}`} style={{ borderColor: gateResult.allowed ? undefined : 'var(--accent-red-border)' }}>
            <div className="mono" style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 6 }}>
              RETURNED OpenFourTypes.TradeResult
            </div>
            <div className="mono" style={{ fontSize: '0.82rem', display: 'grid', gap: 5 }}>
              <div>
                effectivePhase: <strong>{gateResult.effectivePhase}</strong>
              </div>
              <div>
                allowed:{' '}
                <strong style={{ color: gateResult.allowed ? '#34d399' : '#f87171' }}>
                  {String(gateResult.allowed)}
                </strong>
              </div>
              <div>
                minAmount / maxAmount: <code>{gateResult.minAmount}</code> / <code>{gateResult.maxAmount}</code>
              </div>
              <div>
                fees.length: <code>{gateResult.feeTiersCount}</code> (zero module fee tiers)
              </div>
              <div>
                revertData: <code>{gateResult.revertSelector ?? '0x (empty)'}</code>
              </div>
            </div>
            <p style={{ margin: '10px 0 0', fontSize: '0.82rem' }}>{gateResult.reason}</p>
          </div>
        </div>

        {/* Full 12-Phase Truth Matrix */}
        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table>
            <thead>
              <tr>
                <th>Phase</th>
                <th>OpeningBook Buy</th>
                <th>OpeningBook Sell</th>
                <th>Public / Creator Buy</th>
                <th>Public / Creator Sell</th>
                <th>Gate Behavior</th>
              </tr>
            </thead>
            <tbody>
              {ALL_PHASES.map((p) => {
                const bookBuy = evaluateTradeGate({ phase: p, callerRole: 'OPENING_BOOK', isBuy: true, pastStrictDeadline: false });
                const bookSell = evaluateTradeGate({ phase: p, callerRole: 'OPENING_BOOK', isBuy: false, pastStrictDeadline: false });
                const pubBuy = evaluateTradeGate({ phase: p, callerRole: 'EXTERNAL_TRADER', isBuy: true, pastStrictDeadline: false });
                const pubSell = evaluateTradeGate({ phase: p, callerRole: 'EXTERNAL_TRADER', isBuy: false, pastStrictDeadline: false });
                return (
                  <tr
                    key={p}
                    style={p === phase ? { background: 'rgba(163, 230, 53, 0.07)' } : undefined}
                  >
                    <td className="mono" style={{ fontWeight: 600 }}>{p}</td>
                    <td>
                      <span className={`pill ${bookBuy.allowed ? 'pill-emerald' : 'pill-red'}`}>
                        {bookBuy.allowed ? 'ALLOW' : 'BLOCK'}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${bookSell.allowed ? 'pill-emerald' : 'pill-red'}`}>
                        {bookSell.allowed ? 'ALLOW' : 'BLOCK'}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${pubBuy.allowed ? 'pill-emerald' : 'pill-red'}`}>
                        {pubBuy.allowed ? 'ALLOW' : 'BLOCK'}
                      </span>
                    </td>
                    <td>
                      <span className={`pill ${pubSell.allowed ? 'pill-emerald' : 'pill-red'}`}>
                        {pubSell.allowed ? 'ALLOW' : 'BLOCK'}
                      </span>
                    </td>
                    <td style={{ color: 'var(--text-secondary)', fontSize: '0.78rem' }}>{PHASE_DESCRIPTIONS[p]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 128-Byte Flat Schema & Policy Constraints */}
      <section className="panel" aria-label="128-Byte Schema and Policy Bounds">
        <div className="panel-header">
          <div>
            <h3 className="panel-title">moduleEncodeSchema() v2 &amp; Dual-Profile Policy</h3>
            <p className="panel-subtitle">
              Tag hash: <code>{POLICY.tradeModuleHash}</code> · Flat ABI encoding: exactly <code>128 bytes</code> (v2
              adds <code>expectedPayer</code> closing OB-03)
            </p>
          </div>
        </div>

        <div className="grid-2">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Field</th>
                  <th>ABI Type</th>
                  <th>Accepted Range</th>
                  <th>UI Default</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mono">preparation</td>
                  <td className="mono">uint32</td>
                  <td className="mono">30 – 3,600 s</td>
                  <td className="mono">60 s</td>
                </tr>
                <tr>
                  <td className="mono">window</td>
                  <td className="mono">uint32</td>
                  <td className="mono">30 – 3,600 s</td>
                  <td className="mono">120 s</td>
                </tr>
                <tr>
                  <td className="mono">auction</td>
                  <td className="mono">address</td>
                  <td className="mono">Non-zero contract == expectedAuction</td>
                  <td className="mono">{LIVE_TESTNET_DEPLOY.contracts[0]!.address}</td>
                </tr>
                <tr>
                  <td className="mono">expectedPayer</td>
                  <td className="mono">address</td>
                  <td className="mono">Non-zero; enforced == launch caller (OB-03 closed)</td>
                  <td className="mono">Creator / Launcher sender</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Validated Policy Field</th>
                  <th>#9200002 (BondingV1)</th>
                  <th>#9200003 (Stock4 Tax)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mono">quoteAsset</td>
                  <td className="mono">WBNB ({POLICY.wbnb.slice(0, 10)}…)</td>
                  <td className="mono">BNC4 ({POLICY.bnc4.slice(0, 10)}…)</td>
                </tr>
                <tr>
                  <td className="mono">MAX / SALE / RAISE</td>
                  <td className="mono">10B / 8B / 0.1 WBNB</td>
                  <td className="mono">1B / 800M / 0.1 BNC4</td>
                </tr>
                <tr>
                  <td className="mono">Lot Size / Cap</td>
                  <td className="mono">100M / 79 lots (1 lot unsold)</td>
                  <td className="mono">10M / 79 lots (1 lot unsold)</td>
                </tr>
                <tr>
                  <td className="mono">Presale &amp; Anti-Sniper</td>
                  <td className="mono">presale = 0 · antiSniper = false</td>
                  <td className="mono">presale = 0 · antiSniper = false</td>
                </tr>
                <tr>
                  <td className="mono">Tax Invariants</td>
                  <td className="mono">0 fee tiers</td>
                  <td className="mono">1–10% buy/sell · rateHolder = 0 · EOA founder</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="callout lime" style={{ marginTop: 12 }}>
          <strong>Why OpenBell disables built-in <code>antiSniper</code>:</strong> Standard OpenFour{' '}
          <code>antiSniper</code> only applies a time-decay fee surcharge on <em>visible</em> sequential curve buys
          (a high-priority bot still sees pending orderflow and captures lower-curve price tiers). OpenBell replaces
          sequential block-0 racing with a single encrypted FHE uniform-price batch where every cleared participant
          pays the exact same average clearing price (0 intra-auction spread), making block-0 sniper arbitrage
          structurally impossible without punitive post-open tax distortions.
        </div>
      </section>

      {/* Four.meme Stock Meme ($oOPENAI) & Multi-Quote ($ZEC / $U) Ecosystem Alignment */}
      <section className="panel" aria-label="Four.meme Stock Meme and Multi-Quote Ecosystem Fit">
        <div className="panel-header">
          <div>
            <span className="pill pill-emerald">ECOSYSTEM FIT (25%) · STOCK MEME ($oOPENAI) &amp; MULTI-QUOTE ($ZEC / $U)</span>
            <h3 className="panel-title" style={{ marginTop: 6 }}>
              Preset #9200003 for Four.meme Stock Meme Launches &amp; Multi-Quote Architecture
            </h3>
            <p className="panel-subtitle">
              Directly aligned with Four.meme&apos;s December Stock Meme push (such as Pre-IPO <code>$oOPENAI</code>{' '}
              paired with <code>$U</code>) and multi-quote launch support (including Binance-Peg <code>$ZEC</code>).
            </p>
          </div>
        </div>

        <div className="compare-split">
          <div className="compare-box openbell">
            <div className="stat-label" style={{ color: '#34d399' }}>
              STOCK MEME LAUNCHES (e.g. $oOPENAI / STOCK4 TAX)
            </div>
            <p style={{ fontSize: 13, margin: '8px 0 6px', color: 'var(--text-secondary)' }}>
              High-attention Pre-IPO stock memes (e.g. <code>$oOPENAI</code>, paired with <code>$U</code>) attract the
              sharpest fast-wallet sniper bursts at block 0. Preset <code>#9200003</code> (<code>SealedOpenStock4</code>,
              live on Chain 97 with <code>cBNC4</code> today) is designed for Stock4 launches without breaking
              Four.meme&apos;s tax or graduation flow (adding a <code>cU</code> wrapper enables <code>$U</code>-quoted
              pairs):
            </p>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              <li>
                Preserves <strong>1%–10% buy/sell tax</strong> routed into <code>TaxBondingVault.feeAccumulated</code>{' '}
                with <code>0 wei</code> opening settlement discrepancy.
              </li>
              <li>
                Blocks <code>rateHolder &gt; 0</code> (prevents 79/80 holder dividends locking inside{' '}
                <code>LotWrapper</code>) and blocks <code>ForwardVault</code> founder overwrites on-chain.
              </li>
              <li>
                Verified live on Chain 97 (Receipt #5) all the way through sellout graduation into PancakeSwap Infinity
                Shared Inventory Hook (<code>MigrateExecuted 0x4d9a569156253e90</code>).
              </li>
            </ul>
          </div>

          <div className="compare-box">
            <div className="stat-label" style={{ color: '#a3e635' }}>
              MULTI-QUOTE EXTENSIBILITY (WBNB · BNC4 · $ZEC · $U)
            </div>
            <p style={{ fontSize: 13, margin: '8px 0 6px', color: 'var(--text-secondary)' }}>
              Because <code>OpeningBook</code> parameterizes <code>quoteToken</code>, <code>currency</code> (ERC-7984
              wrapper), <code>lotSize</code>, <code>cap</code>, and <code>presetId</code> strictly via constructor{' '}
              <code>immutable</code>s, extending OpenBell to Four.meme&apos;s new quote assets requires{' '}
              <strong>zero changes to FHE clearing or curve math</strong>:
            </p>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              <li>
                <strong>Live on Chain 97 today:</strong> <code>cWBNB</code> (<code>#9200002</code> BondingV1) and{' '}
                <code>cBNC4</code> (<code>#9200003</code> Stock4 Tax), 10/10 Sourcify verified.
              </li>
              <li>
                <strong>Drop-in next profiles (design-ready):</strong> wrap Binance-Peg <code>$ZEC</code> (
                <code>cZEC</code>) or <code>$U</code> (<code>cU</code>, Stock Meme quote pair) via standard OZ{' '}
                <code>ERC7984ERC20Wrapper</code> and deploy an additional pure-<code>immutable</code>{' '}
                <code>OpeningBook</code> profile.
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
