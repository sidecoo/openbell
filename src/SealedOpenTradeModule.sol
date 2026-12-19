// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IOpenFourTradeModule} from "oft/interfaces/IOpenFourTradeModule.sol";
import {IOpenFourModuleSchema} from "oft/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ModuleEncodeSchema, ParamDescriptor} from "oft/libraries/OpenFourTypes.sol";
import {IOpening, Phase, Policy} from "./Policy.sol";

/// @notice The auction is the single authority for phase and deadline comparisons.
contract SealedOpenTradeModule is Initializable, IOpenFourTradeModule, IOpenFourModuleSchema {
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

    /// @dev OpenFour creates and initializes each instance atomically.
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
        tag = "module.trade.sealed_open";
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
        result.allowed = fourCore != address(0) && ctx.token == boundToken && _allowed(ctx);
        if (result.allowed) result.maxAmount = type(uint256).max;
        else result.revertData = abi.encodeWithSelector(OpeningClosed.selector, ctx.token);
    }

    function _allowed(OpenFourTypes.TradeContext calldata ctx) private view returns (bool) {
        // Decode raw words so even malformed return data produces an ordinary rejection.
        (bool ok, bytes memory data) = auction.staticcall(abi.encodeCall(IOpening.phase, (ctx.token)));
        if (!ok || data.length != 32) return false;
        uint256 state = abi.decode(data, (uint256));
        if (state == uint8(Phase.EXECUTED) || state == uint8(Phase.REFUNDING)) return true;
        if (state != uint8(Phase.EXECUTING) || !ctx.isBuy || ctx.trader == address(0)) return false;
        (ok, data) = auction.staticcall(abi.encodeCall(IOpening.book, (ctx.token)));
        return ok && data.length == 32 && abi.decode(data, (uint256)) == uint160(ctx.trader);
    }
}
