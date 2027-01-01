export interface CurvePoint {
  readonly lots: number;
  readonly costWei: bigint;
  readonly costUnits: number; // ceil(costWei / 1e12) in cWBNB base units (6 decimals)
}

export interface SupplyTier {
  readonly k: number;
  readonly priceUnits: number; // p_k in cWBNB/lot
  readonly supplyLots: number; // N_k in lots (capped at Policy.CAP = 79)
}

export interface HcuRow {
  readonly operation: string;
  readonly txHcu: number;
  readonly maxDepth: number;
  readonly depthNote?: string;
  readonly status: 'Pass';
}

export interface MutantRow {
  readonly id: string;
  readonly file: string;
  readonly defect: string;
  readonly killedBy: string;
}

export interface OpenFourSlot {
  readonly slotIndex: string;
  readonly slotName: string;
  readonly implementation: string;
  readonly descriptorTag: string;
  readonly origin: 'Reused Official bondingV1' | 'New Custom Slot' | 'Empty Slot' | 'External FHE Engine';
  readonly summary: string;
  readonly verification: string;
}

export interface LiveContractRow {
  readonly name: string;
  readonly role: string;
  readonly address: string;
  readonly txHash: string | null;
  readonly block: number;
  readonly sourcify: 'exact_match' | 'match' | 'upstream-proxy';
}

export const POLICY = {
  chainId: 97,
  presetId: 9200002,
  stock4PresetId: 9200003,
  zkVestedPresetId: 9200004,
  referencePresetId: '1778027615722',
  wbnb: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd',
  bnc4: '0xB179cBFdE44a9960Dd6C88bC3D163d36C65ae7C9',
  maxSupplyTokens: 10_000_000_000,
  saleTokens: 8_000_000_000,
  raiseWbnb: 0.1,
  lotTokens: 100_000_000,
  unitWei: 1_000_000_000_000n, // 1e12 wei per 1 cWBNB base unit
  capLots: 79, // SALE / LOT - 1 (leaves 1 full lot unsold to prevent premature PCS V2 migration)
  maxOrders: 1024,
  minFundedOrders: 3,
  timeoutSeconds: 1800,
  orderFeeBnb: '0.0001',
  launchBondBnb: '0.005',
  hcuTxCap: 20_000_000,
  hcuSafeDepthCap: 4_000_000,
  tradeModuleTag: 'module.trade.sealed_open',
  stock4TradeModuleTag: 'module.trade.sealed_open_stock4',
  tradeModuleHash: '0x1b8db13878ac53f155468886640dbab36b6dbef24b9d4f9cdf02aeec6d672334',
  initialCurvePriceWeiPerToken: 3_188_775n,
  githubUrl: 'https://github.com/sidecoo/openbell',
  liveUrl: 'https://openbell.sidecoo.com',
  previewUrl: '/preview/',
  demoVideoUrl: 'https://youtu.be/hE65LFvisU4',
} as const;

/**
 * Exact chain-97 OpenFour fork-measured curve cost table C(t) for t = 1..79 lots
 * (1 lot = 100,000,000e18 tokens; includes 1.00% FeeRouter: 50 bps protocol + 50 bps dev pool).
 * Source: docs/OPENFOUR-FACTS.md §4 (measured in test/Probe.fork.sol at block 149172326).
 */
