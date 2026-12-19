// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Policy} from "./Policy.sol";

error PublicDisclosureDisabled();

contract LotWrapper is ERC7984ERC20Wrapper, ZamaMultiChainConfig {
    uint256 private immutable _lotRate;

    constructor(address asset, uint256 lotRate_)
        ERC7984("Sealed opening lots", "LOT", "")
        ERC7984ERC20Wrapper(IERC20(asset))
    {
        require(lotRate_ != 0);
        _lotRate = lotRate_;
    }

    function rate() public view override returns (uint256) {
        return _lotRate;
    }

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function requestDiscloseEncryptedAmount(euint64) public pure override {
        revert PublicDisclosureDisabled();
    }
}

contract ConfidentialQuoteWrapper is ERC7984ERC20Wrapper, ZamaMultiChainConfig {
    constructor(IERC20 asset_, string memory name_, string memory symbol_)
        ERC7984(name_, symbol_, "")
        ERC7984ERC20Wrapper(asset_)
    {
        require(rate() == Policy.UNIT);
    }

    function requestDiscloseEncryptedAmount(euint64) public pure override {
        revert PublicDisclosureDisabled();
    }
}

contract ConfidentialWBNB is ConfidentialQuoteWrapper {
    constructor() ConfidentialQuoteWrapper(IERC20(Policy.WBNB), "Confidential WBNB", "cWBNB") {}
}

contract ConfidentialBNC4 is ConfidentialQuoteWrapper {
    constructor() ConfidentialQuoteWrapper(IERC20(Policy.BNC4), "Confidential BNC4", "cBNC4") {}
}
