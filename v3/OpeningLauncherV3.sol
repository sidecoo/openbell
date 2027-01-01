// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {OF, IOpenFourCore} from "../src/OpenFour.sol";
import {Policy} from "../src/Policy.sol";
import {PolicyV3} from "./PolicyV3.sol";
import {OpeningAuctionV3} from "./OpeningAuctionV3.sol";

/// @notice Atomic creation + registration launcher for OpenBell Preset #9200004.
contract OpeningLauncherV3 is ReentrancyGuardTransient {
    error InvalidLaunch();
    error RefundFailed();

    IOpenFourCore public immutable core;
    OpeningAuctionV3 public immutable auction;
    address public payer;

    constructor(IOpenFourCore core_) {
        if (address(core_) == address(0)) revert InvalidLaunch();
        core = core_;
        auction = OpeningAuctionV3(msg.sender);
    }

    function launch(bytes calldata args, bytes calldata signature, uint64[] calldata table)
        external
        payable
        nonReentrant
        returns (address token, address instance)
    {
        OF.CreateTokenArgs memory a = abi.decode(args, (OF.CreateTokenArgs));
        PolicyV3.Params memory p = PolicyV3.params(a.initParams.tradeParams);
        if (
            a.presetId != PolicyV3.PID || a.presaleQuote != 0 || a.antiSniperEnabled || p.auction != address(auction)
                || p.expectedPayer != msg.sender || msg.value < a.createFee
        ) revert InvalidLaunch();

        uint256 balanceBefore = address(this).balance - msg.value;
        token = core.createToken{value: a.createFee}(args, signature);
        payer = msg.sender;
        instance = auction.register{value: msg.value - a.createFee}(token, table);
        payer = address(0);

        uint256 leftover = address(this).balance - balanceBefore;
        if (leftover != 0) {
            (bool ok,) = msg.sender.call{value: leftover}("");
            if (!ok) revert RefundFailed();
        }
    }
}
