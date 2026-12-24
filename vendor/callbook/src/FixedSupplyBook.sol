// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {LaunchBook} from "./LaunchBook.sol";
import {Mode} from "./Clearing.sol";

abstract contract FixedSupplyBook is LaunchBook {
    uint64 public supply;

    function _fixed(Launch memory config, uint64 lots) internal {
        if (lots == 0 || config.prices.length > 32) revert InvalidConfig();
        supply = lots;
        uint64[] memory table = new uint64[](config.prices.length);
        for (uint256 i; i < table.length; i++) {
            table[i] = lots;
        }
        _launch(config, Mode.Fixed, table);
    }
}
