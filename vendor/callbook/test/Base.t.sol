// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {TestFhevm} from "@fhevm/forge/TestFhevm.sol";
import {FhevmHCUMeter} from "@fhevm/forge/IFhevm.sol";
import {EncryptedInput, LibEncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {Plaintexts} from "@fhevm/forge/LibPlaintexts.sol";
import {euint64} from "encrypted-types/EncryptedTypes.sol";
import {console2} from "forge-std/console2.sol";
import {CallbookBook} from "../src/CallbookBook.sol";
import {TwoSidedMarket} from "../src/TwoSidedMarket.sol";
import {MarketFactory} from "../src/MarketFactory.sol";
import {State, Mode, Result} from "../src/Clearing.sol";
import {MockERC20, CToken} from "./mocks/Tokens.sol";

abstract contract Base is TestFhevm {
    function setUp() public virtual override {
        super.setUp();
        disableHCULimits();
    }

    using LibEncryptedInput for EncryptedInput;

    MockERC20 internal uQ;
    MockERC20 internal uB;
    CToken internal cQ;
    CToken internal cB;
    CallbookBook internal eng;
    uint256 constant FEE = 1e14;

    function _market() internal view returns (TwoSidedMarket) {
        return TwoSidedMarket(address(eng));
    }

    function _tokens() internal {
        uQ = new MockERC20("Q", "Q");
        uB = new MockERC20("B", "B");
        cQ = new CToken(uQ, "cQ", "cQ");
        cB = new CToken(uB, "cB", "cB");
    }

    function _deploy(uint8 k) internal {
        _tokens();
        eng = new MarketFactory(address(cQ), k, 600).create(address(cB), 10000);
    }

    function _user(uint256 i) internal pure returns (address) {
        return address(uint160(0xA11CE0000 + i));
    }

    function _fund(address u, uint256 quoteAmt, uint256 baseAmt) internal {
        vm.deal(u, 10 ether);
        if (quoteAmt > 0) {
            uQ.mint(u, quoteAmt);
            vm.startPrank(u);
            uQ.approve(address(cQ), quoteAmt);
            cQ.wrap(u, quoteAmt);
            vm.stopPrank();
        }
        if (baseAmt > 0) {
            uB.mint(u, baseAmt);
            vm.startPrank(u);
            uB.approve(address(cB), baseAmt);
            cB.wrap(u, baseAmt);
            vm.stopPrank();
        }
        vm.startPrank(u);
        cQ.setOperator(address(eng), uint48(block.timestamp + 1 days));
        cB.setOperator(address(eng), uint48(block.timestamp + 1 days));
        vm.stopPrank();
    }

    function _buy(address u, uint64 q, uint8 L) internal returns (uint256 id) {
        EncryptedInput memory e = encryptValues(tvUint64(q), tvUint8(L), address(eng), u);
        bytes32 ladder = _ladder(eng.current());
        vm.prank(u);
        id = eng.submitBuy{value: FEE}(
            ladder, type(uint64).max, e.externalEuint64At(0), e.externalEuint8At(1), e.inputProof()
        );
    }

    function _sell(address u, uint64 q, uint8 L) internal returns (uint256 id) {
        EncryptedInput memory e = encryptValues(tvUint64(q), tvUint8(L), address(eng), u);
        bytes32 ladder = _ladder(eng.current());
        vm.prank(u);
        id = _market().submitSell{value: FEE}(
            ladder, type(uint64).max, e.externalEuint64At(0), e.externalEuint8At(1), e.inputProof()
        );
    }

    function _ladder(uint64 id) internal view returns (bytes32 hash) {
        (,,, hash,,) = eng.info(id);
    }

    function _close(uint64 id) internal view returns (uint64 t) {
        (, t,,,,) = eng.info(id);
    }

    function _state(uint64 id) internal view returns (State st) {
        (st,,,,,) = eng.info(id);
    }

    function _steps(uint64 id) internal {
        if (block.timestamp <= _close(id)) vm.warp(_close(id) + 1);
        for (uint256 i; i < 6 && _state(id) != State.DECRYPTING; i++) {
            eng.clearStep(id);
        }
        assertEq(uint8(_state(id)), uint8(State.DECRYPTING));
    }

    function _clear(uint64 id) internal {
        _steps(id);
        (Plaintexts memory p, bytes memory proof) = decryptPublicWithSignatures(eng.handles(id));
        eng.settle(id, p.abiEncoded(), proof);
    }

    function _ids(uint256 first, uint256 n) internal pure returns (uint256[] memory ids) {
        ids = new uint256[](n);
        for (uint256 i; i < n; i++) {
            ids[i] = first + i;
        }
    }

    function _seed() internal {
        for (uint256 i; i < 3; i++) {
            _fund(_user(i), 1e10, 1000);
            _buy(_user(i), 10, 3);
            _sell(_user(i), 5, 0);
        }
    }

    function _bal(CToken t, address u) internal returns (uint64) {
        euint64 h = t.confidentialBalanceOf(u);
        if (euint64.unwrap(h) == bytes32(0)) return 0;
        return plaintextOf(h);
    }
}
