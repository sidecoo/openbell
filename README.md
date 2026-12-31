# OpenBell v6

**Snipers buy first. On OpenBell, first doesn't matter.**

*Everyone bids sealed. The bell rings. Everyone pays the same opening price `C(T)/T` on Four.meme.*

OpenBell replaces the first-come-first-served (FCFS) block-0 sniper race on OpenFour (`four.meme`) bonding-curve (`cWBNB`, `#9200002`) and Stock4 Tax (`cBNC4`, `#9200003`) launches with a Zama fhEVM encrypted uniform-price opening call auction (**BNB Chain Privacy Hackathon — OpenFour Builder Challenge: Private Moves, Public Memes**).

- **Live Web Console (3-Min Zero-MetaMask "Ring the Bell" + Live BSC Snipe X-Ray)**: [https://openbell.sidecoo.com](https://openbell.sidecoo.com)
- **OpenFour Creator Launch Policy Wizard (`developer/frontend-style/`, Standard FCFS vs. OpenBell + live 57B Tags & Schemas)**: [`/preview/`](https://openbell.sidecoo.com/preview/)
- **Live Sandbox Signer Worker v5.3.0 (`90s` Guest Bell · 2 Labeled Demo Counterparties · Auto KMS Settle · Bond Reclaim · Live BSC Feed & X-Ray)**: [`https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev/health`](https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev/health) · [`/api/bsc-recent-launches`](https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev/api/bsc-recent-launches)
- **Upstream OpenFour Docs Contribution (`four-meme-community/openfour-docs`)**: [Issue `#5` — Slot-3 FHE Sealed-Opening `TradeModule` Audit & Integration Checklist](https://github.com/four-meme-community/openfour-docs/issues/5)
- **Slot-5 ZK Allowlist Composition Example (Zero `src/` Edits)**: [`examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol`](examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol) · [`test/Slot5AllowlistComposition.t.sol`](test/Slot5AllowlistComposition.t.sol)
- **Repository**: [https://github.com/sidecoo/openbell](https://github.com/sidecoo/openbell) · **Demo Video**: [https://youtu.be/hE65LFvisU4](https://youtu.be/hE65LFvisU4) · **X Thread (`@sidecoo_ai`)**: [https://x.com/sidecoo_ai/status/2136141727337722198](https://x.com/sidecoo_ai/status/2136141727337722198) · **Machine Index**: [`apps/web/public/llms.txt`](apps/web/public/llms.txt)
- **Official OpenFour Submit Pack (v6 synced · frozen `contractsGitRev: 63e81ce`)**: [`docs/openfour-submit-pack.json`](docs/openfour-submit-pack.json) · [`docs/OPENFOUR-BOOST-INTEGRATION.md`](docs/OPENFOUR-BOOST-INTEGRATION.md) · **CI**: [`.github/workflows/ci.yml`](.github/workflows/ci.yml)
- **Live Chain-97 Proofs (6 Receipts incl. 25-Order Live FHE Scale & Side-Channel + Controlled A/B Sniper Duel)**: [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json) · [`docs/ab-duel-chain97.json`](docs/ab-duel-chain97.json)
- **BSC Mainnet Counterfactual Replay (`234 / 9,367` N=20 Eligible Tokens) & Threat Model**: [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md) · [`THREAT-MODEL.md`](THREAT-MODEL.md) · [`visibility.json`](visibility.json) · [`evidence.json`](evidence.json)

> **Candid Pricing & Schedule Summary**:
> - **For cleared opening auctions (`EXECUTED`)**, intra-batch entry-ordering profit is zero: every winning bidder settles at the exact same uniform curve benchmark `C(T)/T` (`< 1` cWBNB unit ceiling rounding, `0` book dust, `presaleQuote = 0`). Two explicit boundaries are disclosed up front: **(1) `REFUNDING` fallback** — if an auction fails to clear (sub-quorum `<3` funded bids or timeout, including `OB-02` slot stuffing), `100%` of escrowed funds return and standard FCFS curve trading unlocks at the floor; **(2) post-open exit spread** — after the opening buy (`T <= 79` lots), public curve trading resumes at marginal spot price above `C(T)/T`, a spread shared equally by all winners at entry (quantified explicitly below).
> - **OpenFour Builder Challenge Schedule**: Submission deadline **`2027-01-13`** (final release lock target **`2027-01-12`**). All **10/10 Sourcify-verified Chain-97 v2 contracts (`6 exact_match + 4 match`)** remain frozen at `contractsGitRev: 63e81ce` with zero `src/` edits.

---

## 1. Controlled Chain-97 Same-Sniper A/B Duel (`docs/ab-duel-chain97.json`)

To prove OpenBell's price impact head-to-head, [`scripts/live-chain97/run-ab-duel.mjs`](scripts/live-chain97/run-ab-duel.mjs) ran the **exact same 4 automated testnet demo wallets** (1 sniper buying 20 lots + 3 retail buyers buying 10 lots each = **50 lots total**) across two identical `10B / 8B / 0.1 WBNB` launches on our Chain-97 developer-fork `OpenFourCore` (`0x9b5f...0f12`):

| Participant (Same Demo Wallets) | Lots | **Launch A · Standard FCFS (`#1778027615722`)** | **Launch B · OpenBell Sealed (`#9200002`)** |
|---|---:|---:|---:|
| **Pre-Open Sniper Direct `core.buy()`** | 20 | Executes immediately at floor (`0x88f88a...`) | **REVERTED (`OpeningClosed 0x44d31dfa`)** ([`0xb74680...`](https://testnet.bscscan.com/tx/0xb74680a22a155128f122b76ca2b3629ffdbb2ac6ed59cb12f71a3ee1677abf94)) |
| **Block-0 Sniper Bot** (`0x8be4...8059`) | 20 | **`395.77` cWBNB/lot** (`7,916` units) | **`602.65` cWBNB/lot** (`12,053` units, EIP-712 verified) |
| **Retail Buyer #1** (`0xDe8F...6AB0`) | 10 | `549.17` cWBNB/lot (`5,492` units) | **`602.70` cWBNB/lot** (`6,027` units, EIP-712 verified) |
| **Retail Buyer #2** (`0x2938...1670`) | 10 | `712.14` cWBNB/lot (`7,122` units) | **`602.60` cWBNB/lot** (`6,026` units, EIP-712 verified) |
| **Retail Buyer #3** (`0xa1DD...7721`) | 10 | **`960.28` cWBNB/lot** (`9,603` units) | **`602.60` cWBNB/lot** (`6,026` units, EIP-712 verified) |
| **Max / Min Entry Ratio** | 50 | **`2.426x`** (Retail avg **`+87.1%`** above sniper; `4,137` cWBNB sniper subsidy) | **`1.000x` (`0.00%` intra-batch spread)** · `k* = 7, T = 50`, `C(50) = 30,132` cWBNB (`602.64`/lot, `0 wei` diff) |
| **Post-Open Spot Lot 51 (Candid Boundary)** | +1 | `1,147` cWBNB/lot (`2.90x` spot-to-sniper-entry multiple: `1,147` vs `395.77` cWBNB/lot) | `1,147` cWBNB/lot (`1.90x` uniform benchmark — shared identically by all 4 winners) |

- **Primary Launch B BscScan Txs**: [`launch`](https://testnet.bscscan.com/tx/0x69e1a3527748fafc661f93fed9d7aafd2e876de4627ce7ef407bdffbc861ad6c) · [`sniper revert`](https://testnet.bscscan.com/tx/0xb74680a22a155128f122b76ca2b3629ffdbb2ac6ed59cb12f71a3ee1677abf94) · [`KMS #1 settle`](https://testnet.bscscan.com/tx/0xd70fa8ec8f0b190c6c613ec26fd7850acadafb061ea311dd9f077195660ab3a7) · [`KMS #2 unwrap`](https://testnet.bscscan.com/tx/0xdab8bb4b5ead907b9595574872f0e249ece3892255b01d449a4522b9e0e45ddc) · [`execute`](https://testnet.bscscan.com/tx/0x00daad1d0dcd6650dd96482bf5cf9264f4a93f6525f95876f6f092713dfd707d).

---

## 2. Live BSC Mainnet Snipe X-Ray & 3-Minute Zero-MetaMask "Ring the Bell"

1. **Live Snipe X-Ray + Live Mainnet Feed (Click Latest BSC Four.meme Launches or Paste ANY Token — Tab 2, `GET /api/bsc-recent-launches` & `GET /api/bsc-xray?token=0x...`)**:
   - **Live Mainnet Feed** automatically pulls the latest 8–10 freshly launched BSC Mainnet Four.meme `TokenManager2` tokens directly from recent blocks (`GET /api/bsc-recent-launches`, cached 90s with flagship fallback) so judges can click any live launch from today and immediately chart its first-20-block FCFS curve against OpenBell's flat `C(T)/T` uniform benchmark — alongside one-click presets for the **`4.775x` Flagship Snipe `0xdb08…4444`** (`43.8%` / `3.528 BNB` saved across 20 external buys), Dec 25 **`$4ZKORE`**, Dec 29 launch **`造浪`**, and Four.meme **`qBNB`** dual-security context (quote-agnostic ERC-7984 wrappers: `cWBNB`, `cBNC4`, or a future `cqBNB`). *(Read-only historical counterfactual replay on BSC Mainnet data; OpenBell contracts themselves run on Chain 97.)*
2. **3-Minute Zero-MetaMask "Ring the Bell" Full Loop (Tab 1 & Worker v5.3.0)**:
   - On-chain validators enforce `30 <= window <= 3600s`. Worker v5.3 defaults guest rounds to **`preparation = 30s, window = 90s`**:
     1. In-browser ephemeral testnet key claims `0.003 tBNB` (`POST /api/guest-drip`, edge best-effort per-isolate rate limiting + Cloudflare Cache API — non-global across PoPs) and attaches to a live `90s` `#9200002` book (`POST /api/guest-book`, which also sweeps expired `0.005 tBNB` launch bonds automatically).
     2. Wraps a **fixed public test amount (`0.0012 tBNB -> 1,200 cWBNB`, explicitly labeled in UI)**, encrypts your sealed bid in browser WASM (`@zama-fhe/sdk@3.9.2`), and broadcasts your real `submitBuy()` on Chain 97.
     3. Browser WASM encrypts 2 sealed bids bound to 2 explicitly labeled **`Demo Counterparty` automated testnet wallets** → `POST /api/guest-cobid` satisfies the `m = 3` clearing quorum on-chain.
     4. Frontend polls `POST /api/guest-settle` to run `clearStep × 6` → Zama Relayer v2 KMS #1 `settle` → `requestUnwrap` → KMS #2 `finalizeUnwrap` → `execute()` → `claim([0..2])` → automatic `0.005 tBNB` bond reclaim → **"3 Bidders, 1 Uniform Price"** finale card with 1-click **EIP-712 `userDecrypt`** of your private receipt (plus clearly labeled **Recorded Live Run Fallback** if Zama's testnet relayer stalls).
3. **Creator Launch Policy Wizard ([`/preview/`](https://openbell.sidecoo.com/preview/))**:
   - Styled with Four.meme's `developer/frontend-style/` (`tokens.css` + `base.css`). Toggle Standard FCFS (`#1778027615722`) vs. OpenBell BondingV1 (`#9200002`) & Stock4 Tax (`#9200003`), inspect live 128-byte ABI calldata & R5 SIH graduation timeline, and query live Chain-97 `OpenFourTools` 57B Tags & 6-slot schemas.

---

## 3. Live Chain-97 Receipt #6: 25 Real FHE Orders + On-Chain Side-Channel Proof

Executed live on BSC Testnet (Chain 97) against our **unmodified, 10/10 Sourcify-verified v2 contracts** and real ERC-7984 `cWBNB` ([`scripts/live-chain97/run-v6-scale25.mjs`](scripts/live-chain97/run-v6-scale25.mjs) → `receipt6_live25OrderScaleAndSideChannel` in [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json)):

- **Book**: [`0x2f02f96f15C0EF7F831bDb044809088D787dEBfE`](https://testnet.bscscan.com/address/0x2f02f96f15C0EF7F831bDb044809088D787dEBfE) · **Token**: [`0x1d3DaA5fb37E88aC92f2eB8Bab08b2345fa68276`](https://testnet.bscscan.com/address/0x1d3DaA5fb37E88aC92f2eB8Bab08b2345fa68276) · **Scope**: 25 automated testnet demo wallets (`23` funded across `q = 1..2, L = 0..15` + `2` unfunded ghost bids `q = 40 @ L31` & `q = 0 @ L0`).
- **Live On-Chain Gas & Event-Log Side-Channel Result (25 Real Chain-97 Txs)**:
  - `gasUsed`: min **`5,836,376`** (cold-slot order `#0`), max **`5,919,779`**, avg **`5,915,403`**, total 25-tx cold+warm spread **`83,403` gas (`1.429%`)**.
  - **Warm-slot funded vs. unfunded ghost disclosure**: Funded warm-slot orders **`#1..#22`** (`5,919,707–5,919,779`) span only **`72` gas (`0.0012%`)**. Across **all 24 warm-slot orders `#1..#24`** (including the 2 unfunded ghost bids `#23/#24` at `5,906,918–5,906,930`), the spread is **`12,861` gas (`0.217%`)** because wallets that have never held `cWBNB` execute the zero-balance `cWBNB` path (`~12.8k` gas lower; whether a wallet holds a non-zero `cWBNB` handle is already publicly visible via `confidentialBalanceOf`).
  - **100% Identical Event Logs**: Every single order (including both unfunded ghost bids) emitted exactly **`1` `OpeningBook` log (`32 B`) + `1` `cWBNB` log (`0 B` data, 3 topics)**.
- **Clearing, Claims & EIP-712 Verification**:
  - 6-step `clearStep` (`14,729,044` gas total) → KMS #1 [`settle`](https://testnet.bscscan.com/tx/0xdac734625cf2c13a8ab3094473ac48b23e9eed720a5248dabb9252b00cfd8e0e) (`4.3s`, **`k* = 3, T = 24` lots**) → KMS #2 [`finalizeUnwrap`](https://testnet.bscscan.com/tx/0x5c0ddc8a03c52995f1aee5acc896cf954488f9327faad7f606e32fa60efd331f) (`9.2s`) → [`execute`](https://testnet.bscscan.com/tx/0x34251af88261e86136039addc05ff9e11989f258ccfa1f3d2bedf528bf4e7b1d) (`spentWei = 9,954,007,884,362,679`, **`9,955` cWBNB = `414.79` cWBNB/lot**, `0 wei` discrepancy) → **25/25 individual `prepareClaim + claim([i])` confirmed**.
  - **EIP-712 `userDecrypt` spot checks**: Funded winners `orderId=2 (1@L15)` → `fill=1, pay=415`; `orderId=4 (2@L8)` → `fill=2, pay=829`; Unfunded Ghost Max-Cap `orderId=23 (40@L31)` → **`fill=0, pay=0`**; Unfunded Dummy `orderId=24 (0@L0)` → **`fill=0, pay=0`**.

### Local Foundry Side-Channel & 50-Order Scale Benchmark (`test/SideChannelAndScale.t.sol`)

| Secret Order Profile (`submitBuy`) | Plaintext Input | EVM Gas Used | Tx HCU | Max Handle Depth | `OpeningBook` Logs | `cWBNB` Logs |
|---|---|---:|---:|---:|---|---|
| **Min Low-Tier Bid** | `q = 1, L = 0` | `6,436,033` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |
| **Max Cap Top-Tier Bid** | `q = 79, L = 31` | `6,436,398` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |
| **Mid-Book Bid** | `q = 10, L = 15` | `6,436,846` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |
| **Dummy Zero-Quantity Bid** | `q = 0, L = 0` | `6,437,223` | **`12,712,152`** | **`1,665,000`** | `1` log (`32 B`) | `1` log (`0 B` data, 3 topics) |

- Local 50-order batch (`48` funded + `2` ghost bids) cleared **`k* = 16, T = 68` lots** in 6 `clearStep` calls (`16,105,641` gas, peak `14,713,032` HCU / `920,000` depth — strictly `O(K)`) with `50/50` claims and `0` book dust.

---

## 4. Four.meme Track Judge Rubric Quick Map (30 / 25 / 20 / 15 / 10)

| Weight | Judging Criterion | Direct Proof in OpenBell | Instant Verification / Link |
| :---: |---|---|---|
| **30%** | **Privacy & Threat Model** | 9-fact × 8-actor selective visibility matrix (100% parity with `visibility.json`), Zama fhEVM encrypted `(q, L)` & ERC-7984 escrow (`cWBNB` / `cBNC4`), non-clearing `DL_k` never decrypted, `disclose()` ACL proof (`owner=true, auditor=true, stranger=false`), live 25-order & local 50-order gas/log side-channel proofs, candid `m = 3` quorum, `REFUNDING` fallback & post-open exit-spread disclosures. | [`THREAT-MODEL.md`](THREAT-MODEL.md) · [`visibility.json`](visibility.json) · Receipts #4 & #6 in [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json) |
| **25%** | **Ecosystem Fit (OpenFour & Four.meme)** | Dual live OpenFour Presets on our **Chain-97 developer fork** (`#9200002` BondingV1 `cWBNB` + `#9200003` Stock4 Tax `cBNC4` + sandbox SIH graduation in Receipt #5), 128-byte `moduleEncodeSchema()` v2, `ITagDescriptor`, official `frontend-style` `/preview/` Creator Launch Policy Wizard with live 57B Tag & Schema decoder, dual-chain official `OpenFourCore` fork tests (Chain 97 + Chain 56), upstream [`four-meme-community/openfour-docs#5`](https://github.com/four-meme-community/openfour-docs/issues/5) audit checklist contribution, runnable Slot-5 ZK allowlist composition (`examples/slot5-zk-allowlist/`), and Live BSC Mainnet Four.meme Feed + Snipe X-Ray. | [`docs/openfour-submit-pack.json`](docs/openfour-submit-pack.json) · [`openfour-docs#5`](https://github.com/four-meme-community/openfour-docs/issues/5) · [`examples/slot5-zk-allowlist/`](examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol) · [`/preview/`](https://openbell.sidecoo.com/preview/) |
| **20%** | **Innovation** | A 32-tier FHE uniform-price opening call auction over OpenFour bonding & Stock4 curves with `0 wei` exact-output settlement, telescoping ceiling payments (`0` dust), `Policy.CAP = 79` anti-premature-migration bound, controlled Chain-97 Same-Sniper A/B Duel (`2.426x` → `1.000x`), and empirical BSC Mainnet replay (`234 / 9,367` N=20 eligible tokens). | [`src/OpeningBook.sol`](src/OpeningBook.sol) · [`docs/ab-duel-chain97.json`](docs/ab-duel-chain97.json) · [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md) |
| **15%** | **Execution, Tests & Security** | **10/10 Sourcify verified (`6 exact_match + 4 match`)** frozen Chain-97 v2 contracts, **6 live Chain-97 receipts** (incl. Stock4 3% tax + SIH graduation & live 25-order FHE scale), **52/52** offline Foundry tests (47 core unit/fuzz/side-channel/50-order scale + 5 Slot-5 ZK allowlist composition), **10/10** strict fail-closed mutants killed, dual-chain official Core fork tests, `OB-03` closed (`expectedPayer`), peak `14.71M` HCU / `2.88M` depth. | `forge test --no-match-path "test/*.fork.sol"` · [`test/Slot5AllowlistComposition.t.sol`](test/Slot5AllowlistComposition.t.sol) · [`test/SideChannelAndScale.t.sol`](test/SideChannelAndScale.t.sol) · `node script/mutate.cjs` |
| **10%** | **UX & Judge Live Flow** | **Zero-MetaMask 3-Min "Ring the Bell" Full Loop** (ephemeral wallet + `0.003 tBNB` drip → `90s` book → WASM FHE `submitBuy` → 2 labeled Demo Counterparties → auto KMS settle/execute/claim → EIP-712 decrypt + Recorded Live Run Fallback), **Live Snipe X-Ray** (any BSC Mainnet Four.meme token in `<2s`), streamlined 3-tab console, and `/preview/` Creator Policy Wizard. | [`https://openbell.sidecoo.com`](https://openbell.sidecoo.com) · [`workers/sandbox-signer/`](workers/sandbox-signer/src/index.ts) · [`scripts/openbell-demo.mjs`](scripts/openbell-demo.mjs) |

---

## 5. Landscape Comparison (Verified `2026-12-30` — Four.meme Track Approaches)

Different Four.meme track projects tackle distinct layers of launch privacy (snapshot verified from public repos as of **`2026-12-30`**):

| Project (2026-12-30 Snapshot) | Core Privacy Mechanism | Eliminates FCFS Opening Price Spread? | OpenFour Hub Integration & Stock4 Tax | Live On-Chain / Mainnet Proof |
|---|---|---|---|---|
| **OpenBell (v6, Ours)** | **Zama fhEVM** 32-tier uniform-price opening call (`C(T)/T`, single-phase blind clearing) | **Yes (cleared batch = `0%` entry spread)**; `REFUNDING` & exit spread candidly disclosed | **Dual Presets** (`#9200002` BondingV1 + `#9200003` **Stock4 Tax + SIH graduation**), 128B Schema, `/preview/` Wizard, dual-chain official Core fork | **6 live Chain-97 receipts** (incl. **25-order live FHE scale** + Stock4 SIH + **A/B Sniper Duel**) + Live BSC Mainnet X-Ray + `234 / 9,367` replay |
| **Encore** (`sontrh/encore`) | Creator ZK track-record proof + drand time-locked identity reveal | No — solves creator reputation/identity; curve opening remains FCFS | Slot-5 `EncoreModule` + custom OpenFour fork preset + dual-chain fork; no Stock4 Tax | 4.1M PCS V2 pools scanned (404 surviving tokens) + browser EVM `/rehearsal` game |
| **Receipts** (`KingClaszzz/receipts`) | ZK whitelist from Dec BSC trading history for early opening lane | Partial — gates lane eligibility, but buys inside the lane remain FCFS | Slot-3 + Slot-5 + `PresetValidator` + mainnet Core state-override lab; no Stock4 Tax | 3,304 bot-filtered Dec BSC wallets + arbitrary Dec token checker |
| **Clean Lane** (`mumuAP/clean-lane-fourmeme`) | ZK Association Set (ASP) for 1% low-fee launch lane (1% supply cap) | No — discounts fees for clean wallets; curve ordering remains FCFS | Slot-3 + Slot-5 + 6-slot `PresetValidator`; no Stock4 Tax | 4/4 Sourcify, Attack & Cheating Lab, Chain-97 `IndependentLaneLab` |
| **HushBook** (`Makabeez/hushbook`) | Zama fhEVM uniform-price sale + full-curve buyout rail | Yes inside its auction; buys out 100% curve (no post-open curve) | External `OpenFourRail` (no `TradeModule` / `PresetValidator`, no Stock4, Mock cUSDC) | 25-order BSC Testnet FHE stress test (Mock cUSDC) |
| **Sealed Calls** (`jamesOPJ/sealed-calls`) | Zama fhEVM encrypted token calls with automatic BNB refund on wrong call | N/A — social trading calls rather than launch pricing | External `SealedCalls` + centralized `PriceBook` relayer (no OpenFour Hub modules) | Live BSC Mainnet Four.meme price feeds + zero-wallet browser demo |
| **CipherRaise** (`anhquan075/cipherraise`) | Zama fhEVM encrypted crowdfund (Flap-focused + OpenFour adapter) | No 32-tier price discovery on OpenFour adapter (fixed crowdfund buyout) | OpenFour adapter without `PresetValidator` or Stock4 Tax | 25 testnet rounds (primarily Flap) + 6-min `/guest` walkthrough |

---

## 6. Shared `callbook` Engine vs. OpenBell Dedicated Contributions

OpenBell reuses the sibling `callbook` FHE clearing engine via `remappings.txt` with **zero edits** to `callbook` source files. The exact boundary of reused vs. dedicated OpenBell engineering is:

| Layer | Reused Sibling `callbook` Engine (Zero Edits) | OpenBell Dedicated Four.meme / OpenFour Engineering |
|---|---|---|
| **Core Smart Contracts** | Generic `LaunchBook` / `CallbookBook` encrypted 32-level batch clearing & claim state machine | All 10 OpenBell contracts (`OpeningAuction`, `OpeningLauncher`, dual immutable `OpeningBook` BondingV1 & Stock4 profiles, `LotWrapper`, `OpenFour.sol` exact-output/tax/FeeRouter math, `SealedOpenTradeModule`, `SealedOpenStock4TradeModule`, `SealedOpenPresetValidator`, `SealedOpenStock4Validator`, `ConfidentialWBNB`, `ConfidentialBNC4`) |
| **OpenFour Curve & Tax Integration** | None (curve-agnostic) | Exact `0 wei` OpenFour `BondingCurveModule` + `Stock4TaxToken` (`1%–10%` buy/sell tax) settlement, `Policy.CAP = 79` anti-premature-migration guard, `rateHolder == 0` / `ForwardVault` traps blocked, `OB-03` 128-byte `expectedPayer` binding, `ITagDescriptor` + 6-slot schemas, dual-chain official `OpenFourCore` fork tests (`Chain 97` & `Chain 56`) |
| **Empirical Data, Worker & UX** | None | 72h `9,367`-token BSC Mainnet study (`234` N=20 replay cohort), Live BSC Mainnet Recent Launches Feed (`GET /api/bsc-recent-launches`) & Snipe X-Ray (`GET /api/bsc-xray`), Controlled Chain-97 A/B Sniper Duel, 25-order Live Chain-97 Receipt #6, Worker v5.3 (`90s` guest bell + per-round funded Demo Counterparty co-bidding + auto KMS settle + verified bond reclaim), runnable Slot-5 ZK allowlist composer (`examples/slot5-zk-allowlist/`), 3-tab Web Console, and `/preview/` Creator Launch Policy Wizard |

---

## 7. Empirical Mainnet Grounding (`234 / 9,367` Eligible Replay, `$4ZKORE` & BSC PBS)

Across a 72-hour BSC Mainnet measurement scanning **9,367** new four.meme tokens (`7,313` BNB-quoted, [`docs/BSC-SNIPER-DATA.md`](docs/BSC-SNIPER-DATA.md) & [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md)):

| Window | Eligible Multi-Buy Tokens (of 9,367 Scanned) | Opening Volume | Historical Ordering Rent (Extra Paid Above Uniform `C(T)/T`) | Rent % of Volume | External / Dev Price Ratio (P50 / Max) |
|---|---:|---:|---:|---:|---:|
| **Block 0 (`N = 0`)** | 101 | 112.93 BNB | **6.28 BNB** | **5.57%** | `1.148x` / `2.332x` |
| **Blocks 0–3 (`N = 3`)** | 163 | 215.51 BNB | **14.31 BNB** | **6.64%** | `1.148x` / `2.332x` |
| **Blocks 0–20 (`N = 20`)** | **234** | 327.85 BNB | **26.36 BNB** | **8.04%** | `1.116x` / `3.033x` |
| **Blocks 0–40 (`N = 40`)** | 303 | 394.87 BNB | **34.46 BNB** | **8.73%** | `1.092x` / `3.113x` |

- **65.6%** of creators bought inside their own creation transaction at curve floor `p_0` before any external wallet could react.
- **Why Wallet Privacy Alone Isn't Enough (`$4ZKORE`, Dec 25, 2026)**: On OpenFour Mainnet ([`0x8f62231967e84fffb7025fda779c4f85b202ffff`](https://bscscan.com/token/0x8f62231967e84fffb7025fda779c4f85b202ffff)), `$4ZKORE` used wallet-hiding `PrivacyNote` — yet because the opening curve remained FCFS, 20 linked wallets bought **`51.0%` (`509.99M` tokens)** of total supply at creation block 0 and subsequently dumped **`83.36%` of that bundled supply (`425.13M` tokens, `42.51%` of `1B` total supply)** for **`73.28 ZEC` (`~128 BNB` / `$60.5k`)**. All 20 buys in the first 20 blocks were bundled dev/block-0 buys (`externalLaterBuys = 0`, `3.875x` FCFS spread; late-buyer savings is `N/A`).
- **Flagship Mainnet External-Buyer Replay (`0xdb08af50f5616c22d7e79a70fe24320b91684444`, `N = 20`)**: 1 creator floor buy + **20 empirical external buys** — `4.775x` max/min ratio, external buyers averaged **`3.033x → 1.000x`** vs. creator floor, saving **`43.8%`** / **`3.528 BNB`** ordering rent (`N = 20`; grows to `3.775 BNB` at `N = 40`). All Top-20 verified launches are inspectable in `CounterfactualPanel`.
- **Academic & Security Corroboration**:
  - **Wang et al. (2026) (`arXiv:2602.15395`)** — *"MEV in Binance Builder"*: documents that two whitelisted BSC PBS builders (`48Club` and `Blockrazor`) produce **`>87%`** of BSC blocks and capture **`>90%`** of MEV, explaining why public FCFS surcharges cannot beat private builder bundles.
  - **Alpos, Heimbach, Nayak & Wadhwa (2026) (`arXiv:2606.14939v1`)** — *"Censorship-Resistant Sealed-Bid Auctions on Blockchains"*: formalizes commit-reveal's **last-revealer abort / free-option attack** and permanent bid exposure; OpenBell removes the reveal phase entirely via single-phase Zama fhEVM clearing (see [`THREAT-MODEL.md`](THREAT-MODEL.md) §7).
  - **Szwajcok et al. (2026), ACM CCS (`arXiv:2609.10246`)** & **Gafarov (2026) (`arXiv:2610.39458`)**: cross-chain empirical corroboration on pump.fun launchpad manipulation and fast-wallet floor monopolies.
  - **Sybil & External ZK Allowlist Composition (Runnable Slot-5 Reference)**: `m = 3` is a clearing quorum, not a Sybil-resistant anonymity set. OpenBell keeps eligibility orthogonal so an upstream ZK allowlist / per-nullifier Sybil cap composes cleanly with Slot-3 sealed uniform clearing on the same OpenFour token — demonstrated end-to-end without touching frozen `src/` bytecode in [`examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol`](examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol) and verified in [`test/Slot5AllowlistComposition.t.sol`](test/Slot5AllowlistComposition.t.sol).
  - **Why Official `antiSniper` Is Disabled (`antiSniperEnabled == false`)**: Built-in `antiSniper` surcharges remain FCFS, still allow creator `presaleQuote` at `p_0`, and break `vault.totalRaised()` / `C(t)/t` monotonicity.

---

## 8. Live BSC Testnet (Chain 97) Deployment — 10/10 Sourcify Verified (`6 exact_match + 4 match`)

- **Explicit scope disclosure**: The live Chain-97 OpenFour Core, Registry, Tools, and Stock4 Shared Inventory Hook (SIH) proxies are **developer-fork sandbox instances** owned by our v2 deployer (`0x7C8a3Bdc22B57B1A595adFE49E2B2242584cC97a`). No mainnet deployment has been made. Official Four.meme Registry listing requires independent audit and Four.meme governance approval.
- **Official OpenFour Core compatibility**: Verified directly against official Four.meme **Chain-97** (`0xd6DA...85Db`) and **Chain-56 BSC Mainnet** (`0xebe7...7f3`) Core & Registry bytecode in [`test/OfficialCore.fork.sol`](test/OfficialCore.fork.sol) (simulated governance owner in local fork; Mainnet Chain 56 verifies registration, `ITagDescriptor`, `ModuleEncodeSchema`, and fail-closed gating only, not Mainnet FHE).

| Contract | Live Address (Chain 97) | Role / Preset | Sourcify |
|---|---|---|---|
| Developer Fork `OpenFourRegistry` | `0x8CBA800d6b19C9e6165839b319d485d4662B9C58` | Presets `#9200002` & `#9200003` active | Upstream proxy |
| Developer Fork `OpenFourCore` | `0x9b5f27951CE989deE426aC236f0d8880F7280f12` | Core trading & graduation | Upstream proxy |
| Developer Fork `OpenFourTools` | `0xEd9f5D7570b8c6d5927AFdd38b57Fbc5d7e8e532` | Live `getPresetEncodeSchemas` & 57-byte tags | Upstream proxy |
| Developer Fork Sandbox `Stock4SihManager` | `0xd6A7De21afdB5ce8479329dAa50B45e1cFCF3e5a` | Sandbox PancakeSwap Infinity SIH graduation | Upstream proxy |
| `OpeningAuction` | `0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F` | Admin-free dual-profile registry (BondingV1 + Stock4, `25,528 B` initcode) | `match` |
| `OpeningLauncher` | `0x469e7730A3Ea1d2b36d21dD97c0F8F7307E76b74` | Atomic `createToken + register`, enforces `expectedPayer == msg.sender` (`OB-03` closed) | `match` |
| `OpeningBook` (BondingV1 impl) | `0x665729ed1b8B7DebEFB6337478ff429Df710f6f4` | Pure-`immutable` clone impl (`WBNB`, 100M lot, cap 79, `TIMEOUT = 1800s`, `23,107 B`) | `match` |
| `OpeningBook` (Stock4 impl) | `0x4DC319A3E18F47Bb23DFC589A4877267FB7e2851` | Pure-`immutable` clone impl (`BNC4`, 10M lot, cap 79, `TIMEOUT = 1800s`, `23,107 B`) | `match` |
| `ConfidentialWBNB` (`cWBNB`) | `0x041021fed78108e845321156f9108B1301040fCf` | ERC-7984 wrapper over Chain-97 WBNB (`rate = 1e12`) | `exact_match` |
| `ConfidentialBNC4` (`cBNC4`) | `0xA6687b026604bE5773B2E30568dd50AD87Dc3Ff1` | ERC-7984 wrapper over Chain-97 BNC4 (`rate = 1e12`) | `exact_match` |
| `SealedOpenTradeModule` | `0x413a0C6b9Caa23aC0aF76597A3Fd6aEb438AdF1C` | `module.trade.sealed_open` v2.0.0 (4-field 128-byte schema) | `exact_match` |
| `SealedOpenPresetValidator` | `0x5519D6B557FC6CeC588CAbC46B52df63ce17B992` | Preset `#9200002` validator | `exact_match` |
| `SealedOpenStock4TradeModule` | `0x2Dd7666fd2A1c85a8FAF2B6Cce9118EA9B93C0e0` | `module.trade.sealed_open_stock4` v2.0.0 (fail-closed gate + Stock4 buy/sell `FeeTier`) | `exact_match` |
| `SealedOpenStock4Validator` | `0x82b618278e33A51a7AD48681f8Fe4Ea96AE45c4f` | Preset `#9200003` validator (blocks empty `tokenParams`, `ForwardVault`, contract founder, `rateHolder > 0`) | `exact_match` |

---

## 9. Reproduction Steps

```bash
# 1. Offline Foundry suite (52 tests: Gate, Opening, Differential 200-run fuzz, Side-Channel & 50-Order Scale, Slot-5 ZK Allowlist Composition)
forge test --no-match-path "test/*.fork.sol"

# 2. Strict 10-mutant suite (fail-closed kill check: requires failingTests > 0)
node script/mutate.cjs

# 3. Dual-chain OFFICIAL Four.meme OpenFour Core & Registry fork verification (Chain 97 + Chain 56)
forge test --match-path "test/OfficialCore.fork.sol" -vv

# 4. Web Console (TypeScript strict check, Vitest suite, production bundle + /preview/)
cd apps/web && npm install && npm run typecheck && npm test && npm run build

# 5. Live Chain-97 Judge CLI, A/B Sniper Duel, 25-Order Scale Receipt #6 & 3-Min Guest Loop Verifier
cd scripts && npm install
node openbell-demo.mjs --key 0x<your-bsc-testnet-key> --signer-url https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev
node live-chain97/run-ab-duel.mjs
node live-chain97/run-v6-scale25.mjs
node live-chain97/verify-guest-loop.mjs
```

## License

MIT — see [`LICENSE`](LICENSE) (`Copyright (c) 2026 sidecoo`).
