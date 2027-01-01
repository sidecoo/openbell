import { parseAbi, type Address, type Hex } from "viem";

export const CHAIN_97_V2 = {
  chainId: 97,
  rpcUrl: "https://bsc-testnet-rpc.publicnode.com",
  fallbackRpcUrl: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  relayerUrl: "https://relayer.testnet.zama.org",
  explorerUrl: "https://testnet.bscscan.com",
  sourcifyUrl: "https://sourcify.dev/#/lookup",
  defaultSandboxSignerUrl: "https://openbell-sandbox-signer.sidecoo-b20-guard-worker.workers.dev",
  defaultJudgePreparationSec: 30,
  defaultJudgeWindowSec: 90,
  maxWindowSec: 3600,
  aclHost: "0x9Adac873Ae2f737AF011f0778305Cff0B220ac36" as Address,
  kmsVerifier: "0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB" as Address,
  wbnb: "0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd" as Address,
  bnc4: "0xB179cBFdE44a9960Dd6C88bC3D163d36C65ae7C9" as Address,
  // Developer-fork OpenFour Core + Registry + Tools + Sandbox SIH (Chain 97)
  forkCore: "0x9b5f27951CE989deE426aC236f0d8880F7280f12" as Address,
  forkRegistry: "0x8CBA800d6b19C9e6165839b319d485d4662B9C58" as Address,
  forkFeeRouter: "0xdF2195aF9DA51364c774a41A7B723af6A6c2cE76" as Address,
  forkTools: "0xEd9f5D7570b8c6d5927AFdd38b57Fbc5d7e8e532" as Address,
  forkSihManager: "0xd6A7De21afdB5ce8479329dAa50B45e1cFCF3e5a" as Address,
  forkSihHook: "0xcBcaa06d9C1AbE132cF2972e0B930C40b3B6c83B" as Address,
  // OpenBell v2 contracts (10/10 Sourcify Verified)
  auction: "0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F" as Address,
  launcher: "0x469e7730A3Ea1d2b36d21dD97c0F8F7307E76b74" as Address,
  bondingImpl: "0x665729ed1b8B7DebEFB6337478ff429Df710f6f4" as Address,
  stock4Impl: "0x4DC319A3E18F47Bb23DFC589A4877267FB7e2851" as Address,
  currency: "0x041021fed78108e845321156f9108B1301040fCf" as Address,
  stock4Currency: "0xA6687b026604bE5773B2E30568dd50AD87Dc3Ff1" as Address,
  tradeModule: "0x413a0C6b9Caa23aC0aF76597A3Fd6aEb438AdF1C" as Address,
  validator: "0x5519D6B557FC6CeC588CAbC46B52df63ce17B992" as Address,
  stock4TradeModule: "0x2Dd7666fd2A1c85a8FAF2B6Cce9118EA9B93C0e0" as Address,
  stock4Validator: "0x82b618278e33A51a7AD48681f8Fe4Ea96AE45c4f" as Address,
  // Official Four.meme OpenFour references (verified in OfficialCore.fork.sol)
  officialCore97: "0xd6DAC7815A3B007822E0829bcDB3f193041285Db" as Address,
  officialRegistry97: "0xE5014c0616e528B0ABF7CC120A58032c1FbE7060" as Address,
  officialCore56: "0xebe7b6C1089D9F72aD07f34E36d898e44E5e27f3" as Address,
  officialRegistry56: "0x912CEf0C3aE9Ab6eB3Ec87cab69371cFb317Ab94" as Address,
  // Protocol constants
  presetBondingV1: 9200002n,
  presetStock4: 9200003n,
  presetZkVested: 9200004n,
  orderFeeWei: 100_000_000_000_000n,
  launchBondWei: 5_000_000_000_000_000n,
  unitWei: 1_000_000_000_000n,
  bondingLotWei: 100_000_000n * 10n ** 18n,
  stock4LotWei: 10_000_000n * 10n ** 18n,
  capLots: 79,
  maxLimitLevel: 31,
  timeoutSeconds: 1800,
} as const;

