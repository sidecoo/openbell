// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm, Plaintexts, EncryptedInput} from "@fhevm/forge/TestFhevm.sol";
import {LibEncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {OpenFourTypes as OF, ModuleEncodeSchema} from "oft/libraries/OpenFourTypes.sol";
import {IOpenFourCore} from "oft/interfaces/IOpenFourCore.sol";
import {Policy, Phase} from "../src/Policy.sol";
import {ConfidentialWBNB, PublicDisclosureDisabled} from "../src/LotWrapper.sol";
import {PolicyV3} from "../v3/PolicyV3.sol";
import {HonkVerifier, IVerifier} from "../v3/AllowlistHonkVerifier.sol";
import {BidPass} from "../v3/BidPass.sol";
import {VestingLotWrapper} from "../v3/VestingLotWrapper.sol";
import {OpeningBookV3} from "../v3/OpeningBookV3.sol";
import {OpeningAuctionV3} from "../v3/OpeningAuctionV3.sol";
import {OpeningLauncherV3} from "../v3/OpeningLauncherV3.sol";
import {SealedOpenV3TradeModule} from "../v3/SealedOpenV3TradeModule.sol";
import {SealedOpenV3PresetValidator} from "../v3/SealedOpenV3PresetValidator.sol";
import {Coin} from "./Venue.sol";
import {NoirAllowlistFixtures} from "./fixtures/NoirAllowlistFixtures.sol";

/// @notice Minimal local OpenFourCore harness for Preset #9200004 (BondingV1 WBNB + ZK BidPass + VestingLotWrapper).
contract VenueV3 {
    mapping(address => OF.RuntimeConfig) private configs;
    mapping(address => uint256) public sold;
    address public wrappedNative = Policy.WBNB;
    address public feeRouter = address(this);
    address public gateV3Impl = address(new SealedOpenV3TradeModule());
    address public forcedNextToken;

    function forceNextToken(address tok) external {
        forcedNextToken = tok;
    }

    function createToken(bytes calldata data, bytes calldata) external payable returns (address token) {
        OF.CreateTokenArgs memory a = abi.decode(data, (OF.CreateTokenArgs));
        if (forcedNextToken != address(0)) {
            token = forcedNextToken;
            forcedNextToken = address(0);
        } else {
            token = address(new Coin());
        }
        OF.RuntimeConfig storage c = configs[token];
        c.token = token;
        c.creator = msg.sender;
        c.presetId = a.presetId;
        c.exists = true;
        c.saleAmount = Policy.SALE;
        c.maxSupply = Policy.MAX_SUPPLY;
        c.raiseAmount = Policy.RAISE;
        c.quoteAsset = Policy.WBNB;
        c.curveModule = address(this);
        c.vault = address(new VaultV3(this, token));
        c.tradeModule = Clones.clone(gateV3Impl);
        SealedOpenV3TradeModule(c.tradeModule).init(token, address(this), a.initParams.tradeParams, "3.0.0");
    }

    function tokens(address token) external view {
        bytes memory result = abi.encode(configs[token]);
        assembly ("memory-safe") {
            return(add(result, 64), sub(mload(result), 32))
        }
    }

    function getInitialPrice() external pure returns (uint256) {
        return 2_000_000;
    }

    function price(uint256 t) public pure returns (uint256) {
        return t * (200 + 10 * t) * Policy.UNIT - 123;
    }

    function evaluate(OF.CurveContext calldata a) external pure returns (OF.CurveResult memory) {
        return OF.CurveResult(true, price(a.amount / Policy.LOT), a.amount, "");
    }

    function previewDistribution(uint256, uint256, OF.FeeTier[] calldata, bool, uint256)
        external
        pure
        returns (uint256, uint256, uint256)
    {
        return (0, 0, 0);
    }

    function buy(address token, uint256 amount, uint256 cap, uint256, bytes calldata) external payable {
        OF.RuntimeConfig storage c = configs[token];
        OF.TradeContext memory ctx;
        ctx.isBuy = true;
        ctx.token = token;
        ctx.trader = msg.sender;
        require(SealedOpenV3TradeModule(c.tradeModule).evaluate(ctx).allowed);
        uint256 cost = price(amount / Policy.LOT);
        require(cost <= cap);
        Coin(c.quoteAsset).transferFrom(msg.sender, address(this), cost);
        sold[token] += amount;
        Coin(token).mint(msg.sender, amount);
    }
}

contract VaultV3 {
    VenueV3 immutable venue;
    address immutable token;

    constructor(VenueV3 v, address t) {
        venue = v;
        token = t;
    }

    function remainingForSale() external view returns (uint256) {
        return Policy.SALE - venue.sold(token);
    }

    function totalRaised() external pure returns (uint256) {
        return 0;
    }
}

/// @notice Comprehensive offline FHEVM + Real Noir UltraHonk ZK verification suite for OpenBell Preset #9200004.
contract Preset9200004Test is TestFhevm {
    using LibEncryptedInput for EncryptedInput;

    uint256 constant BOND = 5e15;
    uint256 constant FEE = 1e14;
    uint32 constant VESTING_SEC = 600; // 10 minutes linear unlock

    VenueV3 venue;
    ConfidentialWBNB currency;
    HonkVerifier verifier;
    BidPass bidPass;
    OpeningBookV3 bookImpl;
    OpeningAuctionV3 auction;
    OpeningLauncherV3 launcher;
    SealedOpenV3TradeModule tradeImpl;
    SealedOpenV3PresetValidator validator;
    uint64[] table;

    function setUp() public override {
        super.setUp();
        disableHCULimits();
        vm.etch(Policy.WBNB, address(new Coin()).code);
        vm.etch(NoirAllowlistFixtures.TOKEN_A, address(new Coin()).code);
        vm.etch(NoirAllowlistFixtures.TOKEN_B, address(new Coin()).code);

        venue = new VenueV3();
        currency = new ConfidentialWBNB();
        verifier = new HonkVerifier();

        uint64 n = vm.getNonce(address(this));
        address predictedAuction = vm.computeCreateAddress(address(this), n + 2);
        bidPass = new BidPass(IVerifier(address(verifier)), predictedAuction);
        bookImpl = new OpeningBookV3(
            predictedAuction,
            IOpenFourCore(address(venue)),
            currency,
            bidPass,
            Policy.LOT,
            Policy.CAP,
            PolicyV3.PID,
            Policy.TIMEOUT
        );
        auction = new OpeningAuctionV3(IOpenFourCore(address(venue)), currency, bidPass, bookImpl);
        assertEq(address(auction), predictedAuction);
        launcher = auction.launcher();
        tradeImpl = new SealedOpenV3TradeModule();
        validator = new SealedOpenV3PresetValidator(address(auction));

        uint64 p = 200;
        for (uint256 i; i < 32; i++) {
            uint64 lots = (p - 200) / 10;
            table.push(lots > Policy.CAP ? Policy.CAP : lots);
            p = (p * 11 + 9) / 10;
        }
    }

    function _launchPreset4(uint256 reqId, address forcedTok, uint32 vestSec)
        internal
        returns (address tok, OpeningBookV3 book, VestingLotWrapper wrapper)
    {
        if (forcedTok != address(0)) venue.forceNextToken(forcedTok);
        OF.CreateTokenArgs memory a;
        a.requestId = reqId;
        a.presetId = PolicyV3.PID;
        a.initParams.tradeParams = abi.encode(
            PolicyV3.Params({
                preparation: 60,
                window: 120,
                vestingDuration: vestSec,
                auction: address(auction),
                expectedPayer: address(this),
                allowlistRoot: NoirAllowlistFixtures.ROOT
            })
        );
        (address t, address inst) = launcher.launch{value: BOND}(abi.encode(a), "", table);
        tok = t;
        book = OpeningBookV3(inst);
        wrapper = VestingLotWrapper(auction.wrapperOf(tok));
    }

    function _fundBidder(address user, address bookAddr, uint256 wbnbWei) internal {
        vm.deal(user, 1 ether);
        Coin(Policy.WBNB).mint(user, wbnbWei);
        vm.startPrank(user);
        IERC20(Policy.WBNB).approve(address(currency), wbnbWei);
        currency.wrap(user, wbnbWei);
        currency.setOperator(bookAddr, type(uint48).max);
        vm.stopPrank();
    }

    function test_v3BidPassRealNoirProofsAntiFrontRunAndSybilCap() public {
        (address tok,,) = _launchPreset4(1, NoirAllowlistFixtures.TOKEN_A, VESTING_SEC);
        assertEq(tok, NoirAllowlistFixtures.TOKEN_A);
        assertEq(bidPass.launchRoot(tok), NoirAllowlistFixtures.ROOT);

        // 1. Mempool front-running attack: attacker copies Alice's exact proof + nullifier -> REVERTS
        address attacker = address(0xDEAD);
        vm.prank(attacker);
        vm.expectRevert();
        bidPass.claimPass(tok, NoirAllowlistFixtures.ALICE_NULLIFIER, NoirAllowlistFixtures.aliceProof());
        assertFalse(bidPass.hasPass(tok, attacker));
        assertFalse(bidPass.nullifierUsed(tok, NoirAllowlistFixtures.ALICE_NULLIFIER));

        // 2. Cross-token replay attack: Bob's proof for TOKEN_B submitted on TOKEN_A -> REVERTS
        vm.prank(NoirAllowlistFixtures.BOB_BIDDER);
        vm.expectRevert();
        bidPass.claimPass(tok, NoirAllowlistFixtures.BOB_TOKEN_B_NULLIFIER, NoirAllowlistFixtures.bobTokenBProof());

        // 3. Valid real Noir UltraHonk ZK proofs succeed for Alice, Bob, Carol
        vm.prank(NoirAllowlistFixtures.ALICE_BIDDER);
        bidPass.claimPass(tok, NoirAllowlistFixtures.ALICE_NULLIFIER, NoirAllowlistFixtures.aliceProof());
        assertTrue(bidPass.hasPass(tok, NoirAllowlistFixtures.ALICE_BIDDER));

        vm.prank(NoirAllowlistFixtures.BOB_BIDDER);
        bidPass.claimPass(tok, NoirAllowlistFixtures.BOB_NULLIFIER, NoirAllowlistFixtures.bobProof());
        assertTrue(bidPass.hasPass(tok, NoirAllowlistFixtures.BOB_BIDDER));

        vm.prank(NoirAllowlistFixtures.CAROL_BIDDER);
        bidPass.claimPass(tok, NoirAllowlistFixtures.CAROL_NULLIFIER, NoirAllowlistFixtures.carolProof());
        assertEq(bidPass.passCount(tok), 3);

        // 4. Sybil attack: Alice switches to a second fresh wallet with a valid ZK proof sharing her nullifier -> REVERTS
        vm.prank(NoirAllowlistFixtures.ALICE_SYBIL_BIDDER);
        vm.expectRevert(BidPass.NullifierAlreadyUsed.selector);
        bidPass.claimPass(tok, NoirAllowlistFixtures.ALICE_NULLIFIER, NoirAllowlistFixtures.aliceSybilProof());
        assertFalse(bidPass.hasPass(tok, NoirAllowlistFixtures.ALICE_SYBIL_BIDDER));

        // 5. Same wallet duplicate pass claim -> REVERTS
        vm.prank(NoirAllowlistFixtures.ALICE_BIDDER);
        vm.expectRevert(BidPass.PassAlreadyClaimed.selector);
        bidPass.claimPass(tok, bytes32(uint256(12345)), NoirAllowlistFixtures.aliceProof());
    }

    function test_v3GateSchemaAndValidatorBounds() public {
        SealedOpenV3TradeModule clone = SealedOpenV3TradeModule(Clones.clone(address(tradeImpl)));
        bytes memory raw = abi.encode(
            PolicyV3.Params(60, 120, VESTING_SEC, address(auction), address(this), NoirAllowlistFixtures.ROOT)
        );
        clone.init(NoirAllowlistFixtures.TOKEN_A, address(venue), raw, "3.0.0");

        (bytes8 tagId, string memory tag, string memory ver) = clone.descriptor();
        assertEq(tag, "module.trade.sealed_open_zk_vested");
        assertEq(tagId, bytes8(keccak256(bytes(tag))));
        assertEq(ver, "3.0.0");
        assertEq(clone.vestingDuration(), VESTING_SEC);
        assertEq(clone.allowlistRoot(), NoirAllowlistFixtures.ROOT);

        ModuleEncodeSchema memory s = clone.moduleEncodeSchema();
        assertEq(s.kind, "trade");
        assertEq(s.version, 3);
        assertEq(s.params.length, 6);
        assertEq(s.params[2].name, "vestingDuration");
        assertEq(s.params[5].name, "allowlistRoot");

        // Validator accepts valid #9200004 params
        OF.TokenInitParams memory tp;
        tp.maxSupply = Policy.MAX_SUPPLY;
        tp.saleAmount = Policy.SALE;
        tp.raiseAmount = Policy.RAISE;
        tp.quoteAsset = Policy.WBNB;
        tp.tradeParams = raw;
        validator.validate(PolicyV3.PID, tp);

        // Rejects wrong preset ID
        vm.expectRevert(SealedOpenV3PresetValidator.UnsupportedPreset.selector);
        validator.validate(Policy.PID, tp);

        // Rejects vestingDuration < 60
        tp.tradeParams = abi.encode(
            PolicyV3.Params(60, 120, 59, address(auction), address(this), NoirAllowlistFixtures.ROOT)
        );
        vm.expectRevert(Policy.InvalidParams.selector);
        validator.validate(PolicyV3.PID, tp);

        // Rejects root >= BN254_FR
        tp.tradeParams = abi.encode(
            PolicyV3.Params(60, 120, 600, address(auction), address(this), bytes32(PolicyV3.BN254_FR))
        );
        vm.expectRevert(Policy.InvalidParams.selector);
        validator.validate(PolicyV3.PID, tp);

        // Rejects non-empty customDataParams
        tp.tradeParams = raw;
        tp.customDataParams = hex"01";
        vm.expectRevert(SealedOpenV3PresetValidator.UnsupportedPreset.selector);
        validator.validate(PolicyV3.PID, tp);
    }

    function test_v3FullLifecycleBidPassGateLinearVestingAndSybilSplitInvariance() public {
        (address tok, OpeningBookV3 book, VestingLotWrapper wrapper) =
            _launchPreset4(2, NoirAllowlistFixtures.TOKEN_A, VESTING_SEC);

        address alice = NoirAllowlistFixtures.ALICE_BIDDER;
        address bob = NoirAllowlistFixtures.BOB_BIDDER;
        address carol = NoirAllowlistFixtures.CAROL_BIDDER;
        address stranger = address(0x57A46E);
        address keeper = address(0xEE9E2);

        _fundBidder(alice, address(book), 0.1 ether);
        _fundBidder(bob, address(book), 0.1 ether);
        _fundBidder(carol, address(book), 0.1 ether);
        _fundBidder(stranger, address(book), 0.1 ether);

        // Claim real Noir ZK BidPasses for Alice, Bob, Carol (stranger has none)
        vm.prank(alice);
        bidPass.claimPass(tok, NoirAllowlistFixtures.ALICE_NULLIFIER, NoirAllowlistFixtures.aliceProof());
        vm.prank(bob);
        bidPass.claimPass(tok, NoirAllowlistFixtures.BOB_NULLIFIER, NoirAllowlistFixtures.bobProof());
        vm.prank(carol);
        bidPass.claimPass(tok, NoirAllowlistFixtures.CAROL_NULLIFIER, NoirAllowlistFixtures.carolProof());

        vm.warp(book.opensAt());
        (,,, bytes32 ladder,,) = book.info(1);

        // Stranger WITHOUT BidPass is rejected at OpeningBookV3.submitBuy()
        {
            EncryptedInput memory eStr = encryptValues(tvUint64(4), tvUint8(10), address(book), stranger);
            vm.prank(stranger);
            vm.expectRevert(OpeningBookV3.MissingBidPass.selector);
            book.submitBuy{value: FEE}(ladder, 1, eStr.externalEuint64At(0), eStr.externalEuint8At(1), eStr.inputProof());
        }

        // Alice submits 4 lots, Bob 4 lots, Carol 2 lots (total 10 lots)
        {
            EncryptedInput memory eA = encryptValues(tvUint64(4), tvUint8(10), address(book), alice);
            vm.prank(alice);
            book.submitBuy{value: FEE}(ladder, 1, eA.externalEuint64At(0), eA.externalEuint8At(1), eA.inputProof());

            // Alice tries a 2nd bid with the same BidPass -> REVERTS DuplicateBidPassUse
            EncryptedInput memory eA2 = encryptValues(tvUint64(1), tvUint8(10), address(book), alice);
            vm.prank(alice);
            vm.expectRevert(OpeningBookV3.DuplicateBidPassUse.selector);
            book.submitBuy{value: FEE}(ladder, 1, eA2.externalEuint64At(0), eA2.externalEuint8At(1), eA2.inputProof());

            EncryptedInput memory eB = encryptValues(tvUint64(4), tvUint8(10), address(book), bob);
            vm.prank(bob);
            book.submitBuy{value: FEE}(ladder, 1, eB.externalEuint64At(0), eB.externalEuint8At(1), eB.inputProof());

            EncryptedInput memory eC = encryptValues(tvUint64(2), tvUint8(10), address(book), carol);
            vm.prank(carol);
            book.submitBuy{value: FEE}(ladder, 1, eC.externalEuint64At(0), eC.externalEuint8At(1), eC.inputProof());
        }

        // Permissionless keeper WITHOUT a BidPass clears, settles, unwraps, and executes!
        assertFalse(bidPass.hasPass(tok, keeper));
        vm.warp(book.opensAt() + 121);
        vm.startPrank(keeper);
        for (uint256 i; i < 6; i++) book.clearStep(1);
        (Plaintexts memory pt, bytes memory sig) = decryptPublicWithSignatures(book.handles(1));
        book.settle(1, pt.abiEncoded(), sig);
        book.requestUnwrap();
        bytes32[] memory h = new bytes32[](1);
        h[0] = book.requestId();
        (, bytes memory uSig) = decryptPublicWithSignatures(h);
        book.finalizeUnwrap(uSig);
        book.execute();
        vm.stopPrank();

        assertEq(uint8(auction.phase(tok)), uint8(Phase.EXECUTED));
        uint64 vStart = wrapper.vestingStart();
        assertEq(vStart, uint64(block.timestamp));
        assertEq(wrapper.vestedBps(), 0);

        // Claim encrypted vLOT receipts for Alice (id=0), Bob (id=1), Carol (id=2)
        uint256[] memory ids = new uint256[](1);
        for (uint256 i; i < 3; i++) {
            book.prepareClaim(i);
            ids[0] = i;
            book.claim(ids);
        }

        _verifyLinearVestingAndSybilSplit(tok, wrapper, alice, bob, vStart);
    }

    function _unwrapAndFinalize(VestingLotWrapper wrapper, address who, uint64 expectedLots) internal {
        euint64 bal = wrapper.confidentialBalanceOf(who);
        vm.prank(who);
        bytes32 req = wrapper.unwrap(who, who, bal);
        bytes32[] memory h = new bytes32[](1);
        h[0] = req;
        (Plaintexts memory pt, bytes memory sig) = decryptPublicWithSignatures(h);
        uint64 lots = abi.decode(pt.abiEncoded(), (uint64));
        assertEq(lots, expectedLots);
        wrapper.finalizeUnwrap(req, lots, sig);
    }

    function _verifyLinearVestingAndSybilSplit(
        address tok,
        VestingLotWrapper wrapper,
        address alice,
        address bob,
        uint64 vStart
    ) internal {
        // OB-01 check: requestDiscloseEncryptedAmount disabled on VestingLotWrapper
        euint64 aliceBal = wrapper.confidentialBalanceOf(alice);
        vm.expectRevert(PublicDisclosureDisabled.selector);
        wrapper.requestDiscloseEncryptedAmount(aliceBal);

        // Direct wrap by non-book reverts OnlyBook
        vm.prank(alice);
        vm.expectRevert(VestingLotWrapper.OnlyBook.selector);
        wrapper.wrap(alice, Policy.LOT);

        // At t = vestingStart + 0s: Alice unwraps all 4 lots -> 0 ERC-20 immediately dumpable!
        _unwrapAndFinalize(wrapper, alice, 4);
        assertEq(IERC20(tok).balanceOf(alice), 0, "0% must be immediately dumpable at t=0");
        assertEq(wrapper.vestingTotal(alice), 4 * Policy.LOT);

        // Linear midpoint t = vestingStart + 300s (50%): Alice claims exact 50% (2 lots)
        vm.warp(vStart + 300);
        assertEq(wrapper.vestedBps(), 5000);
        wrapper.claimVested(alice);
        assertEq(IERC20(tok).balanceOf(alice), 2 * Policy.LOT);

        // Sybil-split invariance check on Bob (4 lots): split into 2 wallets (2 lots each) before unwrap at t=300s
        address bobAlt = address(0xB0B02);
        _verifyBobSybilSplit(tok, wrapper, alice, bob, bobAlt);

        // Full unlock at t = vestingStart + 600s (100%): everyone receives 100%
        vm.warp(vStart + 600);
        assertEq(wrapper.vestedBps(), 10_000);
        wrapper.claimVested(alice);
        wrapper.claimVested(bob);
        wrapper.claimVested(bobAlt);
        assertEq(IERC20(tok).balanceOf(alice), 4 * Policy.LOT);
        assertEq(IERC20(tok).balanceOf(bob) + IERC20(tok).balanceOf(bobAlt), 4 * Policy.LOT);
    }

    function _verifyBobSybilSplit(
        address tok,
        VestingLotWrapper wrapper,
        address alice,
        address bob,
        address bobAlt
    ) internal {
        EncryptedInput memory eSplit = encryptValues(tvUint64(2), address(wrapper), bob);
        vm.prank(bob);
        wrapper.confidentialTransfer(bobAlt, eSplit.externalEuint64At(0), eSplit.inputProof());

        _unwrapAndFinalize(wrapper, bob, 2);
        _unwrapAndFinalize(wrapper, bobAlt, 2);

        // Combined Bob + BobAlt unlocked at t=300s MUST equal Alice's exact 50% (2 lots, 0 wei advantage from splitting!)
        assertEq(IERC20(tok).balanceOf(bob), Policy.LOT);
        assertEq(IERC20(tok).balanceOf(bobAlt), Policy.LOT);
        assertEq(IERC20(tok).balanceOf(bob) + IERC20(tok).balanceOf(bobAlt), IERC20(tok).balanceOf(alice));
    }

    function test_v3PermissionlessAbortAfterTimeoutWorksWithoutBidPass() public {
        (address tok, OpeningBookV3 book,) = _launchPreset4(3, address(0), VESTING_SEC);
        address keeper = address(0xEE9E3);
        assertFalse(bidPass.hasPass(tok, keeper));
        (, uint64 closeAt,,,,) = book.info(1);
        vm.warp(uint256(closeAt) + Policy.TIMEOUT + 1);
        vm.prank(keeper);
        book.abort(1);
        assertEq(uint8(auction.phase(tok)), uint8(Phase.REFUNDING));
    }
}
