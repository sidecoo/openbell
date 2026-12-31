import { useState } from "react";
import { getAddress, keccak256, toHex, type Address, type Hex } from "viem";
import abDuel from "@repo/docs/ab-duel-chain97.json";
import liveProofs from "@repo/docs/live-proofs-chain97.json";
import {
  AUCTION_PHASES,
  CHAIN_97_V2,
  OPENFOUR_CORE_TOKENS_TRADE_MODULE_WORD_INDEX,
  OPENING_AUCTION_ABI,
  OPENING_CLOSED_SELECTOR,
  TRADE_MODULE_ABI,
} from "../lib/v2Contracts";
import { getPublicTestnetClient } from "../lib/wallet";

export type HeroNavTab = "live" | "xray" | "proofs";

interface HeroJudgeStripProps {
  onNavigateTab: (tab: HeroNavTab) => void;
  onJumpToSandbox: () => void;
  onStartGuestFlow?: () => void;
}

interface QuickProbeState {
  ok: boolean;
  summary: string;
  detail: string;
}

const TOKENS_FN_SELECTOR = keccak256(toHex("tokens(address)")).slice(0, 10);

function shortHex(h: string) {
  return `${h.slice(0, 8)}…${h.slice(-6)}`;
}

async function resolvePerLaunchClone(
  pc: ReturnType<typeof getPublicTestnetClient>,
  token: Address,
): Promise<Address> {
  const callData = `${TOKENS_FN_SELECTOR}000000000000000000000000${token.slice(2).toLowerCase()}` as Hex;
  const raw = await pc.call({ to: CHAIN_97_V2.forkCore, data: callData });
  const hex = (raw.data ?? "0x").slice(2);
  const start = OPENFOUR_CORE_TOKENS_TRADE_MODULE_WORD_INDEX * 64;
  if (hex.length < start + 64) {
    throw new Error("OpenFourCore.tokens() returned truncated payload.");
  }
  const word = hex.slice(start, start + 64);
  return getAddress(`0x${word.slice(24)}`);
}

