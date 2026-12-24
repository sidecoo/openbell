// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {CallbookBook} from "./CallbookBook.sol";
import {Batch, State, Mode} from "./Clearing.sol";
import {FHE} from "@fhevm/solidity/lib/FHE.sol";

/// A launch has one batch. Adapters must either deliver the exact assets or revert atomically.
abstract contract LaunchBook is CallbookBook {
    struct Launch {
        address quote;
        address base;
        uint64[] prices;
        uint64 window;
        uint64 deadline;
    }
    uint256 public constant BOND = 5e15;
    address public sponsor;
    uint256 public bondLeft;
    bytes32 public requestId;
    bool public pending;

    function _launch(Launch memory config, Mode m, uint64[] memory supply) internal {
        if (msg.value != BOND) revert InvalidFee();
        _initialize(config.quote, config.base, m, config.deadline);
        _open(config.prices, config.window, 0);
        sponsor = msg.sender;
        bondLeft = msg.value;
        if (supply.length != config.prices.length) revert InvalidConfig();
        for (uint256 i; i < supply.length; i++) {
            if (supply[i] > MAX_VOLUME || (i != 0 && supply[i] < supply[i - 1])) revert InvalidConfig();
            if (m == Mode.Curve) _verifyLevel(supply[i], config.prices[i]);
            batches[1].asks.totals[i] = FHE.asEuint64(supply[i]);
            FHE.allowThis(batches[1].asks.totals[i]);
        }
    }

    function _verifyLevel(uint64, uint64) internal view virtual {
        revert InvalidConfig();
    }

    function _cost(uint64 lots, uint64 price) internal view virtual returns (uint256) {
        return uint256(lots) * price;
    }
    function _requestUnwrap(uint64 amount) internal virtual returns (bytes32);
    function _finalizeUnwrap(bytes32 request, uint64 amount, bytes calldata proof) internal virtual;
    function _execute(uint64 lots, uint64 amount) internal virtual;
    function _rewrap(uint64 amount) internal virtual;

    function cost() external view returns (uint64) {
        return batches[1].cost;
    }

    function requestUnwrap() external nonReentrant {
        Batch storage s = batches[1];
        _live(s, State.PRICED);
        uint64 price = s.prices[s.result.k];
        uint256 amount = _cost(s.result.volume, price);
        if (amount == 0 || amount > uint256(s.result.volume) * price) {
            _recover(s, false);
            return;
        }
        s.cost = uint64(amount);
        s.state = State.UNWRAP_REQUESTED;
        pending = true;
        requestId = _requestUnwrap(s.cost);
        _payBond(1);
        emit Advanced(1, s.state, s.phase, s.cursor);
    }

    function finalizeUnwrap(bytes calldata proof) external nonReentrant {
        Batch storage s = batches[1];
        if (!pending) revert WrongState();
        bool cancel = s.state == State.ABORTING || block.timestamp > uint256(s.closeAt) + deadline;
        pending = false;
        _finalizeUnwrap(requestId, s.cost, proof);
        _payBond(1);
        if (cancel) {
            _recover(s, true);
        } else {
            s.state = State.UNWRAPPED;
            emit Advanced(1, s.state, s.phase, s.cursor);
        }
    }

    function execute() external nonReentrant {
        Batch storage s = batches[1];
        _live(s, State.UNWRAPPED);
        uint64 price = s.prices[s.result.k];
        uint256 nowCost = _cost(s.result.volume, price);
        if (nowCost != s.cost || nowCost > uint256(s.result.volume) * price) {
            _recover(s, true);
            return;
        }
        _execute(s.result.volume, s.cost);
        _settled(1, s);
        _payBond(3);
        _finishFees(s);
        _releaseBond();
        emit Advanced(1, s.state, s.phase, s.cursor);
    }

    function _onAbort(uint64, Batch storage s) internal override {
        if (pending) {
            s.state = State.ABORTING;
            return;
        }
        _recover(s, s.state == State.UNWRAPPED);
    }

    function _recover(Batch storage s, bool rewrap) private {
        s.state = State.ABORTING;
        emit Advanced(1, s.state, s.phase, s.cursor);
        if (rewrap) {
            _rewrap(s.cost);
            _payBond(1);
        }
        s.state = State.REFUNDING;
        _finishFees(s);
        _releaseBond();
        emit Advanced(1, s.state, s.phase, s.cursor);
    }

    function _payBond(uint256 parts) private {
        uint256 amount = parts * BOND / 5;
        bondLeft -= amount;
        _reward(msg.sender, amount);
    }

    function _releaseBond() internal override {
        _reward(sponsor, bondLeft);
        bondLeft = 0;
    }
}
