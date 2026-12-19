# OpenBell Adversarial Security Review & Remediation Report

This public report summarizes the blind adversarial security review conducted on OpenBell (baseline commit `3b33615`) and documents the exact Gate 4 remediations, regression tests, residual boundaries, and updated bytecode sizes in this repository.

> **Status notice**: Unaudited hackathon prototype; not deployed to mainnet or listed on the official Four.meme Registry. The review below is a pre-submission adversarial red-team review and remediation record, not a third-party production audit.

## 1. Findings Summary

| Severity | Baseline Count | Remediated / Hardened in `openbell` | Upstream (`callbook`) / Documented Residual |
| --- | ---: | ---: | --- |
| Critical | 0 | — | — |
| High | 0 | — | — |
| Medium | 3 | `OB-01` (`requestDiscloseEncryptedAmount()` disabled on wrappers + trust boundary clarified), `OB-03` (`receive()` + refund forwarding + docs) | `OB-01` (any authorized viewer — EOA, contract, or EIP-7702 — can still trigger public decryption via `cWBNB.unwrap` or `ACL.allowForDecryption`), `OB-02` (shared `callbook` fee model + HCU/window bounds), `OB-03` (Core `creator` attribution + private RPC guidance) |
| Low | 4 | `OB-05` (duplicate `abort(1)` in `ABORTING` blocked via `_roll()`) | `OB-04` (mandatory signer invariant), `OB-05` (shared `callbook` `_finishFees` timing), `OB-06` (shared `callbook` `prepareClaim` keeper split), `OB-07` (size margins & deployment parameterization) |
| Informational | 1 | — | `OB-08` (non-zero `partner` FeeRouter parity & linked library logging) |

Core invariants independently confirmed with **0 Critical / 0 High** findings:

- Fail-closed OpenFour trade gating across all 12 phases, both trade directions, wrong token, uninitialized instances, and reverting/malformed view responses (`SealedOpenTradeModule`).
- Unique maximal supply-table verification (`N_0..N_31 <= CAP = 79`), preserving `>= 1` full lot unsold to prevent premature `SoldOut` / PCS V2 migration.
- Exact telescoping ceiling payment conservation (`sum(pay_i) == charged`, `pay_i <= fill_i * p_{k*} <= escrow_i`, zero `euint64` underflow, zero residual `cWBNB` or `LotWrapper` dust).
- Per-token EIP-1167 clone and `LotWrapper` escrow isolation across concurrent launches.

## 2. Finding-by-Finding Disposition (`OB-01` – `OB-08`)

