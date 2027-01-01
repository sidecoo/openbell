import { useEffect, useState } from "react";
import abDuel from "@repo/docs/ab-duel-chain97.json";
import abV3 from "@repo/docs/ab-v3-zk-vesting-chain97.json";
import { CHAIN_97_V2 } from "../lib/v2Contracts";

interface RecentLaunchItem {
  address: string;
  symbol: string;
  name: string;
  creator: string;
  createBlock: number | null;
  ageSec: number | null;
  buysInFirst20Blocks: number;
  devOrBlock0Buys?: number;
  fcfsSpreadMultiplier?: number;
  h24Buys?: number;
  volumeQuote: number;
  volumeUsd24h?: number;
  quoteSymbol: string;
  venue: string;
  isLiveScan: boolean;
  xrayVerified?: boolean;
  note?: string;
}

interface RecentLaunchesResponse {
  ok: boolean;
  chainId: number;
  fallback: boolean;
  source: string;
  latestBlock: number | null;
  scannedBlocks: number;
  totalTokenCreatesSeen: number;
  queryMs: number;
  updatedAt: string;
  launches: RecentLaunchItem[];
  ecosystemContext?: {
    qbnbNote?: string;
  };
}

interface XrayPricePoint {
  idx: number;
  blockOffset: number;
  fcfsPriceNorm: number;
  uniformPriceNorm: number;
  costQuote: number;
  isCreatorOrBlock0: boolean;
  buyer: string;
  txHash: string;
}

interface XrayResponse {
  ok: boolean;
  chainId: number;
  source: string;
  queryMs: number;
  token: {
    address: string;
    name: string;
    symbol: string;
    quoteSymbol: string;
    creator: string;
    venue: string;
    createBlock: number | null;
    launchTimestamp: number;
  };
  windowBlocks: number;
  eligibleForCounterfactual: boolean;
  metrics: {
    buysInFirst20Blocks: number;
    devOrBlock0Buys: number;
    externalLaterBuys: number;
    totalVolumeQuote: number;
    orderingRentQuote: number;
    rentPctOfVolume: number;
    fcfsMaxToMinRatio: number;
    extToDevRatio: number | null;
    retailOverpaySavedPct: number | null;
    openBellIntraBatchSpreadPct: number;
  };
  priceSeries: XrayPricePoint[];
}

const PRESET_XRAY_TOKENS = [
  {
    label: "4.775x Flagship Snipe 0xdb08…4444 (Four.meme · BNB)",
    address: "0xdb08af50f5616c22d7e79a70fe24320b91684444",
    createBlock: 139864552,
    note: "Creator bought 5 BNB at floor; 20 external buys paid 3.033x dev avg — OpenBell saves 43.8% / 3.528 BNB ordering rent",
  },
  {
    label: "Jan 1 Live $不丹CZ (3.536x · 31 buys / 30 blk-0)",
    address: "0x3A97Ad1053eAd008984BEc3CeB5a66141C1EfffF",
    createBlock: 142710717,
    note: "Jan 1 BSC Mainnet launch — 31 buys in first 20 blocks (30 at block 0), 3.536x FCFS jump",
  },
  {
    label: "Dec 25 $4ZKORE (OpenFour V12 · ZEC)",
    address: "0x8f62231967e84fffb7025fda779c4f85b202ffff",
    createBlock: 141394741,
    note: "Wallet-hidden PrivacyNote launch — 20 bundled wallets bought 51.0% (509.99M) at block 0 and dumped 83.36% of it (425.13M / 42.51% of 1B total); 0 external later buys in first 20 blocks",
  },
] as const;

function shortHex(h: string) {
  if (!h || h.length < 14) return h;
  return `${h.slice(0, 8)}…${h.slice(-6)}`;
}

