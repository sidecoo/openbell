# Slot-5 Post-Open Merkle Reference (`SealedOpenAllowlistComposer`)

> **Important Scope Boundary (vs. Deployed Preset `#9200004`)**:
> - **For deployed, real Noir 1.0 UltraHonk ZK anonymous allowlist + pre-bid gating + linear vesting**, use **Preset `#9200004` (`v3/`)** (`circuits/allowlist/src/main.nr`, `v3/AllowlistHonkVerifier.sol`, `v3/BidPass.sol`, `v3/OpeningBookV3.sol`, `v3/VestingLotWrapper.sol`, tested in `test/Preset9200004.t.sol`).
> - This `examples/slot5-zk-allowlist/` contract is a **reference prototype for Slot-5 post-open gating** tested against a simulated `MiniOpenFourCore` (`test/Slot5AllowlistComposition.t.sol`). It is **NOT** compatible with deployed v2 Presets `#9200002` / `#9200003` (whose frozen contracts `src/OpeningAuction.sol:73` and `src/SealedOpenPresetValidator.sol:24` intentionally enforce `customData == address(0)`), and its included `MerkleEligibilityVerifier` performs plaintext commitment Merkle verification (NOT zero-knowledge and NOT front-run-bound to `recipient`).

## Architectural Concept

OpenFour's 6-slot architecture allows a future governance-approved Slot-5 `CustomDataModule` to gate post-open trading orthogonally from Slot-3 uniform opening clearing:

| Layer | OpenFour Slot | Reference Module | Scope |
|---|---|---|---|
| **Layer 1 · Fair Opening Price** | Slot 3 (`TradeModule`) | `SealedOpenTradeModule` (frozen in `src/`) | Zama fhEVM 32-tier uniform-price opening call (`C(T)/T`, `0.00%` intra-batch entry spread) |
| **Layer 2 · Post-Open Eligibility Reference** | Slot 5 (`CustomDataModule`) | `SealedOpenAllowlistComposer` (`examples/slot5-zk-allowlist/`) | Simulated `MiniOpenFourCore` reference demonstrating `OpeningBook` exemption + post-open per-nullifier cap (sells never gated). Production use requires swapping in a real ZK verifier (such as `v3/AllowlistHonkVerifier.sol`) binding `recipient` into the proof and a preset validator admitting Slot 5. |

## Run Simulated Composition Tests

```bash
forge test --match-path test/Slot5AllowlistComposition.t.sol -vv
```

For real Noir ZK allowlist + `BidPass` pre-bid entry gating + linear vesting tests on Preset `#9200004`:

```bash
forge test --match-path test/Preset9200004.t.sol -vv
```