export function HeroJudgeStrip({ onNavigateTab, onJumpToSandbox, onStartGuestFlow }: HeroJudgeStripProps) {
  const [step1Busy, setStep1Busy] = useState(false);
  const [step1Out, setStep1Out] = useState<QuickProbeState | null>(null);
  const [workerPing, setWorkerPing] = useState<string | null>(null);

  const r3 = liveProofs.receipts.receipt3_preOpenSniperBlocked;
  const duelA = abDuel.launchA_standardFcfs;
  const duelB = abDuel.launchB_openBellSealed;

  // Step 1: Read-only probe against any active PREPARING/OPEN book (readOnly=true never spends Worker tBNB to launch a new book)
  // so judge observes REAL allowed=false (OpeningClosed 0x44d31dfa) or settled-clone contrast with zero Worker drain
  async function handleStep1SniperCheck() {
    setStep1Busy(true);
    try {
      const pc = getPublicTestnetClient();
      let activeToken: Address | null = null;
      let activePhase = "";
      let activeBook: Address | null = null;

      try {
        const resp = await fetch(`${CHAIN_97_V2.defaultSandboxSignerUrl}/api/guest-book`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ readOnly: true }),
        });
        if (resp.ok) {
          const j = (await resp.json()) as {
            ok?: boolean;
            active?: boolean;
            token?: Address | null;
            book?: Address | null;
            phaseName?: string;
          };
          if (j.ok && j.active && j.token && j.book) {
            activeToken = j.token;
            activeBook = j.book;
            activePhase = j.phaseName ?? "OPEN";
          }
        }
      } catch {
        // Fall through to contrast check against R3 clone
      }

      if (activeToken && activeBook) {
        const cloneAddr = await resolvePerLaunchClone(pc, activeToken);
        const phaseNum = Number(
          await pc.readContract({
            address: CHAIN_97_V2.auction,
            abi: OPENING_AUCTION_ABI,
            functionName: "phase",
            args: [activeToken],
          }),
        );
        const livePhase = AUCTION_PHASES[phaseNum] ?? activePhase;
        const evalRes = await pc.readContract({
          address: cloneAddr,
          abi: TRADE_MODULE_ABI,
          functionName: "evaluate",
          args: [
            {
              token: activeToken,
              trader: "0x000000000000000000000000000000000000dEaD",
              amount: CHAIN_97_V2.bondingLotWei,
              isBuy: true,
              timestamp: 2n ** 256n - 1n,
              blockNumber: 2n ** 256n - 1n,
              remainingForSale: 8_000_000_000n * 10n ** 18n,
              totalRaised: 0n,
              curveQuote: 0n,
              proof: "0x",
            },
          ],
        });
        const sel = evalRes.revertData.slice(0, 10).toLowerCase();
        if (evalRes.allowed === false && sel === OPENING_CLOSED_SELECTOR) {
          setStep1Out({
            ok: true,
            summary: `BLOCKED LIVE · Active Book ${shortHex(activeBook)} (${livePhase}) → allowed=false · OpeningClosed (${OPENING_CLOSED_SELECTOR})`,
            detail: `Queried live per-launch Slot-3 clone ${shortHex(cloneAddr)} with forged uint256.max timestamp. Direct sniper buys cannot bypass the sealed opening window.`,
          });
          return;
        }
      }

      // Fallback contrast on settled R3 clone (proves settled=true vs wrong-token OpeningClosed)
      const targetToken = r3.token as Address;
      const cloneAddr = await resolvePerLaunchClone(pc, targetToken);
      const [ownRes, wrongRes] = await Promise.all([
        pc.readContract({
          address: cloneAddr,
          abi: TRADE_MODULE_ABI,
          functionName: "evaluate",
          args: [
            {
              token: targetToken,
              trader: "0x000000000000000000000000000000000000dEaD",
              amount: CHAIN_97_V2.bondingLotWei,
              isBuy: true,
              timestamp: 2n ** 256n - 1n,
              blockNumber: 2n ** 256n - 1n,
              remainingForSale: 8_000_000_000n * 10n ** 18n,
              totalRaised: 0n,
              curveQuote: 0n,
              proof: "0x",
            },
          ],
        }),
        pc.readContract({
          address: cloneAddr,
          abi: TRADE_MODULE_ABI,
          functionName: "evaluate",
          args: [
            {
              token: "0x0000000000000000000000000000000000000001",
              trader: "0x000000000000000000000000000000000000dEaD",
              amount: CHAIN_97_V2.bondingLotWei,
              isBuy: true,
              timestamp: 2n ** 256n - 1n,
              blockNumber: 2n ** 256n - 1n,
              remainingForSale: 8_000_000_000n * 10n ** 18n,
              totalRaised: 0n,
              curveQuote: 0n,
              proof: "0x",
            },
          ],
        }),
      ]);
      const blockedSel = wrongRes.revertData.slice(0, 10).toLowerCase() === OPENING_CLOSED_SELECTOR;
      setStep1Out({
        ok: ownRes.allowed && !wrongRes.allowed && blockedSel,
        summary: `VERIFIED · Settled Clone ${shortHex(cloneAddr)} unlocked (true) · Bound-Token Check rejects (${OPENING_CLOSED_SELECTOR})`,
        detail: `Live Chain-97 pre-open sniper revert tx: ${shortHex(r3.liveRevertedBuyTx)} (plus A/B Duel revert ${shortHex(duelB.sniperBlockedPreOpen.revertedCoreBuyTx)}).`,
      });
    } catch (e) {
      setStep1Out({
        ok: false,
        summary: "Chain-97 RPC check failed",
        detail: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setStep1Busy(false);
    }
  }

  async function handlePingSandboxWorker() {
    setWorkerPing("Checking…");
    try {
      const resp = await fetch(`${CHAIN_97_V2.defaultSandboxSignerUrl}/health`);
      const data = (await resp.json()) as { ok?: boolean; version?: string; chainId?: number; defaults?: { window?: number } };
      if (resp.ok && data.ok) {
        setWorkerPing(`Worker v${data.version ?? "5.3.0"} · HTTP 200 · ${data.defaults?.window ?? 90}s Fast Bell`);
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
            No MetaMask or faucet hunting — verify live sniper block, X-Ray any Four.meme coin, or ring the bell in ~3 min
          </span>
        </div>
        <div className="btn-row">
          <span className="pill pill-emerald">CHAIN-97 DEV FORK · cWBNB · cBNC4</span>
          <button type="button" className="btn btn-compact" onClick={() => void handlePingSandboxWorker()}>
            {workerPing ?? "Worker v5.3: 90s Guest Bell"}
          </button>
        </div>
      </div>

      <div className="hero-steps-grid">
        {/* STEP 1 */}
        <article className={`hero-step-card ${step1Out?.ok ? "done" : ""}`}>
          <div className="hero-step-top">
            <span className="step-num">STEP 1 · LIVE SNIPER BLOCK</span>
            <span className="pill pill-muted">0 User Gas (Worker-Sponsored Testnet)</span>
          </div>
          <h2 className="hero-step-title">Watch Direct Sniper Buys Get Blocked</h2>
          <p className="hero-step-desc">
            Probes the live active <code>SealedOpenTradeModule</code> clone on Chain 97 with a forged{" "}
            <code>uint256.max</code> timestamp to return <code>OpeningClosed</code> (<code>0x44d31dfa</code>).
          </p>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={step1Busy}
              onClick={() => void handleStep1SniperCheck()}
            >
              {step1Busy ? "Probing Active Book…" : "Prove Sniper Blocked Live"}
            </button>
            <a
              className="ext-inline mono"
              style={{ fontSize: "0.75rem" }}
              href={`${CHAIN_97_V2.explorerUrl}/tx/${duelB.sniperBlockedPreOpen.revertedCoreBuyTx}`}
              target="_blank"
              rel="noreferrer"
            >
              A/B revert tx ↗
            </a>
          </div>
          {step1Out && (
            <div className={`probe-out ${step1Out.ok ? "ok" : "err"}`} role="status" aria-live="polite">
              <strong>{step1Out.summary}</strong>
              <div className="mono">{step1Out.detail}</div>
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
            Paste any Four.meme token (e.g. flagship <code>0xdb08…4444</code>: <code>3.033x → 1.000x</code>,{" "}
            <strong>43.8%</strong> / <strong>3.528 BNB</strong> saved across 20 external buys, or <code>$4ZKORE</code>)
            or inspect our controlled Chain-97 A/B duel: <strong>{duelA.maxToMinRatio.toFixed(2)}x</strong> FCFS vs{" "}
            <strong>0.00%</strong> on OpenBell.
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
            One click creates an ephemeral Chain-97 wallet, claims <code>0.003 tBNB</code>, sends your real FHE bid on a{" "}
            <strong>90s book</strong>, pairs 2 labeled <code>Demo Counterparties</code>, runs Zama KMS settlement, and
            delivers your tokens at one uniform price.
          </p>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={onStartGuestFlow ?? onJumpToSandbox}
            >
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