// OpenBell v3 Add-On Contracts — Preset #9200004 (7/7 Sourcify Verified: 4 exact_match + 3 match; zero edits to frozen src/)
export const CHAIN_97_V3 = {
  presetId: 9200004n,
  verifier: "0xd17539Bb27e345B7F172Daf88EEBEfFaD0CbFBf9" as Address,
  bidPass: "0x8085A1AecD28e0b3F4Ccc06eD9aA7F9e5D9A3109" as Address,
  bookV3Impl: "0xE2DaE82b5e20CFd5A8D7eCD60b31B62f72E234ed" as Address,
  auctionV3: "0xE8C9F3878C0008209d88839cA7a48515339368F8" as Address,
  launcherV3: "0xF34fA5EC9250a87409137A61929c207B40506856" as Address,
  tradeModuleV3: "0xa10409Ae7Ed438Bc8732177F2F31CB86bc879DDc" as Address,
  validatorV3: "0xE70672FE14173a81A11b0675e75d048543F1C538" as Address,
  encodedTags: "0x01b52489072136df058d7988e142c484c8d4ea8aaaf7bafef8f4412cc23dbe8d047c669d69f39c31f337d2350f0b6e04f00000000000000000" as Hex,
} as const;

export const BONDING_V1_SUPPLY_TABLE: readonly bigint[] = [
  0n, 8n, 17n, 25n, 33n, 40n, 46n, 51n, 56n, 61n, 65n, 69n, 73n, 76n, 79n, 79n,
  79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n,
];

export const STOCK4_SUPPLY_TABLE: readonly bigint[] = [
  0n, 5n, 14n, 23n, 31n, 38n, 44n, 50n, 55n, 60n, 64n, 68n, 72n, 75n, 78n, 79n,
  79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n, 79n,
];

export const AUCTION_PHASES = [
  "UNREGISTERED",
  "PREPARING",
  "OPEN",
  "CLEARING",
  "DECRYPTING",
  "PRICED",
  "UNWRAP_REQUESTED",
  "UNWRAPPED",
  "EXECUTING",
  "EXECUTED",
  "ABORTING",
  "REFUNDING",
] as const;

export type AuctionPhaseName = (typeof AUCTION_PHASES)[number];

export const WBNB_ABI = parseAbi([
  "function deposit() payable",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
]);

export const ERC20_ABI = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address account) view returns (uint256)",
  "function symbol() view returns (string)",
]);

export const ERC7984_WRAPPER_ABI = parseAbi([
  "function wrap(address to, uint256 amount)",
  "function unwrap(address from, address to, bytes32 amount) returns (bytes32)",
  "function finalizeUnwrap(bytes32 unwrapRequestId, uint64 unwrapAmountCleartext, bytes decryptionProof)",
  "function unwrapRequester(bytes32 unwrapRequestId) view returns (address)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function rate() view returns (uint256)",
  "function underlying() view returns (address)",
  "event UnwrapRequested(address indexed receiver, bytes32 indexed unwrapRequestId, bytes32 amount)",
]);

export const OPENING_AUCTION_ABI = parseAbi([
  "function book(address token) view returns (address)",
  "function phase(address token) view returns (uint8)",
  "function register(address token, uint64[] table) payable returns (address)",
  "event Registered(address indexed token, address indexed instance, address wrapper, address payer)",
]);

export const OPENING_LAUNCHER_ABI = parseAbi([
  "function launch(bytes args, bytes signature, uint64[] table) payable returns (address token, address instance)",
]);

