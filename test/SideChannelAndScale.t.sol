// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {TestFhevm, Plaintexts, EncryptedInput} from "@fhevm/forge/TestFhevm.sol";
import {FhevmHCUMeter} from "@fhevm/forge/IFhevm.sol";
import {LibEncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {Result} from "callbook/src/Clearing.sol";
import {Receipt as OrderReceipt} from "callbook/src/Orders.sol";
import {OpeningAuction, OpeningBook, OpeningLauncher, LotWrapper, ConfidentialWBNB, ConfidentialBNC4, Phase, Policy, IOpenFourCore, IOpenFourVault, OF} from "../src/OpeningAuction.sol";
import {Install} from "../script/Deploy.s.sol";
import {IWBNB, IERC20} from "./ForkTools.sol";
import {Venue, Coin} from "./Venue.sol";

/// @notice Dedicated v5 benchmark & side-channel suite (2 standalone tests; zero edits to deployed src/):
///         1. Measures gas, HCU, handle depth, and event-log shape across extreme secret inputs
///            (q=1/L=0, q=79/L=31, q=10/L=15, q=0/L=0 dummy).
///         2. Benchmarks a 50-order encrypted batch (48 funded + 2 ghost bids) through submitBuy,
///            6-step clearStep, settle, unwrap, execute, and all 50 individual claims.
contract SideChannelAndScaleTest is TestFhevm {
    using LibEncryptedInput for EncryptedInput;

    IWBNB constant W = IWBNB(Policy.WBNB);
    uint256 constant BOND = 5e15;
    uint64 constant CASH = 1_000_000;

    Venue venue;
    IOpenFourCore core;
    OpeningAuction auction;
    OpeningLauncher launcher;
    ConfidentialWBNB currency;
    ConfidentialBNC4 stock4Currency;
    uint64[] table;

    struct BidProfile {
        uint256 evmGas;
        uint256 txHcu;
        uint256 maxHandleDepth;
        uint256 bookLogCount;
        uint256 currencyLogCount;
        uint256 totalBookLogBytes;
        uint256 totalCurrencyLogBytes;
        bytes32 bookTopic0;
        bytes32 currencyTopic0;
    }

    function setUp() public override {
        super.setUp();
        disableHCULimits();
        vm.etch(Policy.WBNB, address(new Coin()).code);
        vm.etch(Policy.BNC4, address(new Coin()).code);
        venue = new Venue();
        core = IOpenFourCore(address(venue));
        (auction,,, currency, stock4Currency) = Install.deployCoreSet(core, address(this), vm.getNonce(address(this)));
        launcher = auction.launcher();
        uint64 price = 200;
        for (uint256 i; i < 32; i++) {
            uint64 n = (price - 200) / 10;
            table.push(n > Policy.CAP ? Policy.CAP : n);
            price = (price * 11 + 9) / 10;
        }
    }

    function _create(uint256 id) internal returns (OpeningBook b) {
        OF.CreateTokenArgs memory a;
        a.requestId = id;
        a.presetId = Policy.PID;
        a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, address(auction), address(this)));
        (, address inst) = launcher.launch{value: BOND}(abi.encode(a), "", table);
        return OpeningBook(inst);
    }

    function _user(uint256 i) internal pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encode("v5-bench-bidder", i)))));
    }

    function _fund(OpeningBook b, uint256 i, uint64 amount) internal {
        address u = _user(i);
        vm.deal(u, 3 ether);
        vm.startPrank(u);
        if (amount != 0) {
            W.deposit{value: amount * Policy.UNIT}();
            W.approve(address(currency), amount * Policy.UNIT);
            currency.wrap(u, amount * Policy.UNIT);
        }
        currency.setOperator(address(b), type(uint48).max);
        vm.stopPrank();
    }

    function _bal(euint64 h) internal returns (uint64) {
        return euint64.unwrap(h) == 0 ? 0 : plaintextOf(h);
    }

    function _absDiff(uint256 a, uint256 z) internal pure returns (uint256) {
        return a > z ? a - z : z - a;
    }

    function _measureSubmit(OpeningBook b, uint256 userIdx, uint64 q, uint8 k) internal returns (BidProfile memory prof) {
        address u = _user(userIdx);
        EncryptedInput memory e = encryptValues(tvUint64(q), tvUint8(k), address(b), u);
        (,,, bytes32 ladder,,) = b.info(1);

        resetHCU();
        vm.recordLogs();
        vm.prank(u);
        uint256 gasBefore = gasleft();
        b.submitBuy{value: 1e14}(ladder, 1, e.externalEuint64At(0), e.externalEuint8At(1), e.inputProof());
        prof.evmGas = gasBefore - gasleft();

        FhevmHCUMeter memory m = lastHCU();
        prof.txHcu = m.transaction;
        prof.maxHandleDepth = m.maxHandle;

        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(b)) {
                prof.bookLogCount++;
                prof.totalBookLogBytes += logs[i].data.length;
                if (prof.bookTopic0 == bytes32(0) && logs[i].topics.length > 0) {
                    prof.bookTopic0 = logs[i].topics[0];
                }
            } else if (logs[i].emitter == address(currency)) {
                prof.currencyLogCount++;
                prof.totalCurrencyLogBytes += logs[i].data.length;
                if (prof.currencyTopic0 == bytes32(0) && logs[i].topics.length > 0) {
                    prof.currencyTopic0 = logs[i].topics[0];
                }
            }
        }
    }

    function test_sideChannelGasAndLogIndistinguishability() public {
        OpeningBook b = _create(701);

        // Pre-fund bidders during PREPARING so cWBNB storage slots are initialized equally across participants
        _fund(b, 0, CASH); // Warm-up order so book/batch storage slots are initialized
        _fund(b, 1, CASH); // Case A: tiny low-tier bid (q=1, L=0)
        _fund(b, 2, CASH); // Case B: max-cap top-tier bid (q=79, L=31)
        _fund(b, 3, CASH); // Case C: mid-book bid (q=10, L=15)
        _fund(b, 4, CASH); // Case D: dummy zero-quantity bid (q=0, L=0)

        vm.warp(b.opensAt());
        _measureSubmit(b, 0, 5, 4);

        BidProfile memory smallLow = _measureSubmit(b, 1, 1, 0);
        BidProfile memory maxHigh = _measureSubmit(b, 2, 79, 31);
        BidProfile memory midBid = _measureSubmit(b, 3, 10, 15);
        BidProfile memory dummyZero = _measureSubmit(b, 4, 0, 0);

        console2.log("SIDE_CHANNEL q=1,L=0   gas/hcu/depth:", smallLow.evmGas, smallLow.txHcu, smallLow.maxHandleDepth);
        console2.log("SIDE_CHANNEL q=79,L=31 gas/hcu/depth:", maxHigh.evmGas, maxHigh.txHcu, maxHigh.maxHandleDepth);
        console2.log("SIDE_CHANNEL q=10,L=15 gas/hcu/depth:", midBid.evmGas, midBid.txHcu, midBid.maxHandleDepth);
        console2.log("SIDE_CHANNEL q=0,L=0   gas/hcu/depth:", dummyZero.evmGas, dummyZero.txHcu, dummyZero.maxHandleDepth);
        console2.log(
            "SIDE_CHANNEL logs (bookCount/bookBytes/currCount/currBytes):",
            smallLow.bookLogCount,
            smallLow.totalBookLogBytes,
            smallLow.currencyLogCount
        );

        // 1. Exact HCU & handle-depth indistinguishability (0 variance across all 4 extreme inputs)
        assertEq(smallLow.txHcu, maxHigh.txHcu, "HCU diverged between q=1/L=0 and q=79/L=31");
        assertEq(smallLow.txHcu, midBid.txHcu, "HCU diverged between q=1/L=0 and q=10/L=15");
        assertEq(smallLow.txHcu, dummyZero.txHcu, "HCU diverged between q=1/L=0 and q=0/L=0 dummy");
        assertEq(smallLow.maxHandleDepth, maxHigh.maxHandleDepth, "Handle depth diverged");
        assertEq(smallLow.maxHandleDepth, dummyZero.maxHandleDepth, "Handle depth diverged on dummy");

        // 2. Exact event-log shape indistinguishability (same emitter counts, topic0 signatures, and byte lengths)
        assertEq(smallLow.bookLogCount, maxHigh.bookLogCount, "Book log count diverged");
        assertEq(smallLow.bookLogCount, midBid.bookLogCount, "Book log count diverged");
        assertEq(smallLow.bookLogCount, dummyZero.bookLogCount, "Book log count diverged on dummy");
        assertEq(smallLow.totalBookLogBytes, maxHigh.totalBookLogBytes, "Book log bytes diverged");
        assertEq(smallLow.totalBookLogBytes, dummyZero.totalBookLogBytes, "Book log bytes diverged on dummy");
        assertEq(smallLow.bookTopic0, maxHigh.bookTopic0, "Book topic0 diverged");
        assertEq(smallLow.bookTopic0, dummyZero.bookTopic0, "Book topic0 diverged on dummy");

        assertEq(smallLow.currencyLogCount, maxHigh.currencyLogCount, "Currency log count diverged");
        assertEq(smallLow.currencyLogCount, dummyZero.currencyLogCount, "Currency log count diverged on dummy");
        assertEq(smallLow.totalCurrencyLogBytes, maxHigh.totalCurrencyLogBytes, "Currency log bytes diverged");
        assertEq(smallLow.totalCurrencyLogBytes, dummyZero.totalCurrencyLogBytes, "Currency log bytes diverged on dummy");
        assertEq(smallLow.currencyTopic0, maxHigh.currencyTopic0, "Currency topic0 diverged");
        assertEq(smallLow.currencyTopic0, dummyZero.currencyTopic0, "Currency topic0 diverged on dummy");

        // 3. EVM gas spread across all 4 extreme inputs must stay strictly < 0.5%
        uint256 minGas = smallLow.evmGas;
        uint256 maxGas = smallLow.evmGas;
        uint256[3] memory others = [maxHigh.evmGas, midBid.evmGas, dummyZero.evmGas];
        for (uint256 i; i < others.length; i++) {
            if (others[i] < minGas) minGas = others[i];
            if (others[i] > maxGas) maxGas = others[i];
        }
        uint256 gasSpread = maxGas - minGas;
        console2.log("SIDE_CHANNEL evmGas min/max/spread:", minGas, maxGas, gasSpread);
        assertLe(gasSpread * 200, minGas, "EVM gas spread exceeded 0.5% threshold");
    }

    struct ScaleStats {
        uint256 minSubmitGas;
        uint256 maxSubmitGas;
        uint256 totalSubmitGas;
        uint256 peakClearHcu;
        uint256 peakClearDepth;
        uint256 totalClearGas;
    }

    function test_fiftyOrderBatchClearingScale() public {
        OpeningBook b = _create(750);
        uint256 n = 50;
        vm.warp(b.opensAt());

        ScaleStats memory st;
        st.minSubmitGas = type(uint256).max;

        for (uint256 i; i < n; i++) {
            bool isGhost = (i == 17 || i == 39);
            _fund(b, i, isGhost ? 0 : CASH);
            uint64 q = isGhost ? 40 : uint64(1 + (i % 5));
            uint8 k = isGhost ? 31 : uint8((i * 7) % 32);

            BidProfile memory p = _measureSubmit(b, i, q, k);
            assertLe(p.txHcu, 20_000_000, "submitBuy HCU exceeded 20M");
            assertLe(p.maxHandleDepth, 4_000_000, "submitBuy depth exceeded 4M");
            if (p.evmGas < st.minSubmitGas) st.minSubmitGas = p.evmGas;
            if (p.evmGas > st.maxSubmitGas) st.maxSubmitGas = p.evmGas;
            st.totalSubmitGas += p.evmGas;
        }
        assertEq(b.nOrders(), n);

        // 6-step permissionless clearing over 50 encrypted orders
        {
            (, uint64 closeAt,,,,) = b.info(1);
            vm.warp(closeAt + 1);
            for (uint256 j; j < 6; j++) {
                resetHCU();
                uint256 g0 = gasleft();
                b.clearStep(1);
                st.totalClearGas += g0 - gasleft();
                FhevmHCUMeter memory hm = lastHCU();
                if (hm.transaction > st.peakClearHcu) st.peakClearHcu = hm.transaction;
                if (hm.maxHandle > st.peakClearDepth) st.peakClearDepth = hm.maxHandle;
                assertLe(hm.transaction, 20_000_000, "clearStep HCU exceeded 20M");
                assertLe(hm.maxHandle, 4_000_000, "clearStep depth exceeded 4M");
            }
        }
        assertEq(uint8(auction.phase(b.token())), uint8(Phase.DECRYPTING));

        // KMS #1 settle + KMS #2 unwrap + execute
        {
            (Plaintexts memory pt, bytes memory sig) = decryptPublicWithSignatures(b.handles(1));
            b.settle(1, pt.abiEncoded(), sig);
        }
        Result memory r = b.result(1);
        assertTrue(r.ok, "50-order batch must clear");
        assertGt(r.volume, 0, "50-order batch volume must be > 0");
        assertLe(r.volume, Policy.CAP, "50-order batch must respect CAP=79");

        {
            b.requestUnwrap();
            bytes32[] memory req = new bytes32[](1);
            req[0] = b.requestId();
            (, bytes memory unwrapProof) = decryptPublicWithSignatures(req);
            b.finalizeUnwrap(unwrapProof);
        }

        uint256 fullWei = b.quoteWei(r.volume);
        b.execute();
        assertEq(uint8(auction.phase(b.token())), uint8(Phase.EXECUTED));
        assertEq(b.spentWei(), fullWei);
        assertEq(IERC20(b.token()).balanceOf(address(b.base())), r.volume * Policy.LOT);
        assertEq(IOpenFourVault(b.vault()).remainingForSale(), Policy.SALE - r.volume * Policy.LOT);

        _verifyFiftyClaims(b, n, r);

        console2.log("SCALE_50 orders/kStar/volume:", n, r.k, r.volume);
        console2.log("SCALE_50 submitGas avg/min/max:", st.totalSubmitGas / n, st.minSubmitGas, st.maxSubmitGas);
        console2.log("SCALE_50 clear6Gas / peakHCU / peakDepth:", st.totalClearGas, st.peakClearHcu, st.peakClearDepth);
    }

    function _verifyFiftyClaims(OpeningBook b, uint256 n, Result memory r) internal {
        LotWrapper lot = LotWrapper(address(b.base()));
        uint256 totalFill;
        uint256 totalPaid;
        uint64[] memory grid = b.prices(1);
        for (uint256 i; i < n; i++) {
            uint256[] memory one = new uint256[](1);
            one[0] = i;
            uint256 beforeQuote = _bal(currency.confidentialBalanceOf(_user(i)));
            resetHCU();
            b.prepareClaim(i);
            assertLe(lastHCU().transaction, 20_000_000);
            resetHCU();
            b.claim(one);
            assertLe(lastHCU().transaction, 20_000_000);
            assertLe(lastHCU().maxHandle, 4_000_000);

            OrderReceipt memory o = b.receipt(i);
            uint256 fill = plaintextOf(o.fill);
            uint256 payment = plaintextOf(o.payment);
            assertEq(plaintextOf(o.baseDebt), 0);
            assertEq(plaintextOf(o.quoteDebt), 0);
            assertEq(_bal(lot.confidentialBalanceOf(_user(i))), fill);
            assertEq(_bal(currency.confidentialBalanceOf(_user(i))), beforeQuote + plaintextOf(o.escrow) - payment);
            assertLe(fill, plaintextOf(o.q));
            assertLe(payment, fill * grid[plaintextOf(o.limit)]);
            assertLt(_absDiff(payment * r.volume, fill * b.cost()), r.volume);
            totalFill += fill;
            totalPaid += payment;
        }
        assertEq(totalFill, r.volume, "total fills != cleared volume");
        assertEq(totalPaid, b.cost(), "total payments != book cost (dust)");
        assertEq(_bal(currency.confidentialBalanceOf(address(b))), 0, "book quote balance must be 0");
        assertEq(_bal(lot.confidentialBalanceOf(address(b))), 0, "book lot balance must be 0");

        // Unfunded ghost bids received 0 fill and 0 payment
        assertEq(plaintextOf(b.receipt(17).fill), 0);
        assertEq(plaintextOf(b.receipt(39).fill), 0);
        assertEq(plaintextOf(b.receipt(17).payment), 0);
        assertEq(plaintextOf(b.receipt(39).payment), 0);
    }
}
