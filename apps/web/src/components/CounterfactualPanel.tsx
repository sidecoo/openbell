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

const WINDOWS: Record<WindowKey, WindowStats> = {
  N0: replayData.windows.N0,
  N3: replayData.windows.N3,
  N20: replayData.windows.N20,
  N40: replayData.windows.N40,
};

function shortAddr(addr: string) {
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`;
}

export function CounterfactualPanel() {
  const [win, setWin] = useState<WindowKey>("N20");
  const active = WINDOWS[win];
  const examples = replayData.topExamplesN20;
  const maxRent = Math.max(...examples.map((x) => x.orderingRentBnb), 0.1);

  return (
    <div className="stack-lg">
      <div className="panel">
        <div className="panel-head">
          <div>
            <span className="pill pill-lime">72H BSC MAINNET EMPIRICAL REPLAY · 9,367 TOKENS</span>
            <h2 style={{ marginTop: 8 }}>Counterfactual Uniform-Price Opening Replay</h2>
            <p className="muted" style={{ marginTop: 6 }}>
              Replayed over all <strong>{replayData.datasetWindow.totalFourMemeTokens.toLocaleString()}</strong> real
              four.meme launches (<strong>{replayData.datasetWindow.bnbQuotedTokens.toLocaleString()}</strong>{" "}
              BNB-quoted, blocks{" "}
              <code>
                {replayData.datasetWindow.startBlock.toLocaleString()}–{replayData.datasetWindow.endBlock.toLocaleString()}
              </code>
              ). Measures historical ordering rent paid above the exact uniform average cost <code>C(T)/T</code>.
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
                {k === "N0"
                  ? "Block 0 (N=0)"
                  : k === "N3"
                    ? "Blocks 0–3 (N=3)"
                    : k === "N20"
                      ? "Blocks 0–20 (N=20)"
                      : "Blocks 0–40 (N=40)"}
              </button>
            ))}
          </div>
        </div>

        <div className="telemetry-grid" style={{ marginTop: 16 }}>
          <div className="stat-card">
            <div className="stat-label">ELIGIBLE COHORT</div>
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
          <strong>Exact Framing:</strong> Under OpenBell, the price spread among winning auction participants is{" "}
          <strong>0%</strong> (everyone settles at uniform <code>C(T)/T</code>) and{" "}
          <strong>block-0 ordering profit structurally disappears</strong>. Post-open public buyers continue along the
          standard OpenFour bonding curve from lot <code>T + 1</code>.
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Top Historical Sniped Launches (Blocks 0–20 · N=20)</h3>
            <p className="muted">
              Ordered by extra BNB paid above uniform clearing price <code>C(T)/T</code>. Source:{" "}
              <code>docs/counterfactual-replay.json</code>.
            </p>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Token (BSC Mainnet)</th>
                <th>Buys</th>
                <th>Volume</th>
                <th>Ordering Rent (Eliminated)</th>
                <th>Creator Subsidy</th>
                <th>Max / Min</th>
                <th>Ext / Dev</th>
              </tr>
            </thead>
            <tbody>
              {examples.map((row) => {
                const pct = Math.max(6, Math.round((row.orderingRentBnb / maxRent) * 100));
                return (
                  <tr key={row.token}>
                    <td className="mono">
                      <a
                        href={`https://bscscan.com/token/${row.token}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ext-inline"
                      >
                        {shortAddr(row.token)} ↗
                      </a>
                    </td>
                    <td>{row.buysInWindow}</td>
                    <td>{row.totalWindowBnb.toFixed(3)} BNB</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div
                          style={{
                            width: 96,
                            height: 8,
                            background: "rgba(255,255,255,0.08)",
                            borderRadius: 4,
                            overflow: "hidden",
                          }}
                        >
                          <div style={{ width: `${pct}%`, height: "100%", background: "#a3e635" }} />
                        </div>
                        <span className="mono">{row.orderingRentBnb.toFixed(3)} BNB</span>
                      </div>
                    </td>
                    <td className="mono">{row.creatorDiscountVsUniformBnb.toFixed(3)} BNB</td>
                    <td className="mono">{row.fcfsMaxToMinPriceRatio.toFixed(3)}x</td>
                    <td className="mono">{row.extToDevAvgPriceRatio.toFixed(3)}x</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