export const OPENING_BOOK_ABI = parseAbi([
  "function token() view returns (address)",
  "function base() view returns (address)",
  "function quote() view returns (address)",
  "function opensAt() view returns (uint64)",
  "function deadline() view returns (uint64)",
  "function sponsor() view returns (address)",
  "function nOrders() view returns (uint256)",
  "function cost() view returns (uint64)",
  "function spentWei() view returns (uint256)",
  "function requestId() view returns (bytes32)",
  "function info(uint64 id) view returns (uint8 state, uint64 closeAt, uint64 source, bytes32 ladderId, uint8 phase, uint8 cursor)",
  "function prices(uint64 id) view returns (uint64[])",
  "function counts(uint64 id) view returns (uint16 bids, uint16 asks)",
  "function handles(uint64 id) view returns (bytes32[])",
  "function result(uint64 id) view returns ((bool ok, uint8 k, uint64 volume, bool buyersRationed, uint64 priority, uint64 level))",
  "function receipt(uint256 id) view returns ((address owner, uint64 batch, bool buy, bool claimed, bytes32 limit, bytes32 requested, bytes32 q, bytes32 need, bytes32 escrow, bytes32 fill, bytes32 payment, bytes32 refund, bytes32 baseDebt, bytes32 quoteDebt))",
  "function submitBuy(bytes32 ladderId, uint64 maxBatchId, bytes32 q, bytes32 limit, bytes proof) payable returns (uint256)",
  "function clearStep(uint64 id)",
  "function settle(uint64 id, bytes cleartexts, bytes proof)",
  "function requestUnwrap()",
  "function finalizeUnwrap(bytes proof)",
  "function execute()",
  "function abort(uint64 id)",
  "function prepareClaim(uint256 id)",
  "function claim(uint256[] ids)",
  "function claimRefund(uint256 id)",
  "function disclose(uint256 id, address viewer)",
  "function withdraw(address to)",
]);

export const OPENFOUR_CORE_ABI = parseAbi([
  "function buy(address token, uint256 amount, uint256 maxPayAmount, uint256 options, bytes proof) payable",
  "function sell(address token, uint256 amount, uint256 minReceiveAmount, uint256 options, bytes proof)",
]);

export const OPENFOUR_TOOLS_ABI = parseAbi([
  "function getPresetEncodeSchemas(uint256 presetId) view returns ((string kind,uint8 version,(string name,string abiType,uint8 decimals,bool optional,string label,string defaultValue,string description,string minValue,string maxValue)[] params) tokenSchema,(string kind,uint8 version,(string name,string abiType,uint8 decimals,bool optional,string label,string defaultValue,string description,string minValue,string maxValue)[] params) vaultSchema,(string kind,uint8 version,(string name,string abiType,uint8 decimals,bool optional,string label,string defaultValue,string description,string minValue,string maxValue)[] params) curveSchema,(string kind,uint8 version,(string name,string abiType,uint8 decimals,bool optional,string label,string defaultValue,string description,string minValue,string maxValue)[] params) tradeSchema,(string kind,uint8 version,(string name,string abiType,uint8 decimals,bool optional,string label,string defaultValue,string description,string minValue,string maxValue)[] params) migrateSchema,(string kind,uint8 version,(string name,string abiType,uint8 decimals,bool optional,string label,string defaultValue,string description,string minValue,string maxValue)[] params) customDataSchema)",
  "function encodePresetTags(uint256 presetId) view returns (bytes)",
]);

export const TRADE_MODULE_ABI = parseAbi([
  "function descriptor() view returns (bytes8 tagId, string tag, string version)",
  "function evaluate((address token, address trader, uint256 amount, bool isBuy, uint256 timestamp, uint256 blockNumber, uint256 remainingForSale, uint256 totalRaised, uint256 curveQuote, bytes proof) ctx) view returns ((bool allowed, uint256 minAmount, uint256 maxAmount, (address recipient, uint16 bps)[] fees, bytes revertData))",
]);

export const STOCK4_VALIDATOR_ABI = parseAbi([
  "function validate(uint256 presetId, (string name, string symbol, string tokenUri, uint256 maxSupply, uint256 saleAmount, uint256 raiseAmount, address quoteAsset, bytes32 tokenSalt, bytes tokenParams, bytes vaultParams, bytes curveParams, bytes tradeParams, bytes migrateParams, bytes customDataParams) p) view",
]);

export const ACL_HOST_ABI = parseAbi([
  "function persistAllowed(bytes32 handle, address account) view returns (bool)",
]);

export const ZERO_HANDLE: Hex =
  "0x0000000000000000000000000000000000000000000000000000000000000000";

// keccak256("OpeningClosed(address)")[0..4]
export const OPENING_CLOSED_SELECTOR = "0x44d31dfa";

// OpenFourCore.tokens(address) returns RuntimeConfig inline words; word index 12 is the per-token Slot-3 tradeModule clone
export const OPENFOUR_CORE_TOKENS_ABI = parseAbi([
  "function tokens(address token) view returns (bytes)",
]);
export const OPENFOUR_CORE_TOKENS_TRADE_MODULE_WORD_INDEX = 12;
