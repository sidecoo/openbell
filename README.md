# OpenBell v5

**Stop Block-0 snipers on Four.meme — sealed bids, one fair launch price.**

OpenBell replaces the first-come-first-served (FCFS) block-0 sniper race on OpenFour (`four.meme`) bonding-curve (`cWBNB`, `#9200002`) and Stock4 Tax (`cBNC4`, `#9200003`) launches with a Zama fhEVM encrypted uniform-price opening call auction (**BNB Chain Privacy Hackathon — OpenFour Builder Challenge: Private Moves, Public Memes**).

> **Why Wallet Privacy Alone Isn't Enough (Dec 25, 2026 `$4ZKORE` Case + BSC PBS `arXiv:2602.15395`)**:
> - On **2026-12-25**, OpenFour Mainnet launched `$4ZKORE` with wallet-hiding `PrivacyNote` — yet because the opening curve remained FCFS, **20 bundled dev addresses still swept the curve floor and dumped `425.13M` tokens (`83.36%` of bundled supply) for `73.28 ZEC` (`~128 BNB` / `$60.5k`)**. Hiding wallet links does not stop Block-0 floor sniping.
> - On BSC, **Wang et al. (2026), *MEV in Binance Builder* (`arXiv:2602.15395`)** document that two whitelisted PBS builders (`48Club` and `Blockrazor`) produce **`>87%`** of BSC blocks and capture **`>90%`** of MEV. Public surcharges cannot beat private builder bundles — only **encrypted uniform-price clearing (`C(T)/T`, `0%` intra-auction spread, `presaleQuote = 0`)** makes Block-0 ordering profit structurally zero.
> - **OpenFour Builder Challenge Schedule**: Submission deadline **`2027-01-13`** (final release lock target **`2027-01-12`**). All **10/10 Sourcify-verified Chain-97 v2 contracts** (`contractsGitRev: 63e81ce`) and 5 live receipts remain completely unchanged and intact.

