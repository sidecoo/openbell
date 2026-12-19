// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IOpenFourTradeModule} from "oft/interfaces/IOpenFourTradeModule.sol";
import {IOpenFourModuleSchema} from "oft/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ModuleEncodeSchema, ParamDescriptor} from "oft/libraries/OpenFourTypes.sol";
import {IOpening, Phase, Policy} from "./Policy.sol";

interface IStock4FeeRates {
    function buyFeeRate() external view returns (uint256);
    function sellFeeRate() external view returns (uint256);
}

/// @notice Sealed opening gate for Stock4 Tax presets (1-10% buy & sell tax routed to TaxBondingVault/Stock4TaxToken).
contract SealedOpenStock4TradeModule is Initializable, IOpenFourTradeModule, IOpenFourModuleSchema {
    error InvalidBinding();
    error OpeningClosed(address token);

    address public boundToken;
    address public fourCore;
    address public auction;
    bytes private _initParams;
    string private _version;

    constructor() {
        _disableInitializers();
    }

    function init(address token, address core, bytes calldata raw, string calldata version)
        external
        override
        initializer
    {
        if (token == address(0) || core == address(0)) revert InvalidBinding();
        auction = Policy.params(raw).auction;
        boundToken = token;
        fourCore = core;
        _initParams = raw;
        _version = version;
    }

    function getInitParams() external view override returns (bytes memory) {
        return _initParams;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.trade.sealed_open_stock4";
        return (bytes8(keccak256(bytes(tag))), tag, _version);
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory fields = new ParamDescriptor[](4);
        fields[0] = ParamDescriptor("preparation", "uint32", 0, false, "Preparation (seconds)", "60", "", "30", "3600");
        fields[1] = ParamDescriptor("window", "uint32", 0, false, "Order window (seconds)", "120", "", "30", "3600");
        fields[2] = ParamDescriptor("auction", "address", 0, false, "Opening auction", "", "", "", "");
        fields[3] = ParamDescriptor(
            "expectedPayer",
            "address",
            0,
            false,
            "Launch payer",
            "",
            "Must match the OpeningLauncher caller or direct creator",
            "",
            ""
        );
        return ModuleEncodeSchema("trade", 2, fields);
    }

    function evaluate(OpenFourTypes.TradeContext calldata ctx)
        external
        view
        override
        returns (OpenFourTypes.TradeResult memory result)
    {
        result.fees = new OpenFourTypes.FeeTier[](0);
        if (fourCore == address(0) || ctx.token != boundToken) {
            result.revertData = abi.encodeWithSelector(OpeningClosed.selector, ctx.token);
            return result;
        }
        (bool ok, bytes memory data) = auction.staticcall(abi.encodeCall(IOpening.phase, (ctx.token)));
        if (!ok || data.length != 32) {
            result.revertData = abi.encodeWithSelector(OpeningClosed.selector, ctx.token);
            return result;
        }
        uint256 state = abi.decode(data, (uint256));

        bool permitted = false;
        if (state == uint8(Phase.EXECUTED) || state == uint8(Phase.REFUNDING)) {
            permitted = true;
        } else if (state == uint8(Phase.EXECUTING) && ctx.isBuy && ctx.trader != address(0)) {
            (ok, data) = auction.staticcall(abi.encodeCall(IOpening.book, (ctx.token)));
            permitted = ok && data.length == 32 && abi.decode(data, (uint256)) == uint160(ctx.trader);
        }

        if (!permitted) {
            result.revertData = abi.encodeWithSelector(OpeningClosed.selector, ctx.token);
            return result;
        }

        bytes memory feeCall = ctx.isBuy
            ? abi.encodeCall(IStock4FeeRates.buyFeeRate, ())
            : abi.encodeCall(IStock4FeeRates.sellFeeRate, ());
        (bool feeOk, bytes memory feeData) = ctx.token.staticcall(feeCall);
        if (!feeOk || feeData.length != 32) {
            result.revertData = abi.encodeWithSelector(OpeningClosed.selector, ctx.token);
            return result;
        }
        uint256 bps = abi.decode(feeData, (uint256));
        if (bps > 1000) {
            result.revertData = abi.encodeWithSelector(OpeningClosed.selector, ctx.token);
            return result;
        }
        if (bps > 0) {
            result.fees = new OpenFourTypes.FeeTier[](1);
            result.fees[0] = OpenFourTypes.FeeTier({recipient: ctx.token, bps: uint16(bps)});
        }
        result.allowed = true;
        result.maxAmount = type(uint256).max;
    }
}
