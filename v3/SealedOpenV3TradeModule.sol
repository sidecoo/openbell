// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {IOpenFourTradeModule} from "oft/interfaces/IOpenFourTradeModule.sol";
import {IOpenFourModuleSchema} from "oft/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ModuleEncodeSchema, ParamDescriptor} from "oft/libraries/OpenFourTypes.sol";
import {IOpening, Phase} from "../src/Policy.sol";
import {PolicyV3} from "./PolicyV3.sol";

/// @title SealedOpenV3TradeModule
/// @notice Slot-3 fail-closed TradeModule for OpenBell Preset #9200004 (ZK Allowlist + Linear Vesting).
///         Exposes 192-byte 6-field v3 schema including transparent pre-bid `vestingDuration` and `allowlistRoot`.
contract SealedOpenV3TradeModule is Initializable, IOpenFourTradeModule, IOpenFourModuleSchema {
    error InvalidBinding();
    error OpeningClosed(address token);

    address public boundToken;
    address public fourCore;
    address public auction;
    uint32 public vestingDuration;
    bytes32 public allowlistRoot;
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
        PolicyV3.Params memory p = PolicyV3.params(raw);
        auction = p.auction;
        vestingDuration = p.vestingDuration;
        allowlistRoot = p.allowlistRoot;
        boundToken = token;
        fourCore = core;
        _initParams = raw;
        _version = version;
    }

    function getInitParams() external view override returns (bytes memory) {
        return _initParams;
    }

    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.trade.sealed_open_zk_vested";
        return (bytes8(keccak256(bytes(tag))), tag, _version);
    }

    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory fields = new ParamDescriptor[](6);
        fields[0] = ParamDescriptor("preparation", "uint32", 0, false, "Preparation (seconds)", "60", "", "30", "3600");
        fields[1] = ParamDescriptor("window", "uint32", 0, false, "Order window (seconds)", "120", "", "30", "3600");
        fields[2] = ParamDescriptor(
            "vestingDuration",
            "uint32",
            0,
            false,
            "Linear unlock (seconds)",
            "600",
            "Post-open linear ERC-20 vesting duration shown transparently before bidding",
            "60",
            "3600"
        );
        fields[3] = ParamDescriptor("auction", "address", 0, false, "Opening auction v3", "", "", "", "");
        fields[4] = ParamDescriptor(
            "expectedPayer",
            "address",
            0,
            false,
            "Launch payer",
            "",
            "Must match the OpeningLauncherV3 caller or direct creator",
            "",
            ""
        );
        fields[5] = ParamDescriptor(
            "allowlistRoot",
            "bytes32",
            0,
            false,
            "ZK allowlist Merkle root",
            "",
            "Noir 12-level Keccak-256 BN254 Fr Merkle root of eligible historical buyers",
            "",
            ""
        );
        return ModuleEncodeSchema("trade", 3, fields);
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
        (bool ok, bytes memory data) = auction.staticcall(abi.encodeCall(IOpening.phase, (ctx.token)));
        if (!ok || data.length != 32) return false;
        uint256 state = abi.decode(data, (uint256));
        if (state == uint8(Phase.EXECUTED) || state == uint8(Phase.REFUNDING)) return true;
        if (state != uint8(Phase.EXECUTING) || !ctx.isBuy || ctx.trader == address(0)) return false;
        (ok, data) = auction.staticcall(abi.encodeCall(IOpening.book, (ctx.token)));
        return ok && data.length == 32 && abi.decode(data, (uint256)) == uint160(ctx.trader);
    }
}