| ID | Severity | Finding Summary | Disposition & Verification |
| --- | --- | --- | --- |
| **OB-01** | Medium | `Orders.disclose()` grants persistent `FHE.allow` on raw `r.escrow`, enabling any authorized viewer to trigger global public decryption via wrapper helpers, `cWBNB.unwrap`, or `ACL.allowForDecryption`. | **Partially mitigated in `src/LotWrapper.sol` + Documented**. Overrode `requestDiscloseEncryptedAmount(euint64)` on both `ConfidentialWBNB` and `LotWrapper` to revert with `PublicDisclosureDisabled()` (0 HCU impact; `ERC7984ERC20Wrapper._unwrap()` calls `FHE.makePubliclyDecryptable` directly and is unaffected). Verified by `OpeningTest::test_ob01_viewerCannotPubliclyDiscloseEscrowOrLots`. **Residual**: closing `requestDiscloseEncryptedAmount()` blocks only that wrapper entrypoint; any authorized viewer (including an EOA via `cWBNB.unwrap` or `ACL.allowForDecryption`, as well as contract/EIP-7702 viewers) holding persistent `FHE.allow` can still trigger on-chain public decryption. Documented in `THREAT-MODEL.md` and `visibility.json` that disclosed viewers must be trusted; full handle re-derivation in `Orders.sol` is tracked for shared `callbook`. |
| **OB-02** | Medium | Unfunded `q = 0` orders can fill all `MAX_ORDERS = 1024` bid slots (`0.1024 BNB` fee outlay), forcing `ok = false -> REFUNDING` to open curve trading at `p_0`, while the spammer reclaims up to 100% of `FEE` via permissionless `clearStep`/`settle`/`claimRefund` (net cost: EVM gas only, constrained by per-block HCU throughput and `window`). | **Documented & Tracked Upstream (`callbook`)**. `CallbookBook`'s `MAX_ORDERS` and 100% keeper fee recycling live in the shared `callbook` engine (out of scope to modify here). Explicitly disclosed in `THREAT-MODEL.md` (§5, §7) and `README.md`, noting per-block HCU/gas cost bounds and recommending shorter opening windows (`window`) and a non-refundable anti-spam fee split in future `callbook` upgrades. |
| **OB-03** | Medium | `OpeningLauncher.launch()` is permissionless because OpenFour Core's signature binds `caller = address(OpeningLauncher)` rather than the outer EOA (enabling mempool front-running of `requestId`/`tokenSalt`/`sponsor`), records `OpeningLauncher` as `Core.creator`, and lacked a `receive()` fallback for excess native `createFee` refunds. | **Patched in `src/OpeningLauncher.sol` + Documented**. Added scoped `receive() external payable` (active only while `payer != address(0)`) and automatic excess native BNB forwarding back to `msg.sender` at the end of `launch()`. Verified by `OpeningTest::test_ob03_launcherForwardsCoreExcessRefundAndRejectsDirectEth` (confirms unsolicited direct BNB transfers revert and Core fee refunds return cleanly to caller). Explicitly documented `TokenCreated.creator = OpeningLauncher` vs `Registered.payer` / `OpeningBook.sponsor` and private RPC submission guidance in `THREAT-MODEL.md` and `docs/SUBMIT-PACK.md`. |
| **OB-04** | Low | Calling `core.createToken()` directly with preset `9100002` and `antiSniperEnabled = true` (or abandoning `OpeningAuction.register()`) leaves `auction.phase(token) == Phase.UNREGISTERED` permanently, bricking trading with zero bidder funds at risk. | **Documented (Intentional Fail-Closed Design)**. Keeping `UNREGISTERED` permanently fail-closed is an intentional security invariant. Added explicit mandatory backend signer invariant (`caller == address(OpeningLauncher)`, `presaleQuote == 0`, `antiSniperEnabled == false`) in `docs/SUBMIT-PACK.md` and `THREAT-MODEL.md`. |
| **OB-05** | Low | `CallbookBook.abort()` did not guard against `State.ABORTING` (allowing repeated `abort(1)` calls and event spam while `pending == true`) and paid `_finishFees(s)` prior to unwrap finalization. | **Partially Patched in `src/OpeningBook.sol` + Upstream Tracked**. Hardened `OpeningBook._roll()` (invoked by `CallbookBook.abort(1)` whenever `id == current`) to revert with `WrongState()` if `batches[1].state == State.ABORTING`, eliminating duplicate `abort(1)` calls and redundant `Advanced` events without touching shared `callbook`. Verified by `OpeningTest::test_ob05_abortRevertsWhenAlreadyAborting`. Moving `_finishFees(s)` out of non-virtual `CallbookBook.abort()` into `_recover()` is tracked for upstream `callbook`. |
| **OB-06** | Low | Curve-mode `prepareClaim(id)` (`4.87M` HCU) pays `0` keeper credit while `claim([id])` (`6.27M` HCU) receives 100% of `CLAIM_SHARE`, allowing back-running of third-party claim keepers. | **Tracked Upstream (`callbook`)**. Bidders can always self-claim; splitting `CLAIM_SHARE` across `prepareClaim` and `claim` is tracked in shared `callbook`. |
| **OB-07** | Low | Tight bytecode margins (`OpeningBook` 91.2% EIP-170, `OpeningAuction` 90.5% EIP-3860 due to inline `new OpeningBook` / `new OpeningLauncher`), unchecked `ITagDescriptor` tags in `register()`, and hardcoded testnet constants (`WBNB`, `PID`). | **Verified Within Bounds & Tracked**. All 7 production contracts remain well inside EIP-170 (`24,576 B`) and EIP-3860 (`49,152 B`) caps (table below). Externalizing `OpeningBook` implementation deployment in `Deploy.s.sol` and parameterizing `WBNB`/`PID` are tracked for production deployment. |
| **OB-08** | Informational | Fork probe tested `partner == address(0)` only; `Deploy.s.sol` logs 6 deployed contracts without printing externally linked `Clearing`/`Orders` library addresses. | **Acknowledged**. If a non-zero `partner` ever caused a 1-wei FeeRouter delta, `_execute()` fails closed and safely falls back to `abort(1)` + full `cWBNB` refund after `TIMEOUT` with zero fund loss. Adding a non-zero partner fork check and linked library logging is tracked for live testnet deployment. |