export const FORK_CURVE_COSTS_WEI: readonly bigint[] = [
  0n, // index 0 = 0 lots
  325_093_343_633_318n,
  656_355_601_767_610n,
  993_964_046_713_028n,
  1_338_102_808_691_042n,
  1_688_963_210_702_339n,
  2_046_744_123_209_942n,
  2_411_652_340_019_100n,
  2_783_902_976_846_745n,
  3_163_719_894_194_624n,
  3_551_336_146_272_853n,
  3_946_994_457_865_565n,
  4_350_947_731_188_970n,
  4_763_459_584_965_896n,
  5_184_804_928_131_415n,
  5_615_270_570_793_179n,
  6_055_155_875_299_759n,
  6_504_773_450_522_805n,
  6_964_449_892_736_744n,
  7_434_526_576_785_990n,
  7_915_360_501_567_397n,
  8_407_325_194_228_634n,
  8_910_811_677_895_411n,
  9_426_229_508_196_720n,
  9_954_007_884_362_679n,
  10_494_596_841_230_256n,
  11_048_468_529_114_774n,
  11_616_118_589_197_477n,
  12_198_067_632_850_240n,
  12_794_862_834_177_877n,
  13_407_079_646_017_698n,
  14_035_323_650_708_265n,
  14_680_232_558_139_534n,
  15_342_478_364_941_999n,
  16_022_769_690_182_903n,
  16_721_854_304_635_760n,
  17_440_521_872_601_687n,
  18_179_606_927_417_784n,
  18_939_992_104_224_237n,
  19_722_611_656_318_845n,
  20_528_455_284_552_844n,
  21_358_572_312_770_785n,
  22_214_076_246_334_309n,
  23_096_149_755_371_197n,
  24_006_050_129_645_634n,
  24_945_115_257_958_285n,
  25_914_770_191_878_624n,
  26_916_534_361_533_226n,
  27_952_029_520_295_201n,
  29_022_988_505_747_125n,
  30_131_264_916_467_778n,
  31_278_843_818_314_305n,
  32_467_853_610_286_843n,
  33_700_579_199_194_156n,
  34_979_476_654_694_714n,
  36_307_189_542_483_659n,
  37_686_567_164_179_103n,
  39_120_684_968_741_504n,
  40_612_867_443_150_303n,
  42_166_713_840_928_387n,
  43_786_127_167_630_055n,
  45_475_346_914_673_750n,
  47_238_986_119_493_058n,
  49_082_073_434_125_268n,
  51_010_101_010_101_008n,
  53_029_079_159_935_378n,
  55_145_598_941_098_609n,
  57_366_904_035_266_189n,
  59_700_973_574_408_900n,
  62_156_617_909_382_802n,
  64_743_589_743_589_741n,
  67_472_713_586_751_974n,
  70_356_037_151_702_785n,
  73_407_009_159_697_330n,
  76_640_689_089_417_553n,
  80_073_995_771_670_188n,
  83_726_003_490_401_394n,
  87_618_296_529_968_451n,
  91_775_396_085_740_911n,
  96_225_277_375_783_885n,
];

export const CURVE_POINTS: readonly CurvePoint[] = FORK_CURVE_COSTS_WEI.map((costWei, lots) => ({
  lots,
  costWei,
  costUnits: lots === 0 ? 0 : Number((costWei + POLICY.unitWei - 1n) / POLICY.unitWei),
}));

/**
 * On-chain verified 32-level price grid (p_0 = 318, p_k = ceil(1.1 * p_{k-1}))
 * and exact maximum feasible supply table N_0..N_31 capped at Policy.CAP = 79.
 * Source: docs/OPENFOUR-FACTS.md §5 (verified in test/Fork.fork.sol).
 */
export const SUPPLY_TABLE: readonly SupplyTier[] = (() => {
  const prices: number[] = [318];
  for (let i = 1; i < 32; i++) {
    prices.push(Math.floor((prices[i - 1]! * 11 + 9) / 10));
  }
  return prices.map((priceUnits, k) => {
    let supplyLots = 0;
    for (let t = 1; t <= POLICY.capLots; t++) {
      if (CURVE_POINTS[t]!.costUnits <= t * priceUnits) {
        supplyLots = t;
      } else {
        break;
      }
    }
    return { k, priceUnits, supplyLots };
  });
})();

export const FORK_SPOTLIGHT_T = [1, 5, 20, 40, 79] as const;

export interface SideChannelRow {
  readonly label: string;
  readonly secretInput: string;
  readonly evmGas: number;
  readonly txHcu: number;
  readonly maxDepth: number;
  readonly bookLogs: string;
  readonly currencyLogs: string;
}

