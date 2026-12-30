# Four.meme BSC Mainnet Counterfactual Uniform-Price Replay (72 Hours)

> Machine-readable data: [`counterfactual-replay.json`](counterfactual-replay.json) · Empirical telemetry baseline: [`BSC-SNIPER-DATA.md`](BSC-SNIPER-DATA.md)

## 1. Scope & Methodology

Using the same 72-hour BSC Mainnet four.meme dataset (`blocks 139,445,529 -> 140,021,092`, **9,367** total new tokens, **7,313** BNB-quoted tokens), we replay every BNB-quoted token that received at least 2 buy executions (including creator creation-tx self-buys and external buys) inside an opening window of `N` blocks after creation (`N = 0, 3, 20, 40`).

For each token's actual first-come-first-served (FCFS) opening window:
- Each historical buy $i$ acquired $q_i$ tokens for $c_i$ BNB at average price $p_i = c_i / q_i$.
- Under **OpenBell's uniform-price opening call auction**, the exact same aggregate opening purchase $(T = \sum q_i, C(T) = \sum c_i)$ clears in one curve call so every participating buyer in that window pays the same uniform average price $\bar{p} = C(T) / T$.
- **Intra-window ordering rent** is defined as $\sum_{i: p_i > \bar{p}} (p_i - \bar{p}) q_i$, which identically equals the cost subsidy $\sum_{i: p_i < \bar{p}} (\bar{p} - p_i) q_i$ captured by earlier-ordered wallets purely from transaction ordering.

> **Candid Boundary**: When an opening auction clears (`EXECUTED`), OpenBell sets the intra-batch entry price spread among winning participants to **1.000x (0 bps)** and eliminates intra-window entry ordering rent. Two candid boundaries remain: (1) if an auction falls back to `REFUNDING` (sub-quorum `<3` funded bids or expiry), direct FCFS curve trading re-opens at the floor; (2) winners buy at uniform average cost `C(T)/T` while post-open marginal spot price begins above `C(T)/T`, so early exiters selling into later post-open public buyers can realize that shared average-to-marginal exit spread.

## 2. Aggregate Counterfactual Results (72h BSC Mainnet)

| Opening Window | Multi-Buy Tokens | Creator + External Tokens | Total Window Volume (BNB) | FCFS Max/Min Price Ratio (P50 / P90 / Max) | External / Creator Avg Price Ratio (P50 / P90 / Max) | Intra-Window Ordering Rent (BNB / % Vol) | Creator Ordering Subsidy vs Uniform (BNB) | OpenBell Intra-Batch Spread |
| --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: |
| **N = 0** (creation block) | 101 | 101 | 112.93 | 1.173x / 1.390x / 4.424x | 1.148x / 1.250x / 2.332x | **6.28 BNB** (5.57%) | 4.12 BNB | **1.000x** |
| **N = 3** (~1.4s) | 163 | 163 | 215.51 | 1.179x / 1.619x / 4.424x | 1.148x / 1.377x / 2.332x | **14.31 BNB** (6.64%) | 10.03 BNB | **1.000x** |
| **N = 20** (~10s) | 234 | 231 | 327.85 | 1.175x / 1.805x / 4.775x | 1.116x / 1.392x / 3.033x | **26.36 BNB** (8.04%) | 17.25 BNB | **1.000x** |
| **N = 40** (~20s) | 303 | 300 | 394.87 | 1.132x / 1.751x / 5.538x | 1.092x / 1.375x / 3.113x | **34.46 BNB** (8.73%) | 18.89 BNB | **1.000x** |

**Key Takeaways**:
- Across the first 20 blocks (~10 seconds), **100% of observed launches fit well within OpenBell's 1,024-order batch ceiling** (max 50 orders in N=20, max 112 orders in N=40).
- **8.04% of all N=20 opening capital (`26.36 BNB` in 72 hours)** was redistributed strictly by block/tx ordering—and **`17.25 BNB` (65.4% of that rent)** flowed directly as a price discount to creators buying in tx 0 ahead of external buyers.

