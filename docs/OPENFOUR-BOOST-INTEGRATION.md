# OpenFour Boost Launchpad Integration Guide (OpenBell v2)

OpenBell exposes two schema-driven OpenFour Presets designed for drop-in registration in Four.meme's **OpenFour Boost Launchpad** (`four-meme-community/openfour-boost-launchpad`) and **OpenFour Workbench**:

| Preset | Preset ID | Base Preset | Quote Asset | Trade Module (`ITagDescriptor`) | Validator |
|---|---:|---|---|---|---|
| **SealedOpen** | `9200002` | `1778027615722` (`bondingV1`) | `WBNB` | `module.trade.sealed_open` (`v2.0.0`) | `SealedOpenPresetValidator` |
| **SealedOpenStock4** | `9200003` | `1778027615733` (`stock4TaxV1`) | `BNC4` | `module.trade.sealed_open_stock4` (`v2.0.0`) | `SealedOpenStock4Validator` |

> **Deployment scope note:** During the hackathon phase, Presets `9200002` and `9200003` are registered on our developer-fork OpenFour Registry on BSC Testnet (Chain 97), and verified against official Chain-97 and Chain-56 `OpenFourCore` / `OpenFourRegistry` bytecode in `test/OfficialCore.fork.sol`. Production Registry upserts are performed exclusively by Four.meme governance after audit review.

---

## 1. Boost `CREATE_PRESETS` Configuration

OpenFour Boost renders token creation forms from `OpenFourTools.getPresetEncodeSchemas(presetId)`. Both OpenBell v2 Presets return a 4-field `trade` schema (`version = 2`):

```json
{
  "kind": "trade",
  "version": 2,
  "params": [
    { "name": "preparation", "abiType": "uint32", "minValue": "30", "maxValue": "3600", "defaultValue": "60" },
    { "name": "window", "abiType": "uint32", "minValue": "30", "maxValue": "3600", "defaultValue": "120" },
    { "name": "auction", "abiType": "address" },
    { "name": "expectedPayer", "abiType": "address" }
  ]
}
```

Add the two entries to `CREATE_PRESETS` in Boost's frontend/BFF config:

```ts
export const OPENBELL_CREATE_PRESETS = [
  {
    id: 9200002,
    slug: "sealedopen",
    label: "SealedOpen (Encrypted Opening)",
    quoteAsset: "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd", // Chain 97 WBNB
    defaultSupply: { maxSupply: "10000000000", saleAmount: "8000000000", raiseAmount: "0.1" },
    antiSniperEnabled: false,
    presaleQuote: "0",
    launchEntry: "OpeningLauncher.launch(createArgs, signature, supplyTable)",
  },
  {
    id: 9200003,
    slug: "sealedopen-stock4",
    label: "SealedOpen Stock4 (BNC4 + SIH)",
    quoteAsset: "0xB179cBFdE44a9960Dd6C88bC3D163d36C65ae7C9", // Chain 97 BNC4
    defaultSupply: { maxSupply: "1000000000", saleAmount: "800000000", raiseAmount: "0.1" },
    antiSniperEnabled: false,
    presaleQuote: "0",
    requiredTokenInvariants: {
      buyFeeRateRangeBps: [100, 1000],
      sellFeeRateRangeBps: [100, 1000],
      rateHolder: 0,
      taxVaultTypeId: "0x0000000000000000000000000000000000000000000000000000000000000000",
      founderMustBeNonZeroEoaNotLauncher: true,
    },
    launchEntry: "OpeningLauncher.launch(createArgs, signature, supplyTable)",
  },
];
```

---

## 2. Create-Signature BFF Signing Flow (`OB-03` Protected)

OpenBell v2 binds `expectedPayer` inside `initParams.tradeParams` (128 bytes) which is hashed into `OpenFourCore`'s `createOpenFourToken` digest:

1. **Atomic launch path (recommended):** BFF signs `createOpenFourToken(chainId, openingLauncher, keccak256(createArgs))` with `tradeParams.expectedPayer = authenticatedUserEoa`. Only `authenticatedUserEoa` can execute `OpeningLauncher.launch()`, preventing mempool sponsor hijacking (`OB-03`).
2. **Direct EOA fallback (if backend policy restricts contract callers):** BFF signs `createOpenFourToken(chainId, authenticatedUserEoa, keccak256(createArgs))` with `tradeParams.expectedPayer = authenticatedUserEoa`. User executes `OpenFourCore.createToken` followed by `OpeningAuction.register(token, supplyTable)`.

---

## 3. Token Detail Page & Indexer Routing

Indexers distinguish OpenBell launches via the 57-byte `TokenCreated.encodedTags` slot 4 (`tradeTagId`):

- `0x...` (`bytes8(keccak256("module.trade.sealed_open"))`) → BondingV1 sealed opening (`OpeningAuction.book(token)`).
- `0x...` (`bytes8(keccak256("module.trade.sealed_open_stock4"))`) → Stock4 Tax sealed opening (`OpeningAuction.book(token)`).

UI state machine mapped directly from `OpeningAuction.phase(token)`:

| `OpeningAuction.phase(token)` | Boost UI State | Allowed Actions |
|---|---|---|
| `PREPARING` (1) | Countdown to opening window | Wrap `WBNB`/`BNC4`, set `cQuote` operator; direct curve `buy`/`sell` disabled |
| `OPEN` (2) | Encrypted order entry live | Submit FHE-encrypted `submitBuy(ladder, 1, q, limit, proof)` |
| `CLEARING`..`UNWRAPPED` (3..7) | Uniform-price batch clearing | Permissionless `clearStep` → KMS `settle` → `requestUnwrap` → KMS `finalizeUnwrap` → `execute` |
| `EXECUTED` (9) | Normal OpenFour curve trading | Standard `OpenFourCore.buy`/`sell` unlocked; winners `prepareClaim`/`claim` → `LotWrapper.unwrap` → `finalizeUnwrap` |
| `REFUNDING` (11) | Auction aborted / timed out | 100% `cQuote` refund via `claimRefund`; standard `OpenFourCore.buy`/`sell` unlocked |

---

## 4. Reference Audit Preview UI

Per `developer-guide.md` §18, a standalone temporary review UI built strictly with Four.meme's official `developer/frontend-style/` (`tokens.css` + `base.css`) is included in `apps/openfour-preview/` and linked at `/preview` on the OpenBell web app.
