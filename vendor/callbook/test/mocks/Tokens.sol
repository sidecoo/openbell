// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/interfaces/IERC20.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {
    ERC7984ERC20Wrapper
} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// 6-decimal mock underlying token for local tests.
contract MockERC20 is ERC20 {
    constructor(string memory n, string memory s) ERC20(n, s) {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// Minimal ERC-7984 confidential token = unmodified OpenZeppelin ERC7984ERC20Wrapper + Zama multi-chain config.
contract CToken is ZamaMultiChainConfig, ERC7984ERC20Wrapper {
    constructor(IERC20 underlying_, string memory n, string memory s)
        ERC7984(n, s, "")
        ERC7984ERC20Wrapper(underlying_)
    {}
}
