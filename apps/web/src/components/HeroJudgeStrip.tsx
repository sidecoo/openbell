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

type RollingUiState =
  | { status: "loading" }
  | { status: "live"; phaseName: "PREPARING" | "OPEN"; secondsLeft: number; book: string; nOrders: number }
  | { status: "rotating"; reason: string }
  | { status: "low_reserve" }
  | { status: "offline"; reason: string };

function shortHex(h: string) {
  return `${h.slice(0, 8)}…${h.slice(-6)}`;
}

function formatCountdown(sec: number): string {
  if (sec <= 0) return "0m 00s";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function HeroJudgeStrip({ onNavigateTab, onJumpToSandbox, onStartGuestFlow }: HeroJudgeStripProps) {
  const [attackBusy, setAttackBusy] = useState(false);
  const [attackReport, setAttackReport] = useState<MainnetAttackSuiteReport | null>(null);
  const [attackErr, setAttackErr] = useState<string | null>(null);
  const [workerPing, setWorkerPing] = useState<string | null>(null);
  const [rolling, setRolling] = useState<RollingUiState>({ status: "loading" });
  const [refreshNonce, setRefreshNonce] = useState(0);

  const duelA = abDuel.launchA_standardFcfs;
  const duelB = abDuel.launchB_openBellSealed;

  useEffect(() => {
    const ac = new AbortController();
    void (async () => {
      try {
        const resp = await fetch(`${CHAIN_97_V2.defaultSandboxSignerUrl}/api/rolling-book`, { signal: ac.signal });
        if (!resp.ok) {
          if (!ac.signal.aborted) {
            setRolling({ status: "offline", reason: `Worker HTTP ${resp.status}` });
          }
          return;
        }
        const j = (await resp.json()) as {
          ok?: boolean;
          active?: boolean;
          phaseName?: string;
          secondsLeft?: number;
          book?: string | null;
          nOrders?: number;
          skippedLowBalance?: boolean;
          rpcUnavailable?: boolean;
        };
        if (ac.signal.aborted) return;

        if (!j.ok || j.rpcUnavailable || j.phaseName === "RPC_UNAVAILABLE") {
          setRolling({ status: "offline", reason: "Chain-97 RPC unavailable" });
          return;
        }
        if (j.skippedLowBalance || j.phaseName === "LOW_FAUCET_RESERVE") {
          setRolling({ status: "low_reserve" });
          return;
        }
        const secs = Math.max(0, Math.floor(Number(j.secondsLeft ?? 0)));
        const validPhase = j.phaseName === "OPEN" || j.phaseName === "PREPARING";
        if (j.active && j.book && validPhase && secs > 0) {
          setRolling({
            status: "live",
            phaseName: j.phaseName as "OPEN" | "PREPARING",
            secondsLeft: secs,
            book: j.book,
            nOrders: Number(j.nOrders ?? 0),
          });
        } else {
          setRolling({
            status: "rotating",
            reason: j.phaseName && j.phaseName !== "NONE" ? `Phase ${j.phaseName}` : "Awaiting next 5m rollover",
          });
        }
      } catch {
        if (!ac.signal.aborted) {
          setRolling({ status: "offline", reason: "Rolling status endpoint unreachable" });
        }
      }
    })();
    return () => ac.abort();
  }, [refreshNonce]);

  // Live 1s countdown — never display an expired rolling auction as live active
  useEffect(() => {
    if (rolling.status !== "live") return;
    const tid = window.setInterval(() => {
      setRolling((prev) => {
        if (prev.status !== "live") return prev;
        if (prev.secondsLeft <= 1) {
          return { status: "rotating", reason: "Window ended — checking rolled-over round" };
        }
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
    return () => window.clearInterval(tid);
  }, [rolling.status]);

  // Re-check once after window expiry so UI picks up the fresh rolled-over book or stays honestly degraded
  useEffect(() => {
    if (rolling.status !== "rotating" || !rolling.reason.startsWith("Window ended")) return;
    const tid = window.setTimeout(() => setRefreshNonce((n) => n + 1), 4000);
    return () => window.clearTimeout(tid);
  }, [rolling]);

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
        setWorkerPing(`Worker v${data.version ?? "5.5.0"} · ${data.defaults?.window ?? 90}s Bell${balStr}`);
      } else {
        setWorkerPing(`Worker HTTP ${resp.status}`);
      }
    } catch {
      setWorkerPing("Worker ping unreachable");
    }
  }

  function renderRollingBadge() {
    if (rolling.status === "live") {
      return (
        <span className="pill pill-emerald" title={`Continuous 3,600s rolling public round ${rolling.book}`}>
          LIVE PUBLIC ROUND ({rolling.phaseName} · {formatCountdown(rolling.secondsLeft)})
        </span>
      );
    }
    if (rolling.status === "low_reserve") {
      return (
        <span className="pill pill-amber" title="Signer tBNB reserve below 0.035 tBNB rolling floor">
          PUBLIC ROUND PAUSED (LOW TESTNET RESERVE)
        </span>
      );
    }
    if (rolling.status === "offline") {
      return (
        <span className="pill pill-muted" title={rolling.reason}>
          LIVE ROUND STATUS UNAVAILABLE (RPC)
        </span>
      );
    }
    if (rolling.status === "rotating") {
      return (
        <span className="pill pill-amber" title={rolling.reason}>
          PUBLIC ROUND ROTATING (NEXT 5M CRON)
        </span>
      );
    }
    return <span className="pill pill-muted">CHECKING LIVE PUBLIC ROUND…</span>;
  }

  return (
    <section className="hero-judge-strip" aria-label="3-Step Zero-Wallet Judge Experience">
      <div className="hero-strip-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className="pill pill-lime">ZERO-WALLET 3-STEP JUDGE TOUR</span>
          <span className="mono" style={{ fontSize: "0.76rem", color: "var(--text-secondary)" }}>
            Start wallet-free in &lt;60s: attack Mainnet Core, X-Ray any Four.meme coin, or ring the sealed bell live
          </span>
        </div>
        <div className="btn-row">
          {renderRollingBadge()}
          <button type="button" className="btn btn-compact" onClick={() => void handlePingSandboxWorker()}>
            {workerPing ?? "Worker v5.5: 90s Guest + 60m Rolling"}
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
            <span className="pill pill-amber">{duelA.maxToMinRatio.toFixed(3)}x → 0% spread</span>
          </div>
          <h2 className="hero-step-title">X-Ray Any BSC Mainnet Four.meme Coin</h2>
          <p className="hero-step-desc">
            Click pre-filtered live launches (<code>不丹CZ</code> <strong>3.536x</strong>, flagship{" "}
            <code>0xdb08…4444</code> <strong>4.775x</strong>) or paste any <code>0x</code> token — plus inspect our
            Chain-97 A/B duels (<code>2.426x → 0%</code> spread across <code>#9200002</code> &amp; ZK-vested{" "}
            <code>#9200004</code>).
          </p>
          <div className="hero-replay-metrics mono">
            <div>
              <span className="metric-k">FCFS Duel</span>
              <strong style={{ color: "#fbbf24" }}>{duelA.maxToMinRatio.toFixed(3)}x</strong>
            </div>
            <div>
              <span className="metric-k">OpenBell</span>
              <strong style={{ color: "#a3e635" }}>1.00x (0%)</strong>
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
            <span className="step-num">STEP 3 · RING THE BELL (&lt;60S START)</span>
            <span className="pill pill-lime">NO METAMASK</span>
          </div>
          <h2 className="hero-step-title">Submit Sealed Bid → Auto-Settle → Claim</h2>
          <p className="hero-step-desc">
            One click spins up an ephemeral Chain-97 wallet, drips <code>0.003 tBNB</code>, sends your real FHE bid on a{" "}
            <strong>90s book</strong>, pairs 2 labeled <code>Demo Counterparties</code>, and clears at one uniform price{" "}
            <code>C(T)/T</code> (~3 min full KMS settle).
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