## 3. Top Real Mainnet Cases (Top-20 Multi-Window Replay: N = 0 / 20 / 40)

All **Top-20** verified BNB-quoted BSC Mainnet launches are stored in [`counterfactual-replay.json`](counterfactual-replay.json) with per-token metrics across `N = 0`, `N = 3`, `N = 20`, and `N = 40` blocks and can be inspected interactively in the OpenBell Web Console (`CounterfactualPanel`). Top 5 flagship launches (`N = 20`):

| Token (BSC Mainnet) | Create Block | Buys (Dev / Ext) | Window Volume (BNB) | FCFS Max/Min Ratio | External / Creator Avg Price | Intra-Window Ordering Rent (`N=0` / `N=20` / `N=40`) | Creator Subsidy vs Uniform (`N=20`) | OpenBell Intra-Batch Spread |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `0xdb08af50f5616c22d7e79a70fe24320b91684444` | 139,864,552 | 21 (1 / 20) | 13.060 | **4.775x** | **3.033x** | `0.000` / **3.528** / `3.775` BNB | 3.528 BNB | **1.000x** |
| `0x14eb8864d4a84a9bdf41e0fd05fd35a693f3ffff` | 139,638,325 | 4 (1 / 3) | 8.567 | **4.424x** | **2.332x** | `1.786` / **1.786** / `1.827` BNB | 0.241 BNB | **1.000x** |
| `0x227289e6f9810e27ab567562d6b4ea3a4415ffff` | 140,019,808 | 33 (1 / 32) | 7.485 | **3.906x** | **1.913x** | `0.000` / **1.339** / `1.398` BNB | 1.071 BNB | **1.000x** |
| `0x457feb29f5119e9dd498bb27676e9cb0a2dfffff` | 140,019,829 | 50 (1 / 49) | 10.305 | **3.048x** | **1.952x** | `0.050` / **1.228** / `3.763` BNB | 0.505 BNB | **1.000x** |
| `0xae006ca1425a3548ad732d74a6f8684ebaf1ffff` | 140,019,830 | 34 (1 / 33) | 7.586 | **2.699x** | **1.895x** | `0.078` / **1.022** / `1.074` BNB | 0.679 BNB | **1.000x** |

In the flagship case `0xdb08...4444`, the creator bought `5.0 BNB` in the creation transaction while 20 external buyers deployed `8.06 BNB` within the next 20 blocks—paying **3.03x** the creator's average price (up to **4.77x** on the last buy). Under OpenBell's uniform clearing auction, all 21 buys share the exact same average price `C(T)/T`, eliminating the `3.528 BNB` creator ordering subsidy outright.

## 4. Cross-Chain Academic & Security Corroboration

- **Szwajcok et al. (2026), ACM CCS (`arXiv:2609.10246`)** — *"Meme Coin Factories: Uncovering Large-Scale Manipulations on pump.fun"*: full-population analysis of 15,000,000 token launches classifying low-latency automation and Manipulation-as-a-Service (MMaaS), aligning with our 72h BSC Mainnet finding of 65.6% creator block-0 self-buy.
- **Gafarov (2026) (`arXiv:2610.39458`)** — *"Early-Buyer Groups and Fast-Wallet Teams on a Bonding-Curve Launchpad"*: prospective measurement of 200,443 Solana pump.fun launches documenting how fast-wallet teams monopolize curve floors and leave later retail buyers with negative expected returns (a cross-chain mechanism parallel to our 72h BSC Mainnet four.meme telemetry).
- **BlockSec / SlowMist Four.meme Migration Incident Analysis (Feb 2025)**: analyzes Four.meme's Feb 2025 liquidity-migration pool-initialization exploit; OpenBell enforces `Policy.CAP = 79` (leaving `>= 1` full lot unsold) so opening settlement cannot trigger premature migration.