export const SIDE_CHANNEL_BENCHMARK: readonly SideChannelRow[] = [
  {
    label: 'Min Low-Tier Bid',
    secretInput: 'q = 1, L = 0',
    evmGas: 6_436_033,
    txHcu: 12_712_152,
    maxDepth: 1_665_000,
    bookLogs: '1 log (32 B)',
    currencyLogs: '1 log (0 B data · 3 topics)',
  },
  {
    label: 'Max Cap Top-Tier Bid',
    secretInput: 'q = 79, L = 31',
    evmGas: 6_436_398,
    txHcu: 12_712_152,
    maxDepth: 1_665_000,
    bookLogs: '1 log (32 B)',
    currencyLogs: '1 log (0 B data · 3 topics)',
  },
  {
    label: 'Mid-Book Bid',
    secretInput: 'q = 10, L = 15',
    evmGas: 6_436_846,
    txHcu: 12_712_152,
    maxDepth: 1_665_000,
    bookLogs: '1 log (32 B)',
    currencyLogs: '1 log (0 B data · 3 topics)',
  },
  {
    label: 'Dummy Zero-Qty Bid',
    secretInput: 'q = 0, L = 0',
    evmGas: 6_437_223,
    txHcu: 12_712_152,
    maxDepth: 1_665_000,
    bookLogs: '1 log (32 B)',
    currencyLogs: '1 log (0 B data · 3 topics)',
  },
] as const;

export const SCALE_50_BENCHMARK = {
  totalOrders: 50,
  fundedOrders: 48,
  unfundedGhostBids: 2,
  clearingTierK: 16,
  clearedLotsT: 68,
  avgSubmitGas: 6_442_754,
  minSubmitGas: 6_351_993,
  maxSubmitGas: 6_455_299,
  clear6StepTotalGas: 16_105_641,
  clearPeakHcu: 14_713_032,
  clearPeakDepth: 920_000,
  gasSpreadAcrossExtremeInputs: 1_190,
  gasSpreadPct: '0.0185%',
} as const;

export const HCU_PROFILE: readonly HcuRow[] = [
  { operation: 'submitBuy', txHcu: 12_712_152, maxDepth: 1_665_000, status: 'Pass' },
  { operation: 'clearStep · phase 0 (flags)', txHcu: 7_593_056, maxDepth: 592_032, status: 'Pass' },
  { operation: 'clearStep · phase 1 (edges)', txHcu: 14_339_096, maxDepth: 890_002, status: 'Pass' },
  { operation: 'clearStep · phase 2 (choose)', txHcu: 678_064, maxDepth: 404_000, status: 'Pass' },
  { operation: 'clearStep · phase 3 (slice 1)', txHcu: 14_065_032, maxDepth: 758_000, status: 'Pass' },
  { operation: 'clearStep · phase 3 (slice 2)', txHcu: 14_713_032, maxDepth: 920_000, status: 'Pass' },
  { operation: 'clearStep · phase 4 (publish)', txHcu: 220_064, maxDepth: 110_000, status: 'Pass' },
  { operation: 'requestUnwrap', txHcu: 586_064, maxDepth: 369_032, status: 'Pass' },
  { operation: 'finalizeUnwrap (success)', txHcu: 0, maxDepth: 0, status: 'Pass' },
  { operation: 'finalizeUnwrap (abort + rewrap)', txHcu: 586_064, maxDepth: 531_032, status: 'Pass' },
  { operation: 'execute (buy + wrap + rewrap)', txHcu: 803_192, maxDepth: 531_032, status: 'Pass' },
  { operation: 'abort (UNWRAPPED rewrap)', txHcu: 586_064, maxDepth: 531_032, status: 'Pass' },
  { operation: 'prepareClaim (step 1 of 2)', txHcu: 4_869_160, maxDepth: 2_407_096, depthNote: '2,407,064–2,407,096', status: 'Pass' },
  { operation: 'claim (step 2 of 2)', txHcu: 6_266_192, maxDepth: 2_884_064, status: 'Pass' },
  { operation: 'claimRefund', txHcu: 748_064, maxDepth: 369_000, status: 'Pass' },
];

