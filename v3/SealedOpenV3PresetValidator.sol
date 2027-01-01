// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IOpenFourPresetValidator} from "oft/interfaces/IOpenFourPresetValidator.sol";
import {OpenFourTypes} from "oft/libraries/OpenFourTypes.sol";
import {Policy} from "../src/Policy.sol";
import {PolicyV3} from "./PolicyV3.sol";

/// @notice Validates Preset #9200004 (BondingV1 WBNB + Noir ZK Allowlist + Linear Vesting).
contract SealedOpenV3PresetValidator is IOpenFourPresetValidator {
    error UnsupportedPreset();

    address public immutable expectedAuction;

    constructor(address auction) {
        if (auction.code.length == 0) revert UnsupportedPreset();
        expectedAuction = auction;
    }

    function validate(uint256 presetId, OpenFourTypes.TokenInitParams calldata p) external view override {
        if (
            presetId != PolicyV3.PID || p.quoteAsset != Policy.WBNB || p.maxSupply != Policy.MAX_SUPPLY
                || p.saleAmount != Policy.SALE || p.raiseAmount != Policy.RAISE || p.tokenParams.length != 0
                || p.vaultParams.length != 0 || p.curveParams.length != 0 || p.migrateParams.length != 0
                || p.customDataParams.length != 0 || PolicyV3.params(p.tradeParams).auction != expectedAuction
        ) revert UnsupportedPreset();
    }
}