function XrayComparisonChart({ series, quoteSymbol }: { series: readonly XrayPricePoint[]; quoteSymbol: string }) {
  if (series.length < 2) return null;
  const W = 680;
  const H = 220;
  const padL = 48;
  const padR = 18;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxY = Math.max(...series.map((p) => p.fcfsPriceNorm), series[0]!.uniformPriceNorm, 1.4) * 1.08;
  const minY = Math.min(0.92, ...series.map((p) => p.fcfsPriceNorm));
  const xOf = (i: number) => padL + (i / Math.max(1, series.length - 1)) * plotW;
  const yOf = (v: number) => padT + plotH - ((v - minY) / Math.max(0.1, maxY - minY)) * plotH;

  const fcfsPath = series.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(p.fcfsPriceNorm).toFixed(1)}`).join(" ");
  const uniformY = yOf(series[0]!.uniformPriceNorm);

  const ticks = [1, Number(((1 + maxY) / 2).toFixed(2)), Number(maxY.toFixed(2))];

  return (
    <div className="chart-box" style={{ marginTop: 12 }}>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="FCFS entry price climb vs OpenBell uniform clearing price">
        {ticks.map((t) => {
          const y = yOf(t);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#242e2b" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fill="#788680" fontSize="10" fontFamily="monospace">
                {t.toFixed(2)}x
              </text>
            </g>
          );
        })}

        {/* Red FCFS climbing price curve */}
        <path d={fcfsPath} fill="none" stroke="#f87171" strokeWidth="2.4" strokeLinejoin="round" />

        {/* Green OpenBell flat uniform clearing benchmark */}
        <line
          x1={padL}
          y1={uniformY}
          x2={W - padR}
          y2={uniformY}
          stroke="#a3e635"
          strokeWidth="2.4"
          strokeDasharray="6 4"
        />

        {/* Points on FCFS curve */}
        {series.map((p, i) => (
          <circle
            key={p.idx}
            cx={xOf(i)}
            cy={yOf(p.fcfsPriceNorm)}
            r={p.isCreatorOrBlock0 ? 4.2 : 3.2}
            fill={p.isCreatorOrBlock0 ? "#fbbf24" : "#f87171"}
            stroke="#0e1111"
            strokeWidth="1"
          >
            <title>{`Buy #${p.idx} (+${p.blockOffset} blk): ${p.fcfsPriceNorm.toFixed(3)}x floor (${p.costQuote} ${quoteSymbol})`}</title>
          </circle>
        ))}

        {/* X axis label */}
        <text x={padL + plotW / 2} y={H - 8} textAnchor="middle" fill="#adb8b2" fontSize="10" fontFamily="monospace">
          Chronological Buy Order inside First 20 BSC Mainnet Blocks (Normalized to First Buy = 1.00x)
        </text>
      </svg>
      <div className="chart-legend">
        <span>
          <span className="legend-dot" style={{ background: "#f87171" }} />
          Actual FCFS Entry Price (Red climbs with tx order)
        </span>
        <span>
          <span className="legend-dot" style={{ background: "#fbbf24" }} />
          Creator / Block-0 Floor Buy
        </span>
        <span>
          <span className="legend-dot" style={{ background: "#a3e635" }} />
          OpenBell Uniform Benchmark C(T)/T ({series[0]!.uniformPriceNorm.toFixed(2)}x flat · 0.00% intra-batch spread)
        </span>
      </div>
    </div>
  );
}

function formatAge(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "verified";
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  return `${(sec / 3600).toFixed(1)}h ago`;
}

interface LiveSnipeXrayProps {
  focusToken?: { address: string; createBlock?: number; nonce: number } | null;
}

