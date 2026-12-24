// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {LaunchBook} from "./LaunchBook.sol";
import {State, Mode} from "./Clearing.sol";
import {Order, Orders} from "./Orders.sol";

abstract contract CurveBook is LaunchBook {
    uint64[] public supply;

    function _curve(Launch memory config, uint64[] memory table) internal {
        _launch(config, Mode.Curve, table);
        supply = table;
    }
    /// Exact-output cost including fees. The preset must have nondecreasing average cost.
    function _quote(uint64 lots) internal view virtual returns (uint256);

    function _cost(uint64 lots, uint64) internal view virtual override returns (uint256) {
        return _quote(lots);
    }

    function _verifyLevel(uint64 n, uint64 price) internal view virtual override {
        if (_quote(n) > uint256(n) * price || _quote(n + 1) <= uint256(n + 1) * price) revert InvalidConfig();
    }

    function prepareClaim(uint256 id) external nonReentrant {
        Order storage o = _claimable(id, State.SETTLED);
        Orders.prepare(o, batches[1].result);
    }
}
