import { useEffect, useState } from "react";
import { CounterfactualPanel } from "./components/CounterfactualPanel";
import { EvidenceLedger } from "./components/EvidenceLedger";
import { HeroJudgeStrip, type HeroNavTab } from "./components/HeroJudgeStrip";
import { LiveChainConsole } from "./components/LiveChainConsole";
import { OpeningSimulator } from "./components/OpeningSimulator";
import { PresetExplorer } from "./components/PresetExplorer";
import { VisibilityMatrix } from "./components/VisibilityMatrix";
import { startBackgroundFhePreload } from "./lib/fheSdk";
import { BSC_TELEMETRY, formatNumber, POLICY } from "./lib/openfourData";

type ConsoleTab = HeroNavTab;

const TABS: readonly { id: ConsoleTab; index: string; label: string }[] = [
  { id: "live", index: "01", label: "Live Chain-97 & Guest FHE" },
  { id: "counterfactual", index: "02", label: "9,367-Token Mainnet Replay" },
  { id: "simulator", index: "03", label: "Opening Simulator (T=1..79)" },
  { id: "preset", index: "04", label: "OpenFour Presets & Gate" },
  { id: "visibility", index: "05", label: "Selective Visibility Matrix" },
  { id: "evidence", index: "06", label: "Evidence, Side-Channel & 50-Order" },
];

