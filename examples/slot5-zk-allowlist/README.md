# Slot-5 ZK Allowlist Composition Example (`SealedOpenAllowlistComposer`)

**Status**: Reference example (MIT, unaudited). Stored under `examples/` so all 10 Sourcify-verified Chain-97 v2 contracts under `src/` remain strictly frozen (`contractsGitRev: 63e81ce`).

## Why Compose Slot 3 (OpenBell) + Slot 5 (ZK Allowlist)?

Privacy-preserving allowlists (Merkle, Groth16, Noir, Association Sets, or BABT personhood proofs) answer **who may buy without linking historical wallets**, but on a standard bonding curve an allowlist lane is still **first-come-first-served (FCFS)** — the fastest allowlisted wallet buys at the curve floor while later allowlisted wallets pay up to `2x–4x` more.

OpenFour's 6-slot architecture makes pricing fairness and private eligibility cleanly orthogonal on the same token:

| Layer | OpenFour Slot | Module | What It Solves |
|---|---|---|---|
| **Layer 1 · Fair Opening Price** | Slot 3 (`TradeModule`) | `SealedOpenTradeModule` (frozen in `src/`) | Zama fhEVM 32-tier uniform-price opening call (`C(T)/T`, `0.00%` intra-batch entry spread) |
| **Layer 2 · Private Eligibility & Sybil Cap** | Slot 5 (`CustomDataModule`) | `SealedOpenAllowlistComposer` (`examples/slot5-zk-allowlist/`) | Recognizes `OpeningBook` during `EXECUTING`, then enforces pluggable `IZkEligibilityVerifier` + per-nullifier Sybil cap during the post-open allowlist window (never blocking sells) |
| **Layer 3 · Public Curve & Graduation** | Slots 2 & 4 | `BondingCurveModule` + PCS / SIH Migrate | Open two-way trading after allowlist expiry and uninterrupted migration |

## Run Foundry Composition Tests

```bash
forge test --match-path test/Slot5AllowlistComposition.t.sol -vv
```