export const MUTANTS: readonly MutantRow[] = [
  {
    id: 'M1_fail_open_gate_on_error',
    file: 'src/SealedOpenTradeModule.sol',
    defect: 'Trade gate fails open when auction.phase() staticcall reverts or returns malformed data',
    killedBy: 'GateTest::testUnavailablePhaseAndBookFailClosed & testMalformedViewResultsFailClosed',
  },
  {
    id: 'M2_fail_open_gate_during_window',
    file: 'src/SealedOpenTradeModule.sol',
    defect: 'Trade gate allows direct buys/sells while auction is still in OPEN window',
    killedBy: 'GateTest::testEveryPhaseBothDirectionsNoWritesOrFees',
  },
  {
    id: 'M3_payment_rounding_floor',
    file: 'src/OpeningBook.sol',
    defect: 'Charged curve quote rounds down (floor) instead of up (ceil), undercharging by up to 1 quote unit',
    killedBy: 'OpeningTest::test_fullOpening',
  },
  {
    id: 'M4_cost_recheck_removed',
    file: 'src/OpeningBook.sol',
    defect: 'Removes execution-time cost re-check so execute proceeds even if gross cost exceeds escrow ceiling',
    killedBy: 'OpeningTest::test_costRecheck & test_quoteUnavailableBeforeBurn',
  },
  {
    id: 'M5_wrong_tier_upper_bound_removed',
    file: 'src/OpeningBook.sol',
    defect: 'Removes N_k + 1 optimality upper-bound check in _verifyLevel, admitting understated supply tiers',
    killedBy: 'OpeningTest::test_registrationBoundaries',
  },
  {
    id: 'M6_ob03_expected_payer_bypass',
    file: 'src/OpeningAuction.sol',
    defect: 'Removes expectedPayer enforcement in OpeningAuction.register, allowing payer/sponsor hijack (OB-03)',
    killedBy: 'OpeningTest::test_ob03_launcherBindsExpectedPayerAndForwardsExcess',
  },
  {
    id: 'M7_stock4_buy_tax_bounds_removed',
    file: 'src/SealedOpenStock4Validator.sol',
    defect: 'Removes buyFeeRate [100,1000] bounds check on Stock4 preset validator',
    killedBy: 'GateTest::testStock4ValidatorAllInvariants',
  },
  {
    id: 'M8_stock4_holder_rate_allowed',
    file: 'src/SealedOpenStock4Validator.sol',
    defect: 'Allows rateHolder > 0 on Stock4 preset, trapping holder dividends inside LotWrapper',
    killedBy: 'GateTest::testStock4ValidatorAllInvariants',
  },
  {
    id: 'M9_stock4_forward_vault_allowed',
    file: 'src/SealedOpenStock4Validator.sol',
    defect: 'Allows non-zero taxVaultTypeId on Stock4 preset, permitting ForwardVault founder overwrite',
    killedBy: 'GateTest::testStock4ValidatorAllInvariants',
  },
  {
    id: 'M10_stock4_tax_fee_tier_dropped',
    file: 'src/SealedOpenStock4TradeModule.sol',
    defect: 'Drops Stock4 buy/sell tax FeeTier in SealedOpenStock4TradeModule',
    killedBy: 'GateTest::testStock4GateFeesAndFailClosed',
  },
];

