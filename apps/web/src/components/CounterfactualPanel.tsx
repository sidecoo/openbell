import { useState } from "react";
import replayData from "@repo/docs/counterfactual-replay.json";

type WindowKey = "N0" | "N3" | "N20" | "N40";

interface DistStats {
  n: number;
  mean: number;
  p50: number;
  p75: number;
  p90: number;
  p99: number;
  max: number;
}

interface WindowStats {
  blocksAfterCreate: number;
  tokensWithMultiBuy: number;
  tokensWithCreatorAndExternal: number;
  maxOrdersInWindow: number;
  totalWindowVolumeBnb: number;
  intraWindowOrderingRentBnb: number;
  orderingRentPctOfVolume: number;
  creatorDiscountVsUniformBnb: number;
  externalNetOverpayVsUniformBnb: number;
  fcfsMaxToMinPriceRatioDist: DistStats;
  extToDevAvgPriceRatioDist: DistStats;
  openBellIntraBatchPriceRatio: number;
}

interface TokenWindowMetrics {
  buysInWindow: number;
  devBuys: number;
  extBuys: number;
  totalWindowBnb: number;
  devSpentBnb: number;
  extSpentBnb: number;
  fcfsMaxToMinPriceRatio: number;
  extToDevAvgPriceRatio: number;
  orderingRentBnb: number;
  creatorDiscountVsUniformBnb: number;
  openBellIntraBatchSpreadRatio: number;
}

interface TopTokenExample extends TokenWindowMetrics {
  token: string;
  createBlock: number;
  windows?: Partial<Record<WindowKey, TokenWindowMetrics | null>>;
}

const WINDOWS: Record<WindowKey, WindowStats> = {
  N0: replayData.windows.N0,
  N3: replayData.windows.N3,
  N20: replayData.windows.N20,
  N40: replayData.windows.N40,
};

const WINDOW_LABELS: Record<WindowKey, string> = {
  N0: "Block 0 (N=0)",
  N3: "Blocks 0–3 (N=3)",
  N20: "Blocks 0–20 (N=20)",
  N40: "Blocks 0–40 (N=40)",
};

