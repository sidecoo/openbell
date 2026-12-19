// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {StdFhevmChains} from "@fhevm/forge/StdFhevmChains.sol";
import {Plaintexts, EncryptedInput} from "@fhevm/forge/TestFhevm.sol";
import {LibEncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {console2} from "forge-std/console2.sol";
import {Vm} from "forge-std/Vm.sol";
import {Flow, OpeningAuction, OpeningBook, ConfidentialWBNB, ConfidentialBNC4, Policy, Phase, OF, IOpenFourCore, IOpenFourVault, IERC20} from "./Flow.sol";
import {ForkTools, OpenFour, IOpenFourCurveModule} from "./ForkTools.sol";
import {Install} from "../script/Deploy.s.sol";
import {LotWrapper} from "../src/LotWrapper.sol";

interface ICoreMigrate {
    function migrate(address token) external;
}

interface IStock4TaxTokenState {
    function feeAccumulated() external view returns (uint256);
    function totalTaxCollected() external view returns (uint256);
    function sellFeeRate() external view returns (uint256);
    function buyFeeRate() external view returns (uint256);
}

/// Full opening call auction lifecycle against our fork-deployed OpenFour Core on chain 97.
contract ForkTest is Flow {
    using LibEncryptedInput for EncryptedInput;
    uint256 private nonceBase = 900_000;
    ConfidentialBNC4 private stock4Currency;
    bool private stock4Registered;

    function setUp() public override {
        super.setUp();
        StdFhevmChains.FhevmChain memory chain = getFhevmChain("bnb_smart_chain_testnet");
        chain.rpcUrl = vm.envOr("FORK_RPC", string("http://127.0.0.1:8551"));
        fhevm.createSelectFork(chain);
        assertEq(block.chainid, 97, "expected BSC testnet chain 97");
        disableHCULimits();

        core = ForkTools.core();
        address owner = ForkTools.owner();
        vm.deal(owner, 10 ether);
        vm.startPrank(owner);
        Install.Deployed memory d = Install.deploy(core, owner, owner, vm.getNonce(owner));
        vm.stopPrank();
        auction = d.auction;
        currency = d.currency;
        stock4Currency = d.stock4Currency;
        stock4Registered = d.stock4Registered;
        launcher = auction.launcher();

        // Compute the exact 32-level supply table N_0..N_31 from the live bondingV1 curve + FeeRouter.
        uint256 snap = fhevm.snapshotState();
        (bytes memory probeArgs, bytes memory probeSig) = ForkTools.signed(address(this), address(0), address(this), 777_001);
        address probeToken = core.createToken(probeArgs, probeSig);
        OF.RuntimeConfig memory cfg = OpenFour.config(core, probeToken);
        uint256 initial = IOpenFourCurveModule(cfg.curveModule).getInitialPrice() * Policy.LOT / 1 ether / Policy.UNIT;
        uint64[] memory grid = new uint64[](32);
        grid[0] = uint64(initial);
        for (uint256 i = 1; i < 32; ++i) grid[i] = (grid[i - 1] * 11 + 9) / 10;

        uint64[] memory computed = new uint64[](32);
        uint64 n = 0;
        for (uint256 k = 0; k < 32; ++k) {
            while (n < Policy.CAP) {
                uint256 nextGross = OpenFour.cost(core, probeToken, cfg.curveModule, cfg.vault, Policy.PID, cfg.createBlock, n + 1, Policy.LOT);
                uint256 nextUnits = (nextGross + Policy.UNIT - 1) / Policy.UNIT;
                if (nextUnits <= uint256(n + 1) * grid[k]) {
                    n++;
                } else {
                    break;
                }
            }
            computed[k] = n;
        }
        assertTrue(fhevm.revertToState(snap));
        for (uint256 k = 0; k < 32; ++k) table.push(computed[k]);

        b = _create(1);
    }

    function _args(uint256 id) internal view override returns (bytes memory, bytes memory) {
        return ForkTools.signed(address(launcher), address(auction), address(this), nonceBase + id);
    }

    function test_forkGateBlocksAllNonAuctionTradesUntilOpen() public {
        address trader = _user(401);
        vm.deal(trader, 2 ether);
        address t = b.token();

        // PREPARING
        _phase(Phase.PREPARING);
        vm.startPrank(trader);
        w.deposit{value: 0.2 ether}();
        w.approve(address(core), type(uint256).max);
        vm.expectRevert();
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");
        vm.expectRevert();
        core.buyByBudget(t, 0.01 ether, 0, 0, "");
        vm.stopPrank();

        // OPEN
        vm.warp(b.opensAt());
        _phase(Phase.OPEN);
        vm.prank(trader);
        vm.expectRevert();
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");

        // CLEARING -> DECRYPTING -> PRICED -> UNWRAP_REQUESTED -> UNWRAPPED
        _orders(5, 20, 8);
        _clear();
        _phase(Phase.DECRYPTING);
        vm.prank(trader);
        vm.expectRevert();
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");

        _settle();
        _phase(Phase.PRICED);
        vm.prank(trader);
        vm.expectRevert();
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");

        _burn();
        _phase(Phase.UNWRAP_REQUESTED);
        vm.prank(trader);
        vm.expectRevert();
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");

        _finish();
        _phase(Phase.UNWRAPPED);
        vm.prank(trader);
        vm.expectRevert();
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");

        // Execute succeeds; normal trading resumes
        _success();
    }

    function test_forkNormalTradingResumesBuyAndSellAfterExecution() public {
        _unwrapped();
        _success();
        _phase(Phase.EXECUTED);

        address t = b.token();
        address trader = _user(402);
        vm.deal(trader, 2 ether);
        vm.startPrank(trader);
        w.deposit{value: 0.2 ether}();
        w.approve(address(core), type(uint256).max);

        // Normal buy resumes on OpenFour Core
        uint256 wBefore = w.balanceOf(trader);
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");
        uint256 tokBal = IERC20(t).balanceOf(trader);
        assertEq(tokBal, Policy.LOT, "post-auction buy exact amount");
        assertGt(wBefore - w.balanceOf(trader), 0, "post-auction buy spent WBNB");

        // Normal sell resumes on OpenFour Core (Core unwraps WBNB quote and pays native BNB to seller)
        IERC20(t).approve(address(core), tokBal);
        uint256 bnbBeforeSell = trader.balance;
        core.sell(t, tokBal / 2, 0, 0, "");
        assertEq(IERC20(t).balanceOf(trader), tokBal / 2, "post-auction sell token delta");
        assertGt(trader.balance, bnbBeforeSell, "post-auction sell received native BNB");
        vm.stopPrank();
    }

    function test_forkNormalTradingResumesAfterRefund() public {
        // Trigger failure (< 3 funded orders) -> REFUNDING
        _orders(2, 10, 5);
        _clear();
        _settle();
        _refund();
        _phase(Phase.REFUNDING);

        // Normal buy & sell on OpenFour Core resume immediately
        address t = b.token();
        address trader = _user(403);
        vm.deal(trader, 2 ether);
        vm.startPrank(trader);
        w.deposit{value: 0.2 ether}();
        w.approve(address(core), type(uint256).max);
        core.buy(t, Policy.LOT, 0.2 ether, 0, "");
        assertEq(IERC20(t).balanceOf(trader), Policy.LOT);
        IERC20(t).approve(address(core), Policy.LOT);
        uint256 bnbBefore = trader.balance;
        core.sell(t, Policy.LOT, 0, 0, "");
        assertEq(IERC20(t).balanceOf(trader), 0);
        assertGt(trader.balance, bnbBefore);
        vm.stopPrank();
    }

    function test_forkLogSupplyTableAndRegisterGas() public {
        for (uint256 k = 0; k < 32; ++k) {
            console2.log("N_k", k, b.prices(1)[k], table[k]);
        }
        assertEq(table[0], 0);
        assertEq(table[31], Policy.CAP);
        OpeningBook second = _create(777);
        assertEq(auction.book(second.token()), address(second));
    }

    function _computeStock4Table(address founderEoa) private returns (uint64[] memory sTable) {
        uint256 snap = fhevm.snapshotState();
        (bytes memory pArgs, bytes memory pSig) =
            ForkTools.signedStock4(address(this), address(0), address(this), founderEoa, 300, 888_001);
        address pTok = core.createToken(pArgs, pSig);
        OF.RuntimeConfig memory cfg = OpenFour.config(core, pTok);
        uint256 initial = IOpenFourCurveModule(cfg.curveModule).getInitialPrice() * Policy.STOCK4_LOT / 1 ether / Policy.UNIT;
        uint64[] memory grid = new uint64[](32);
        grid[0] = uint64(initial);
        for (uint256 i = 1; i < 32; ++i) grid[i] = (grid[i - 1] * 11 + 9) / 10;

        sTable = new uint64[](32);
        uint64 n = 0;
        for (uint256 k = 0; k < 32; ++k) {
            while (n < Policy.STOCK4_CAP) {
                uint256 nextGross = OpenFour.cost(
                    core, pTok, cfg.curveModule, cfg.vault, Policy.STOCK4_PID, cfg.createBlock, n + 1, Policy.STOCK4_LOT
                );
                uint256 nextUnits = (nextGross + Policy.UNIT - 1) / Policy.UNIT;
                if (nextUnits <= uint256(n + 1) * grid[k]) n++;
                else break;
            }
            sTable[k] = n;
            console2.log("STOCK4_N", k, grid[k], n);
        }
        assertTrue(fhevm.revertToState(snap));
    }

    function _verifyStock4PostOpenAndGraduate(address stTok, OpeningBook sb) private {
        uint256 taxAfterOpening = IStock4TaxTokenState(stTok).totalTaxCollected();
        assertGt(taxAfterOpening, 0, "3% buy tax credited during sealed opening");
        address trader = _user(930);
        deal(Policy.BNC4, trader, 5 ether);
        vm.startPrank(trader);
        IERC20(Policy.BNC4).approve(address(core), type(uint256).max);
        core.buy(stTok, Policy.STOCK4_LOT, 1 ether, 0, "");
        assertEq(IERC20(stTok).balanceOf(trader), Policy.STOCK4_LOT);
        uint256 taxAfterBuy = IStock4TaxTokenState(stTok).totalTaxCollected();
        assertGt(taxAfterBuy, taxAfterOpening, "3% buy tax credited on post-open buy");

        IERC20(stTok).approve(address(core), Policy.STOCK4_LOT);
        core.sell(stTok, Policy.STOCK4_LOT, 0, 0, "");
        assertGt(IStock4TaxTokenState(stTok).totalTaxCollected(), taxAfterBuy, "3% sell tax credited to Stock4TaxToken");

        uint256 rem = IOpenFourVault(sb.vault()).remainingForSale();
        vm.recordLogs();
        core.buy(stTok, rem, 5 ether, 0, "");
        assertEq(IOpenFourVault(sb.vault()).remainingForSale(), 0);
        vm.stopPrank();

        if (IOpenFourVault(sb.vault()).phase() == OF.Phase.MigratePending) {
            ICoreMigrate(address(core)).migrate(stTok);
        }
        assertEq(uint8(IOpenFourVault(sb.vault()).phase()), uint8(OF.Phase.Migrated), "expected Migrated phase");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool sawMigrateExecuted = false;
        bool sawMemePoolCreated = false;
        bytes32 memePoolTopic = keccak256("MemePoolCreated(address,address,bytes32,uint160,uint128)");
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(core) && logs[i].topics[0] == IOpenFourCore.MigrateExecuted.selector) {
                sawMigrateExecuted = true;
                (,, bytes8 migrateTagId,,,,,) = abi.decode(
                    logs[i].data, (address, address, bytes8, uint256, uint256, bytes32, uint8, bytes)
                );
                assertEq(migrateTagId, bytes8(0x4d9a569156253e90));
            }
            if (logs[i].topics[0] == memePoolTopic) {
                sawMemePoolCreated = true;
            }
        }
        assertTrue(sawMigrateExecuted, "expected MigrateExecuted (0x4d9a569156253e90)");
        assertTrue(sawMemePoolCreated, "expected MemePoolCreated on sandbox SIH manager");
    }

    function test_forkStock4EncryptedOpeningTaxedSellAndSandboxSihGraduation() public {
        if (!stock4Registered) return;

        address founderEoa = _user(910);
        uint64[] memory sTable = _computeStock4Table(founderEoa);

        (bytes memory sArgs, bytes memory sSig) =
            ForkTools.signedStock4(address(launcher), address(auction), address(this), founderEoa, 300, 888_002);
        (address stTok, address stInst) = launcher.launch{value: BOND}(sArgs, sSig, sTable);
        OpeningBook sb = OpeningBook(stInst);
        assertEq(auction.book(stTok), stInst);
        assertEq(IStock4TaxTokenState(stTok).buyFeeRate(), 300);
        assertEq(IStock4TaxTokenState(stTok).sellFeeRate(), 300);

        address sniper = _user(911);
        deal(Policy.BNC4, sniper, 1 ether);
        vm.startPrank(sniper);
        IERC20(Policy.BNC4).approve(address(core), type(uint256).max);
        vm.expectRevert();
        core.buy(stTok, Policy.STOCK4_LOT, 1 ether, 0, "");
        vm.stopPrank();

        vm.warp(sb.opensAt());
        (,,, bytes32 ladder,,) = sb.info(1);
        for (uint256 i; i < 3; ++i) {
            address u = _user(920 + i);
            vm.deal(u, 1 ether);
            deal(Policy.BNC4, u, 1 ether);
            vm.startPrank(u);
            IERC20(Policy.BNC4).approve(address(stock4Currency), 1 ether);
            stock4Currency.wrap(u, 1 ether);
            stock4Currency.setOperator(address(sb), type(uint48).max);
            vm.stopPrank();

            EncryptedInput memory e = encryptValues(tvUint64(2), tvUint8(4), address(sb), u);
            vm.prank(u);
            sb.submitBuy{value: 1e14}(ladder, 1, e.externalEuint64At(0), e.externalEuint8At(1), e.inputProof());
        }

        vm.warp(sb.opensAt() + 121);
        for (uint256 j; j < 6; ++j) sb.clearStep(1);
        (Plaintexts memory pt, bytes memory settleSig) = decryptPublicWithSignatures(sb.handles(1));
        sb.settle(1, pt.abiEncoded(), settleSig);
        sb.requestUnwrap();
        bytes32[] memory uHandles = new bytes32[](1);
        uHandles[0] = sb.requestId();
        (, bytes memory uSig) = decryptPublicWithSignatures(uHandles);
        sb.finalizeUnwrap(uSig);
        sb.execute();
        assertEq(uint8(auction.phase(stTok)), uint8(Phase.EXECUTED));

        uint256[] memory one = new uint256[](1);
        one[0] = 0;
        sb.prepareClaim(0);
        sb.claim(one);
        LotWrapper lots = LotWrapper(address(sb.base()));
        assertEq(lots.rate(), Policy.STOCK4_LOT);
        assertEq(_balance(lots.confidentialBalanceOf(_user(920))), 2);

        _verifyStock4PostOpenAndGraduate(stTok, sb);
    }
}
