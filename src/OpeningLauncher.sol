// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {OpenFourTypes as OF} from "oft/libraries/OpenFourTypes.sol";
import {IOpenFourCore} from "oft/interfaces/IOpenFourCore.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Policy} from "./Policy.sol";

interface IRegistration {
    function register(address token, uint64[] calldata table) external payable returns (address);
}

contract OpeningLauncher is ReentrancyGuardTransient {
    IOpenFourCore public immutable core;
    IRegistration public immutable auction;
    address public payer;

    constructor(IOpenFourCore core_) {
        core = core_;
        auction = IRegistration(msg.sender);
    }

    receive() external payable {
        if (payer == address(0)) revert Policy.InvalidParams();
    }

    function launch(bytes calldata args, bytes calldata signature, uint64[] calldata table)
        external
        payable
        nonReentrant
        returns (address token, address instance)
    {
        OF.CreateTokenArgs memory a = abi.decode(args, (OF.CreateTokenArgs));
        if (
            (a.presetId != Policy.PID && a.presetId != Policy.STOCK4_PID) || a.presaleQuote != 0 || a.antiSniperEnabled
        ) revert Policy.InvalidParams();
        Policy.Params memory p = Policy.params(a.initParams.tradeParams);
        if (p.auction != address(auction) || p.expectedPayer != msg.sender) revert Policy.InvalidParams();

        payer = msg.sender;
        token = core.createToken{value: a.createFee}(args, signature);
        instance = auction.register{value: msg.value - a.createFee}(token, table);
        payer = address(0);
        uint256 excess = address(this).balance;
        if (excess != 0) {
            (bool ok,) = msg.sender.call{value: excess}("");
            if (!ok) revert Policy.InvalidParams();
        }
    }
}