## 3. Post-Remediation Contract Bytecode Sizes

Measured via `forge build --sizes --skip "test/**" "script/**"` (`solc 0.8.27`, `evm_version = "cancun"`, `optimizer = true`, `optimizer_runs = 200`):

| Contract | Runtime Size (B) | EIP-170 Margin (24,576 B) | Initcode Size (B) | EIP-3860 Margin (49,152 B) | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| `OpeningBook` | 22,421 | 2,155 (8.8%) | 22,710 | 26,442 | Pass |
| `OpeningAuction` | 17,689 | 6,887 (28.0%) | 44,462 | 4,690 (9.5%) | Pass |
| `ConfidentialWBNB` | 10,425 | 14,151 (57.6%) | 12,821 | 36,331 | Pass |
| `LotWrapper` | 10,243 | 14,333 (58.3%) | 12,636 | 36,516 | Pass |
| `SealedOpenTradeModule` | 4,919 | 19,657 (80.0%) | 5,133 | 44,019 | Pass |
| `OpeningLauncher` | 3,034 | 21,542 (87.7%) | 3,199 | 45,953 | Pass |
| `SealedOpenPresetValidator` | 1,200 | 23,376 (95.1%) | 1,373 | 47,779 | Pass |

## 4. Verification Summary After Remediation

- **Offline Foundry suites (`forge test --no-match-path "test/*.fork.sol"`)**: **42 / 42 passed** (`11` `GateTest` + `28` `OpeningTest` including `OB-01`/`OB-03`/`OB-05` regressions + `3` `DifferentialTest` with 200 randomized fuzz runs).
- **Chain-97 OpenFour fork suites (`test/Probe.fork.sol`, `test/Fork.fork.sol`)**: **21 / 21 passed** (`1` `ForkProbe` + `20` `ForkTest`), plus `script/Deploy.s.sol` fork dry-run verified (`23,741,649` gas, no live broadcast).
- **Mutation suite (`node script/mutate.cjs`)**: **5 / 5 mutants KILLED**, SHA-256 source restoration verified.
- **Static Web Console (`apps/web/`)**: TypeScript strict typecheck, Vitest suite, and Vite production build all green (`THREAT-MODEL.md` <-> `visibility.json` 9×8 parity, `evidence.json` ref existence, and zero external CDN / local path / forbidden claim checks).

---

## v2 Independent Pre-Release Audit Addendum (2026-12-19)

An independent read-only audit of all v2 smart contracts (`src/`), Chain-97 deployment receipts, counterfactual replay data, and web console data reported **0 Critical** and **0 High** findings across `OpeningBook` (pure-`immutable` dual-profile impls, `23,107 B` runtime, `6.0%` EIP-170 margin), `OpeningAuction` (`25,528 B` initcode, `48.1%` EIP-3860 margin), `OB-03` (`128`-byte `expectedPayer` binding), and Stock4 invariants (`buyFeeRate/sellFeeRate ∈ [100,1000]`, `rateHolder == 0`, `taxVaultTypeId == 0`, EOA `founder != launcher`).

All documentation and web-data findings from that review were resolved before release:
- **M1 (Resolved)**: Replaced placeholder deploy tx hashes and block numbers in `apps/web/src/lib/openfourData.ts` with exact Chain-97 broadcast deployment transactions (`149,391,237–149,391,316`, `28,797,652` actual gas) verified against live on-chain receipts, and removed tx links for `core.cjs` upstream fork proxies.
- **M2 (Resolved)**: Reconciled `README.md` counterfactual Ext/Dev P50/Max ratios for `N=20` (`1.116x / 3.033x`) and `N=40` (`1.092x / 3.113x`) directly to `docs/counterfactual-replay.json`.
- **L1–L4 (Resolved)**: Added `SealedOpenStock4Validator.sol:8` NatSpec erratum and `founder.code.length == 0` CREATE2/EIP-7702 boundary note to `THREAT-MODEL.md` and `docs/SUBMIT-PACK.md`, unified Stock4 descriptor tags (`module.token.tax_stock`, `module.vault.tax_bonding`, `module.migrate.bonding_tax_pcs_sih`) to match `docs/openfour-submit-pack.json`, and reconciled `endBlock` / `scanEndBlock` in `docs/counterfactual-replay.json`.
