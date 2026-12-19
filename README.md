# OpenBell v2

Encrypted opening call auction for OpenFour (`four.meme`) bonding-curve and Stock4 Tax launches on BNB Smart Chain (**BNB Chain Privacy Hackathon — Four.meme Track: Private Moves, Public Memes**).

- **Live Web Console**: [https://openbell.sidecoo.com](https://openbell.sidecoo.com) · **Official OpenFour Reference Review UI**: [`/preview`](https://openbell.sidecoo.com/preview)
- **Repository**: [https://github.com/sidecoo/openbell](https://github.com/sidecoo/openbell) · **Agent Index**: [`apps/web/public/llms.txt`](apps/web/public/llms.txt)
- **Official OpenFour Submit Pack**: [`docs/openfour-submit-pack.json`](docs/openfour-submit-pack.json) · [`docs/OPENFOUR-BOOST-INTEGRATION.md`](docs/OPENFOUR-BOOST-INTEGRATION.md)
- **Live Chain-97 v2 Receipts (5 scenarios)**: [`docs/live-proofs-chain97.json`](docs/live-proofs-chain97.json)
- **9,367-Token Mainnet Counterfactual Replay**: [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md) · [`docs/counterfactual-replay.json`](docs/counterfactual-replay.json)
- **Threat Model & Selective Visibility**: [`THREAT-MODEL.md`](THREAT-MODEL.md) · [`visibility.json`](visibility.json)
- **Verification Evidence**: [`evidence.json`](evidence.json) · [`docs/REDTEAM-REPORT.md`](docs/REDTEAM-REPORT.md) · [`docs/DECISIONS.md`](docs/DECISIONS.md)

---

## Target Users, Problem & 9,367-Token Counterfactual Evidence

OpenBell targets **token creators** and **early retail buyers** launching on OpenFour (`four.meme`) bonding curves who want fair uniform opening price discovery without creator block-0 self-buy asymmetry or early-block sniper front-running.

Across a 72-hour BSC Mainnet measurement of **9,367** new four.meme tokens (`7,313` BNB-quoted, [`docs/BSC-SNIPER-DATA.md`](docs/BSC-SNIPER-DATA.md) & [`docs/COUNTERFACTUAL-REPLAY.md`](docs/COUNTERFACTUAL-REPLAY.md)):

| Window | Eligible Tokens | Opening Volume | Historical Ordering Rent (Extra Paid Above Uniform `C(T)/T`) | Rent % of Volume | External / Dev Price Ratio (P50 / Max) |
|---|---:|---:|---:|---:|---:|
| **Block 0 (`N = 0`)** | 101 | 112.93 BNB | **6.28 BNB** | **5.57%** | `1.148x` / `2.332x` |
| **Blocks 0–20 (`N = 20`)** | 234 | 327.85 BNB | **26.36 BNB** | **8.04%** | `1.116x` / `3.033x` |
| **Blocks 0–40 (`N = 40`)** | 303 | 394.87 BNB | **34.46 BNB** | **8.73%** | `1.092x` / `3.113x` |

- **65.6%** of creators bought inside their own creation transaction at curve floor `p_0` before any external wallet could react.
- Flagship real token (`0xdb08af50f5616c22d7e79a70fe24320b91684444`, `N = 20`): max/min entry price ratio was **`4.775x`** (`3.033x` external/dev, `3.528 BNB` creator subsidy).
- Under OpenBell, **the price spread among winning auction participants is 0% (uniform `C(T)/T`) and block-0 ordering profit structurally disappears**. Post-open public curve buyers continue along the standard OpenFour bonding curve from lot `T + 1`.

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

## Live BSC Testnet (Chain 97) v2 Deployment — 10/10 Sourcify Verified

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

## Architecture Highlights (v2 Upgrade)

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
node openbell-demo.mjs --key 0x<your-bsc-testnet-private-key> --signer-url <sandbox-signer-url>
```

Executes atomic launch (`#9200002`) → 3 encrypted bids → 6-step clearing → Zama Relayer v2 KMS `settle` + `finalizeUnwrap` → `execute` (`OpenFourCore.buy`) → single-order `claim([0])` → `LotWrapper.unwrap` → `OpenFourCore.sell` → launch bond `withdraw` → structured JSON receipt.

### 2. Smart Contracts, Mutation Testing & Dual-Chain Official Fork Suite

```bash
# Offline unit, OpenFour checklist, Stock4 invariants, OB-03, HCU & 200-run fuzz (45 tests)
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
