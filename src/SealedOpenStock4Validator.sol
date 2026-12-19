// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IOpenFourPresetValidator} from "oft/interfaces/IOpenFourPresetValidator.sol";
import {OpenFourTypes} from "oft/libraries/OpenFourTypes.sol";
import {Policy} from "./Policy.sol";

/// @notice Admits only the audited Stock4 Tax sealed-opening profile (BNC4 quote, 0% buy tax, 1-10% sell tax, no trapped dividends or ForwardVault).
contract SealedOpenStock4Validator is IOpenFourPresetValidator {
    error UnsupportedPreset();

    address public immutable expectedAuction;
    address public immutable expectedLauncher;

    constructor(address auction, address launcher_) {
        if (auction.code.length == 0 || launcher_.code.length == 0) revert UnsupportedPreset();
        expectedAuction = auction;
        expectedLauncher = launcher_;
    }

    function validate(uint256 presetId, OpenFourTypes.TokenInitParams calldata p) external view override {
        if (
            presetId != Policy.STOCK4_PID || p.quoteAsset != Policy.BNC4 || p.maxSupply != Policy.STOCK4_MAX_SUPPLY
                || p.saleAmount != Policy.STOCK4_SALE || p.raiseAmount != Policy.STOCK4_RAISE
                || p.tokenParams.length == 0 || p.vaultParams.length != 0 || p.curveParams.length != 0
                || p.migrateParams.length != 0 || p.customDataParams.length != 0
                || Policy.params(p.tradeParams).auction != expectedAuction
        ) revert UnsupportedPreset();

        Policy.TaxTokenUserParams memory t = abi.decode(p.tokenParams, (Policy.TaxTokenUserParams));
        if (
            t.buyFeeRate < 100 || t.buyFeeRate > 1000 || t.sellFeeRate < 100 || t.sellFeeRate > 1000
                || t.taxVaultTypeId != bytes32(0) || t.taxVaultInitParams.length != 0 || t.founder == address(0)
                || t.founder == expectedLauncher || t.founder.code.length != 0 || t.rateHolder != 0
                || t.rateFounder + t.rateBurn + t.rateLiquidity != 100
        ) revert UnsupportedPreset();
    }
}
