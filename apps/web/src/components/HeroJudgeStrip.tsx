import { useEffect, useState } from "react";
import abDuel from "@repo/docs/ab-duel-chain97.json";
import { CHAIN_97_V2 } from "../lib/v2Contracts";
import {
  MAINNET_CORE_LAB_DISCLAIMER,
  runHeroMainnetAttackSuite,
  type MainnetAttackSuiteReport,
} from "../lib/mainnetCoreLab";

export type HeroNavTab = "live" | "xray" | "proofs";

interface HeroJudgeStripProps {
  onNavigateTab: (tab: HeroNavTab) => void;
  onJumpToSandbox: () => void;
  onStartGuestFlow?: () => void;
}

interface RollingBookStatus {
  active: boolean;
  phaseName: string;
  secondsLeft: number;
  book: string | null;
  nOrders: number;
}

function shortHex(h: string) {
  return `${h.slice(0, 8)}…${h.slice(-6)}`;
}

function formatCountdown(sec: number): string {
  if (sec <= 0) return "rotating";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function HeroJudgeStrip({ onNavigateTab, onJumpToSandbox, onStartGuestFlow }: HeroJudgeStripProps) {
  const [attackBusy, setAttackBusy] = useState(false);
  const [attackReport, setAttackReport] = useState<MainnetAttackSuiteReport | null>(null);
  const [attackErr, setAttackErr] = useState<string | null>(null);
  const [workerPing, setWorkerPing] = useState<string | null>(null);
  const [rolling, setRolling] = useState<RollingBookStatus | null>(null);

  const duelA = abDuel.launchA_standardFcfs;
  const duelB = abDuel.launchB_openBellSealed;

  useEffect(() => {
    const ac = new AbortController();
    void (async () => {
      try {
        const resp = await fetch(`${CHAIN_97_V2.defaultSandboxSignerUrl}/api/rolling-book`, { signal: ac.signal });
        if (!resp.ok) return;
        const j = (await resp.json()) as {
          ok?: boolean;
          active?: boolean;
          phaseName?: string;
          secondsLeft?: number;
          book?: string | null;
          nOrders?: number;
        };
        if (j.ok && !ac.signal.aborted) {
          setRolling({
            active: Boolean(j.active),
            phaseName: j.phaseName ?? "OPEN",
            secondsLeft: Number(j.secondsLeft ?? 0),
            book: j.book ?? null,
            nOrders: Number(j.nOrders ?? 0),
          });
        }
      } catch {
        // Non-fatal background fetch
      }
    })();
    return () => ac.abort();
  }, []);

  async function handleRunMainnetCoreAttack() {
    setAttackBusy(true);
    setAttackErr(null);
    try {
      const report = await runHeroMainnetAttackSuite();
      setAttackReport(report);
    } catch (e) {
      setAttackErr(e instanceof Error ? e.message : String(e));
    } finally {
      setAttackBusy(false);
    }
  }

  async function handlePingSandboxWorker() {
    setWorkerPing("Checking…");
    try {
      const resp = await fetch(`${CHAIN_97_V2.defaultSandboxSignerUrl}/health`);
      const data = (await resp.json()) as {
        ok?: boolean;
        version?: string;
        defaults?: { window?: number };
        faucetBalanceTbnb?: number | null;
      };
      if (resp.ok && data.ok) {
        const balStr =
          typeof data.faucetBalanceTbnb === "number" ? ` · ${data.faucetBalanceTbnb.toFixed(3)} tBNB` : "";
        setWorkerPing(`Worker v${data.version ?? "5.4.0"} · ${data.defaults?.window ?? 90}s Bell${balStr}`);
      } else {
        setWorkerPing(`Worker HTTP ${resp.status}`);
      }
    } catch {
      setWorkerPing("Worker ping unreachable");
    }
  }

  return (
    <section className="hero-judge-strip" aria-label="3-Step Zero-Wallet Judge Experience">
      <div className="hero-strip-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="pill pill-lime">ZERO-WALLET 3-STEP JUDGE TOUR</span>
          <span className="mono" style={{ fontSize: "0.76rem", color: "var(--text-secondary)" }}>
            Attack OpenBell on live BSC Mainnet Core, X-Ray any Four.meme coin, or ring the bell in ~3 min
          </span>
        </div>
        <div className="btn-row">
          {rolling?.active && rolling.book ? (
            <span className="pill pill-emerald" title={`Continuous 3,600s rolling public round ${rolling.book}`}>
              LIVE PUBLIC ROUND ({rolling.phaseName} · {formatCountdown(rolling.secondsLeft)})
            </span>
          ) : (
            <span className="pill pill-emerald">PRESETS #9200002 · #9200003 · #9200004 (ZK + VEST)</span>
          )}
          <button type="button" className="btn btn-compact" onClick={() => void handlePingSandboxWorker()}>
            {workerPing ?? "Worker v5.4: 90s Guest + 60m Rolling"}
          </button>
        </div>
      </div>

      <div className="hero-steps-grid">
        {/* STEP 1: LIVE BSC MAINNET OFFICIAL CORE STATE-OVERRIDE ATTACK LAB */}
        <article className={`hero-step-card ${attackReport?.ok ? "done" : ""}`}>
          <div className="hero-step-top">
            <span className="step-num">STEP 1 · MAINNET CORE ATTACK LAB</span>
            <span className="pill pill-muted">0 User Gas · Live BSC Mainnet Core</span>
          </div>
          <h2 className="hero-step-title">Attack OpenBell Inside Live Mainnet Core</h2>
          <p className="hero-step-desc">
            Injects <code>SealedOpenTradeModule</code> via <code>eth_call</code> state override into live BSC Mainnet
            Official Core <code>0xebe7…7f3</code>: fires 4 sniper attacks (all revert <code>0x44d31dfa</code>) then 1
            post-open buy (<code>EXECUTED</code>).
          </p>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={attackBusy}
              onClick={() => void handleRunMainnetCoreAttack()}
            >
              {attackBusy ? "Attacking 0xebe7…7f3…" : "Attack Mainnet Core Live (5 Vectors)"}
            </button>
            <a
              className="ext-inline mono"
              style={{ fontSize: "0.75rem" }}
              href={`${CHAIN_97_V2.explorerUrl}/tx/${duelB.sniperBlockedPreOpen.revertedCoreBuyTx}`}
              target="_blank"
              rel="noreferrer"
            >
              Chain-97 revert tx ↗
            </a>
          </div>
          <div className="mono" style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
            {MAINNET_CORE_LAB_DISCLAIMER} CLI: <code>npm run attack:mainnet</code> (220 vectors).
          </div>
          {attackErr && (
            <div className="probe-out err" role="alert">
              <strong>Mainnet RPC state-override failed:</strong> {attackErr}
            </div>
          )}
          {attackReport && (
            <div className={`probe-out ${attackReport.ok ? "ok" : "err"}`} role="status" aria-live="polite">
              <strong>
                {attackReport.ok
                  ? `VERIFIED ${attackReport.passedCount}/${attackReport.totalCount} ON LIVE MAINNET CORE 0xebe7…7f3 (${attackReport.totalMs}ms)`
                  : `PARTIAL ${attackReport.passedCount}/${attackReport.totalCount} ON 0xebe7…7f3`}
              </strong>
              <div className="mainnet-attack-list mono">
                {attackReport.vectors.map((v) => (
                  <div key={v.id} className={`mainnet-attack-row ${v.passed ? "pass" : "fail"}`}>
                    <span>
                      {v.label} ({v.phase})
                    </span>
                    <span className={`pill ${v.outcome === "EXECUTED" ? "pill-lime" : v.passed ? "pill-emerald" : "pill-red"}`}>
                      {v.outcome === "EXECUTED" ? "EXECUTED ✓" : `REVERT ${v.selector}`}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mono" style={{ fontSize: "0.69rem", marginTop: 6, opacity: 0.9 }}>
                RPC: {attackReport.rpcUrl.replace(/^https?:\/\//, "")} · Trade Clone: {shortHex(attackReport.labTradeClone)} ·
                Core: {shortHex(attackReport.officialCore)}
              </div>
            </div>
          )}
        </article>

        {/* STEP 2 */}
        <article className="hero-step-card">
          <div className="hero-step-top">
            <span className="step-num">STEP 2 · SNIPE X-RAY &amp; A/B DUEL</span>
            <span className="pill pill-amber">{duelA.maxToMinRatio.toFixed(2)}x → 1.00x</span>
          </div>
          <h2 className="hero-step-title">X-Ray Any BSC Mainnet Four.meme Coin</h2>
          <p className="hero-step-desc">
            Click pre-filtered live launches (<code>不丹CZ</code> <strong>3.536x</strong>, flagship{" "}
            <code>0xdb08…4444</code> <strong>4.775x</strong>) or paste any <code>0x</code> token — plus inspect our
            Chain-97 A/B duels (FCFS vs <code>#9200002</code> vs ZK-vested <code>#9200004</code>).
          </p>
          <div className="hero-replay-metrics mono">
            <div>
              <span className="metric-k">FCFS Duel</span>
              <strong style={{ color: "#fbbf24" }}>{duelA.maxToMinRatio.toFixed(2)}x</strong>
            </div>
            <div>
              <span className="metric-k">OpenBell</span>
              <strong style={{ color: "#a3e635" }}>1.00x</strong>
            </div>
            <div>
              <span className="metric-k">Mainnet Scan</span>
              <strong style={{ color: "#34d399" }}>234 / 9,367</strong>
            </div>
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => onNavigateTab("xray")}>
              Open Live Snipe X-Ray &amp; Duel →
            </button>
          </div>
        </article>

        {/* STEP 3 */}
        <article className="hero-step-card">
          <div className="hero-step-top">
            <span className="step-num">STEP 3 · RING THE BELL (~3 MIN)</span>
            <span className="pill pill-lime">NO METAMASK</span>
          </div>
          <h2 className="hero-step-title">Submit Sealed Bid → Auto-Settle → Claim</h2>
          <p className="hero-step-desc">
            One click creates an ephemeral Chain-97 wallet, drips <code>0.003 tBNB</code>, sends your real FHE bid on a{" "}
            <strong>90s book</strong> (or join the 24/7 rolling 60m round), pairs 2 labeled{" "}
            <code>Demo Counterparties</code>, and clears at one uniform price <code>C(T)/T</code>.
          </p>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={onStartGuestFlow ?? onJumpToSandbox}>
              Ring the Bell Live (No MetaMask)
            </button>
            <button type="button" className="btn" onClick={() => onNavigateTab("proofs")}>
              Proofs &amp; /preview
            </button>
          </div>
        </article>
      </div>
    </section>
  );
}