function shortAddr(addr: string) {
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`;
}

export function CounterfactualPanel() {
  const [win, setWin] = useState<WindowKey>("N20");
  const examples = replayData.topExamplesN20 as readonly TopTokenExample[];
  const [selectedToken, setSelectedToken] = useState<string>(examples[0]?.token ?? "");
  const [retailOrderBnb, setRetailOrderBnb] = useState<number>(0.5);

  const active = WINDOWS[win];
  const currentExample = examples.find((x) => x.token === selectedToken) ?? examples[0]!;
  const currentWinMetrics: TokenWindowMetrics | null =
    currentExample.windows?.[win] !== undefined ? (currentExample.windows[win] ?? null) : currentExample;

  const rowMetrics = (row: TopTokenExample): TokenWindowMetrics | null =>
    row.windows?.[win] !== undefined ? (row.windows[win] ?? null) : row;

  const maxRentInActiveWindow = Math.max(
    ...examples.map((x) => rowMetrics(x)?.orderingRentBnb ?? 0),
    0.1,
  );

  // Retail order calculator using exact measured window ordering-rent share (rent / totalWindowVolume)
  const effectiveRentRate =
    currentWinMetrics && currentWinMetrics.totalWindowBnb > 0
      ? currentWinMetrics.orderingRentBnb / currentWinMetrics.totalWindowBnb
      : active.orderingRentPctOfVolume / 100;
  const estOrderingRentSavedBnb = retailOrderBnb * effectiveRentRate;
  const extOverDevMarkupPct =
    currentWinMetrics && currentWinMetrics.extToDevAvgPriceRatio > 1
      ? (currentWinMetrics.extToDevAvgPriceRatio - 1) * 100
      : 0;

  return (
    <div className="stack-lg">
      <div className="panel">
        <div className="panel-head">
          <div>
            <span className="pill pill-lime">72H BSC MAINNET SCAN (9,367 TOKENS) · 234 ELIGIBLE IN N=20 REPLAY · TOP-20</span>
            <h2 style={{ marginTop: 8 }}>Counterfactual Uniform-Price Opening Replay</h2>
            <p className="muted" style={{ marginTop: 6 }}>
              Scanned <strong>{replayData.datasetWindow.totalFourMemeTokens.toLocaleString()}</strong> real four.meme
              launches (<strong>{replayData.datasetWindow.bnbQuotedTokens.toLocaleString()}</strong> BNB-quoted, blocks{" "}
              <code>
                {replayData.datasetWindow.startBlock.toLocaleString()}–{replayData.datasetWindow.endBlock.toLocaleString()}
              </code>
              ); <strong>101</strong> (N=0) / <strong>234</strong> (N=20) / <strong>303</strong> (N=40) multi-buy
              launches met counterfactual eligibility. Switch windows or click any Top-20 launch below.
            </p>
          </div>
          <div className="btn-row" role="group" aria-label="Opening window selector">
            {(["N0", "N3", "N20", "N40"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={win === k ? "btn btn-primary" : "btn"}
                onClick={() => setWin(k)}
              >
                {WINDOW_LABELS[k]}
              </button>
            ))}
          </div>
        </div>

        <div className="telemetry-grid" style={{ marginTop: 16 }}>
          <div className="stat-card">
            <div className="stat-label">ELIGIBLE COHORT ({win})</div>
            <div className="stat-value">{active.tokensWithMultiBuy}</div>
            <div className="stat-sub">{active.totalWindowVolumeBnb.toFixed(2)} BNB opening volume</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">HISTORICAL ORDERING RENT</div>
            <div className="stat-value amber">{active.intraWindowOrderingRentBnb.toFixed(2)} BNB</div>
            <div className="stat-sub">{active.orderingRentPctOfVolume.toFixed(2)}% of total opening volume</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">CREATOR FLOOR SUBSIDY</div>
            <div className="stat-value lime">{active.creatorDiscountVsUniformBnb.toFixed(2)} BNB</div>
            <div className="stat-sub">Saved from creator block-0 floor advantage</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">EXT / DEV ENTRY RATIO</div>
            <div className="stat-value">
              {active.extToDevAvgPriceRatioDist.p50.toFixed(2)}x / {active.extToDevAvgPriceRatioDist.max.toFixed(2)}x
            </div>
            <div className="stat-sub">Median / Max external vs creator entry price</div>
          </div>
          <div className="stat-card">
            <div className="stat-label">OPENBELL AUCTION SPREAD</div>
            <div className="stat-value lime">0.00%</div>
            <div className="stat-sub">Uniform C(T)/T among auction winners</div>
          </div>
        </div>

        <div className="notice-box" style={{ marginTop: 14 }}>
          <strong>Exact Framing:</strong> On cleared auctions (<code>EXECUTED</code>), the entry price spread among
          winning auction participants is <strong>0%</strong> (everyone settles at uniform benchmark{" "}
          <code>C(T)/T</code>, within &lt; 1 quote unit ceiling rounding), eliminating intra-batch entry-ordering
          profit. Post-open public buyers continue along the standard OpenFour bonding curve from lot <code>T + 1</code>.
        </div>
      </div>

      {/* Interactive Per-Token Ordering Rent Calculator */}
      <div className="panel" aria-label="Interactive Ordering Rent Calculator">
        <div className="panel-head">
          <div>
            <span className="pill pill-emerald">INTERACTIVE ORDERING RENT CALCULATOR · REAL MAINNET LAUNCH</span>
            <h3 style={{ marginTop: 8 }}>
              Selected Launch:{" "}
              <a
                href={`https://bscscan.com/token/${currentExample.token}`}
                target="_blank"
                rel="noreferrer"
                className="ext-inline mono"
              >
                {currentExample.token} ↗
              </a>
            </h3>
            <p className="muted" style={{ marginTop: 4 }}>
              Created at BSC Mainnet block <code>{currentExample.createBlock.toLocaleString()}</code> · Active window:{" "}
              <strong>{WINDOW_LABELS[win]}</strong>. Every figure below is computed directly from on-chain{" "}
              <code>TokenPurchase</code> logs in <code>docs/counterfactual-replay.json</code>.
            </p>
          </div>
          <div className="btn-row">
            {(["N0", "N3", "N20", "N40"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={win === k ? "btn btn-primary" : "btn"}
                onClick={() => setWin(k)}
              >
                {k === "N0" ? "N = 0" : k === "N3" ? "N = 3" : k === "N20" ? "N = 20" : "N = 40"}
              </button>
            ))}
          </div>
        </div>

        {currentWinMetrics ? (
          <>
            <div className="compare-split" style={{ marginTop: 14 }}>
              <div className="compare-box fcfs">
                <div className="stat-label" style={{ color: "#fbbf24" }}>
                  TRADITIONAL FOUR.MEME FCFS CURVE ({WINDOW_LABELS[win]})
                </div>
                <div className="mono" style={{ display: "grid", gap: 6, marginTop: 8, fontSize: 13 }}>
                  <div>
                    Buys in Window: <strong>{currentWinMetrics.buysInWindow}</strong> ({currentWinMetrics.devBuys} dev /{" "}
                    {currentWinMetrics.extBuys} external)
                  </div>
                  <div>
                    Total Window Volume: <strong>{currentWinMetrics.totalWindowBnb.toFixed(4)} BNB</strong> (dev{" "}
                    {currentWinMetrics.devSpentBnb.toFixed(3)} · ext {currentWinMetrics.extSpentBnb.toFixed(3)})
                  </div>
                  <div>
                    Max / Min Entry Price Ratio:{" "}
                    <strong style={{ color: "#fbbf24" }}>{currentWinMetrics.fcfsMaxToMinPriceRatio.toFixed(3)}x</strong>
                  </div>
                  <div>
                    External vs. Creator Avg Price:{" "}
                    <strong style={{ color: "#fbbf24" }}>{currentWinMetrics.extToDevAvgPriceRatio.toFixed(3)}x</strong>{" "}
                    (+{extOverDevMarkupPct.toFixed(1)}% markup over dev floor)
                  </div>
                  <div>
                    Intra-Window Ordering Rent Paid:{" "}
                    <strong style={{ color: "#f87171" }}>{currentWinMetrics.orderingRentBnb.toFixed(4)} BNB</strong>{" "}
                    (creator floor subsidy: {currentWinMetrics.creatorDiscountVsUniformBnb.toFixed(4)} BNB)
                  </div>
                </div>
              </div>

              <div className="compare-box openbell">
                <div className="stat-label" style={{ color: "#34d399" }}>
                  OPENBELL SEALED OPENING CALL · UNIFORM C(T)/T
                </div>
                <div className="mono" style={{ display: "grid", gap: 6, marginTop: 8, fontSize: 13 }}>
                  <div>
                    Clearing Mechanism: <strong>Single FHE Batch → 1 Exact Core Buy</strong>
                  </div>
                  <div>
                    Intra-Batch Price Spread: <strong style={{ color: "#34d399" }}>0.00% (1.000x uniform)</strong>
                  </div>
                  <div>
                    Creator Floor Advantage: <strong style={{ color: "#34d399" }}>0.0000 BNB (eliminated)</strong>
                  </div>
                  <div>
                    Ordering Rent Eliminated on This Launch:{" "}
                    <strong style={{ color: "#a3e635" }}>{currentWinMetrics.orderingRentBnb.toFixed(4)} BNB</strong> (
                    {((currentWinMetrics.orderingRentBnb / Math.max(currentWinMetrics.totalWindowBnb, 1e-9)) * 100).toFixed(2)}% of window volume)
                  </div>
                  <div>
                    Batch Capacity Headroom:{" "}
                    <strong>{currentWinMetrics.buysInWindow} / 1,024</strong> orders (
                    {((currentWinMetrics.buysInWindow / 1024) * 100).toFixed(1)}% utilized)
                  </div>
                </div>
              </div>
            </div>

            <div className="notice-box" style={{ marginTop: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <label htmlFor="retail-bnb-slider" className="mono" style={{ fontSize: 13 }}>
                  Simulate Retail Opening Buy Size: <strong>{retailOrderBnb.toFixed(2)} BNB</strong>
                </label>
                <span className="mono" style={{ fontSize: 13, color: "#a3e635" }}>
                  Volume-Weighted Ordering Rent Share ({(effectiveRentRate * 100).toFixed(2)}% of window vol):{" "}
                  <strong>{estOrderingRentSavedBnb.toFixed(4)} BNB</strong>
                </span>
              </div>
              <input
                id="retail-bnb-slider"
                type="range"
                min={0.1}
                max={5.0}
                step={0.1}
                value={retailOrderBnb}
                onChange={(e) => setRetailOrderBnb(Number(e.target.value))}
                className="range-slider"
                style={{ marginTop: 8 }}
              />
            </div>
          </>
        ) : (
          <div className="notice-box" style={{ marginTop: 12 }}>
            <strong>No multi-buy activity in {WINDOW_LABELS[win]} for {shortAddr(currentExample.token)}:</strong>{" "}
            External sniper buys arrived after Block 0 on this launch. Switch to <strong>N = 20</strong> or{" "}
            <strong>N = 40</strong> to inspect the full sniping cascade ({currentExample.orderingRentBnb.toFixed(3)} BNB
            ordering rent in N=20).
          </div>
        )}
      </div>

      {/* Clickable Top-20 Real Sniped Mainnet Launches Table */}
      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Top-20 Historical Sniped Launches ({WINDOW_LABELS[win]})</h3>
            <p className="muted">
              Click any row to load it into the Ordering Rent Calculator above. Ranked by N=20 extra BNB paid above
              uniform <code>C(T)/T</code>; all 20 rows update live across <code>N = 0 / 3 / 20 / 40</code>. Source:{" "}
              <code>docs/counterfactual-replay.json</code>.
            </p>
          </div>
          <span className="pill pill-lime">{examples.length} Verified Mainnet Tokens</span>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Token (BSC Mainnet)</th>
                <th>Buys ({win})</th>
                <th>Volume</th>
                <th>Ordering Rent (Eliminated)</th>
                <th>Creator Subsidy</th>
                <th>Max / Min</th>
                <th>Ext / Dev</th>
              </tr>
            </thead>
            <tbody>
              {examples.map((row, idx) => {
                const m = rowMetrics(row);
                const rent = m?.orderingRentBnb ?? 0;
                const pct = rent > 0 ? Math.max(6, Math.round((rent / maxRentInActiveWindow) * 100)) : 0;
                const isSelected = row.token === currentExample.token;
                return (
                  <tr
                    key={row.token}
                    className={`clickable-row ${isSelected ? "selected-row" : ""}`}
                    onClick={() => setSelectedToken(row.token)}
                    aria-selected={isSelected}
                  >
                    <td className="mono">{idx + 1}</td>
                    <td className="mono">
                      <a
                        href={`https://bscscan.com/token/${row.token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ext-inline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {shortAddr(row.token)} ↗
                      </a>
                    </td>
                    <td>{m ? m.buysInWindow : "1 (dev)"}</td>
                    <td>{m ? `${m.totalWindowBnb.toFixed(3)} BNB` : "—"}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div
                          style={{
                            width: 84,
                            height: 8,
                            background: "rgba(255,255,255,0.08)",
                            borderRadius: 4,
                            overflow: "hidden",
                          }}
                        >
                          <div style={{ width: `${pct}%`, height: "100%", background: "#a3e635" }} />
                        </div>
                        <span className="mono">{rent.toFixed(3)} BNB</span>
                      </div>
                    </td>
                    <td className="mono">{m ? `${m.creatorDiscountVsUniformBnb.toFixed(3)} BNB` : "—"}</td>
                    <td className="mono">{m ? `${m.fcfsMaxToMinPriceRatio.toFixed(3)}x` : "1.000x"}</td>
                    <td className="mono">{m ? `${m.extToDevAvgPriceRatio.toFixed(3)}x` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Cross-Chain Academic & Security Corroboration */}
      <div className="panel" aria-label="Cross-Chain Academic and Security Evidence">
        <div className="panel-head">
          <div>
            <span className="pill pill-emerald">BSC PBS, DEC 25 $4ZKORE CASE &amp; ACADEMIC CORROBORATION</span>
            <h3 style={{ marginTop: 8 }}>Why Bonding-Curve Launchpads Structurally Require Sealed Uniform Opening</h3>
          </div>
        </div>
        <div className="step-grid-3" style={{ marginTop: 12 }}>
          <div className="step-card">
            <div className="step-num">OPENFOUR MAINNET · DEC 25, 2026</div>
            <strong><code>$4ZKORE</code> (<code>PrivacyNote</code>): Wallet Privacy Alone Cannot Stop Block-0 Bundlers</strong>
            <p className="muted" style={{ fontSize: 13, margin: 0 }}>
              On Dec 25, 2026, <code>$4ZKORE</code> launched on OpenFour Mainnet with wallet-hiding{" "}
              <code>PrivacyNote</code> — yet because the opening curve stayed FCFS, 20 bundled wallets bought{" "}
              <strong>51.0% (509.99M tokens)</strong> at creation block 0 and subsequently dumped{" "}
              <strong>83.36% of that bundled supply (425.13M tokens / 42.51% of 1B total)</strong> for{" "}
              <strong>73.28 ZEC (~128 BNB / $60.5k)</strong>. For empirical external late-buyer savings, inspect
              flagship <code>0xdb08…4444</code> above (20 external buys: <code>3.033x → 1.000x</code>, saving{" "}
              <strong>43.8%</strong> / <strong>3.528 BNB</strong> ordering rent).
            </p>
          </div>
          <div className="step-card">
            <div className="step-num">BSC PBS MEV · arXiv:2602.15395</div>
            <strong>Whitelisted BSC Builders Control &gt;87% of Blocks &amp; &gt;90% of MEV</strong>
            <p className="muted" style={{ fontSize: 13, margin: 0 }}>
              Wang et al. (2026) measure BSC Proposer–Builder Separation and document that <code>48Club</code> and{" "}
              <code>Blockrazor</code> produce <strong>&gt;87%</strong> of BSC blocks and capture <strong>&gt;90%</strong>{" "}
              of MEV. Under private builder orderflow and sub-second blocks, public surcharges cannot stop priority
              bundling — only encrypted uniform-price batch clearing makes ordering profit zero.
            </p>
          </div>
          <div className="step-card">
            <div className="step-num">CROSS-CHAIN · arXiv:2609.10246 &amp; 2610.39458</div>
            <strong>15M-Token MMaaS, Fast-Wallet Teams &amp; <code>CAP = 79</code> Safety Bound</strong>
            <p className="muted" style={{ fontSize: 13, margin: 0 }}>
              Szwajcok et al. (ACM CCS, <code>arXiv:2609.10246</code>, 15M launches) and Gafarov (
              <code>arXiv:2610.39458</code>, 200k launches) corroborate our 72h BSC Mainnet finding (
              <strong>65.6%</strong> creator tx-0 self-buy; <strong>34.46 BNB</strong> ordering rent in N=40).
              Separately, following BlockSec/SlowMist&apos;s Feb 2025 Four.meme migration analysis, OpenBell caps
              opening settlement at <code>Policy.CAP = 79</code> so opening execution never triggers premature graduation.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