export const OPENFOUR_SLOTS: readonly OpenFourSlot[] = [
  {
    slotIndex: 'ERC-20',
    slotName: 'Token Implementation',
    implementation: 'OpenFourToken',
    descriptorTag: 'token.standard',
    origin: 'Reused Official bondingV1',
    summary: 'Standard 18-decimal ERC-20 token created by OpenFour Core (10B MAX_SUPPLY, 8B SALE inventory).',
    verification: 'Verified on chain-97 fork in test/Probe.fork.sol',
  },
  {
    slotIndex: 'Slot 0',
    slotName: 'Token Module',
    implementation: 'StandardTokenModule',
    descriptorTag: 'module.token.standard',
    origin: 'Reused Official bondingV1',
    summary: 'Official OpenFour token lifecycle module inherited unmodified from reference preset 1778027615722.',
    verification: 'Zero custom params (0x) enforced by SealedOpenPresetValidator',
  },
  {
    slotIndex: 'Slot 1',
    slotName: 'Vault Module',
    implementation: 'StandardVault',
    descriptorTag: 'module.vault.standard',
    origin: 'Reused Official bondingV1',
    summary: 'Holds the 8B token sale inventory and WBNB quote reserve. OpeningBook checks remainingForSale > T * LOT.',
    verification: 'Exact vault inventory delta asserted in OpeningBook._execute()',
  },
  {
    slotIndex: 'Slot 2',
    slotName: 'Curve Module',
    implementation: 'BondingCurveModule',
    descriptorTag: 'module.curve.bonding',
    origin: 'Reused Official bondingV1',
    summary: 'Official bonding curve (initial price 3,188,775 wei/token; 1% FeeRouter = 50 bps protocol + 50 bps dev). C(t)/t proved non-decreasing across all t=1..79.',
    verification: 'Exhaustive t=1..79 exact-output & monotonicity check in test/Probe.fork.sol',
  },
  {
    slotIndex: 'Slot 3',
    slotName: 'Trade Module',
    implementation: 'SealedOpenTradeModule / SealedOpenStock4TradeModule (v2.0.0)',
    descriptorTag: 'module.trade.sealed_open (+ _stock4)',
    origin: 'New Custom Slot',
    summary: 'Strictly view-only, fail-closed gate reading OpeningAuction.phase(token) via raw-word staticcall. Blocks all direct buys/sells until EXECUTED or REFUNDING; permits only OpeningBook.buy during EXECUTING. Stock4 variant also returns buy/sell FeeTier(ctx.token, bps).',
    verification: '13/13 checklist tests in test/Gate.t.sol + OfficialCore dual-chain fork (97 & 56) + mutants M1, M2, M10 killed',
  },
  {
    slotIndex: 'Slot 4',
    slotName: 'Migrate Module',
    implementation: 'BondingMigrateModule / PancakeSwapV4SihMigrateModule',
    descriptorTag: 'module.migrate.bonding / module.migrate.bonding_tax_pcs_sih',
    origin: 'Reused Official bondingV1',
    summary: 'Official PancakeSwap V2 (BondingV1) or PancakeSwap Infinity SIH (Stock4) migration target. Policy.CAP = 79 lots leaves >= 1 full lot unsold so opening settlement cannot trigger premature SoldOut migration.',
    verification: 'Verified in test/Flow.sol::test_safetyCap & test/Fork.fork.sol (Stock4 SIH graduation)',
  },
  {
    slotIndex: 'Slot 5',
    slotName: 'Custom Data',
    implementation: 'Empty (bytes32(0))',
    descriptorTag: '0x0000000000000000',
    origin: 'Empty Slot',
    summary: 'No custom data payload permitted; preset validators revert UnsupportedPreset() if non-empty. (Pure-Core Slot-5 fallback spec documented in docs/SUBMIT-PACK.md.)',
    verification: 'Verified in GateTest::testValidatorRejectsOtherSlotData',
  },
  {
    slotIndex: 'Validator',
    slotName: 'Preset Validators (#9200002 & #9200003)',
    implementation: 'SealedOpenPresetValidator + SealedOpenStock4Validator',
    descriptorTag: 'preset.9200002 / preset.9200003',
    origin: 'New Custom Slot',
    summary: 'Pins BondingV1 (WBNB, 10B/8B/0.1) and Stock4 Tax (BNC4, 1B/800M/0.1, 1-10% tax, rateHolder=0, EOA founder), empty sibling slot params, 128-byte v2 trade params (with expectedPayer), and immutable expectedAuction.',
    verification: 'Verified across all parameter boundaries in test/Gate.t.sol + mutants M7, M8, M9 killed',
  },
  {
    slotIndex: 'Auxiliary',
    slotName: 'Atomic Launcher + Dual-Profile FHE Registry',
    implementation: 'OpeningLauncher + OpeningAuction + Dual OpeningBook Impls',
    descriptorTag: 'callbook.mode_curve',
    origin: 'External FHE Engine',
    summary: 'OpeningLauncher runs core.createToken + auction.register atomically with expectedPayer == msg.sender (OB-03 closed), deploying an isolated pure-immutable EIP-1167 OpeningBook clone and dedicated LotWrapper with zero admin keys.',
    verification: '29/29 OpeningTest + 3/3 DifferentialTest (200 fuzz) + 2/2 OfficialCore dual-chain fork + 6 live Chain-97 receipts',
  },
];

