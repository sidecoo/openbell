// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {Vm} from "forge-std/Vm.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {OpenFour, OF, IOpenFourCore, IOpenFourCurveModule, IOpenFourVault} from "../src/OpenFour.sol";
import {Policy} from "../src/Policy.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

interface IWBNB is IERC20 {
    function deposit() external payable;
}

library ForkTools {
    Vm constant cheats = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function core() internal view returns (IOpenFourCore) {
        return IOpenFourCore(cheats.parseJsonAddress(cheats.readFile(".local/fork.json"), ".core"));
    }

    function owner() internal view returns (address) {
        return cheats.parseJsonAddress(cheats.readFile(".local/fork.json"), ".owner");
    }

    function signed(address caller, address auction, address expectedPayer, uint256 id)
        internal
        view
        returns (bytes memory data, bytes memory signature)
    {
        OF.CreateTokenArgs memory a;
        a.requestId = id;
        a.presetId = auction == address(0) ? 1778027615722 : Policy.PID;
        a.validTimestamp = block.timestamp + 3600;
        a.initParams.name = "Opening";
        a.initParams.symbol = "BELL";
        a.initParams.maxSupply = Policy.MAX_SUPPLY;
        a.initParams.saleAmount = Policy.SALE;
        a.initParams.raiseAmount = Policy.RAISE;
        a.initParams.quoteAsset = Policy.WBNB;
        if (auction != address(0)) {
            a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, auction, expectedPayer));
        }
        data = abi.encode(a);
        signature = _sign(caller, data);
    }

    function signedStock4(
        address caller,
        address auction,
        address expectedPayer,
        address founderEoa,
        uint256 sellFeeBps,
        uint256 id
    ) internal view returns (bytes memory data, bytes memory signature) {
        OF.CreateTokenArgs memory a;
        a.requestId = id;
        a.presetId = auction == address(0) ? 1778027615733 : Policy.STOCK4_PID;
        a.validTimestamp = block.timestamp + 3600;
        a.initParams.name = "StockBell";
        a.initParams.symbol = "SBELL";
        a.initParams.maxSupply = Policy.STOCK4_MAX_SUPPLY;
        a.initParams.saleAmount = Policy.STOCK4_SALE;
        a.initParams.raiseAmount = Policy.STOCK4_RAISE;
        a.initParams.quoteAsset = Policy.BNC4;
        Policy.TaxTokenUserParams memory tp = Policy.TaxTokenUserParams({
            founder: founderEoa,
            buyFeeRate: sellFeeBps,
            sellFeeRate: sellFeeBps,
            rateFounder: 50,
            rateHolder: 0,
            rateBurn: 25,
            rateLiquidity: 25,
            minShare: 10_000 ether,
            taxVaultTypeId: bytes32(0),
            taxVaultInitParams: ""
        });
        a.initParams.tokenParams = abi.encode(tp);
        if (auction != address(0)) {
            a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, auction, expectedPayer));
        }
        data = abi.encode(a);
        signature = _sign(caller, data);
    }

    function _sign(address caller, bytes memory data) private view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("createOpenFourToken", block.chainid, caller, keccak256(data)));
        uint256 key = cheats.parseUint(cheats.readFile(".local/signer"));
        require(cheats.addr(key) == owner());
        (uint8 v, bytes32 r, bytes32 s) = cheats.sign(key, MessageHashUtils.toEthSignedMessageHash(digest));
        return abi.encodePacked(r, s, v);
    }
}
