import { useEffect, useState } from "react";
import { CounterfactualPanel } from "./components/CounterfactualPanel";
import { EvidenceLedger } from "./components/EvidenceLedger";
import { HeroJudgeStrip, type HeroNavTab } from "./components/HeroJudgeStrip";
import { LiveChainConsole } from "./components/LiveChainConsole";
import { LiveSnipeXray } from "./components/LiveSnipeXray";
import { OpeningSimulator } from "./components/OpeningSimulator";
import { PresetExplorer } from "./components/PresetExplorer";
import { VisibilityMatrix } from "./components/VisibilityMatrix";
import { startBackgroundFhePreload } from "./lib/fheSdk";
import { BSC_TELEMETRY, formatNumber, POLICY } from "./lib/openfourData";

type ConsoleTab = HeroNavTab;
type ProofsSubTab = "evidence" | "simulator" | "preset" | "visibility";

const TABS: readonly { id: ConsoleTab; index: string; label: string }[] = [
  { id: "live", index: "01", label: "Try Live" },
  { id: "xray", index: "02", label: "Snipe X-Ray & Duel" },
  { id: "proofs", index: "03", label: "Proofs & /preview" },
];

const PROOFS_SUBTABS: readonly { id: ProofsSubTab; label: string }[] = [
  { id: "evidence", label: "Evidence, 25-Order Receipt #6 & Sourcify" },
  { id: "simulator", label: "Opening Simulator (T=1..79)" },
  { id: "preset", label: "OpenFour Presets & Gate" },
  { id: "visibility", label: "9×8 Selective Visibility Matrix" },
];

