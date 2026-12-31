// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {OpenFourTypes as OF, ModuleEncodeSchema} from "oft/libraries/OpenFourTypes.sol";
import {IOpening, Phase} from "../src/Policy.sol";
import {SealedOpenTradeModule} from "../src/SealedOpenTradeModule.sol";
import {
    MerkleEligibilityVerifier,
    SealedOpenAllowlistComposer
} from "../examples/slot5-zk-allowlist/SealedOpenAllowlistComposer.sol";

contract MockOpeningAuction is IOpening {
    mapping(address => Phase) public phase;
    mapping(address => address) public book;

    function set(address token, Phase state, address book_) external {
        phase[token] = state;
        book[token] = book_;
    }
}

/// @notice Minimal OpenFourCore execution simulator wiring Slot-3 TradeModule.evaluate()
///         and Slot-5 CustomDataModule.afterHook() atomically in a single trade call.
contract MiniOpenFourCore {
    function initModules(
        SealedOpenTradeModule slot3,
        SealedOpenAllowlistComposer slot5,
        address token,
        bytes calldata slot3Params,
        bytes calldata slot5Params
    ) external {
        slot3.init(token, address(this), slot3Params, "2.0.0");
        slot5.init(token, address(this), slot5Params, "1.0.0");
    }

    function executeTrade(
        SealedOpenTradeModule slot3,
        SealedOpenAllowlistComposer slot5,
        address token,
        address trader,
        bool isBuy,
        uint256 executedAmount,
        uint256 curveQuote,
        bytes calldata proof
    ) external returns (bool slot3Allowed) {
        OF.TradeContext memory ctx;
        ctx.token = token;
        ctx.trader = trader;
        ctx.amount = executedAmount;
        ctx.isBuy = isBuy;
        ctx.timestamp = block.timestamp;
        ctx.blockNumber = block.number;
        ctx.proof = proof;

        OF.TradeResult memory res = slot3.evaluate(ctx);
        if (!res.allowed) {
            return false;
        }

        OF.TradeHookContext memory hookCtx;
        hookCtx.token = token;
        hookCtx.trader = trader;
        hookCtx.requestedAmount = executedAmount;
        hookCtx.executedAmount = executedAmount;
        hookCtx.isBuy = isBuy;
        hookCtx.timestamp = block.timestamp;
        hookCtx.blockNumber = block.number;
        hookCtx.curveQuote = curveQuote;
        hookCtx.traderQuote = curveQuote;
        hookCtx.proof = proof;

        slot5.afterHook(hookCtx);
        return true;
    }

    function executeMigrate(SealedOpenAllowlistComposer slot5, OF.MigrateHookContext calldata mCtx) external {
        slot5.onMigrate(mCtx);
    }
}

contract MalformedVerifier {
    uint256 public mode;

    function setMode(uint256 m) external {
        mode = m;
    }

    fallback() external {
        if (mode == 0) revert("boom");
        if (mode == 1) {
            assembly {
                mstore(0x00, 2)
                return(0x00, 0x20)
            }
        }
        assembly {
            mstore8(0x00, 1)
            return(0x00, 0x01)
        }
    }
}

