# SealedOpen 2.0.0 / 3.0.0 (OpenBell v7 · Frozen v2 `63e81ce` + Add-On v3 `#9200004`)

OpenFour developer guide §24 · Four.meme OpenFour Builder Challenge (**deadline `2027-01-13`**, target lock `2027-01-12`) · BSC testnet, chain 97 (plus live BSC Mainnet Official Core `eth_call` state-override attack lab & dual-chain official Core fork verification on Chain 97 & BSC Mainnet Chain 56)

| Submission field | Value |
| --- | --- |
| Frozen v2 contract source commit (`src/`) | `63e81cefec2c7dc082642a3a2f1e9248736bbba0` (10/10 Sourcify verified: 6 `exact_match` + 4 `match`; zero edits to `src/`) |
| Add-on v3 contracts (`v3/`, `#9200004`) | 7/7 Sourcify verified (`4 exact_match + 3 match`): `HonkVerifier` `0xd175…FBf9`, `BidPass` `0x8085…3109`, `OpeningBookV3` `0xE2Da…34ed`, `OpeningAuctionV3` `0xE8C9…68F8`, `OpeningLauncherV3` `0xF34f…6856`, `SealedOpenV3TradeModule` `0xa104…9DDc`, `SealedOpenV3PresetValidator` `0xE706…C538` |
| Developer-owned fork Registry (Chain 97) | `0x8CBA800d6b19C9e6165839b319d485d4662B9C58` (block `149391057`) |
| Developer-owned fork Core (Chain 97) | `0x9b5f27951CE989deE426aC236f0d8880F7280f12` (with Sandbox SIH Manager `0xd6A7De21afdB5ce8479329dAa50B45e1cFCF3e5a` & Hook `0xcBcaa06d9C1AbE132cF2972e0B930C40b3B6c83B`) |
| Preset IDs | `9200002` (`SealedOpen` BondingV1 WBNB), `9200003` (`SealedOpenStock4` Stock4 Tax BNC4 + Sandbox SIH), & `9200004` (`SealedOpenZkVested` Noir 1.0 UltraHonk ZK `BidPass` + Linear `VestingLotWrapper` on BondingV1 WBNB) |
| Machine-readable submit pack | [docs/openfour-submit-pack.json](openfour-submit-pack.json) (`kind: "openfour-submit-pack"`, `version: "1"`, generated via live Chain-97 `OpenFourTools`) |
| Preset definitions | [openfour/presets/sealedopen.json](../openfour/presets/sealedopen.json) & [openfour/presets/sealedopen-stock4.json](../openfour/presets/sealedopen-stock4.json) |
| Official-style review preview | [apps/openfour-preview/index.html](../apps/openfour-preview/index.html) (served at `/preview/`) |
| BondingV1 Trade implementation | [SealedOpenTradeModule](../src/SealedOpenTradeModule.sol) · `0x413a0C6b9Caa23aC0aF76597A3Fd6aEb438AdF1C` (Sourcify `exact_match`) |
| BondingV1 Validator | [SealedOpenPresetValidator](../src/SealedOpenPresetValidator.sol) · `0x5519D6B557FC6CeC588CAbC46B52df63ce17B992` (Sourcify `exact_match`) |
| Stock4 Trade implementation | [SealedOpenStock4TradeModule](../src/SealedOpenStock4TradeModule.sol) · `0x2Dd7666fd2A1c85a8FAF2B6Cce9118EA9B93C0e0` (Sourcify `exact_match`) |
| Stock4 Validator | [SealedOpenStock4Validator](../src/SealedOpenStock4Validator.sol) · `0x82b618278e33A51a7AD48681f8Fe4Ea96AE45c4f` (Sourcify `exact_match`) |
| OpeningAuction / Launcher | `0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F` / `0x469e7730A3Ea1d2b36d21dD97c0F8F7307E76b74` (Sourcify `match`) |
| Dual Pure-Immutable Book Impls | BondingV1 `0x665729ed1b8B7DebEFB6337478ff429Df710f6f4` (`match`) · Stock4 `0x4DC319A3E18F47Bb23DFC589A4877267FB7e2851` (`match`) |
| Confidential Quote Wrappers | `ConfidentialWBNB` (`cWBNB`) `0x041021fed78108e845321156f9108B1301040fCf` (`exact_match`) · `ConfidentialBNC4` (`cBNC4`) `0xA6687b026604bE5773B2E30568dd50AD87Dc3Ff1` (`exact_match`) |
| Upstream OpenFour docs contribution | [`four-meme-community/openfour-docs#5`](https://github.com/four-meme-community/openfour-docs/issues/5) — Slot-3 FHE Sealed-Opening `TradeModule` audit & integration checklist proposal |
| Slot-5 simulated reference (non-ZK) | [`examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol`](../examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol) · [`test/Slot5AllowlistComposition.t.sol`](../test/Slot5AllowlistComposition.t.sol) — simulated `MiniOpenFourCore` post-open Slot-5 reference (frozen v2 Presets `#9200002/#9200003` enforce `customData == address(0)`). Real deployed Noir UltraHonk ZK allowlist runs in Preset `#9200004` (`v3/`). |
| Review status | Live on developer-owned BSC Testnet fork (17/17 Sourcify verified: 10 frozen v2 + 7 add-on v3 `#9200004`) + 6 live Chain-97 receipts (incl. 25-order FHE scale) + 20-wallet `#9200002` vs `#9200004` A/B duel + 220-vector live BSC Mainnet Official Core `eth_call` state-override attack lab (`npm run attack:mainnet`) + 10/10 strict mutants killed. Independent audit, partner approval and official Registry listing remain outstanding. |

The launch collects encrypted quantity and limit orders during a timed call auction. An isolated book buys the clearing volume from the curve in a single specified-amount purchase. On a cleared auction (`EXECUTED`), successful participants share its uniform benchmark cost `C(T)/T` (0% intra-batch entry spread, `< 1` quote unit telescoping rounding), eliminating entry-ordering profit inside the batch. Ordinary curve trading then resumes from lot `T + 1`. A failed launch (`REFUNDING`) releases the gate back to normal FCFS trading and returns 100% of escrow through the book's refund path. Reviewers should confirm whether the official Registry permits a trade slot to read an external auction by `staticcall` (see §Slot-5 Pure-Core Fallback below).

## Composition

### Preset `#9200002` — BondingV1 (`SealedOpen 2.0.0`)

| Slot | Implementation | Descriptor tag |
| --- | --- | --- |
| ERC-20 | OpenFourToken | `token.standard` |
| Token · 0 | StandardTokenModule | `module.token.standard` |
| Vault · 1 | StandardVault | `module.vault.standard` |
| Curve · 2 | BondingCurveModule | `module.curve.bonding` |
| Trade · 3 | SealedOpenTradeModule | `module.trade.sealed_open` |
| Migrate · 4 | BondingMigrateModule | `module.migrate.bonding` |
| Custom data · 5 | Empty | Zero ID |

### Preset `#9200003` — Stock4 Tax (`SealedOpenStock4 2.0.0`)

| Slot | Implementation | Descriptor tag |
| --- | --- | --- |
| ERC-20 | Stock4TaxToken | `token.tax_stock` |
| Token · 0 | Stock4TaxTokenModule | `module.token.tax_stock` |
| Vault · 1 | TaxBondingVault | `module.vault.tax_bonding` |
| Curve · 2 | BondingCurveModule | `module.curve.bonding` |
| Trade · 3 | SealedOpenStock4TradeModule | `module.trade.sealed_open_stock4` |
| Migrate · 4 | PancakeSwapV4SihMigrateModule | `module.migrate.bonding_tax_pcs_sih` |
| Custom data · 5 | Empty | Zero ID |

### Preset `#9200004` — Noir ZK Allowlist + Linear Vesting (`SealedOpenZkVested 3.0.0`, `v3/`)

| Slot | Implementation | Descriptor tag |
| --- | --- | --- |
| ERC-20 | OpenFourToken | `token.standard` |
| Token · 0 | StandardTokenModule | `module.token.standard` |
| Vault · 1 | StandardVault | `module.vault.standard` |
| Curve · 2 | BondingCurveModule | `module.curve.bonding` |
| Trade · 3 | `SealedOpenV3TradeModule` (`0xa104…9DDc`, `v3/`) | `module.trade.sealed_open_zk_vested` (`0x7c669d69f39c31f3`) |
| Migrate · 4 | BondingMigrateModule | `module.migrate.bonding` |
| Custom data · 5 | Empty (ZK gate verified externally via `BidPass.sol` `0x8085…3109` + `HonkVerifier` `0xd175…FBf9`) | Zero ID |

`SealedOpenV3TradeModule.moduleEncodeSchema()` returns kind `trade`, **version 3** (192 bytes, 6 fields: `preparation`, `window`, `vestingDuration` `[60, 3600]s`, `auction` = `0xE8C9…68F8`, `expectedPayer`, `allowlistRoot < BN254_FR`). `OpenFourTools.encodePresetTags(9200004)` returns `0x01b52489072136df058d7988e142c484c8d4ea8aaaf7bafef8f4412cc23dbe8d047c669d69f39c31f337d2350f0b6e04f00000000000000000`. Linear vesting (`VestingLotWrapper`, strictly Sybil-split invariant) weakens instant block-0 dump arbitrage immediately after the bell; the clearing-vs-open marginal spot spread itself still exists on the bonding curve.

*NatSpec erratum*: the Sourcify-verified source comment at `src/SealedOpenStock4Validator.sol:8` mentions "0% buy tax" from an early draft, whereas the deployed bytecode enforces `100 <= buyFeeRate, sellFeeRate <= 1000` (1%–10%) to match official Chain-97 `Stock4TaxTokenModule`.

The BondingV1 trade module key is `keccak256(bytes("module.trade.sealed_open"))` (`0x1b8db13878ac53f155468886640dbab36b6dbef24b9d4f9cdf02aeec6d672334`). The Stock4 trade module key is `keccak256(bytes("module.trade.sealed_open_stock4"))`. Each descriptor returns the first eight bytes of its hash, tag, and Registry version captured at initialization.

## Creation & 128-Byte v2 Schema

Sign the encoded Core request for `OpeningLauncher` as caller and submit one atomic creation and registration transaction (`OpeningLauncher.launch`).

| Field | `#9200002` (BondingV1) | `#9200003` (Stock4 Tax) |
| --- | --- | --- |
| Maximum supply | `10,000,000,000` tokens | `1,000,000,000` tokens |
| Sale inventory | `8,000,000,000` tokens | `800,000,000` tokens |
| Lot size / Safety cap | `100,000,000` / `79` lots | `10,000,000` / `79` lots |
| Raise target | `0.1 WBNB` | `0.1 BNC4` |
| Quote asset | `0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd` | `0xB179cBFdE44a9960Dd6C88bC3D163d36C65ae7C9` |
| Tax invariants | Zero module fee tiers | `buyFeeRate, sellFeeRate ∈ [100, 1000]`, `rateHolder = 0`, `rateFounder + rateBurn + rateLiquidity = 100`, `taxVaultTypeId = 0`, empty `taxVaultInitParams`, non-zero EOA `founder != launcher` |
| Presale and anti-sniper | Zero presale, anti-sniper disabled | Zero presale, anti-sniper disabled |

`moduleEncodeSchema()` returns kind `trade`, **version 2**. The required fields form **exactly 128 bytes** in flat ABI order:

| Field | ABI | Accepted values | UI default |
| --- | --- | --- | --- |
| `preparation` | `uint32` | `30–3,600` seconds inclusive | `60` |
| `window` | `uint32` | `30–3,600` seconds inclusive | `120` |
| `auction` | `address` | Deployed `OpeningAuction` contract pinned by validator | `0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F` |
| `expectedPayer` | `address` | Non-zero creator/caller address enforced in `OpeningLauncher.launch` & `OpeningAuction.register` (closes `OB-03`) | Launch sender EOA |

**Mandatory signer & launcher notes (`OB-03` closed / `OB-04` fail-closed)**:
- `OB-03` is structurally closed in v2: `OpeningLauncher.launch` requires `p.expectedPayer == msg.sender`, and `OpeningAuction.register` requires `payer == p.expectedPayer`, preventing an attacker from hijacking `register()` after a direct `createToken()` call.
- The Four.meme creation signer must only sign preset `9200002` / `9200003` payloads with `caller == address(OpeningLauncher)`, `presaleQuote == 0`, and `antiSniperEnabled == false`. Direct `core.createToken` calls that bypass `OpeningLauncher` or abandon `OpeningAuction.register()` remain permanently fail-closed in `Phase.UNREGISTERED` (zero bidder funds at risk).

## Why OpenBell Disables Built-In `antiSniper`

OpenFour's standard `antiSniper` module imposes a decaying fee surcharge on visible sequential buys; a fast bot still sees mempool flow and secures earlier, cheaper points on the bonding curve. OpenBell replaces sequential block-0 competition with a single FHE-encrypted uniform-price batch where every cleared participant receives the exact same uniform benchmark `C(T)/T` (0% intra-batch entry spread on cleared auctions; `< 1` quote unit telescoping rounding) without distorting post-open trading fees.

## Trading, Fees, Timeout & Migration

* During `PREPARING`, `OPEN`, `CLEARING`, `DECRYPTING`, `PRICED`, `UNWRAP_REQUESTED`, `UNWRAPPED`, and `ABORTING`, the trade module denies direct buys and sells. During `EXECUTING`, only the token's registered `OpeningBook` clone may buy.
* Once `OpeningAuction.phase(token)` reports `EXECUTED` or `REFUNDING` (or strict expiry `block.timestamp > closeAt + 1800s`), normal two-way curve trading opens.
* Each launch accepts at most `1,024` orders, capped at `2^30` lots per order. `m = 3` funded orders is a clearing quorum threshold (not a Sybil-resistant anonymity set). `Policy.CAP = 79` leaves at least one full lot unsold so opening settlement never triggers premature migration.
* `TIMEOUT = 1800s` (30 minutes) gives a >30× margin over live Chain-97 Zama Relayer v2 latencies (`~43s` for 6-handle `settle`, `~4–6s` for 1-handle unwraps).
* For Stock4 (`#9200003`), `OpenFour.cost()` and `SealedOpenStock4TradeModule.evaluate()` both include `FeeTier(ctx.token, buyFeeRate)` (bounded `<= 1000` bps), achieving `0 wei` discrepancy on opening settlement while preserving 1%–10% buy/sell tax collection and Stock4 SIH graduation (`MigrateExecuted 0x4d9a569156253e90`).

## Slot-5 Pure-Core Fallback Specification

If Four.meme's official Registry review policy prohibits Slot-3 `TradeModule.evaluate()` from performing an external `staticcall` to `OpeningAuction.phase(token)`, the same fail-closed gate can be hosted in **Slot 5 (`CustomModule`)** or a Core-owned boolean storage slot flipped once by `OpeningBook` on settlement/expiry. Neither `OpeningBook`, the 32-tier FHE clearing algorithm, nor the `LotWrapper` claim path requires any math change under this fallback.

## Security Checklist & Verification Artifacts

- Upstream OpenFour `audit.md` checklist contribution: [`four-meme-community/openfour-docs#5`](https://github.com/four-meme-community/openfour-docs/issues/5)
- OpenFour checklist tests (`13/13`): [test/Gate.t.sol](../test/Gate.t.sol)
- Slot-5 ZK allowlist + Slot-3 OpenBell composition reference & Foundry tests (`5/5`, zero `src/` edits): [examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol](../examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol) · [test/Slot5AllowlistComposition.t.sol](../test/Slot5AllowlistComposition.t.sol)
- Dual-chain official Four.meme Core fork tests (`2/2` on Chain 97 `0xd6DA...85Db` & BSC Mainnet Chain 56 `0xebe7...7f3`): [test/OfficialCore.fork.sol](../test/OfficialCore.fork.sol)
- Stock4 SIH graduation & BondingV1 fork tests: [test/Fork.fork.sol](../test/Fork.fork.sol)
- Live Chain-97 6-receipt proof bundle: [docs/live-proofs-chain97.json](live-proofs-chain97.json)
- OpenFour Boost compatibility & integration guide: [docs/OPENFOUR-BOOST-INTEGRATION.md](OPENFOUR-BOOST-INTEGRATION.md)
- Counterfactual 9,367-token BSC Mainnet replay: [docs/COUNTERFACTUAL-REPLAY.md](COUNTERFACTUAL-REPLAY.md) & [docs/counterfactual-replay.json](counterfactual-replay.json)
- Architecture decisions: [docs/DECISIONS.md](DECISIONS.md)
