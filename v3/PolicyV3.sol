// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Policy, Phase, IOpening} from "../src/Policy.sol";

library PolicyV3 {
    uint256 internal constant PID = 9200004;
    uint32 internal constant MIN_VESTING = 60;
    uint32 internal constant MAX_VESTING = 3600;
    uint256 internal constant BN254_FR =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    struct Params {
        uint32 preparation;
        uint32 window;
        uint32 vestingDuration;
        address auction;
        address expectedPayer;
        bytes32 allowlistRoot;
    }

    function params(bytes memory data) internal view returns (Params memory p) {
        if (data.length != 192) revert Policy.InvalidParams();
        p = abi.decode(data, (Params));
        if (
            p.preparation < 30 || p.preparation > 3600 || p.window < 30 || p.window > 3600
                || p.vestingDuration < MIN_VESTING || p.vestingDuration > MAX_VESTING || p.auction.code.length == 0
                || p.expectedPayer == address(0) || p.allowlistRoot == bytes32(0)
                || uint256(p.allowlistRoot) >= BN254_FR
        ) revert Policy.InvalidParams();
    }
}