export function App() {
  const [activeTab, setActiveTab] = useState<ConsoleTab>("live");
  const [guestTriggerNonce, setGuestTriggerNonce] = useState<number>(0);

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
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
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
                <span>OpenBell v5</span>
                <span className="pill pill-lime">LIVE: cWBNB (#9200002) &amp; cBNC4 (#9200003)</span>
                <span className="pill pill-emerald">OPENFOUR · ZAMA FHEVM</span>
              </div>
              <div className="brand-sub">
                Fair Meme Launch Opening Call Auction · OpenFour Challenge (Deadline 2027-01-13)
              </div>
            </div>
          </div>

          <nav className="header-actions" aria-label="External project links">
            <a className="ext-link" href={POLICY.previewUrl}>
              OpenFour Review UI (/preview) ↗
            </a>
            <a className="ext-link" href={POLICY.githubUrl} target="_blank" rel="noreferrer">
              GitHub · sidecoo/openbell ↗
            </a>
            <a className="ext-link" href="/llms.txt" target="_blank" rel="noreferrer">
              llms.txt ↗
            </a>
          </nav>
        </div>
      </header>

      <section className="hero-band">
        <div className="container">
          <div className="hero-top">
            <div className="hero-copy">
              <div className="hero-kicker">BNB Chain Privacy Hackathon · Four.meme Track (Private Moves, Public Memes)</div>
              <h1>Stop Block-0 Snipers on Four.meme — Sealed Bids, One Fair Launch Price</h1>
              <p>
                Block-0 snipers and dev bundlers scoop the bonding curve floor before humans can click buy — even on
                wallet-hidden launches like OpenFour&apos;s Dec 25 <code>$4ZKORE</code> (<code>PrivacyNote</code>),
                where 20 bundled wallets still swept the FCFS curve and dumped 425M tokens. On BSC, whitelisted PBS
                builders (<code>48Club</code>/<code>Blockrazor</code>) control <strong>&gt;87%</strong> of blocks (
                <code>arXiv:2602.15395</code>). OpenBell locks direct buys at launch, collects{" "}
                <strong>Zama FHE sealed bids</strong> in live <code>cWBNB</code> / <code>cBNC4</code>, and fills every
                winner at <strong>one fair clearing price <code>C(T)/T</code></strong> — zero block-0 edge, 0% sniper spread.
              </p>
            </div>
            <div className="hero-status-box">
              <strong>Live BSC Testnet (97) · 10/10 Sourcify Verified</strong>
              Live assets: <code>cWBNB</code> (BondingV1 <code>#9200002</code>) &amp; <code>cBNC4</code> (Stock4 Tax{" "}
              <code>#9200003</code>) on developer-fork OpenFour Core/Registry (<code>0x8CBA…9C58</code>) + zero-MetaMask
              ephemeral testnet wallet drip + dual-chain official Chain-97/56 fork proofs. Unaudited prototype.
            </div>
          </div>

          {/* Above-the-Fold 3-Step Zero-Wallet Judge Experience */}
          <HeroJudgeStrip
            onNavigateTab={setActiveTab}
            onJumpToSandbox={handleJumpToSandbox}
            onStartGuestFlow={handleStartGuestFlow}
          />

          {/* Secondary Explanatory Details (Collapsed by Default so Interactive Console Leads) */}
          <div className="hero-disclosures" aria-label="Privacy boundary and mainnet telemetry details">
            <details className="hero-disclosure">
              <summary className="hero-disclosure-summary">
                <span className="summary-label">Transparent Privacy Boundary (At a Glance)</span>
                <span className="pill">Note: m = 3 is a clearing quorum threshold, NOT a Sybil-resistant anonymity set</span>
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
                    <div className="stat-label">INTENTIONALLY PUBLIC ON-CHAIN</div>
                    <ul>
                      <li>Participant wallet addresses, timestamps &amp; total order count</li>
                      <li>Verified 32-tier supply table <code>N_0..N_31</code> &amp; price grid</li>
                      <li>Aggregate clearing tuple <code>(ok, k*, T, buyersRationed, A_p, A_lvl)</code></li>
                      <li>Single aggregate <code>OpenFourCore.buy(T lots)</code> &amp; trade gate phase</li>
                    </ul>
                  </div>
                  <div className="boundary-col unwrap">
                    <div className="stat-label">PLAINTEXT UPON UNWRAP / SELL</div>
                    <ul>
                      <li>Winning allocations arrive as confidential ERC-7984 <code>LotWrapper</code></li>
                      <li>Calling <code>LotWrapper.unwrap() → finalizeUnwrap()</code> reveals unwrapped lots via Zama KMS</li>
                      <li>Post-open <code>OpenFourCore.sell()</code> &amp; <code>cWBNB</code>/<code>cBNC4</code> wraps are public ERC-20 flows</li>
                    </ul>
                  </div>
                </div>
              </div>
            </details>

            <details className="hero-disclosure">
              <summary className="hero-disclosure-summary">
                <span className="summary-label">Empirical Grounding · {BSC_TELEMETRY.windowLabel} + Dec 25 $4ZKORE &amp; BSC PBS</span>
                <span className="pill pill-amber">65.6% creator tx-0 self-buy · &gt;87% BSC PBS builders · 26.36 / 34.46 BNB rent · {formatNumber(BSC_TELEMETRY.tokensObserved)} tokens</span>
              </summary>
              <div className="hero-disclosure-body">
                <div className="telemetry-grid" style={{ marginBottom: 0 }}>
                  <div className="stat-card">
                    <div className="stat-label">CREATOR SELF-BUY (TX 0)</div>
                    <div className="stat-value amber">{BSC_TELEMETRY.creatorSelfBuyPct}</div>
                    <div className="stat-sub">Bought inside creation tx at curve floor</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">ORDERING RENT (N=20 / N=40)</div>
                    <div className="stat-value lime">26.36 / 34.46 BNB</div>
                    <div className="stat-sub">8.04% / 8.73% of opening volume paid above C(T)/T</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">BSC PBS BUILDER SHARE</div>
                    <div className="stat-value amber">&gt;87% Blocks</div>
                    <div className="stat-sub">48Club &amp; Blockrazor (&gt;90% MEV · arXiv:2602.15395)</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">DEC 25 $4ZKORE CASE</div>
                    <div className="stat-value">20 Bundlers</div>
                    <div className="stat-sub">425.13M dumped (83.36%) despite wallet privacy</div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">P99 WALLETS (FIRST 3 BLOCKS)</div>
                    <div className="stat-value emerald">
                      {BSC_TELEMETRY.first3BlocksP99Wallets} vs {formatNumber(BSC_TELEMETRY.batchCapacity)}
                    </div>
                    <div className="stat-sub">50-order FHE batch benchmarked · 1,024-order cap</div>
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
          {activeTab === "live" && <LiveChainConsole guestTriggerNonce={guestTriggerNonce} />}
          {activeTab === "counterfactual" && <CounterfactualPanel />}
          {activeTab === "simulator" && <OpeningSimulator />}
          {activeTab === "preset" && <PresetExplorer />}
          {activeTab === "visibility" && <VisibilityMatrix />}
          {activeTab === "evidence" && <EvidenceLedger />}
        </div>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div>
            <strong style={{ color: "var(--text-primary)" }}>OpenBell v5</strong> · Encrypted OpenFour Bonding &amp;
            Stock4 Opening Call Auction · OpenFour Challenge Deadline 2027-01-13 · MIT License (Copyright © 2026 sidecoo)
            <div style={{ marginTop: 4 }}>
              Built on sibling <code>callbook</code> FHE clearing engine (zero edits) and Zama fhEVM. Live on
              developer-fork BSC Testnet (Chain 97) Core/Registry/Sandbox SIH (10/10 Sourcify verified;{" "}
              <code>cWBNB</code> &amp; <code>cBNC4</code>); official Four.meme Registry listing requires independent
              audit &amp; governance approval.
            </div>
          </div>
          <div className="footer-links">
            <a href={POLICY.previewUrl}>/preview</a>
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