/// @notice End-to-end composition proof combining UNMODIFIED src/SealedOpenTradeModule (Slot 3)
///         with examples/slot5-zk-allowlist/SealedOpenAllowlistComposer (Slot 5) on one OpenFour token.
contract Slot5AllowlistCompositionTest is Test {
    address constant TOKEN = address(0x4444);
    address constant OTHER_TOKEN = address(0x5555);
    address constant OPENING_BOOK = address(0xB00C);
    address constant PAYER = address(0xCAFE);
    address constant ALICE_FRESH_WALLET = address(0xA11CE);
    address constant ALICE_SYBIL_WALLET = address(0xA22CE);
    address constant BOB_FRESH_WALLET = address(0xB0B01);
    address constant STRANGER = address(0xDEAD);

    bytes32 constant ALICE_COMMITMENT = keccak256("alice-private-allowlist-secret-128b");
    bytes32 constant BOB_COMMITMENT = keccak256("bob-private-allowlist-secret-128b");
    uint64 constant ALLOWLIST_WINDOW = 600;
    uint256 constant NULLIFIER_CAP = 100_000_000 ether;

    MiniOpenFourCore core;
    MockOpeningAuction auction;
    SealedOpenTradeModule slot3Impl;
    SealedOpenTradeModule slot3Gate;
    MerkleEligibilityVerifier verifier;
    SealedOpenAllowlistComposer slot5Impl;
    SealedOpenAllowlistComposer slot5Composer;

    bytes32 root;
    bytes32 aliceLeaf;
    bytes32 bobLeaf;

    function _hashPair(bytes32 a, bytes32 b) private pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _leaf(bytes32 commitment) private pure returns (bytes32) {
        return keccak256(bytes.concat(keccak256(abi.encode(commitment))));
    }

    function _nullifier(address token, bytes32 commitment) private view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, token, commitment));
    }

    function _encodeTradeProof(address token, bytes32 commitment, bytes32 sibling) private view returns (bytes memory) {
        bytes32[] memory path = new bytes32[](1);
        path[0] = sibling;
        bytes memory inner = abi.encode(commitment, path);
        return abi.encode(_nullifier(token, commitment), inner);
    }

    function setUp() public {
        vm.warp(1_760_000_000);
        core = new MiniOpenFourCore();
        auction = new MockOpeningAuction();
        verifier = new MerkleEligibilityVerifier();

        aliceLeaf = _leaf(ALICE_COMMITMENT);
        bobLeaf = _leaf(BOB_COMMITMENT);
        root = _hashPair(aliceLeaf, bobLeaf);

        // Slot 3: unmodified src/SealedOpenTradeModule
        slot3Impl = new SealedOpenTradeModule();
        slot3Gate = SealedOpenTradeModule(Clones.clone(address(slot3Impl)));

        // Slot 5: SealedOpenAllowlistComposer
        slot5Impl = new SealedOpenAllowlistComposer();
        slot5Composer = SealedOpenAllowlistComposer(Clones.clone(address(slot5Impl)));

        bytes memory slot3Params = abi.encode(uint32(60), uint32(120), address(auction), PAYER);
        bytes memory slot5Params =
            abi.encode(address(auction), address(verifier), root, ALLOWLIST_WINDOW, NULLIFIER_CAP);
        core.initModules(slot3Gate, slot5Composer, TOKEN, slot3Params, slot5Params);
    }

    function testSlot5InitDescriptorAndSchema() public {
        bytes memory params = abi.encode(address(auction), address(verifier), root, ALLOWLIST_WINDOW, NULLIFIER_CAP);
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        slot5Impl.init(TOKEN, address(core), params, "1.0.0");
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        slot5Composer.init(TOKEN, address(core), params, "1.0.0");

        (bytes8 tagId, string memory tag, string memory ver) = slot5Composer.descriptor();
        assertEq(tag, "module.data.sealed_open_zk_allowlist");
        assertEq(tagId, bytes8(keccak256(bytes(tag))));
        assertEq(ver, "1.0.0");
        assertEq(slot5Composer.getInitParams(), params);

        ModuleEncodeSchema memory s = slot5Composer.moduleEncodeSchema();
        assertEq(s.kind, "customData");
        assertEq(s.version, 1);
        assertEq(s.params.length, 5);
        assertEq(s.params[0].name, "auction");
        assertEq(s.params[1].name, "verifier");
        assertEq(s.params[2].name, "eligibilityRoot");
        assertEq(s.params[3].name, "allowlistDuration");
        assertEq(s.params[4].name, "maxPerNullifier");
    }

    function testSlot5InitRejectsInvalidBindingsAndBounds() public {
        SealedOpenAllowlistComposer fresh = SealedOpenAllowlistComposer(Clones.clone(address(slot5Impl)));
        bytes memory validRaw = abi.encode(address(auction), address(verifier), root, ALLOWLIST_WINDOW, NULLIFIER_CAP);

        vm.expectRevert(SealedOpenAllowlistComposer.InvalidBinding.selector);
        fresh.init(address(0), address(core), validRaw, "1.0.0");

        vm.expectRevert(SealedOpenAllowlistComposer.InvalidBinding.selector);
        fresh.init(TOKEN, address(0), validRaw, "1.0.0");

        vm.expectRevert(SealedOpenAllowlistComposer.InvalidParams.selector);
        fresh.init(TOKEN, address(core), hex"1234", "1.0.0");

        vm.expectRevert(SealedOpenAllowlistComposer.InvalidParams.selector);
        fresh.init(
            TOKEN,
            address(core),
            abi.encode(address(auction), STRANGER, root, ALLOWLIST_WINDOW, NULLIFIER_CAP),
            "1.0.0"
        );

        vm.expectRevert(SealedOpenAllowlistComposer.InvalidParams.selector);
        fresh.init(
            TOKEN,
            address(core),
            abi.encode(address(auction), address(verifier), root, uint64(59), NULLIFIER_CAP),
            "1.0.0"
        );
        vm.expectRevert(SealedOpenAllowlistComposer.InvalidParams.selector);
        fresh.init(
            TOKEN,
            address(core),
            abi.encode(address(auction), address(verifier), root, uint64(86_401), NULLIFIER_CAP),
            "1.0.0"
        );
    }

    function testEndToEndSlot3UniformOpenPlusSlot5PrivateAllowlistAndSybilCap() public {
        bytes memory aliceProof = _encodeTradeProof(TOKEN, ALICE_COMMITMENT, bobLeaf);

        // Phase 1 (OPEN): Even an allowlisted wallet with a valid ZK/Merkle proof is blocked by Slot 3 from FCFS sniping.
        auction.set(TOKEN, Phase.OPEN, OPENING_BOOK);
        assertFalse(
            core.executeTrade(
                slot3Gate, slot5Composer, TOKEN, ALICE_FRESH_WALLET, true, 50_000_000 ether, 0.01 ether, aliceProof
            ),
            "Slot-3 must block direct FCFS buys during OPEN even with valid allowlist proof"
        );

        // Phase 2 (EXECUTING): Only OpenBell OpeningBook can execute uniform opening batch; Slot 5 records and exempts it.
        auction.set(TOKEN, Phase.EXECUTING, OPENING_BOOK);
        assertFalse(
            core.executeTrade(
                slot3Gate, slot5Composer, TOKEN, ALICE_FRESH_WALLET, true, 50_000_000 ether, 0.01 ether, aliceProof
            ),
            "Non-book trader must remain blocked during EXECUTING"
        );
        assertTrue(
            core.executeTrade(slot3Gate, slot5Composer, TOKEN, OPENING_BOOK, true, 5_000_000_000 ether, 0.030132 ether, ""),
            "OpeningBook uniform opening batch must execute cleanly across Slot 3 + Slot 5"
        );
        assertTrue(slot5Composer.openingExecuted());
        assertEq(slot5Composer.openingExecutedAmount(), 5_000_000_000 ether);
        assertEq(slot5Composer.allowlistEndsAt(), uint64(block.timestamp) + ALLOWLIST_WINDOW);

        // Phase 3 (EXECUTED, inside allowlist window): Alice buys from a fresh wallet using her private proof.
        auction.set(TOKEN, Phase.EXECUTED, OPENING_BOOK);
        assertTrue(slot5Composer.isAllowlistWindowActive());

        // Unproved stranger rejected in allowlist window
        vm.expectRevert(SealedOpenAllowlistComposer.InvalidEligibilityProof.selector);
        core.executeTrade(slot3Gate, slot5Composer, TOKEN, STRANGER, true, 10_000_000 ether, 0.002 ether, "");

        // Alice fresh wallet succeeds for 60M (<= 100M nullifier cap)
        assertTrue(
            core.executeTrade(
                slot3Gate, slot5Composer, TOKEN, ALICE_FRESH_WALLET, true, 60_000_000 ether, 0.006 ether, aliceProof
            )
        );
        bytes32 aliceNullifier = _nullifier(TOKEN, ALICE_COMMITMENT);
        assertEq(slot5Composer.nullifierBought(aliceNullifier), 60_000_000 ether);

        // Sybil / multi-wallet attempt: Alice switches to a second wallet with the same allowlist identity -> exceeds 100M cap -> REVERTED
        vm.expectRevert(
            abi.encodeWithSelector(
                SealedOpenAllowlistComposer.NullifierCapExceeded.selector,
                aliceNullifier,
                110_000_000 ether,
                NULLIFIER_CAP
            )
        );
        core.executeTrade(
            slot3Gate, slot5Composer, TOKEN, ALICE_SYBIL_WALLET, true, 50_000_000 ether, 0.005 ether, aliceProof
        );

        // Cross-token proof replay fails closed; valid Bob proof succeeds
        {
            bytes memory wrongTokenProof = _encodeTradeProof(OTHER_TOKEN, BOB_COMMITMENT, aliceLeaf);
            vm.expectRevert(SealedOpenAllowlistComposer.InvalidEligibilityProof.selector);
            core.executeTrade(
                slot3Gate, slot5Composer, TOKEN, BOB_FRESH_WALLET, true, 25_000_000 ether, 0.003 ether, wrongTokenProof
            );
            bytes memory bobProof = _encodeTradeProof(TOKEN, BOB_COMMITMENT, aliceLeaf);
            assertTrue(
                core.executeTrade(
                    slot3Gate, slot5Composer, TOKEN, BOB_FRESH_WALLET, true, 100_000_000 ether, 0.012 ether, bobProof
                )
            );
        }

        // Sells are NEVER blocked during allowlist window (anti-honeypot)
        assertTrue(
            core.executeTrade(slot3Gate, slot5Composer, TOKEN, ALICE_FRESH_WALLET, false, 10_000_000 ether, 0.001 ether, "")
        );
        assertEq(slot5Composer.totalSellVolume(), 10_000_000 ether);

        // Phase 4 (Allowlist window expired): anyone can buy freely without proof
        vm.warp(block.timestamp + ALLOWLIST_WINDOW + 1);
        assertFalse(slot5Composer.isAllowlistWindowActive());
        assertTrue(core.executeTrade(slot3Gate, slot5Composer, TOKEN, STRANGER, true, 25_000_000 ether, 0.004 ether, ""));

        // Phase 5 (Migration): onMigrate records graduation cleanly
        OF.MigrateHookContext memory mCtx = OF.MigrateHookContext({
            vault: address(0x1111),
            token: TOKEN,
            quoteAsset: address(0x2222),
            creator: PAYER,
            totalRaised: 0.1 ether,
            remainingForSale: 0,
            timestamp: block.timestamp
        });
        core.executeMigrate(slot5Composer, mCtx);
        assertTrue(slot5Composer.migrated());
        assertEq(slot5Composer.migratedTotalRaised(), 0.1 ether);
    }

    function testOneTimeNullifierModeBlocksSecondBuyEvenFromDifferentWallet() public {
        // Deploy composer with maxPerNullifier == 0 (strict one-time nullifier mode)
        SealedOpenAllowlistComposer oneShot = SealedOpenAllowlistComposer(Clones.clone(address(slot5Impl)));
        oneShot.init(
            TOKEN,
            address(core),
            abi.encode(address(auction), address(verifier), root, ALLOWLIST_WINDOW, uint256(0)),
            "1.0.0"
        );

        auction.set(TOKEN, Phase.REFUNDING, OPENING_BOOK);
        bytes memory aliceProof = _encodeTradeProof(TOKEN, ALICE_COMMITMENT, bobLeaf);

        bool first = core.executeTrade(slot3Gate, oneShot, TOKEN, ALICE_FRESH_WALLET, true, 10_000_000 ether, 0.001 ether, aliceProof);
        assertTrue(first);

        // Second buy using the same nullifier from a brand-new wallet is rejected immediately
        vm.expectRevert(
            abi.encodeWithSelector(
                SealedOpenAllowlistComposer.NullifierAlreadyUsed.selector, _nullifier(TOKEN, ALICE_COMMITMENT)
            )
        );
        core.executeTrade(slot3Gate, oneShot, TOKEN, ALICE_SYBIL_WALLET, true, 10_000_000 ether, 0.001 ether, aliceProof);
    }

    function testOnlyCoreAndMalformedVerifierFailClosed() public {
        OF.TradeHookContext memory hookCtx;
        hookCtx.token = TOKEN;
        hookCtx.trader = STRANGER;
        hookCtx.isBuy = true;

        vm.prank(STRANGER);
        vm.expectRevert(SealedOpenAllowlistComposer.OnlyCore.selector);
        slot5Composer.afterHook(hookCtx);

        OF.MigrateHookContext memory mCtx;
        mCtx.token = TOKEN;
        vm.prank(STRANGER);
        vm.expectRevert(SealedOpenAllowlistComposer.OnlyCore.selector);
        slot5Composer.onMigrate(mCtx);

        // Wrong token rejected even from Core
        hookCtx.token = OTHER_TOKEN;
        vm.prank(address(core));
        vm.expectRevert(SealedOpenAllowlistComposer.InvalidToken.selector);
        slot5Composer.afterHook(hookCtx);

        // Malformed / reverting / dirty-word verifier fails closed cleanly
        MalformedVerifier badVer = new MalformedVerifier();
        SealedOpenAllowlistComposer badComp = SealedOpenAllowlistComposer(Clones.clone(address(slot5Impl)));
        badComp.init(
            TOKEN,
            address(core),
            abi.encode(address(auction), address(badVer), root, ALLOWLIST_WINDOW, NULLIFIER_CAP),
            "1.0.0"
        );
        bytes32 dummyNullifier = keccak256("dummy");
        for (uint256 m = 0; m < 3; ++m) {
            badVer.setMode(m);
            assertFalse(badComp.canBuyInAllowlistWindow(ALICE_FRESH_WALLET, 1 ether, dummyNullifier, hex"1234"));
        }
    }
}
