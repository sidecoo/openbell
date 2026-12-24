// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {LaunchBook} from "../../src/LaunchBook.sol";
import {FixedSupplyBook} from "../../src/FixedSupplyBook.sol";
import {CurveBook} from "../../src/CurveBook.sol";
import {CToken, MockERC20} from "./Tokens.sol";
import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";

abstract contract MockSettlement is LaunchBook {
    bool public broken;

    function failExecution(bool value) external {
        broken = value;
    }

    function _requestUnwrap(uint64 amount) internal override returns (bytes32) {
        euint64 x = FHE.asEuint64(amount);
        FHE.allowTransient(x, address(quote));
        return CToken(address(quote)).unwrap(address(this), address(this), x);
    }

    function _finalizeUnwrap(bytes32 request, uint64 amount, bytes calldata proof) internal override {
        CToken token = CToken(address(quote));
        if (token.unwrapRequester(request) != address(0)) token.finalizeUnwrap(request, amount, proof);
        require(MockERC20(token.underlying()).balanceOf(address(this)) >= amount * token.rate());
    }

    function _execute(uint64 lots, uint64 amount) internal override {
        require(!broken);
        CToken q = CToken(address(quote));
        CToken b = CToken(address(base));
        require(MockERC20(q.underlying()).transfer(address(0xCAFE), amount * q.rate()));
        MockERC20 underlying = MockERC20(b.underlying());
        underlying.mint(address(this), lots * b.rate());
        underlying.approve(address(b), lots * b.rate());
        b.wrap(address(this), lots * b.rate());
    }

    function _rewrap(uint64 amount) internal override {
        CToken token = CToken(address(quote));
        MockERC20(token.underlying()).approve(address(token), amount * token.rate());
        token.wrap(address(this), amount * token.rate());
    }
}

contract MockFixed is FixedSupplyBook, MockSettlement {
    function initialize(Launch memory config, uint64 lots) external payable nonReentrant {
        _fixed(config, lots);
    }
}

contract MockCurve is CurveBook, MockSettlement {
    function _cost(uint64 t, uint64 price) internal view override(LaunchBook, CurveBook) returns (uint256) {
        return CurveBook._cost(t, price);
    }

    function _verifyLevel(uint64 n, uint64 price) internal view override(LaunchBook, CurveBook) {
        CurveBook._verifyLevel(n, price);
    }
    uint256 public surcharge;

    function initialize(Launch memory config, uint64[] memory table) external payable nonReentrant {
        _curve(config, table);
    }

    function changePrice(uint256 extra) external {
        surcharge = extra;
    }

    // Average cost = (t+1)/2. At integer p the largest feasible order is 2p-1.
    function _quote(uint64 t) internal view override returns (uint256) {
        return uint256(t) * (t + 1) / 2 + surcharge;
    }
}