export const LIVE_TESTNET_DEPLOY = {
  chainId: 97,
  network: 'BSC Testnet',
  explorerBase: 'https://testnet.bscscan.com',
  deployer: '0x7C8a3Bdc22B57B1A595adFE49E2B2242584cC97a',
  registry: '0x8CBA800d6b19C9e6165839b319d485d4662B9C58',
  core: '0x9b5f27951CE989deE426aC236f0d8880F7280f12',
  gasPriceGwei: '0.1',
  actualScriptGas: 28_797_652,
  estimatedScriptGas: 28_797_652,
  tradeBeacon: '0x413a0C6b9Caa23aC0aF76597A3Fd6aEb438AdF1C',
  upsertModuleTx: '0x33fde6434360c72751fcc98639ff9ad3e1316d0f428da5bb5d3ef8b575421bb7',
  upsertPresetTx: '0x27f0122ed5239e0785a8c1d19bd70424a0147bbb0372424ace39bcebcfe3e69f',
  upsertStock4ModuleTx: '0xdc77a9a8fd6e16ecd0be9ed6d8b68759a12e286cec58642002ab0b9caf6ef237',
  upsertStock4PresetTx: '0x492c5bbcb230af841f5cdbbeeea410f1bdf979c80216a4631bdefdb6d50300a2',
  contracts: [
    {
      name: 'OpenFourRegistry (Developer Fork)',
      role: 'Developer-owned Registry hosting Presets #9200002 & #9200003',
      address: '0x8CBA800d6b19C9e6165839b319d485d4662B9C58',
      txHash: null,
      block: 149_391_057,
      sourcify: 'upstream-proxy',
    },
    {
      name: 'OpenFourCore (Developer Fork)',
      role: 'Developer-owned OpenFour Core + Sandbox SIH Manager (0xd6A7…3e5a)',
      address: '0x9b5f27951CE989deE426aC236f0d8880F7280f12',
      txHash: null,
      block: 149_391_057,
      sourcify: 'upstream-proxy',
    },
    {
      name: 'OpeningAuction (v2)',
      role: 'Dual-profile admin-free registry (BondingV1 + Stock4, initcode 25,528 B)',
      address: '0x19Ed513028A97452dE06bc6B862A31EF59F8Cc1F',
      txHash: '0x137f151d9bb419a3616fb666ec23c43a2e97dcf6a3bea79064a34956248d1d8a',
      block: 149_391_274,
      sourcify: 'match',
    },
    {
      name: 'OpeningLauncher (v2)',
      role: 'Atomic launch enforcing expectedPayer == msg.sender (deployed by OpeningAuction)',
      address: '0x469e7730A3Ea1d2b36d21dD97c0F8F7307E76b74',
      txHash: '0x137f151d9bb419a3616fb666ec23c43a2e97dcf6a3bea79064a34956248d1d8a',
      block: 149_391_274,
      sourcify: 'match',
    },
    {
      name: 'OpeningBook (BondingV1 Impl)',
      role: 'Pure-immutable CurveBook clone template (WBNB, 100M lot, TIMEOUT 1800s)',
      address: '0x665729ed1b8B7DebEFB6337478ff429Df710f6f4',
      txHash: '0xeab6bad41d6fb19ca678a0ddebfd1c046d4034ede2df5b35f40fa569249412b4',
      block: 149_391_261,
      sourcify: 'match',
    },
    {
      name: 'OpeningBook (Stock4 Impl)',
      role: 'Pure-immutable CurveBook clone template (BNC4, 10M lot, TIMEOUT 1800s)',
      address: '0x4DC319A3E18F47Bb23DFC589A4877267FB7e2851',
      txHash: '0x7e4bbdb76e4d4767e41198e75a58998ec1e563cc42ea65104592cdde1c24fd7b',
      block: 149_391_267,
      sourcify: 'match',
    },
    {
      name: 'ConfidentialWBNB (cWBNB)',
      role: 'ERC-7984 confidential WBNB wrapper (rate 1e12)',
      address: '0x041021fed78108e845321156f9108B1301040fCf',
      txHash: '0x9a1463e7d7def30726e4ba0dd1f04305e69e4b87411b88eed53148af999d72d4',
      block: 149_391_247,
      sourcify: 'exact_match',
    },
    {
      name: 'ConfidentialBNC4 (cBNC4)',
      role: 'ERC-7984 confidential BNC4 wrapper for Stock4 launches (rate 1e12)',
      address: '0xA6687b026604bE5773B2E30568dd50AD87Dc3Ff1',
      txHash: '0xfd9a74a0ef5e6d051ca6d5397281c90bc04155aa69950f64a316a90d9e8ba96d',
      block: 149_391_254,
      sourcify: 'exact_match',
    },
    {
      name: 'SealedOpenTradeModule (v2.0.0)',
      role: 'Slot-3 fail-closed Trade module (4-field 128-byte schema)',
      address: '0x413a0C6b9Caa23aC0aF76597A3Fd6aEb438AdF1C',
      txHash: '0x9c17720ab57b63d57a56eeb44d2bded5a9fc9ecbca08bb32dbbdedae169eace2',
      block: 149_391_280,
      sourcify: 'exact_match',
    },
    {
      name: 'SealedOpenPresetValidator (#9200002)',
      role: 'Preset #9200002 BondingV1 validator',
      address: '0x5519D6B557FC6CeC588CAbC46B52df63ce17B992',
      txHash: '0x59801b3be18aaf4ebdc3cb9f89889ab11cfbde3f3c254fb81a085b1e29baa53d',
      block: 149_391_291,
      sourcify: 'exact_match',
    },
    {
      name: 'SealedOpenStock4TradeModule (v2.0.0)',
      role: 'Slot-3 fail-closed Stock4 Trade module (buy & sell tax FeeTier)',
      address: '0x2Dd7666fd2A1c85a8FAF2B6Cce9118EA9B93C0e0',
      txHash: '0xb9407dbaec59c90cbe3c5735abe74f7c85aca13af54f5359e33931c65be97d51',
      block: 149_391_301,
      sourcify: 'exact_match',
    },
    {
      name: 'SealedOpenStock4Validator (#9200003)',
      role: 'Preset #9200003 Stock4 validator (blocks ForwardVault & LotWrapper dividend trap)',
      address: '0x82b618278e33A51a7AD48681f8Fe4Ea96AE45c4f',
      txHash: '0x649b70f2be0cc7573f5255cef4a09469d14a09ee9a1b70e2590f0c5328e465e7',
      block: 149_391_313,
      sourcify: 'exact_match',
    },
  ] as readonly LiveContractRow[],
} as const;

