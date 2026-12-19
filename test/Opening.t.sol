// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {Flow, OpeningAuction, OpeningBook, ConfidentialWBNB, ConfidentialBNC4, Policy, Phase, OF, IOpenFourCore, LotWrapper} from "./Flow.sol";
import {PublicDisclosureDisabled} from "../src/LotWrapper.sol";
import {Install} from "../script/Deploy.s.sol";
import {CallbookBook} from "callbook/src/CallbookBook.sol";
import {State} from "callbook/src/Clearing.sol";
import {Receipt as OrderReceipt} from "callbook/src/Orders.sol";
import {Venue, Coin} from "./Venue.sol";

contract OpeningTest is Flow {
    Venue venue;
    ConfidentialBNC4 stock4Currency;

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
        b = _create(1);
    }

    function _args(uint256 id) internal view override returns (bytes memory, bytes memory) {
        return _argsFor(id, address(this));
    }

    function _argsFor(uint256 id, address expectedPayer) internal view returns (bytes memory, bytes memory) {
        OF.CreateTokenArgs memory a;
        a.requestId = id;
        a.presetId = Policy.PID;
        a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, address(auction), expectedPayer));
        return (abi.encode(a), bytes(""));
    }

    function _stock4ArgsFor(uint256 id, address expectedPayer, Policy.TaxTokenUserParams memory tp)
        internal
        view
        returns (bytes memory, bytes memory)
    {
        OF.CreateTokenArgs memory a;
        a.requestId = id;
        a.presetId = Policy.STOCK4_PID;
        a.initParams.tokenParams = abi.encode(tp);
        a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, address(auction), expectedPayer));
        return (abi.encode(a), bytes(""));
    }

    function test_rejectNonExactExecution() public {
        _unwrapped();
        for (uint256 i = 1; i <= 3; i++) {
            venue.fault(i);
            vm.expectRevert();
            b.execute();
            _phase(Phase.UNWRAPPED);
            assertEq(w.balanceOf(address(b)), b.cost() * Policy.UNIT);
            assertEq(venue.sold(b.token()), 0);
        }
        venue.fault(0);
        _success();
    }

    function test_rateAndLotRemainder() public {
        LotWrapper lots = LotWrapper(address(b.base()));
        assertEq(lots.rate(), Policy.LOT);
        assertEq(lots.decimals(), 0);
        assertEq(currency.rate(), Policy.UNIT);
        Coin asset = Coin(b.token());
        asset.mint(address(this), Policy.LOT + 1);
        asset.approve(address(lots), Policy.LOT + 1);
        lots.wrap(address(this), Policy.LOT + 1);
        assertEq(asset.balanceOf(address(this)), 1);
        assertEq(_balance(lots.confidentialBalanceOf(address(this))), 1);
    }

    function test_noReinitializationOrDuplicateRegistration() public {
        assertEq(uint8(auction.phase(address(123))), uint8(Phase.UNREGISTERED));
        address token = b.token();
        vm.expectRevert();
        auction.register{value: BOND}(token, table);
        OF.RuntimeConfig memory c;
        Policy.Params memory p;
        vm.expectRevert();
        b.initialize{value: BOND}(c, p, token, address(this), table);
        OpeningBook impl = auction.implementation();
        vm.expectRevert();
        impl.initialize{value: BOND}(c, p, token, address(this), table);
    }

    function test_registrationBoundaries() public {
        (bytes memory args, bytes memory sig) = _args(2);
        uint64[] memory bad = table;
        bad[31] = Policy.CAP + 1;
        vm.expectRevert();
        launcher.launch{value: BOND}(args, sig, bad);
        bad[31] = Policy.CAP - 1;
        vm.expectRevert();
        launcher.launch{value: BOND}(args, sig, bad);
        bad[31] = Policy.CAP;
        bad[1]--;
        vm.expectRevert();
        launcher.launch{value: BOND}(args, sig, bad);
        vm.expectRevert();
        launcher.launch{value: BOND - 1}(args, sig, table);
        OF.CreateTokenArgs memory a = abi.decode(args, (OF.CreateTokenArgs));
        a.antiSniperEnabled = true;
        vm.expectRevert();
        launcher.launch{value: BOND}(abi.encode(a), sig, table);
        a.antiSniperEnabled = false;
        a.presaleQuote = 1;
        vm.expectRevert();
        launcher.launch{value: BOND}(abi.encode(a), sig, table);
    }

    function test_inclusiveWindow() public {
        _money(0, CASH);
        vm.warp(b.opensAt());
        _submit(0, 1, 1, false);
        vm.warp(_close());
        _submit(0, 1, 1, false);
        vm.expectRevert();
        b.clearStep(1);
        vm.warp(_close() + 1);
        _submit(0, 1, 1, true);
    }

    function test_onlyCreatorCanRegister() public {
        (bytes memory args, bytes memory sig) = _args(99);
        address token = core.createToken(args, sig);
        assertEq(uint8(auction.phase(token)), uint8(Phase.UNREGISTERED));
        address stranger = _user(777);
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        vm.expectRevert();
        auction.register{value: BOND}(token, table);
        address inst = auction.register{value: BOND}(token, table);
        assertEq(auction.book(token), inst);
        assertEq(OpeningBook(inst).sponsor(), address(this));
    }

    function test_discloseViewer() public {
        _unwrapped();
        address viewer = _user(999);
        vm.prank(_user(0));
        b.disclose(0, viewer);
        _success();
        vm.prank(_user(1));
        b.disclose(1, viewer);
    }

    function test_postSettlementBuyResumes() public {
        _unwrapped();
        _success();
        address trader = _user(50);
        vm.deal(trader, 1 ether);
        vm.startPrank(trader);
        w.deposit{value: 0.1 ether}();
        w.approve(address(core), 0.1 ether);
        core.buy(b.token(), Policy.LOT, 0.1 ether, 0, "");
        vm.stopPrank();
        assertEq(Coin(b.token()).balanceOf(trader), Policy.LOT);
    }

    function test_hcuFullProfile() public {
        _orders(5, 20, 8);
        _meter("submitBuy");
        vm.warp(_close() + 1);
        for (uint256 j; j < 6; j++) {
            _step();
            _meter(string.concat("clearStep_", vm.toString(j)));
        }
        _settle();
        _burn();
        _finish();
        _success();
        // Also measure refund HCU on a fresh token
        OpeningBook other = _create(501);
        b = other;
        _orders(2, 10, 5);
        _clear();
        _settle();
        resetHCU();
        b.claimRefund(0);
        _meter("claimRefund");
    }

    function test_ob01_viewerCannotPubliclyDiscloseEscrowOrLots() public {
        _unwrapped();
        address viewer = _user(998);
        vm.prank(_user(0));
        b.disclose(0, viewer);
        OrderReceipt memory r = b.receipt(0);
        // OB-01 regression: disclosed EOA viewer cannot escalate escrow handle to global public decryption.
        vm.prank(viewer);
        vm.expectRevert(PublicDisclosureDisabled.selector);
        currency.requestDiscloseEncryptedAmount(r.escrow);
        _success();
        r = b.receipt(0);
        LotWrapper lots = LotWrapper(address(b.base()));
        vm.prank(viewer);
        vm.expectRevert(PublicDisclosureDisabled.selector);
        lots.requestDiscloseEncryptedAmount(r.fill);
    }

    function test_ob03_launcherBindsExpectedPayerAndForwardsExcess() public {
        // Direct unsolicited BNB transfers to OpeningLauncher are rejected outside launch().
        (bool directOk,) = address(launcher).call{value: 1e15}("");
        assertFalse(directOk);

        address caller = _user(303);
        address frontrunner = _user(304);
        vm.deal(caller, 1 ether);
        vm.deal(frontrunner, 1 ether);

        OF.CreateTokenArgs memory a;
        a.requestId = 303;
        a.presetId = Policy.PID;
        a.createFee = 2e15;
        a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, address(auction), caller));

        // OB-03 regression: frontrunner cannot steal sponsor role with caller's signed args.
        vm.prank(frontrunner);
        vm.expectRevert(Policy.InvalidParams.selector);
        launcher.launch{value: a.createFee + BOND}(abi.encode(a), "", table);

        // OB-03 direct-register regression: even bypassing launcher, OpeningAuction enforces payer == expectedPayer.
        (bytes memory directArgs, bytes memory directSig) = _argsFor(305, frontrunner);
        address directTok = core.createToken(directArgs, directSig);
        vm.expectRevert(Policy.InvalidParams.selector);
        auction.register{value: BOND}(directTok, table);

        // Authorized caller succeeds and receives Core createFee excess refund.
        venue.setRefund(5e14);
        uint256 balBefore = caller.balance;
        vm.prank(caller);
        (address tok, address inst) = launcher.launch{value: a.createFee + BOND}(abi.encode(a), "", table);
        assertEq(auction.book(tok), inst);
        assertEq(OpeningBook(inst).sponsor(), caller);
        assertEq(address(launcher).balance, 0);
        assertEq(balBefore - caller.balance, a.createFee + BOND - 5e14);
    }

    function test_stock4RegistrationAndDoubleChecks() public {
        address founderEoa = _user(601);
        Policy.TaxTokenUserParams memory tp = Policy.TaxTokenUserParams({
            founder: founderEoa,
            buyFeeRate: 300,
            sellFeeRate: 300,
            rateFounder: 50,
            rateHolder: 0,
            rateBurn: 25,
            rateLiquidity: 25,
            minShare: 10_000 ether,
            taxVaultTypeId: bytes32(0),
            taxVaultInitParams: ""
        });

        // Valid Stock4 profile registers on stock4Implementation (BNC4, 10M LOT)
        // Note: Venue initial price is 2_000_000 -> with STOCK4_LOT=10M, initial grid[0] = 20
        uint64[] memory sTable = new uint64[](32);
        uint64 price = 20;
        for (uint256 i; i < 32; i++) {
            // Venue.price(t) = t*(200+10*t)*UNIT - 123, so n=0 whenever price < 200
            uint64 n = price >= 200 ? (price - 200) / 10 : 0;
            sTable[i] = n > Policy.STOCK4_CAP ? Policy.STOCK4_CAP : n;
            price = (price * 11 + 9) / 10;
        }
        (bytes memory okArgs, bytes memory okSig) = _stock4ArgsFor(601, address(this), tp);
        (address stTok, address stBook) = launcher.launch{value: BOND}(okArgs, okSig, sTable);
        assertEq(auction.book(stTok), stBook);
        assertEq(OpeningBook(stBook).lotSize(), Policy.STOCK4_LOT);
        assertEq(address(OpeningBook(stBook).currency()), address(stock4Currency));
        assertEq(LotWrapper(address(OpeningBook(stBook).base())).rate(), Policy.STOCK4_LOT);

        // On-chain double-check in OpeningAuction rejects unsafe Stock4 token state even without Validator:
        // 1. buyFeeRate out of bounds (<100 or >1000)
        tp.buyFeeRate = 1001;
        (bytes memory bad1,) = _stock4ArgsFor(602, address(this), tp);
        vm.expectRevert(Policy.InvalidParams.selector);
        launcher.launch{value: BOND}(bad1, "", sTable);

        // 2. rateHolder != 0 (traps dividends in LotWrapper)
        tp.buyFeeRate = 300;
        tp.rateHolder = 10;
        (bytes memory bad2,) = _stock4ArgsFor(603, address(this), tp);
        vm.expectRevert(Policy.InvalidParams.selector);
        launcher.launch{value: BOND}(bad2, "", sTable);

        // 3. taxVaultTypeId != 0 (ForwardVault founder overwrite)
        tp.rateHolder = 0;
        tp.taxVaultTypeId = keccak256("SafuSkill.ForwardVault.v1");
        (bytes memory bad3,) = _stock4ArgsFor(604, address(this), tp);
        vm.expectRevert(Policy.InvalidParams.selector);
        launcher.launch{value: BOND}(bad3, "", sTable);

        // 4. founder == launcher or contract founder
        tp.taxVaultTypeId = bytes32(0);
        tp.founder = address(launcher);
        (bytes memory bad4,) = _stock4ArgsFor(605, address(this), tp);
        vm.expectRevert(Policy.InvalidParams.selector);
        launcher.launch{value: BOND}(bad4, "", sTable);
    }

    function test_ob05_abortRevertsWhenAlreadyAborting() public {
        _price();
        _burn();
        _expire();
        b.abort(1);
        assertEq(uint8(_state()), uint8(State.ABORTING));
        // OB-05 regression: repeated abort(1) calls while already in State.ABORTING must revert.
        vm.expectRevert(CallbookBook.WrongState.selector);
        b.abort(1);
        _finish();
        _refund();
    }
}