export function App() {
  const [activeTab, setActiveTab] = useState<ConsoleTab>("live");
  const [proofsSubTab, setProofsSubTab] = useState<ProofsSubTab>("evidence");
  const [guestTriggerNonce, setGuestTriggerNonce] = useState<number>(0);
  const [xrayFocusToken, setXrayFocusToken] = useState<{ address: string; createBlock?: number; nonce: number } | null>(null);

  const handleOpenXrayToken = (address: string, createBlock?: number) => {
    setXrayFocusToken({ address, createBlock, nonce: Date.now() });
    setActiveTab("xray");
  };

  const handleJumpToSandbox = () => {
    setActiveTab("live");
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        document.getElementById("judge-live-flow")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 40);
    }
  };

  const handleStartGuestFlow = () => {
    setActiveTab("live");
    setGuestTriggerNonce((n) => n + 1);
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        document.getElementById("guest-ephemeral-box")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 40);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    const cic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    if (typeof ric === "function") {
      const id = ric(() => void startBackgroundFhePreload(), { timeout: 1500 });
      return () => {
        if (typeof cic === "function") cic(id);
      };
    }
    const tid = window.setTimeout(() => void startBackgroundFhePreload(), 350);
    return () => window.clearTimeout(tid);
  }, []);

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="container header-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 32 32" fill="none">
                <path
                  d="M16 4c-4.7 0-8.5 3.8-8.5 8.5v5.7L5.5 21v1.8h21V21l-2-2.8v-5.7C24.5 7.8 20.7 4 16 4Z"
                  stroke="#a3e635"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                <path
                  d="M12.5 25.5a3.5 3.5 0 0 0 7 0"
                  stroke="#10b981"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            <div>
              <div className="brand-title">
                <span>OpenBell v7</span>
                <span className="pill pill-lime">cWBNB (#9200002) · cBNC4 (#9200003) · ZK+Vest (#9200004)</span>
                <span className="pill pill-emerald">OPENFOUR · ZAMA FHEVM · NOIR ZK</span>
              </div>
              <div className="brand-sub">
                Encrypted Uniform-Price Opening Auction for Four.meme · Chain-97 Developer Fork
              </div>
            </div>
          </div>

          <nav className="header-actions" aria-label="External project links">
            <a className="ext-link" href={POLICY.previewUrl}>
              Creator Policy Wizard (/preview/) ↗
            </a>
            <a className="ext-link" href={POLICY.githubUrl} target="_blank" rel="noreferrer">
              GitHub · sidecoo/openbell ↗
            </a>
            <a className="ext-link" href="/llms.txt" target="_blank" rel="noreferrer">
              Spec (llms.txt) ↗
            </a>
          </nav>
        </div>
      </header>

      <section className="hero-band">
        <div className="container">
          <div className="hero-top">
            <div className="hero-copy">
              <div className="hero-kicker">Four.meme · OpenFour Builder Challenge (Private Moves, Public Memes)</div>
              <h1>Snipers buy first. On OpenBell, first doesn&apos;t matter.</h1>
              <p>
                Everyone bids sealed in Zama FHE (with optional Noir ZK allowlist + linear vesting{" "}
                <code>#9200004</code>), clears at one uniform opening price <code>C(T)/T</code>, then resumes normal
                Four.meme curve trading.{" "}
                <strong>In controlled experiments, same-batch clearing price spread dropped from 2.426x to 0%.</strong>
              </p>
            </div>
            <div className="hero-status-box" aria-label="Pre-loaded BSC Mainnet Live Snipe Case">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
                <span className="pill pill-amber">LIVE BSC MAINNET SNIPE CASE</span>
                <span className="mono" style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>blk 142,710,717</span>
              </div>
              <strong>
                <code>$不丹CZ</code> — 3.536x FCFS Jump in First 20 Blocks
              </strong>
              <div className="hero-snipe-metrics mono">
                <span><strong style={{ color: "#fbbf24" }}>31</strong> buys</span>
                <span><strong style={{ color: "#f87171" }}>30</strong> at blk 0</span>
                <span>OpenBell: <strong style={{ color: "#a3e635" }}>1.000x</strong></span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-compact btn-primary"
                  onClick={() => handleOpenXrayToken("0x3A97Ad1053eAd008984BEc3CeB5a66141C1EfffF", 142710717)}
                >
                  Inspect $不丹CZ in X-Ray →
                </button>
                <span style={{ fontSize: "0.69rem", color: "var(--text-muted)" }}>
                  10/10 v2 + v3 Sourcify (<code>6 exact_match + 4 match</code> frozen <code>63e81ce</code>)
                </span>
              </div>
            </div>
          </div>

          <HeroJudgeStrip
            onNavigateTab={setActiveTab}
            onJumpToSandbox={handleJumpToSandbox}
            onStartGuestFlow={handleStartGuestFlow}
          />

          <div className="hero-disclosures" aria-label="Privacy boundary and mainnet telemetry details">
            <details className="hero-disclosure">
              <summary className="hero-disclosure-summary">
                <span className="summary-label">Candid Pricing &amp; Privacy Boundaries</span>
                <span className="pill">Cleared batch entry spread = 0% · m = 3 quorum (not Sybil-proof) · REFUNDING &amp; exit-spread disclosed</span>
              </summary>
              <div className="hero-disclosure-body">
                <div className="privacy-boundary-grid">
                  <div className="boundary-col encrypted">
                    <div className="stat-label">ENCRYPTED IN FHE (ZAMA FHEVM)</div>
                    <ul>
                      <li>Individual order quantity <code>q</code> &amp; limit tier index <code>L</code></li>
                      <li>Escrowed <code>cWBNB</code> / <code>cBNC4</code> &amp; funded order counter</li>
                      <li>Individual fill, telescoping payment &amp; refund handles</li>
                      <li>Selective disclosure only to owner &amp; up to 3 explicit <code>disclose()</code> auditors</li>
                    </ul>
                  </div>
                  <div className="boundary-col public">
                    <div className="stat-label">ENTRY FAIRNESS &amp; HONEST LIMITS</div>
                    <ul>
                      <li><strong>Cleared auctions (<code>EXECUTED</code>):</strong> zero intra-batch entry-ordering profit (<code>C(T)/T</code>, &lt; 1 unit ceiling rounding)</li>
                      <li><strong>Failed auctions (<code>REFUNDING</code>):</strong> 100% escrow returns and standard FCFS curve unlocks (including timeout / <code>OB-02</code>)</li>
                      <li><strong>Post-open spot spread:</strong> post-open trades resume at marginal spot price (shared equally by all winners at entry)</li>
                    </ul>
                  </div>
                  <div className="boundary-col unwrap">
                    <div className="stat-label">PUBLIC METADATA &amp; UNWRAP</div>
                    <ul>
                      <li>Wallet addresses, timestamps, total order count &amp; aggregate tuple <code>(ok, k*, T, …)</code></li>
                      <li><code>LotWrapper.unwrap() → finalizeUnwrap()</code> reveals unwrapped lots via Zama KMS</li>
                      <li>Guest mode wraps a fixed public test amount (<code>0.0012 tBNB</code>) labeled in UI</li>
                    </ul>
                  </div>
                </div>
              </div>
            </details>

            <details className="hero-disclosure">
              <summary className="hero-disclosure-summary">
                <span className="summary-label">Mainnet Grounding · 234 / {formatNumber(BSC_TELEMETRY.tokensObserved)} Replay + BSC PBS &amp; $4ZKORE</span>
                <span className="pill pill-amber">65.6% creator tx-0 self-buy · &gt;87% BSC PBS builders · 26.36 / 34.46 BNB ordering rent</span>
              </summary>
              <div className="hero-disclosure-body">
                <div className="telemetry-grid" style={{ marginBottom: 0 }}>
                  <div className="stat-card">
                    <div className="stat-label">CREATOR SELF-BUY (TX 0)</div>
                    <div className="stat-value amber">{BSC_TELEMETRY.creatorSelfBuyPct}</div>
                    <div className="stat-sub">Across 9,367 BSC Mainnet Four.meme launches</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">REPLAY RENT (N=20 / N=40)</div>
                    <div className="stat-value lime">26.36 / 34.46 BNB</div>
                    <div className="stat-sub">234 (N=20) / 303 (N=40) multi-buy eligible tokens</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">BSC PBS BUILDER SHARE</div>
                    <div className="stat-value amber">&gt;87% Blocks</div>
                    <div className="stat-sub">48Club &amp; Blockrazor (&gt;90% MEV · arXiv:2602.15395)</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">DEC 25 $4ZKORE CASE</div>
                    <div className="stat-value">51.0% → 83.36%</div>
                    <div className="stat-sub">20 wallets bought 509.99M at blk 0 &amp; dumped 425.13M (42.51% of 1B total)</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">LIVE CHAIN-97 SCALE</div>
                    <div className="stat-value emerald">25 Live / 50 Local</div>
                    <div className="stat-sub">Receipt #6 live 25-order + 50-order Foundry (cap 1,024)</div>
                  </div>
                </div>
              </div>
            </details>
          </div>
        </div>
      </section>

      <div className="tab-bar-wrap">
        <div className="container">
          <div className="tab-bar" role="tablist" aria-label="OpenBell Console Modules">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className="tab-btn"
                onClick={() => setActiveTab(tab.id)}
              >
                <span className="tab-index">{tab.index}</span>
                <span>{tab.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <main className="main-content">
        <div className="container">
          <div role="tabpanel" aria-labelledby="tab-live" hidden={activeTab !== "live"}>
            {activeTab === "live" && <LiveChainConsole guestTriggerNonce={guestTriggerNonce} />}
          </div>

          <div role="tabpanel" aria-labelledby="tab-xray" hidden={activeTab !== "xray"}>
            {activeTab === "xray" && (
              <div className="stack-lg">
                <LiveSnipeXray focusToken={xrayFocusToken} />
                <CounterfactualPanel />
              </div>
            )}
          </div>

          <div role="tabpanel" aria-labelledby="tab-proofs" hidden={activeTab !== "proofs"}>
            {activeTab === "proofs" && (
              <div className="stack-lg">
                <section className="panel judge-flow-banner" aria-label="OpenFour Creator Policy Wizard">
                  <div className="panel-head">
                    <div>
                      <span className="pill pill-lime">OPENFOUR CREATOR LAUNCH POLICY WIZARD (/preview/)</span>
                      <h2 style={{ marginTop: 8 }}>Compare Standard FCFS vs. OpenBell as a Four.meme Creator</h2>
                      <p className="muted" style={{ marginTop: 6 }}>
                        Toggle Standard FCFS (<code>#1778027615722</code>) vs. OpenBell BondingV1 (<code>#9200002</code>)
                        and Stock4 Tax (<code>#9200003</code>), customize window/tax parameters, inspect 128-byte ABI
                        calldata &amp; R5 SIH graduation, and verify live Chain-97 57B Tags &amp; 6-slot schemas.
                      </p>
                    </div>
                    <a className="btn btn-primary" href={POLICY.previewUrl}>
                      Launch /preview/ Creator Wizard ↗
                    </a>
                  </div>
                </section>

                <div className="segmented" role="tablist" aria-label="Proofs and Technical Verification Modules">
                  {PROOFS_SUBTABS.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      role="tab"
                      aria-selected={proofsSubTab === sub.id}
                      className={proofsSubTab === sub.id ? "active" : ""}
                      onClick={() => setProofsSubTab(sub.id)}
                    >
                      {sub.label}
                    </button>
                  ))}
                </div>

                {proofsSubTab === "evidence" && <EvidenceLedger />}
                {proofsSubTab === "simulator" && <OpeningSimulator />}
                {proofsSubTab === "preset" && <PresetExplorer />}
                {proofsSubTab === "visibility" && <VisibilityMatrix />}
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div>
            <strong style={{ color: "var(--text-primary)" }}>OpenBell v7</strong> · Snipers buy first. On OpenBell,
            first doesn&apos;t matter. · MIT License (Copyright © 2026 sidecoo)
            <div style={{ marginTop: 4 }}>
              Built on sibling <code>callbook</code> FHE clearing engine (zero edits) and Zama fhEVM. Live on
              developer-fork BSC Testnet (Chain 97) Core/Registry/Sandbox SIH — 10/10 Sourcify verified (
              <code>6 exact_match + 4 match</code>, frozen <code>63e81ce</code>; <code>cWBNB</code> &amp;{" "}
              <code>cBNC4</code>); official Four.meme Registry listing requires independent audit &amp; governance
              approval.
            </div>
          </div>
          <div className="footer-links">
            <a href={POLICY.previewUrl}>/preview/</a>
            <a href={POLICY.githubUrl} target="_blank" rel="noreferrer">
              {POLICY.githubUrl}
            </a>
            <a href="/llms.txt" target="_blank" rel="noreferrer">
              llms.txt
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