export const LIVE_TESTNET_V3_DEPLOY = {
  chainId: 97,
  presetId: 9200004,
  explorerBase: 'https://testnet.bscscan.com',
  upsertModuleV3Tx: '0xa9032e71427ffc8816f4038c7753e2be98b3f6f9232218772e0f76d3cc2c2684',
  upsertPresetV3Tx: '0x0ba292fa72e0f72bcf6c10a65e6fc972eb5f5eff94dd18f3f28629eaebbb280d',
  encodedTags: '0x01b52489072136df058d7988e142c484c8d4ea8aaaf7bafef8f4412cc23dbe8d047c669d69f39c31f337d2350f0b6e04f00000000000000000',
  contracts: [
    {
      name: 'HonkVerifier (Noir 1.0 UltraHonk)',
      role: 'Depth-12 Keccak-256 Merkle membership verifier binding (root, token, bidder, nullifier)',
      address: '0xd17539Bb27e345B7F172Daf88EEBEfFaD0CbFBf9',
      txHash: '0x2dea40a78c200e6da21866f9aabf7c9e172849984cf59734a332ef9da4b09c95',
      block: 151_884_305,
      sourcify: 'exact_match',
    },
    {
      name: 'BidPass (ZK Gate)',
      role: 'External Noir ZK pass issuer; blocks mempool front-running & per-token Sybil nullifier reuse',
      address: '0x8085A1AecD28e0b3F4Ccc06eD9aA7F9e5D9A3109',
      txHash: '0x27a04bec5d0817dc973fa69c7c0df25f91b9a0768a27f8066251f392dd55dc1b',
      block: 151_884_310,
      sourcify: 'exact_match',
    },
    {
      name: 'OpeningBookV3 (Impl)',
      role: 'EIP-1167 book checking BidPass + 1-bid/pass + linear VestingLotWrapper (23,758 B)',
      address: '0xE2DaE82b5e20CFd5A8D7eCD60b31B62f72E234ed',
      txHash: '0x2db4f95a15f04d75051d0cea1a493cd731d1f0f2f2cfd1f45aad2906eef58226',
      block: 151_884_313,
      sourcify: 'match',
    },
    {
      name: 'OpeningAuctionV3',
      role: 'Admin-free v3 registry wiring BidPass roots & VestingLotWrapper clones (reuses frozen cWBNB)',
      address: '0xE8C9F3878C0008209d88839cA7a48515339368F8',
      txHash: '0x10de9f224d2199ce488d2897b249455a18fae594ddafbb8cca041affc8a8d8a8',
      block: 151_884_320,
      sourcify: 'match',
    },
    {
      name: 'OpeningLauncherV3',
      role: 'Atomic #9200004 launcher enforcing expectedPayer == msg.sender (deployed by OpeningAuctionV3)',
      address: '0xF34fA5EC9250a87409137A61929c207B40506856',
      txHash: '0x10de9f224d2199ce488d2897b249455a18fae594ddafbb8cca041affc8a8d8a8',
      block: 151_884_320,
      sourcify: 'match',
    },
    {
      name: 'SealedOpenV3TradeModule (v3.0.0)',
      role: 'Slot-3 fail-closed Trade module (6-field 192-byte schema v3 incl. vestingDuration & allowlistRoot)',
      address: '0xa10409Ae7Ed438Bc8732177F2F31CB86bc879DDc',
      txHash: '0x06ad4201107d48d1bc6932c7197a3f55512d6d975648e0c59f3c75719b77a130',
      block: 151_884_326,
      sourcify: 'exact_match',
    },
    {
      name: 'SealedOpenV3PresetValidator (#9200004)',
      role: 'Preset #9200004 validator enforcing BN254-Fr allowlistRoot & vestingDuration [60, 3600]s',
      address: '0xE70672FE14173a81A11b0675e75d048543F1C538',
      txHash: '0x0aecef28f6b674f91dce053d023d4e5460863acde9d92b5ae3fd87b31b7ca88e',
      block: 151_884_338,
      sourcify: 'exact_match',
    },
  ] as readonly LiveContractRow[],
} as const;

export const BSC_TELEMETRY = {
  windowLabel: '72h BSC Mainnet · Blocks 139,445,529 → 140,021,132',
  tokensObserved: 9_367,
  creatorSelfBuyPct: '65.6%',
  externalSnipeB0Pct: '2.4%',
  externalSnipeB3Pct: '3.6%',
  externalSnipeB20Pct: '5.0%',
  block0ExternalPnlBnb: '+25.5 BNB',
  lateBuyerInflowBnb: '483 BNB',
  first3BlocksP99Wallets: 30,
  batchCapacity: 1_024,
  sameTxBundlingPct: '0.0%',
  sameFunderB0Pct: '0.6%',
  creatorFundedSnipeTokensPct: '5.3%',
} as const;

export function formatCwBnbAsBnb(units: number): string {
  const bnb = units / 1_000_000;
  return `${bnb.toFixed(6)} BNB`;
}

export function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}
