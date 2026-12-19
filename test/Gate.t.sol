// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test} from "forge-std/Test.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {OpenFourTypes as OF, ModuleEncodeSchema} from "oft/libraries/OpenFourTypes.sol";
import {IOpening, Phase, Policy} from "../src/Policy.sol";
import {SealedOpenTradeModule as Gate} from "../src/SealedOpenTradeModule.sol";
import {SealedOpenStock4TradeModule as Stock4Gate} from "../src/SealedOpenStock4TradeModule.sol";
import {SealedOpenPresetValidator as Validator} from "../src/SealedOpenPresetValidator.sol";
import {SealedOpenStock4Validator as Stock4Validator} from "../src/SealedOpenStock4Validator.sol";

contract OpeningView is IOpening {
    mapping(address => Phase) public phase;
    mapping(address => address) public book;

    function set(address token, Phase state, address buyer) external {
        phase[token] = state;
        book[token] = buyer;
    }
}

contract DummyCode {
    uint256 public buyFeeRate = 300;
    uint256 public sellFeeRate = 300;
    function setBuyFeeRate(uint256 bps) external {
        buyFeeRate = bps;
    }
    function setSellFeeRate(uint256 bps) external {
        sellFeeRate = bps;
    }
}

contract GateTest is Test {
    address constant TOKEN = address(0xBABE);
    address constant BUYER = address(0xB00C);
    address constant OTHER = address(0xDEAD);
    address constant PAYER = address(0xCAFE);
    address constant FOUNDER_EOA = address(0xF00D);

    Gate implementation;
    Gate gate;
    Stock4Gate stock4Impl;
    Stock4Gate stock4Gate;
    DummyCode stock4Token;
    DummyCode launcherStub;
    Validator validator;
    Stock4Validator stock4Validator;
    OpeningView auction;
    bytes config;

    function setUp() public {
        auction = new OpeningView();
        launcherStub = new DummyCode();
        stock4Token = new DummyCode();
        config = abi.encode(uint32(60), uint32(120), address(auction), PAYER);
        validator = new Validator(address(auction));
        stock4Validator = new Stock4Validator(address(auction), address(launcherStub));
        implementation = new Gate();
        gate = Gate(Clones.clone(address(implementation)));
        gate.init(TOKEN, address(this), config, "2.0.0");

        stock4Impl = new Stock4Gate();
        stock4Gate = Stock4Gate(Clones.clone(address(stock4Impl)));
        stock4Gate.init(address(stock4Token), address(this), config, "2.0.0");
    }

    function testLockedImplementationAndSingleInit() public {
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        implementation.init(TOKEN, address(this), config, "2");
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        gate.init(OTHER, address(this), config, "2");
        assertEq(gate.boundToken(), TOKEN);
        assertEq(gate.fourCore(), address(this));
        assertEq(gate.getInitParams(), config);
    }

    function testZeroBindingsAndInvalidParameters() public {
        Gate fresh = Gate(Clones.clone(address(implementation)));
        vm.expectRevert(Gate.InvalidBinding.selector);
        fresh.init(address(0), address(this), config, "2");
        vm.expectRevert(Gate.InvalidBinding.selector);
        fresh.init(TOKEN, address(0), config, "2");
        vm.expectRevert();
        fresh.init(TOKEN, address(this), abi.encode(uint32(60), uint32(120), address(0), PAYER), "2");
        vm.expectRevert();
        fresh.init(TOKEN, address(this), abi.encode(uint32(60), uint32(120), OTHER, PAYER), "2");
        vm.expectRevert();
        fresh.init(TOKEN, address(this), abi.encode(uint32(60), uint32(120), address(auction), address(0)), "2");
        vm.expectRevert();
        fresh.init(TOKEN, address(this), abi.encode(uint32(0), uint32(120), address(auction), PAYER), "2");
        vm.expectRevert();
        fresh.init(TOKEN, address(this), abi.encode(uint32(60), uint32(3601), address(auction), PAYER), "2");
        vm.expectRevert();
        fresh.init(TOKEN, address(this), bytes.concat(config, hex"00"), "2");
        // v1 96-byte encoding must be rejected in v2
        vm.expectRevert();
        fresh.init(TOKEN, address(this), abi.encode(uint32(60), uint32(120), address(auction)), "2");
    }

    function testDescriptorAndFlatSchema() public view {
        (bytes8 tagId, string memory tag, string memory version) = gate.descriptor();
        assertEq(tag, "module.trade.sealed_open");
        assertEq(tagId, bytes8(keccak256(bytes(tag))));
        assertEq(version, "2.0.0");
        ModuleEncodeSchema memory s = gate.moduleEncodeSchema();
        assertEq(s.kind, "trade");
        assertEq(s.version, 2);
        assertEq(s.params.length, 4);
        assertEq(s.params[0].name, "preparation");
        assertEq(s.params[1].name, "window");
        assertEq(s.params[2].name, "auction");
        assertEq(s.params[2].abiType, "address");
        assertEq(s.params[3].name, "expectedPayer");
        assertEq(s.params[3].abiType, "address");
        for (uint256 i; i < 2; ++i) {
            assertEq(s.params[i].abiType, "uint32");
            assertEq(s.params[i].minValue, "30");
            assertEq(s.params[i].maxValue, "3600");
        }
        assertEq(config, abi.encode(Policy.Params(60, 120, address(auction), PAYER)));
    }

    function _check(Gate target, address token, address trader, bool buy, bool allowed) private view {
        OF.TradeContext memory ctx;
        ctx.token = token;
        ctx.trader = trader;
        ctx.isBuy = buy;
        // No caller-provided timestamp, block number or proof can release the gate.
        ctx.timestamp = type(uint256).max;
        ctx.blockNumber = type(uint256).max;
        ctx.proof = abi.encode(BUYER);
        OF.TradeResult memory r = target.evaluate(ctx);
        assertEq(r.allowed, allowed);
        assertEq(r.minAmount, 0);
        assertEq(r.fees.length, 0);
        if (allowed) {
            assertEq(r.maxAmount, type(uint256).max);
            assertEq(r.revertData.length, 0);
        } else {
            assertEq(r.maxAmount, 0);
            assertEq(r.revertData, abi.encodeWithSelector(Gate.OpeningClosed.selector, token));
        }
    }

    function testEveryPhaseBothDirectionsNoWritesOrFees() public {
        vm.record();
        for (uint8 i; i <= uint8(Phase.REFUNDING); ++i) {
            Phase state = Phase(i);
            auction.set(TOKEN, state, BUYER);
            bool open = state == Phase.EXECUTED || state == Phase.REFUNDING;
            _check(gate, TOKEN, BUYER, true, open || state == Phase.EXECUTING);
            _check(gate, TOKEN, BUYER, false, open);
            _check(gate, TOKEN, OTHER, true, open);
            _check(gate, TOKEN, OTHER, false, open);
        }
        (, bytes32[] memory writes) = vm.accesses(address(gate));
        assertEq(writes.length, 0);
    }

    function testStock4GateFeesAndFailClosed() public {
        (bytes8 tagId, string memory tag, string memory version) = stock4Gate.descriptor();
        assertEq(tag, "module.trade.sealed_open_stock4");
        assertEq(tagId, bytes8(keccak256(bytes(tag))));
        assertEq(version, "2.0.0");

        OF.TradeContext memory ctx;
        ctx.token = address(stock4Token);
        ctx.trader = BUYER;

        // Pre-open: blocked
        auction.set(address(stock4Token), Phase.OPEN, BUYER);
        ctx.isBuy = true;
        assertFalse(stock4Gate.evaluate(ctx).allowed);
        ctx.isBuy = false;
        assertFalse(stock4Gate.evaluate(ctx).allowed);

        // EXECUTING: only book buy, carries Stock4 buyFeeRate FeeTier
        auction.set(address(stock4Token), Phase.EXECUTING, BUYER);
        ctx.isBuy = true;
        OF.TradeResult memory execRes = stock4Gate.evaluate(ctx);
        assertTrue(execRes.allowed);
        assertEq(execRes.fees.length, 1);
        assertEq(execRes.fees[0].recipient, address(stock4Token));
        assertEq(execRes.fees[0].bps, 300);
        ctx.trader = OTHER;
        assertFalse(stock4Gate.evaluate(ctx).allowed);

        // EXECUTED: buy carries buyFeeRate (300), sell carries sellFeeRate (300)
        auction.set(address(stock4Token), Phase.EXECUTED, BUYER);
        ctx.trader = OTHER;
        ctx.isBuy = true;
        OF.TradeResult memory buyRes = stock4Gate.evaluate(ctx);
        assertTrue(buyRes.allowed);
        assertEq(buyRes.fees.length, 1);
        assertEq(buyRes.fees[0].recipient, address(stock4Token));
        assertEq(buyRes.fees[0].bps, 300);

        ctx.isBuy = false;
        OF.TradeResult memory sellRes = stock4Gate.evaluate(ctx);
        assertTrue(sellRes.allowed);
        assertEq(sellRes.fees.length, 1);
        assertEq(sellRes.fees[0].recipient, address(stock4Token));
        assertEq(sellRes.fees[0].bps, 300);

        // Out-of-bounds sellFeeRate (> 1000 bps) fails closed
        stock4Token.setSellFeeRate(1001);
        assertFalse(stock4Gate.evaluate(ctx).allowed);

        // Reverting sellFeeRate staticcall fails closed
        stock4Token.setSellFeeRate(300);
        vm.mockCallRevert(address(stock4Token), abi.encodeWithSignature("sellFeeRate()"), hex"dead");
        assertFalse(stock4Gate.evaluate(ctx).allowed);
    }

    function testUninitializedAndWrongTokenReject() public {
        auction.set(OTHER, Phase.EXECUTED, BUYER);
        auction.set(TOKEN, Phase.EXECUTED, BUYER);
        _check(gate, OTHER, BUYER, true, false);
        _check(gate, OTHER, OTHER, false, false);
        _check(implementation, TOKEN, OTHER, true, false);
    }

    function testUnavailablePhaseAndBookFailClosed() public {
        auction.set(TOKEN, Phase.EXECUTING, address(0));
        _check(gate, TOKEN, address(0), true, false);
        vm.mockCallRevert(address(auction), abi.encodeCall(IOpening.book, (TOKEN)), hex"12");
        _check(gate, TOKEN, BUYER, true, false);
        vm.mockCallRevert(address(auction), abi.encodeCall(IOpening.phase, (TOKEN)), hex"34");
        _check(gate, TOKEN, BUYER, true, false);
        _check(gate, TOKEN, OTHER, false, false);
    }

    function testMalformedViewResultsFailClosed() public {
        auction.set(TOKEN, Phase.EXECUTING, BUYER);
        vm.mockCall(
            address(auction), abi.encodeCall(IOpening.book, (TOKEN)), abi.encode((1 << 160) | uint256(uint160(BUYER)))
        );
        _check(gate, TOKEN, BUYER, true, false);
        vm.mockCall(
            address(auction), abi.encodeCall(IOpening.phase, (TOKEN)), abi.encode(uint256(256) + uint8(Phase.EXECUTED))
        );
        _check(gate, TOKEN, OTHER, true, false);
        vm.mockCall(address(auction), abi.encodeCall(IOpening.phase, (TOKEN)), hex"09");
        _check(gate, TOKEN, OTHER, true, false);
    }

    function _valid() private view returns (OF.TokenInitParams memory p) {
        p.quoteAsset = Policy.WBNB;
        p.maxSupply = Policy.MAX_SUPPLY;
        p.saleAmount = Policy.SALE;
        p.raiseAmount = Policy.RAISE;
        p.tradeParams = config;
    }

    function _reject(OF.TokenInitParams memory p) private {
        vm.expectRevert();
        validator.validate(Policy.PID, p);
    }

    function testValidatorBindsPresetAndAuction() public {
        vm.expectRevert();
        new Validator(address(0));
        OF.TokenInitParams memory p = _valid();
        validator.validate(Policy.PID, p);
        vm.expectRevert();
        validator.validate(Policy.PID + 1, p);
        p.tradeParams = abi.encode(uint32(60), uint32(120), address(this), PAYER);
        _reject(p);
        p.tradeParams = abi.encode(uint32(60), uint32(120), address(0), PAYER);
        _reject(p);
        p.tradeParams = abi.encode(uint32(60), uint32(120), address(auction), address(0));
        _reject(p);
        p.tradeParams = hex"00";
        _reject(p);
        p.tradeParams = bytes.concat(config, hex"00");
        _reject(p);
    }

    function testValidatorTimeBoundaries() public {
        OF.TokenInitParams memory p = _valid();
        p.tradeParams = abi.encode(uint32(30), uint32(3600), address(auction), PAYER);
        validator.validate(Policy.PID, p);
        p.tradeParams = abi.encode(uint32(3600), uint32(30), address(auction), PAYER);
        validator.validate(Policy.PID, p);
        p.tradeParams = abi.encode(uint32(29), uint32(120), address(auction), PAYER);
        _reject(p);
        p.tradeParams = abi.encode(uint32(3601), uint32(120), address(auction), PAYER);
        _reject(p);
        p.tradeParams = abi.encode(uint32(60), uint32(29), address(auction), PAYER);
        _reject(p);
        p.tradeParams = abi.encode(uint32(60), uint32(3601), address(auction), PAYER);
        _reject(p);
    }

    function testValidatorExactCurveAndQuote() public {
        OF.TokenInitParams memory p = _valid();
        p.quoteAsset = OTHER;
        _reject(p);
        p = _valid();
        p.saleAmount++;
        _reject(p);
        p = _valid();
        p.maxSupply--;
        _reject(p);
        p = _valid();
        p.raiseAmount++;
        _reject(p);
        p = _valid();
        p.raiseAmount = 0;
        _reject(p);
        p = _valid();
        p.saleAmount = p.maxSupply + 1;
        _reject(p);
    }

    function testValidatorRejectsOtherSlotData() public {
        OF.TokenInitParams memory p = _valid();
        p.tokenParams = hex"01";
        _reject(p);
        p = _valid();
        p.vaultParams = hex"01";
        _reject(p);
        p = _valid();
        p.curveParams = hex"01";
        _reject(p);
        p = _valid();
        p.migrateParams = hex"01";
        _reject(p);
        p = _valid();
        p.customDataParams = hex"01";
        _reject(p);
    }

    function _validStock4UserParams() private pure returns (Policy.TaxTokenUserParams memory t) {
        t.founder = FOUNDER_EOA;
        t.buyFeeRate = 300;
        t.sellFeeRate = 300;
        t.rateFounder = 50;
        t.rateHolder = 0;
        t.rateBurn = 25;
        t.rateLiquidity = 25;
        t.minShare = 10_000 ether;
        t.taxVaultTypeId = bytes32(0);
        t.taxVaultInitParams = "";
    }

    function _validStock4() private view returns (OF.TokenInitParams memory p) {
        p.quoteAsset = Policy.BNC4;
        p.maxSupply = Policy.STOCK4_MAX_SUPPLY;
        p.saleAmount = Policy.STOCK4_SALE;
        p.raiseAmount = Policy.STOCK4_RAISE;
        p.tokenParams = abi.encode(_validStock4UserParams());
        p.tradeParams = config;
    }

    function testStock4ValidatorAllInvariants() public {
        OF.TokenInitParams memory p = _validStock4();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // Wrong presetId
        vm.expectRevert();
        stock4Validator.validate(Policy.PID, p);

        // Empty tokenParams rejected (would trigger 3%/3% default tax)
        p = _validStock4();
        p.tokenParams = "";
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // Out-of-range buyFeeRate (<100 or >1000) rejected
        Policy.TaxTokenUserParams memory t = _validStock4UserParams();
        t.buyFeeRate = 99;
        p = _validStock4();
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
        t.buyFeeRate = 1001;
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // sellFeeRate out of [100, 1000] rejected
        t = _validStock4UserParams();
        t.sellFeeRate = 99;
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
        t.sellFeeRate = 1001;
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // Non-zero taxVaultTypeId or taxVaultInitParams rejected (ForwardVault hijack guard)
        t = _validStock4UserParams();
        t.taxVaultTypeId = keccak256("SafuSkill.ForwardVault.v1");
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
        t = _validStock4UserParams();
        t.taxVaultInitParams = hex"01";
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // founder == 0, founder == launcher, or contract founder rejected
        t = _validStock4UserParams();
        t.founder = address(0);
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
        t.founder = address(launcherStub);
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
        t.founder = address(stock4Token);
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // rateHolder > 0 rejected (prevents LotWrapper dividend trap), even if other 3 rates sum to 100
        t = _validStock4UserParams();
        t.rateHolder = 10;
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
        t.rateFounder = 40;
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // Sum != 100 rejected
        t = _validStock4UserParams();
        t.rateBurn = 20;
        p.tokenParams = abi.encode(t);
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);

        // Non-empty non-token slot params rejected
        p = _validStock4();
        p.vaultParams = hex"01";
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
        p = _validStock4();
        p.migrateParams = hex"01";
        vm.expectRevert();
        stock4Validator.validate(Policy.STOCK4_PID, p);
    }
}