export function LiveSnipeXray({ focusToken = null }: LiveSnipeXrayProps) {
  const [tokenInput, setTokenInput] = useState<string>(focusToken?.address ?? PRESET_XRAY_TOKENS[0].address);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [xray, setXray] = useState<XrayResponse | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [recentFeed, setRecentFeed] = useState<RecentLaunchesResponse | null>(null);
  const [recentBusy, setRecentBusy] = useState<boolean>(false);
  const [recentErr, setRecentErr] = useState<string>("");

  useEffect(() => {
    if (focusToken?.address) {
      void runXray(focusToken.address, focusToken.createBlock ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken?.nonce]);

  async function loadRecentLaunches(forceRefresh = false, signal?: AbortSignal) {
    setRecentBusy(true);
    setRecentErr("");
    try {
      const qs = forceRefresh ? "?refresh=1" : "";
      const resp = await fetch(`${CHAIN_97_V2.defaultSandboxSignerUrl}/api/bsc-recent-launches${qs}`, { signal });
      const data = (await resp.json()) as RecentLaunchesResponse & { error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Recent launches feed returned HTTP ${resp.status}`);
      }
      if (!signal?.aborted) {
        setRecentFeed(data);
      }
    } catch (e) {
      if (signal?.aborted) return;
      setRecentErr(e instanceof Error ? e.message : "Live BSC recent feed unavailable");
    } finally {
      if (!signal?.aborted) {
        setRecentBusy(false);
      }
    }
  }

  useEffect(() => {
    const ac = new AbortController();
    void loadRecentLaunches(false, ac.signal);
    return () => ac.abort();
  }, []);

  async function runXray(addrOverride?: string, createBlockHint?: number | null) {
    const addr = (addrOverride ?? tokenInput).trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      setError("Enter a valid 42-character BSC Mainnet 0x token address.");
      return;
    }
    setTokenInput(addr);
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const cbQuery =
        createBlockHint && Number.isInteger(createBlockHint) && createBlockHint > 0
          ? `&createBlock=${createBlockHint}`
          : "";
      const url = `${CHAIN_97_V2.defaultSandboxSignerUrl}/api/bsc-xray?token=${encodeURIComponent(addr)}${cbQuery}`;
      const resp = await fetch(url);
      const data = (await resp.json()) as XrayResponse & { error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Live BSC X-Ray returned HTTP ${resp.status}`);
      }
      setXray(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function handleCopyShareCard() {
    if (!xray) return;
    const lateBuyerLine =
      xray.metrics.retailOverpaySavedPct !== null
        ? `• External later buys (${xray.metrics.externalLaterBuys}): avg entry drops -${xray.metrics.retailOverpaySavedPct.toFixed(1)}% under uniform C(T)/T`
        : `• External later buys in first 20 blocks: 0 (all ${xray.metrics.devOrBlock0Buys} buys occurred in dev/block-0)`;
    const text = [
      `OpenBell Live Snipe X-Ray · $${xray.token.symbol} (BSC Mainnet blk ${xray.token.createBlock ?? "?"})`,
      `• First 20 blocks: ${xray.metrics.buysInFirst20Blocks} FCFS buys (${xray.metrics.totalVolumeQuote} ${xray.token.quoteSymbol})`,
      `• FCFS entry price jump: ${xray.metrics.fcfsMaxToMinRatio.toFixed(3)}x (ordering rent: ${xray.metrics.orderingRentQuote} ${xray.token.quoteSymbol} = ${xray.metrics.rentPctOfVolume}% of vol)`,
      lateBuyerLine,
      `• With OpenBell sealed uniform clearing C(T)/T: 0.00% intra-batch entry spread`,
      `Verify any Four.meme token live: https://openbell.sidecoo.com`,
    ].join("\n");
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    });
  }

  const la = abDuel.launchA_standardFcfs;
  const lb = abDuel.launchB_openBellSealed;

  return (
    <div className="stack-lg">
      {/* 1. LIVE SNIPE X-RAY: Paste ANY BSC Mainnet Four.meme Token */}
      <section className="panel judge-flow-banner" aria-label="Live BSC Mainnet Four.meme Snipe X-Ray">
        <div className="panel-head">
          <div>
            <span className="pill pill-lime">LIVE BSC MAINNET (CHAIN 56) · ARBITRARY FOUR.MEME TOKEN X-RAY</span>
            <h2 style={{ marginTop: 8 }}>Live Snipe X-Ray: Paste Any Four.meme Mainnet Token</h2>
            <p className="muted" style={{ marginTop: 6 }}>
              Queries real BSC Mainnet logs across the token&apos;s first 20 blocks and replays the exact historical buys
              under OpenBell&apos;s uniform clearing benchmark <code>C(T)/T</code>. Historical counterfactual replay on
              mainnet data (OpenBell contracts themselves run on BSC Testnet Chain 97).
            </p>
          </div>
          <span className="pill pill-emerald">MAINNET DATA · LIVE RPC REPLAY</span>
        </div>

        <div className="btn-row" style={{ marginTop: 12 }}>
          {PRESET_XRAY_TOKENS.map((p) => (
            <button
              key={p.address}
              type="button"
              className={tokenInput.toLowerCase() === p.address.toLowerCase() ? "btn btn-primary" : "btn"}
              disabled={busy}
              onClick={() => void runXray(p.address, p.createBlock)}
              title={p.note}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Live Mainnet Feed: Latest BSC Four.meme Launches (GET /api/bsc-recent-launches) */}
        <div
          className="notice-box"
          style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 10 }}
          aria-label="Live Mainnet Feed Latest Four.meme Launches"
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span
                className={`pill ${
                  recentFeed?.fallback ? "pill-amber" : recentFeed ? "pill-emerald" : "pill-lime"
                }`}
              >
                {recentFeed?.fallback ? "Curated" : "LIVE MAINNET FEED"}
              </span>
              <strong style={{ fontSize: 13 }}>
                Live Mainnet Feed (Latest Four.meme Launches · Click Any Token to X-Ray)
              </strong>
              {recentFeed && (
                <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {recentFeed.fallback
                    ? `Curated verified mainnet cases${recentFeed.latestBlock ? ` · BSC blk ${recentFeed.latestBlock.toLocaleString("en-US")}` : ""} · ${recentFeed.launches.length} tokens (${recentFeed.queryMs}ms)`
                    : recentFeed.latestBlock
                      ? `BSC blk ${recentFeed.latestBlock.toLocaleString("en-US")} · ${recentFeed.launches.length} live tokens (${recentFeed.queryMs}ms)`
                      : `${recentFeed.launches.length} tokens (${recentFeed.queryMs}ms)`}
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-compact"
              disabled={recentBusy}
              onClick={() => void loadRecentLaunches(true)}
            >
              {recentBusy ? "Refreshing BSC…" : "Refresh Live Feed"}
            </button>
          </div>

          {recentFeed && recentFeed.launches.length > 0 ? (
            <div className="btn-row" style={{ gap: 6 }}>
              {recentFeed.launches.slice(0, 10).map((item) => {
                const isSelected = tokenInput.toLowerCase() === item.address.toLowerCase();
                const isQbnb = item.quoteSymbol.toLowerCase() === "qbnb";
                const isCurated = !item.isLiveScan;
                const metaTag =
                  item.fcfsSpreadMultiplier && item.fcfsSpreadMultiplier > 1
                    ? `${item.fcfsSpreadMultiplier.toFixed(2)}x · ${item.buysInFirst20Blocks}b · ${item.quoteSymbol}`
                    : item.buysInFirst20Blocks >= 2
                      ? `${item.quoteSymbol} · ${item.buysInFirst20Blocks}b`
                      : `new · ${item.quoteSymbol} · ${formatAge(item.ageSec)}`;
                return (
                  <button
                    key={`${item.address}-${item.createBlock ?? 0}`}
                    type="button"
                    className={isSelected ? "btn btn-primary btn-compact" : "btn btn-compact"}
                    disabled={busy}
                    onClick={() => void runXray(item.address, item.createBlock)}
                    title={`${item.name} (${item.address}) · ${isCurated ? "Curated · " : ""}${metaTag}`}
                  >
                    <span>${item.symbol}</span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        opacity: 0.9,
                        color: !isSelected && isQbnb ? "var(--accent-lime)" : undefined,
                      }}
                    >
                      {isCurated ? `Curated · ${metaTag}` : metaTag}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {recentBusy
                ? "Scanning latest BSC Mainnet Four.meme TokenManager2 blocks for brand-new launches…"
                : recentErr
                  ? `Live feed note: ${recentErr} (use flagship presets above or paste any 0x address)`
                  : "Click Refresh Live Feed to pull the newest BSC Mainnet Four.meme launches."}
            </div>
          )}

          {/* qBNB & $4ZKORE Ecosystem Security Comparison Strip */}
          <div
            className="mono"
            style={{
              fontSize: 11,
              color: "var(--text-secondary)",
              borderTop: "1px solid var(--border-subtle)",
              paddingTop: 8,
            }}
          >
            <strong style={{ color: "var(--accent-lime)" }}>Four.meme Dual-Security Context (qBNB + $4ZKORE + OpenBell):</strong>{" "}
            <code>qBNB</code> (Four.meme&apos;s experimental 1:1 BNB quantum-resistant wrapper) hardens signature/asset security and{" "}
            <code>$4ZKORE</code> (<code>PrivacyNote</code>) hides buyer wallets — yet neither removes block-0 FCFS curve sniping.
            OpenBell fills the opening pricing layer with <code>0.00%</code> intra-batch spread and is quote-asset agnostic across
            ERC-7984 wrappers (<code>cWBNB</code>, <code>cBNC4</code>, or a future <code>cqBNB</code> quote wrapper).
          </div>
        </div>

        <form
          style={{ marginTop: 12, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}
          onSubmit={(e) => {
            e.preventDefault();
            void runXray();
          }}
        >
          <div style={{ flex: "1 1 320px", minWidth: 0 }}>
            <label htmlFor="xray-token-input" className="sr-only">
              BSC Mainnet Four.meme Token Contract Address
            </label>
            <input
              id="xray-token-input"
              className="text-input mono xray-input"
              type="text"
              required
              pattern="^0x[0-9a-fA-F]{40}$"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste any BSC Mainnet Four.meme token address (0x...)"
              aria-describedby="xray-input-hint"
            />
            <div id="xray-input-hint" className="mono" style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
              Supports both Four.meme TokenManager2 (V2/V3/V9) and OpenFourCore (V12) launches · 42-char 0x hex address.
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy} style={{ padding: "8px 16px" }}>
            {busy ? "Scanning BSC Mainnet…" : "Run Live Snipe X-Ray"}
          </button>
        </form>

        {error && (
          <div className="probe-out err" role="alert" style={{ marginTop: 10 }}>
            <strong>X-Ray Lookup Note:</strong> {error}
          </div>
        )}

        {xray && (
          <div style={{ marginTop: 14 }}>
            <div className="notice-box" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div className="mono" style={{ fontSize: 12 }}>
                <strong>
                  {xray.token.name} (${xray.token.symbol})
                </strong>{" "}
                ·{" "}
                <a href={`https://bscscan.com/token/${xray.token.address}`} target="_blank" rel="noreferrer" className="ext-inline">
                  {shortHex(xray.token.address)} ↗
                </a>{" "}
                · {xray.token.venue} · Block{" "}
                <code>{xray.token.createBlock ? xray.token.createBlock.toLocaleString("en-US") : "—"}</code> · Fetched live in{" "}
                <strong>{xray.queryMs} ms</strong>
              </div>
              <button type="button" className="btn btn-compact" onClick={handleCopyShareCard}>
                {copied ? "Copied Share Card ✓" : "Copy Shareable X-Ray Card"}
              </button>
            </div>

            {!xray.eligibleForCounterfactual ? (
              <div className="callout amber" style={{ marginTop: 10 }}>
                Only {xray.metrics.buysInFirst20Blocks} buy occurred in the first 20 blocks — at least 2 buys are needed
                to measure intra-window ordering spread.
              </div>
            ) : (
              <>
                <div className="grid-4" style={{ marginTop: 12 }}>
                  <div className="stat-card">
                    <div className="stat-label">FCFS MAX / MIN PRICE</div>
                    <div className="stat-value amber">{xray.metrics.fcfsMaxToMinRatio.toFixed(3)}x</div>
                    <div className="stat-sub">
                      {xray.metrics.buysInFirst20Blocks} buys ({xray.metrics.devOrBlock0Buys} dev/blk-0 · {xray.metrics.externalLaterBuys} later)
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">ORDERING RENT (FIRST 20 BLK)</div>
                    <div className="stat-value" style={{ color: "#f87171" }}>
                      {xray.metrics.orderingRentQuote.toFixed(4)} {xray.token.quoteSymbol}
                    </div>
                    <div className="stat-sub">
                      {xray.metrics.rentPctOfVolume.toFixed(2)}% of {xray.metrics.totalVolumeQuote.toFixed(3)} {xray.token.quoteSymbol} vol
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">LATE BUYER SAVINGS</div>
                    <div className="stat-value lime">
                      {xray.metrics.retailOverpaySavedPct !== null
                        ? `-${xray.metrics.retailOverpaySavedPct.toFixed(1)}%`
                        : "N/A"}
                    </div>
                    <div className="stat-sub">
                      {xray.metrics.retailOverpaySavedPct !== null
                        ? `Avg entry drop across ${xray.metrics.externalLaterBuys} external buys under C(T)/T`
                        : "0 external later buys in first 20 blocks (all dev/blk-0)"}
                    </div>
                  </div>
                  <div className="stat-card">
                    <div className="stat-label">OPENBELL INTRA-BATCH SPREAD</div>
                    <div className="stat-value emerald">0.00%</div>
                    <div className="stat-sub">1.000x uniform entry benchmark on cleared batch</div>
                  </div>
                </div>

                <XrayComparisonChart series={xray.priceSeries} quoteSymbol={xray.token.quoteSymbol} />
              </>
            )}
          </div>
        )}
      </section>

      {/* 2. CONTROLLED CHAIN-97 SAME-SNIPER A/B DUEL */}
      <section className="panel" aria-label="Chain-97 Same-Sniper A/B Duel">
        <div className="panel-head">
          <div>
            <span className="pill pill-emerald">LIVE · BSC TESTNET (CHAIN 97) CONTROLLED A/B EXPERIMENT</span>
            <h2 style={{ marginTop: 8 }}>Same Sniper, Same 50-Lot Demand: Standard FCFS vs. OpenBell</h2>
            <p className="muted" style={{ marginTop: 6 }}>
              Controlled side-by-side experiment using automated demo wallets on our Chain-97 developer-fork{" "}
              <code>OpenFourCore</code> (identical 10B / 8B / 0.1 WBNB curve, 20-lot sniper + three 10-lot retail buyers).
              Reproducible via <code>scripts/live-chain97/run-ab-duel.mjs</code> (archived in{" "}
              <code>docs/ab-duel-chain97.json</code>).
            </p>
          </div>
          <span className="pill pill-lime">
            {la.maxToMinRatio.toFixed(2)}x FCFS SPREAD → 1.00x OPENBELL
          </span>
        </div>

        <div className="compare-split" style={{ marginTop: 14 }}>
          <div className="compare-box fcfs">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="stat-label" style={{ color: "#fbbf24", marginBottom: 0 }}>
                LAUNCH A · STANDARD FCFS (#{la.presetId})
              </span>
              <a
                href={`${CHAIN_97_V2.explorerUrl}/tx/${la.createTx}`}
                target="_blank"
                rel="noreferrer"
                className="ext-inline mono"
                style={{ fontSize: 12 }}
              >
                createTx ↗
              </a>
            </div>
            <div className="mono" style={{ display: "grid", gap: 6, marginTop: 10, fontSize: 13 }}>
              <div>
                Sniper Entry (20 lots): <strong style={{ color: "#fbbf24" }}>{la.sniperEntryAvgUnitsPerLot} cWBNB/lot</strong>
              </div>
              <div>
                Retail Avg (30 lots): <strong style={{ color: "#f87171" }}>{la.retailAvgUnitsPerLot} cWBNB/lot</strong> (+
                {la.retailOverSniperPct}% vs sniper)
              </div>
              <div>
                Last Retail Entry (lots 41–50):{" "}
                <strong style={{ color: "#f87171" }}>{la.lastRetailAvgUnitsPerLot} cWBNB/lot</strong> ({la.maxToMinRatio}x sniper floor)
              </div>
              <div>
                Sniper Ordering Subsidy Taken:{" "}
                <strong style={{ color: "#f87171" }}>{la.sniperOrderingSubsidyUnits.toLocaleString("en-US")} cWBNB</strong>
              </div>
            </div>
          </div>

          <div className="compare-box openbell">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="stat-label" style={{ color: "#34d399", marginBottom: 0 }}>
                LAUNCH B · OPENBELL SEALED (#{lb.presetId})
              </span>
              <a
                href={`${CHAIN_97_V2.explorerUrl}/tx/${lb.launchTx}`}
                target="_blank"
                rel="noreferrer"
                className="ext-inline mono"
                style={{ fontSize: 12 }}
              >
                launchTx ↗
              </a>
            </div>
            <div className="mono" style={{ display: "grid", gap: 6, marginTop: 10, fontSize: 13 }}>
              <div>
                Sniper Direct Pre-Open Buy:{" "}
                <strong style={{ color: "#34d399" }}>REVERTED ({lb.sniperBlockedPreOpen.revertSelector})</strong>{" "}
                <a
                  href={`${CHAIN_97_V2.explorerUrl}/tx/${lb.sniperBlockedPreOpen.revertedCoreBuyTx}`}
                  target="_blank"
                  rel="noreferrer"
                  className="ext-inline"
                >
                  revert tx ↗
                </a>
              </div>
              <div>
                Uniform Clearing Benchmark (T={lb.clearedTuple.volume} lots):{" "}
                <strong style={{ color: "#a3e635" }}>{lb.uniformBenchmarkUnitsPerLot} cWBNB/lot</strong> (k*={lb.clearedTuple.k})
              </div>
              <div>
                Sniper vs. Retail Entry Price: <strong style={{ color: "#34d399" }}>IDENTICAL (0.00% spread)</strong>
              </div>
              <div>
                Post-Open Spot (Lot 51, candid boundary):{" "}
                <strong>{lb.postOpenMarginalSpotLot51Units} cWBNB/lot</strong> ({lb.postOpenSpotToUniformRatio}x benchmark — shared equally by all winners)
              </div>
            </div>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 14 }} tabIndex={0} role="region" aria-label="Chain-97 A/B Duel per-wallet fills">
          <table>
            <thead>
              <tr>
                <th>Participant (Same Demo Wallets)</th>
                <th className="num">Lots</th>
                <th className="num">Launch A · FCFS Price</th>
                <th>Launch A Tx</th>
                <th className="num">Launch B · OpenBell (EIP-712)</th>
                <th>Launch B Tx</th>
              </tr>
            </thead>
            <tbody>
              {la.fills.map((fa, idx) => {
                const fb = lb.fills[idx];
                return (
                  <tr key={fa.role}>
                    <td>
                      <strong>{fa.label}</strong>{" "}
                      <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        {shortHex(fa.address)}
                      </span>
                    </td>
                    <td className="num">{fa.lots}</td>
                    <td className="num" style={{ color: idx === 0 ? "#fbbf24" : "#f87171" }}>
                      {fa.avgUnitsPerLot.toFixed(2)} cWBNB/lot
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      <a href={`${CHAIN_97_V2.explorerUrl}/tx/${fa.txHash}`} target="_blank" rel="noreferrer" className="ext-inline">
                        {shortHex(fa.txHash)} ↗
                      </a>
                    </td>
                    <td className="num" style={{ color: "#a3e635", fontWeight: 700 }}>
                      {fb ? `${fb.avgUnitsPerLot.toFixed(2)} cWBNB/lot` : "—"}
                    </td>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {fb ? (
                        <a href={`${CHAIN_97_V2.explorerUrl}/tx/${fb.claimTx}`} target="_blank" rel="noreferrer" className="ext-inline">
                          {shortHex(fb.claimTx)} ↗
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. CONTROLLED CHAIN-97 20-WALLET A/B DUEL: #9200002 vs #9200004 (NOIR ZK ALLOWLIST + LINEAR VESTING) */}
      <section className="panel" aria-label="Chain-97 20-Wallet A/B Duel Preset 9200002 vs 9200004">
        <div className="panel-head">
          <div>
            <span className="pill pill-emerald">LIVE · CHAIN-97 20-WALLET A/B DUEL · PRESET #9200004 (NOIR ZK + LINEAR VESTING)</span>
            <h2 style={{ marginTop: 8 }}>
              Preset #9200002 vs. #9200004: Sybil Capture 66.7% → 0.0% &amp; Linear Post-Open Unlock
            </h2>
            <p className="muted" style={{ marginTop: 6 }}>
              Same 20 Chain-97 wallets (10 allowlisted community + 10 unlisted Sybils) over a depth-12 Noir 1.0 UltraHonk
              Merkle tree built from <strong>{abV3.wallets.allowlistMainnetBuyersIncluded} real BSC Mainnet Four.meme buyers</strong>{" "}
              (<code>docs/ab-v3-zk-vesting-chain97.json</code>). Linear vesting weakens instant-dump arbitrage; clearing-vs-open
              marginal spot spread still exists on the bonding curve.
            </p>
          </div>
          <span className="pill pill-lime">SYBIL 66.7% → 0.0% · 3/3 ATTACKS REVERTED</span>
        </div>

        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table>
            <thead>
              <tr>
                <th>Live Chain-97 Measurement (Same 20 Wallets)</th>
                <th>Preset #9200002 (Open Uniform FHE)</th>
                <th>Preset #9200004 (Noir ZK BidPass + 600s Linear Vesting)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Noir 1.0 UltraHonk Proofs Verified</strong></td>
                <td className="mono">0 (permissionless)</td>
                <td className="mono" style={{ color: "#a3e635" }}>
                  <strong>{abV3.launchB_preset9200004_zkVested.bidPassesMinted}/10</strong> (~{abV3.launchB_preset9200004_zkVested.avgBidPassGas.toLocaleString("en-US")} gas avg ·{" "}
                  <a href={`${CHAIN_97_V2.explorerUrl}/tx/${abV3.launchB_preset9200004_zkVested.sampleBidPassTxs[0]?.txHash}`} target="_blank" rel="noreferrer" className="ext-inline">
                    claimPass #0 ↗
                  </a>)
                </td>
              </tr>
              <tr>
                <td><strong>Live On-Chain Attack Reverts</strong></td>
                <td className="mono">N/A</td>
                <td className="mono" style={{ color: "#34d399" }}>
                  <strong>3/3 REVERTED</strong>:{" "}
                  <a href={`${CHAIN_97_V2.explorerUrl}/tx/${abV3.launchB_preset9200004_zkVested.attackRevertsOnChain.frontRunProofCopyTx}`} target="_blank" rel="noreferrer" className="ext-inline">front-run ↗</a> ·{" "}
                  <a href={`${CHAIN_97_V2.explorerUrl}/tx/${abV3.launchB_preset9200004_zkVested.attackRevertsOnChain.sybilNullifierReuseTx}`} target="_blank" rel="noreferrer" className="ext-inline">Sybil nullifier ↗</a> ·{" "}
                  <a href={`${CHAIN_97_V2.explorerUrl}/tx/${abV3.launchB_preset9200004_zkVested.attackRevertsOnChain.unlistedSybilSubmitBuyTx}`} target="_blank" rel="noreferrer" className="ext-inline">unlisted bid ↗</a>
                </td>
              </tr>
              <tr>
                <td><strong>Sybil Share / Community Share</strong></td>
                <td className="mono" style={{ color: "#f87171" }}>
                  <strong>{abV3.launchA_preset9200002_open.sybilSharePct}% Sybil</strong> ({abV3.launchA_preset9200002_open.sybilLots}/{abV3.launchA_preset9200002_open.clearedTuple.volume} lots) / {abV3.launchA_preset9200002_open.communitySharePct}%
                </td>
                <td className="mono" style={{ color: "#34d399" }}>
                  <strong>{abV3.launchB_preset9200004_zkVested.sybilSharePct.toFixed(2)}% Sybil</strong> (0/{abV3.launchB_preset9200004_zkVested.clearedTuple.volume} lots) / <strong>{abV3.launchB_preset9200004_zkVested.communitySharePct.toFixed(2)}% Community</strong>
                </td>
              </tr>
              <tr>
                <td><strong>Clearing Price &amp; Execute Tx</strong></td>
                <td className="mono">
                  {abV3.launchA_preset9200002_open.uniformAvgUnitsPerLot} cWBNB/lot (k*={abV3.launchA_preset9200002_open.clearedTuple.k}) ·{" "}
                  <a href={`${CHAIN_97_V2.explorerUrl}/tx/${abV3.launchA_preset9200002_open.executeTx}`} target="_blank" rel="noreferrer" className="ext-inline">execute ↗</a>
                </td>
                <td className="mono">
                  {abV3.launchB_preset9200004_zkVested.uniformAvgUnitsPerLot} cWBNB/lot (k*={abV3.launchB_preset9200004_zkVested.clearedTuple.k}) ·{" "}
                  <a href={`${CHAIN_97_V2.explorerUrl}/tx/${abV3.launchB_preset9200004_zkVested.executeTx}`} target="_blank" rel="noreferrer" className="ext-inline">execute ↗</a>
                </td>
              </tr>
              <tr>
                <td><strong>Immediately Sellable After Bell</strong></td>
                <td className="mono" style={{ color: "#fbbf24" }}><strong>100.0%</strong> (instant unwrap)</td>
                <td className="mono" style={{ color: "#a3e635" }}>
                  <strong>{abV3.launchB_preset9200004_zkVested.liveLinearVestingProof.unlockedPctAtFinalize}%</strong> at t={abV3.launchB_preset9200004_zkVested.liveLinearVestingProof.elapsedSecAfterBell}s/{abV3.launchB_preset9200004_zkVested.vestingDurationSec}s ·{" "}
                  <a href={`${CHAIN_97_V2.explorerUrl}/tx/${abV3.launchB_preset9200004_zkVested.liveLinearVestingProof.finalizeUnwrapTx}`} target="_blank" rel="noreferrer" className="ext-inline">finalizeUnwrap ↗</a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