- **Live Web Console (Zero-MetaMask Ephemeral Wallet + 3-Step Judge Tour)**: [https://openbell.sidecoo.com](https://openbell.sidecoo.com)
- **Official OpenFour Boost Review UI (`developer/frontend-style/`, live 57B Tags & Schemas)**: [`/preview`](https://openbell.sidecoo.com/preview)
- **Live Sandbox Signer Worker v5 (HTTP 200 · 30-Min Live `OPEN` Book + `0.003 tBNB` Guest Drip)**: [`https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev/health`](https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev/health)
- **Repository**: [https://github.com/sidecoo/openbell](https://github.com/sidecoo/openbell) · **Demo Video**: [https://youtu.be/8c4Vwzf3Mo0](https://youtu.be/8c4Vwzf3Mo0) · **X Thread (`@sidecoo_ai`)**: [https://x.com/sidecoo_ai/status/2136141727337722198](https://x.com/sidecoo_ai/status/2136141727337722198) · **Agent Index**: [`apps/web/public/llms.txt`](apps/web/public/llms.txt)
- **Official OpenFour Submit Pack (v5 synced · `contractsGitRev: 63e81ce`)**: [`docs/openfour-submit-pack.json`](docs/openfour-submit-pack.json) · [`docs/OPENFOUR-BOOST-INTEGRATION.md`](docs/OPENFOUR-BOOST-INTEGRATION.md) · **CI**: [`.github/workflows/ci.yml`](.github/workflows/ci.yml)
- **Side-Channel Indistinguishability & 50-Order Scale Benchmark**: [`test/SideChannelAndScale.t.sol`](test/SideChannelAndScale.t.sol)
- **Live Chain-97 Receipts (5 scenarios)**: [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json)
- **9,367-Token Mainnet Counterfactual Replay (Top-20 Interactive)**: [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md) · [`docs/counterfactual-replay.json`](docs/counterfactual-replay.json)
- **Threat Model & Selective Visibility**: [`THREAT-MODEL.md`](THREAT-MODEL.md) · [`visibility.json`](visibility.json)
- **Verification Evidence**: [`evidence.json`](evidence.json) · [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md) · [`docs/DECISIONS.md`](docs/DECISIONS.md)

---

## Four.meme Track Judge Rubric Quick Map (30 / 25 / 20 / 15 / 10)

| Weight | Judging Criterion | Direct Proof in OpenBell | Instant Verification / Link |
| :---: |---|---|---|
| **30%** | **Privacy & Threat Model** | 9-fact × 8-actor selective visibility matrix (100% parity with `visibility.json`), Zama fhEVM encrypted `(q, L)` & ERC-7984 escrow (`cWBNB` / `cBNC4`), non-clearing `DL_k` never decrypted, `disclose()` ACL proof (`owner=true, auditor=true, stranger=false`), candid `m = 3` quorum & unwrap boundary. | [`THREAT-MODEL.md`](THREAT-MODEL.md) · [`visibility.json`](visibility.json) · Receipt #4 in [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json) |
| **25%** | **Ecosystem Fit (OpenFour & Four.meme)** | Dual live OpenFour Presets (`#9200002` BondingV1 `cWBNB` + `#9200003` Stock4 Tax `cBNC4` + sandbox SIH), 128-byte `moduleEncodeSchema()` v2, `ITagDescriptor`, official `frontend-style` `/preview` page with live 57B Tag & Schema decoder + Boost filter, dual-chain official `OpenFourCore` fork tests (Chain 97 + Chain 56). | [`docs/openfour-submit-pack.json`](docs/openfour-submit-pack.json) · [`/preview`](https://openbell.sidecoo.com/preview) · [`test/OfficialCore.fork.sol`](test/OfficialCore.fork.sol) · [`docs/OPENFOUR-BOOST-INTEGRATION.md`](docs/OPENFOUR-BOOST-INTEGRATION.md) |
| **20%** | **Innovation** | First FHE 32-tier uniform-price opening call auction over OpenFour bonding & Stock4 curves with `0 wei` exact-output settlement, telescoping ceiling payments (`0` dust), `Policy.CAP = 79` anti-premature-migration bound, and 9,367-token BSC Mainnet empirical counterfactual replay (Top-20 interactive calculator). | [`src/OpeningBook.sol`](src/OpeningBook.sol) · [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md) · [`apps/web/src/components/CounterfactualPanel.tsx`](apps/web/src/components/CounterfactualPanel.tsx) |
| **15%** | **Execution, Tests & Security** | 10/10 Sourcify-verified Chain-97 contracts, 5 live Chain-97 receipts (incl. Stock4 3% tax + SIH graduation), **47/47** offline Foundry tests (unit, fuzz 200 runs, **Gas/Log side-channel indistinguishability + 50-order batch scale**), 10/10 strict fail-closed mutants killed, dual-chain official Core fork tests, `OB-03` closed (`expectedPayer`), peak `14.71M` HCU / `2.88M` depth. | `forge test --no-match-path "test/*.fork.sol"` · [`test/SideChannelAndScale.t.sol`](test/SideChannelAndScale.t.sol) · `node script/mutate.cjs` · [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md) |
| **10%** | **UX & Judge Live Flow** | **Zero-MetaMask 1-Click Ephemeral Testnet Wallet** (`0.003 tBNB` rate-limited Worker `/api/guest-drip` → live `cWBNB` wrap → browser Zama FHE `submitBuy` + Recorded Live Run Fallback) + above-the-fold 3-Step Zero-Wallet Tour + background-preloaded FHE WASM worker (`requestIdleCallback` + 24h IDB cache) + 1-command CLI. | [`https://openbell.sidecoo.com`](https://openbell.sidecoo.com) · [`workers/sandbox-signer/`](workers/sandbox-signer/src/index.ts) · [`scripts/openbell-demo.mjs`](scripts/openbell-demo.mjs) |

---

## Gas & Event-Log Side-Channel Indistinguishability + 50-Order Batch Scale (`test/SideChannelAndScale.t.sol`)

Measured directly on the unmodified, Sourcify-verified v2 contracts (`forge test --match-path test/SideChannelAndScale.t.sol -vv`):

| Secret Order Profile (`submitBuy`) | Plaintext Input | EVM Gas Used | Tx HCU | Max Handle Depth | `OpeningBook` Logs | `cWBNB` Logs |
|---|---|---:|---:|---:|---|---|
| **Min Low-Tier Bid** | `q = 1, L = 0` | `6,436,033` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |
| **Max Cap Top-Tier Bid** | `q = 79, L = 31` | `6,436,398` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |
| **Mid-Book Bid** | `q = 10, L = 15` | `6,436,846` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |
| **Dummy Zero-Quantity Bid** | `q = 0, L = 0` | `6,437,223` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |

- **Side-Channel Result**: **`0` HCU variance**, **`0` handle-depth variance**, **`0` event-log count/topic/byte-length variance**, and only **`1,190` gas (`0.0185%`)** total EVM spread across all four extreme inputs (purely from ciphertext calldata zero-byte density). Observers cannot distinguish tiny, max-cap, mid-book, or zero-quantity dummy bids from gas or logs.
- **50-Order Batch Scale (`test_fiftyOrderBatchClearingScale`)**: 50 distinct encrypted bids (**48 funded** across `q = 1..5, L = 0..31` + **2 unfunded `q = 40, L = 31` ghost bids**) submitted at avg **`6,442,754` gas** (`6,351,993`–`6,455,299`), cleared in **6 `clearStep` calls** totaling **`16,105,641` gas** with peak **`14,713,032` HCU / `920,000` depth** (strictly `O(K)` and order-count independent!), settled at **`k* = 16, T = 68` lots** (`<= CAP 79`, `12` lots unsold, `0 wei` curve discrepancy), and delivered **50/50 individual `prepareClaim + claim([i])`** with **`0` book dust** while both unfunded ghost bids received `fill = 0, payment = 0`.

---

## Sybil Limits, ZK Allowlist Composition & Why FHE Beats Commit-Reveal

- **Honest multi-wallet / Sybil boundary & external allowlist composition**: `m = 3` funded orders is a clearing quorum threshold, **not** a Sybil-resistant anonymity set. Coordinated multi-wallet bundlers (documented across memecoin launches in **Hu et al., *MELT*, `arXiv:2602.13480v2`**) can still submit bids from multiple addresses — however, OpenBell structurally eliminates their block-0 ordering advantage because every winning wallet clears at the exact same uniform price `C(T)/T` (`0%` intra-auction spread). To address private allowlist membership (*"prove you're on the allowlist without revealing your address"*), OpenBell keeps **eligibility** orthogonal to **price clearing**: an external ZK allowlist or personhood hook (Semaphore / Merkle / Noir membership proof via OpenFour `bytes calldata proof` or Slot-5 gate) can enforce private per-person access upstream while OpenBell handles sealed 32-tier uniform clearing downstream. (No unwired ZK hook contract is shipped in v4 so deployed Sourcify bytecode stays 100% tested and verified.)
- **FHE uniform clearing vs. commit-reveal (`arXiv:2606.14939v1`)**: As formalized in **Alpos, Heimbach, Nayak & Wadhwa (2026), *Censorship-Resistant Sealed-Bid Auctions on Blockchains* (`arXiv:2606.14939v1`)**, two-phase commit-reveal auctions suffer from the **last-revealer abort / free-option problem** (strategic bidders inspect earlier plaintext reveals and selectively withhold their reveal) and permanently expose all losing and non-clearing bids on-chain. OpenBell's single-phase Zama fhEVM clearing removes the reveal phase entirely — ERC-7984 escrow is verified homomorphically at submission, non-clearing `DL_k` demand levels are never decrypted, and only the 6-field clearing tuple is publicly decrypted via threshold KMS (full breakdown in [`THREAT-MODEL.md`](THREAT-MODEL.md) §7).

---

## Architecture Comparison vs. Other OpenFour Privacy Approaches

| Capability | **OpenBell (Ours)** | **Juice** (ZK Whitelist Tiering) | **ShadowCurve** (Commit-Reveal) | **CipherRaise** (Fixed-Raise FHE Crowdfund) |
|---|---|---|---|---|
| **Eliminates Block-0 Ordering Rent** | **Yes** — 32-tier FHE uniform clearing `C(T)/T` (0% intra-auction spread) | No — public FCFS bonding curve (only hides VIP whitelist identity) | Partial — plaintext reveal window exposes all bids & enables last-revealer abort | No price discovery — fixed-price crowdfunding buyout only |
| **Order Privacy Mechanism** | **Zama fhEVM** single-phase blind clearing (non-clearing `DL_k` never decrypted) | Circom Groth16 whitelist membership only (buy sizes/prices public) | Hash commit-reveal (zero FHE/ZK; all bids public on reveal) | Zama fhEVM (masked total on failure; no 32-tier clearing price) |
| **Stock4 Tax (`#9200003`) + SIH Graduation** | **Yes** — live Chain-97 Receipt #5 (3% buy/sell tax + sandbox SIH `MigrateExecuted`), `rateHolder=0` dividend trap guard | No Stock4 Tax preset | No Stock4 Tax preset | No Stock4 Tax preset |
| **Dual-Chain Official `OpenFourCore` Fork Proofs** | **Yes** — Chain 97 (`0xd6DA…85Db`) & Mainnet Chain 56 (`0xebe7…7f3`) | Yes (14/14 fork tests) | No dual-chain official Core fork | Developer fork only |
| **Official `frontend-style` `/preview` Page** | **Yes** — [`apps/openfour-preview/`](apps/openfour-preview/index.html) at `/preview` | No | No | No |
| **Mainnet Empirical Counterfactual Proof** | **Yes** — 9,367 real BSC four.meme launches + interactive Top-20 calculator | Synthetic 4-wallet demo tree | None | None |
| **Real Browser Wallet + Preloaded FHE UX** | **Yes** — background-preloaded `@zama-fhe/sdk@3.9.2` + live 30-min Sandbox Signer Worker | Browser ZK + Nym | Relayer delivery | Script wallets only (no browser wallet tested) |

---

## Zero-MetaMask Guest Round & 90-Second Judge Live Verification

On-chain OpenBell validators enforce `30 <= window <= 3600` seconds (`1 hour` max) so no launch can lock curve trading indefinitely. Our live Cloudflare Sandbox Signer Worker v5 (`https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev`) supports both **zero-extension Guest Ephemeral Wallet rounds** and **MetaMask/Rabby custom launches**:

1. **Zero-MetaMask 1-Click Ephemeral Testnet Wallet (Fastest Path)**: Click **"No MetaMask? Try Live with Ephemeral Testnet Wallet"** in the Hero or Tab 1. The browser creates an in-session BSC Testnet burner key, claims a strictly rate-limited **`0.003 tBNB`** drip (`POST /api/guest-drip`, per-IP cooldown + daily cap), attaches to a live 30-min `#9200002` `OPEN` book (`POST /api/guest-book`), wraps `cWBNB`, encrypts a sealed bid via the preloaded `@zama-fhe/sdk@3.9.2` WASM worker, and submits a **real on-chain `submitBuy()`** on Chain 97 (with a clearly labeled **Recorded Live Run Fallback** to verified Receipt #1 if Zama's public testnet relayer experiences latency).
2. **Zero-Gas Sniper Block Proof (No Wallet Needed)**: Click **Verify Sniper Revert (`eth_call`)** to query the live per-launch `SealedOpenTradeModule` clone on Chain 97 with forged `uint256.max` timestamp and confirm fail-closed `OpeningClosed` (`0x44d31dfa`).
3. **1-Click Custom 30-Min Live `OPEN` Book (MetaMask/Rabby)**: Connect MetaMask/Rabby on BSC Testnet and click **Open 30-Min Live OPEN Book** (`preparation = 35s, window = 1800s`, preset `#9200002` `cWBNB` or `#9200003` `cBNC4`). The Worker signs `createOpenFourToken` bound strictly to `expectedPayer == your wallet` (`OB-03` safe).

---

## Target Users, 9,367-Token Mainnet Evidence & Cross-Chain Research

OpenBell targets **token creators** and **early retail buyers** launching on OpenFour (`four.meme`) bonding curves and Stock4 Tax launches who want fair uniform opening price discovery without creator block-0 self-buy asymmetry or fast-wallet sniper rent extraction.

Across a 72-hour BSC Mainnet measurement of **9,367** new four.meme tokens (`7,313` BNB-quoted, [`docs/BSC-SNIPER-DATA.md`](docs/BSC-SNIPER-DATA.md) & [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md)):

| Window | Eligible Tokens | Opening Volume | Historical Ordering Rent (Extra Paid Above Uniform `C(T)/T`) | Rent % of Volume | External / Dev Price Ratio (P50 / Max) |
|---|---:|---:|---:|---:|---:|
| **Block 0 (`N = 0`)** | 101 | 112.93 BNB | **6.28 BNB** | **5.57%** | `1.148x` / `2.332x` |
| **Blocks 0–3 (`N = 3`)** | 163 | 215.51 BNB | **14.31 BNB** | **6.64%** | `1.148x` / `2.332x` |
| **Blocks 0–20 (`N = 20`)** | 234 | 327.85 BNB | **26.36 BNB** | **8.04%** | `1.116x` / `3.033x` |
| **Blocks 0–40 (`N = 40`)** | 303 | 394.87 BNB | **34.46 BNB** | **8.73%** | `1.092x` / `3.113x` |

- **65.6%** of creators bought inside their own creation transaction at curve floor `p_0` before any external wallet could react.
- Flagship real token (`0xdb08af50f5616c22d7e79a70fe24320b91684444`, `N = 20`): max/min entry price ratio was **`4.775x`** (`3.033x` external/dev, `3.528 BNB` creator subsidy; grows to `3.775 BNB` at `N = 40`). All **Top-20** verified BNB-quoted mainnet launches are interactively inspectable across `N = 0 / 3 / 20 / 40` in `CounterfactualPanel`.
- Under OpenBell, **the price spread among winning auction participants is 0% (uniform `C(T)/T`) and block-0 ordering profit structurally disappears**. Post-open public curve buyers continue along the standard OpenFour bonding curve from lot `T + 1`.
- **BSC & Cross-Chain Academic & Incident Corroboration**:
  - **Wang et al. (2026) (`arXiv:2602.15395`)** — *"MEV in Binance Builder"*: directly measures BSC Proposer–Builder Separation (PBS), proving `48Club` and `Blockrazor` produce **`>87%`** of BSC blocks and capture **`>90%`** of MEV — explaining why public FCFS curves and surcharge timers cannot beat private builder bundles on BNB Smart Chain.
  - **OpenFour Mainnet `$4ZKORE` (`PrivacyNote`) Incident (2026-12-25)**: demonstrated live on BSC Mainnet that hiding wallet identities without replacing the FCFS curve still allowed 20 bundled dev addresses to sweep the floor and dump `425.13M` tokens (`83.36%`) for `73.28 ZEC` (`~128 BNB` / `$60.5k`). OpenBell complements wallet-privacy tools orthogonally by eliminating the FCFS floor arbitrage itself.
  - **Szwajcok et al. (2026), ACM CCS (`arXiv:2609.10246`)** — *"Meme Coin Factories: Uncovering Large-Scale Manipulations on pump.fun"*: full-population study of 15,000,000 token launches classifying low-latency automation and Manipulation-as-a-Service (MMaaS), corroborating our 72h BSC Mainnet creator self-buy and early-positioning telemetry.
  - **Gafarov (2026) (`arXiv:2610.39458`)** — *"Early-Buyer Groups and Fast-Wallet Teams on a Bonding-Curve Launchpad"*: prospective measurement of 200,443 Solana pump.fun launches documenting how fast-wallet teams monopolize bonding-curve floors and leave later retail buyers with negative expected returns (a cross-chain pattern parallel to our own 72h BSC Mainnet four.meme measurements).
  - **BlockSec / SlowMist Four.meme Migration Incident Analysis (Feb 2025)**: analyzes Four.meme's Feb 2025 liquidity-migration pool-initialization exploit; OpenBell enforces `Policy.CAP = 79` (leaving `>= 1` full lot unsold) so opening settlement can never trigger premature graduation.

---

## Stock Meme (`$oOPENAI`) & Multi-Quote (`$ZEC` / `$U`) Ecosystem Alignment

Four.meme's December ecosystem rollout highlights two flagship launch themes: **Pre-IPO Stock Memes** (e.g. `$oOPENAI`, paired with `$U`) and **multi-quote launches** (including Binance-Peg **`$ZEC`**).

- **Designed for Stock Meme Launches (`#9200003` `SealedOpenStock4`)**: High-profile Stock Meme launches attract intense block-0 sniper bursts. Preset `#9200003` (live on Chain 97 with `cBNC4` today) reuses `Stock4TaxToken`, `TaxBondingVault`, `BondingCurveModule`, and `PancakeSwapV4SihMigrateModule`, preserving 1%–10% buy/sell tax accounting (`0 wei` discrepancy on opening execution), blocking `rateHolder > 0` (preventing up to 79/80 holder dividends from locking inside `LotWrapper`) and `ForwardVault` founder overwrites, and graduating directly into PancakeSwap Infinity SIH (proven live in Receipt #5). Supporting `$U`-quoted Stock Memes like `$oOPENAI` requires adding a standard `cU` wrapper profile.
- **Zero-Logic-Change Multi-Quote Extensibility (`WBNB` / `BNC4` → `$ZEC` / `$U`)**: Because `OpeningBook` binds `quoteToken`, `currency` (OZ `ERC7984ERC20Wrapper`), `lotSize`, `cap`, and `presetId` strictly as constructor `immutable`s, supporting `$ZEC` (`cZEC`) or `$U` (`cU`) requires only deploying the standard ERC-7984 quote wrapper and an immutable `OpeningBook` profile—with zero changes to FHE clearing or curve math. *(Scope disclosure: Chain-97 live deployment currently runs `cWBNB` for `#9200002` and `cBNC4` for `#9200003`.)*

---

## Why OpenBell Disables Official `antiSniper` Instead of Stacking It

Both OpenBell Presets (`9200002` and `9200003`) explicitly enforce `antiSniperEnabled == false`:

| Dimension | Official `antiSniper` Surcharge | OpenBell Sealed Opening Call |
|---|---|---|
| Mechanism | Charges an extra surcharge on early public blocks (still first-come-first-served) | Locks direct curve trading fail-closed during `PREPARING`/`OPEN`; clears sealed FHE bids at one uniform price `C(T)/T` |
| Creator block-0 self-buy | Creator `presaleQuote` inside `createToken` still enters at `p_0` | `presaleQuote == 0` enforced; creator must bid sealed alongside everyone else at `C(T)/T` |
| Curve accounting | Surcharge is excluded from `vault.totalRaised()`, breaking `C(t)/t` monotonicity across blocks | `C(t)/t` stays strictly non-decreasing so on-chain 32-tier supply verification and exact `0 wei` settlement hold |
| Winner price spread | Earlier tx still beats later tx on price | **0% spread among auction participants**; intra-window tx ordering has zero price impact |

---

## Live BSC Testnet (Chain 97) Deployment — 10/10 Sourcify Verified

- **Explicit scope disclosure**: The live Chain-97 OpenFour Core, Registry, Tools, and Stock4 Shared Inventory Hook (SIH) proxies are **developer-fork sandbox instances** owned by our dedicated v2 deployer (`0x7C8a3Bdc22B57B1A595adFE49E2B2242584cC97a`). No mainnet deployment has been made. Official Four.meme Registry listing requires independent audit and Four.meme governance approval.
- **Official OpenFour Core compatibility**: Verified directly against official Four.meme **Chain-97** (`0xd6DA...85Db`) and **Chain-56 BSC Mainnet** (`0xebe7...7f3`) OpenFour Core & Registry bytecode in [`test/OfficialCore.fork.sol`](test/OfficialCore.fork.sol) (simulated governance owner in local fork; Mainnet Chain 56 verifies module registration, `ITagDescriptor`, `ModuleEncodeSchema`, and fail-closed trade gating only, NOT Mainnet FHE).

| Contract | Live Address (Chain 97) | Role / Preset | Sourcify |
|---|---|---|---|
| Developer Fork `OpenFourRegistry` | `0x8CBA800d6b19C9e6165839b319d485d4662B9C58` | Presets `#9200002` & `#9200003` active | Upstream proxy |
| Developer Fork `OpenFourCore` | `0x9b5f27951CE989deE426aC236f0d8880F7280f12` | Core trading & graduation | Upstream proxy |
| Developer Fork `OpenFourTools` | `0xEd9f5D7570b8c6d5927AFdd38b57Fbc5d7e8e532` | Live `getPresetEncodeSchemas` & 57-byte tags | Upstream proxy |
| Developer Fork Sandbox `Stock4SihManager` | `0xd6A7De21afdB5ce8479329dAa50B45e1cFCF3e5a` | Sandbox PancakeSwap Infinity SIH graduation | Upstream proxy |
| `OpeningAuction` | `0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F` | Admin-free dual-profile registry (BondingV1 + Stock4) | `match` |
| `OpeningLauncher` | `0x469e7730A3Ea1d2b36d21dD97c0F8F7307E76b74` | Atomic `createToken + register`, enforces `expectedPayer == msg.sender` (`OB-03` closed) | `match` |
| `OpeningBook` (BondingV1 impl) | `0x665729ed1b8B7DebEFB6337478ff429Df710f6f4` | Pure-`immutable` clone impl (`WBNB`, 100M lot, cap 79, `TIMEOUT = 1800s`, 23,107 B) | `match` |
| `OpeningBook` (Stock4 impl) | `0x4DC319A3E18F47Bb23DFC589A4877267FB7e2851` | Pure-`immutable` clone impl (`BNC4`, 10M lot, cap 79, `TIMEOUT = 1800s`, 23,107 B) | `match` |
| `ConfidentialWBNB` (`cWBNB`) | `0x041021fed78108e845321156f9108B1301040fCf` | ERC-7984 wrapper over Chain-97 WBNB (`rate = 1e12`) | `exact_match` |
| `ConfidentialBNC4` (`cBNC4`) | `0xA6687b026604bE5773B2E30568dd50AD87Dc3Ff1` | ERC-7984 wrapper over Chain-97 BNC4 (`rate = 1e12`) | `exact_match` |
| `SealedOpenTradeModule` | `0x413a0C6b9Caa23aC0aF76597A3Fd6aEb438AdF1C` | `module.trade.sealed_open` v2.0.0 (4-field 128-byte schema) | `exact_match` |
| `SealedOpenPresetValidator` | `0x5519D6B557FC6CeC588CAbC46B52df63ce17B992` | Preset `#9200002` validator | `exact_match` |
| `SealedOpenStock4TradeModule` | `0x2Dd7666fd2A1c85a8FAF2B6Cce9118EA9B93C0e0` | `module.trade.sealed_open_stock4` v2.0.0 (fail-closed gate + Stock4 buy/sell `FeeTier`) | `exact_match` |
| `SealedOpenStock4Validator` | `0x82b618278e33A51a7AD48681f8Fe4Ea96AE45c4f` | Preset `#9200003` validator (blocks empty `tokenParams`, `ForwardVault`, contract founder, and `rateHolder > 0` LotWrapper dividend trap) | `exact_match` |

---

## Architecture Highlights

1. **Dual OpenFour Presets (`#9200002` BondingV1 + `#9200003` Stock4 Tax)**:
   - `#9200002` reuses 5 canonical `bondingV1` slots and swaps only Slot-3 (`module.trade.sealed_open`).
   - `#9200003` reuses `Stock4TaxToken`, `TaxBondingVault`, `BondingCurveModule`, and `PancakeSwapV4SihMigrateModule`, swapping only Slot-3 (`module.trade.sealed_open_stock4`). Both `SealedOpenStock4Validator` and `OpeningAuction._verifyStock4Token()` enforce `100 <= buyFeeRate, sellFeeRate <= 1000`, `taxVaultTypeId == 0`, non-zero EOA `founder != launcher`, and `rateHolder == 0` (preventing up to 79/80 holder dividends from locking inside `LotWrapper`), while verifying Slot-1 vault tag == `module.vault.tax_bonding`.
2. **Pure-`immutable` Clone Architecture & Bytecode Margins**:
   - Externalized dual `OpeningBook` implementations drop `OpeningAuction` initcode from `44,462 B` (v1) to **`25,528 B`** (48.1% EIP-3860 margin); `OpeningBook` runtime is **`23,107 B`** (6.0% EIP-170 margin), with `TIMEOUT = 1800s` (30 min) parameterized per profile to absorb Zama Relayer v2 async latency.
3. **`OB-03` Closed via 128-byte `expectedPayer` Schema**:
   - `Policy.Params` binds `expectedPayer != address(0)` inside the Core-signed `tradeParams` payload; both `OpeningLauncher.launch()` and `OpeningAuction.register()` verify `payer == expectedPayer`, preventing mempool sponsor hijacking.
4. **Shared `callbook` Engine (Zero Edits)**:
   - Built cleanly on sibling `../callbook` (`remappings.txt`) without modifying shared `callbook` files. Native permissionless `prepareClaim(i)` + `claim([i])` delivers to each order's original owner (honestly scoped — not a blinded stealth destination).

### Documented Fallback Spec: Pure-Core Slot-5 Sync (Not Implemented)

`SealedOpenTradeModule.evaluate()` reads `OpeningAuction.phase(token)` via fail-closed `staticcall` (no external writes, zero storage mutation). If Four.meme governance review requests zero external `staticcall` from Slot-3, the documented fallback is to precompute the per-token `OpeningBook` address deterministically inside `OpeningLauncher` and record phase transitions via an official Core-only Slot-5 `CustomData` hook (kept strictly as documentation so we do not violate `developer-guide.md:309,683` by writing Slot-5 from outside Core).

---

## Reproduction Steps

### 1. One-Command Live Judge CLI (BSC Testnet Chain 97)

```bash
cd scripts && npm install
node openbell-demo.mjs \
  --key 0x<your-bsc-testnet-private-key> \
  --signer-url https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev
```

Executes atomic launch (`#9200002`) → 3 encrypted bids → 6-step clearing → Zama Relayer v2 KMS `settle` + `finalizeUnwrap` → `execute` (`OpenFourCore.buy`) → single-order `claim([0])` → `LotWrapper.unwrap` → `OpenFourCore.sell` → launch bond `withdraw` → structured JSON receipt.

### 2. Smart Contracts, Mutation Testing & Dual-Chain Official Fork Suite

```bash
# Offline unit, OpenFour checklist, Stock4 invariants, OB-03, HCU, side-channel, 50-order scale & 200-run fuzz (47 tests)
forge test --no-match-path "test/*.fork.sol"

# Strict 10-mutant suite (fail-closed kill check: requires failingTests > 0)
node script/mutate.cjs

# Dual-chain OFFICIAL Four.meme OpenFour Core & Registry fork verification (Chain 97 + Chain 56)
forge test --match-path "test/OfficialCore.fork.sol" -vv
```

### 3. Web Console (`apps/web/`)

```bash
cd apps/web
npm install
npm run typecheck
npm test
npm run build
```

## License

MIT — see [`LICENSE`](LICENSE) (`Copyright (c) 2026 sidecoo`).
