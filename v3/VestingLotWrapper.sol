// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";
import {ERC7984ERC20Wrapper} from "@openzeppelin/confidential-contracts/token/ERC7984/extensions/ERC7984ERC20Wrapper.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {PublicDisclosureDisabled} from "../src/LotWrapper.sol";

/// @title VestingLotWrapper
/// @notice Confidential ERC-7984 opening lot wrapper with creator-configured linear post-open ERC-20 unlock.
///         Shown transparently before bidding (e.g. 600s = 10 min). Linear release is additive across accounts
///         (`f(a+b) == f(a)+f(b)`), so splitting lots across multiple wallets cannot accelerate ERC-20 unlock.
///         Weakens instant-dump arbitrage after opening settlement without eliminating the underlying curve spread.
contract VestingLotWrapper is ERC7984ERC20Wrapper, ZamaMultiChainConfig {
    error OnlyBook();
    error InvalidVestingConfig();
    error VestingAlreadyActivated();

    event VestingActivated(uint64 start, uint64 end);
    event VestedTokensReleased(address indexed account, uint256 amount, uint256 cumulativeReleased, uint256 total);

    address public immutable book;
    uint256 private immutable _lotRate;
    uint64 public immutable vestingDuration;
    uint64 public vestingStart;

    mapping(bytes32 unwrapRequestId => address recipient) private _vestedUnwrapRequests;
    mapping(address => uint256) public vestingTotal;
    mapping(address => uint256) public vestingReleased;

    constructor(address asset, uint256 lotRate_, address book_, uint64 vestingDuration_)
        ERC7984("Sealed vested opening lots", "vLOT", "")
        ERC7984ERC20Wrapper(IERC20(asset))
    {
        if (lotRate_ == 0 || book_ == address(0) || vestingDuration_ == 0) revert InvalidVestingConfig();
        _lotRate = lotRate_;
        book = book_;
        vestingDuration = vestingDuration_;
    }

    function rate() public view override returns (uint256) {
        return _lotRate;
    }

    function decimals() public pure override returns (uint8) {
        return 0;
    }

    function requestDiscloseEncryptedAmount(euint64) public pure override {
        revert PublicDisclosureDisabled();
    }

    function wrap(address to, uint256 amount) public override returns (euint64) {
        if (msg.sender != book) revert OnlyBook();
        return super.wrap(to, amount);
    }

    function onTransferReceived(address, address, uint256, bytes calldata) public pure override returns (bytes4) {
        revert OnlyBook();
    }

    function activateVesting() external {
        if (msg.sender != book) revert OnlyBook();
        if (vestingStart != 0) revert VestingAlreadyActivated();
        vestingStart = uint64(block.timestamp);
        emit VestingActivated(vestingStart, vestingStart + vestingDuration);
    }

    function vestedBps() public view returns (uint256) {
        uint64 start = vestingStart;
        if (start == 0 || block.timestamp <= start) return 0;
        uint256 elapsed = block.timestamp - start;
        if (elapsed >= vestingDuration) return 10_000;
        return (elapsed * 10_000) / vestingDuration;
    }

    function vestedAmount(address account) public view returns (uint256) {
        uint256 total = vestingTotal[account];
        if (total == 0) return 0;
        uint64 start = vestingStart;
        if (start == 0 || block.timestamp <= start) return 0;
        uint256 elapsed = block.timestamp - start;
        if (elapsed >= vestingDuration) return total;
        return (total * elapsed) / vestingDuration;
    }

    function releasableAmount(address account) public view returns (uint256) {
        uint256 vested = vestedAmount(account);
        uint256 released = vestingReleased[account];
        return vested > released ? vested - released : 0;
    }

    function unwrapRequester(bytes32 unwrapRequestId) public view override returns (address) {
        return _vestedUnwrapRequests[unwrapRequestId];
    }

    function _unwrap(address from, address to, euint64 amount) internal override returns (bytes32) {
        require(to != address(0), ERC7984InvalidReceiver(to));
        require(from == msg.sender || isOperator(from, msg.sender), ERC7984UnauthorizedSpender(from, msg.sender));

        euint64 unwrapAmount_ = _burn(from, amount);
        FHE.makePubliclyDecryptable(unwrapAmount_);

        bytes32 unwrapRequestId = euint64.unwrap(unwrapAmount_);
        assert(_vestedUnwrapRequests[unwrapRequestId] == address(0));
        _vestedUnwrapRequests[unwrapRequestId] = to;

        emit UnwrapRequested(to, unwrapRequestId, unwrapAmount_);
        return unwrapRequestId;
    }

    function finalizeUnwrap(bytes32 unwrapRequestId, uint64 unwrapAmountCleartext, bytes calldata decryptionProof)
        public
        override
    {
        address to = _vestedUnwrapRequests[unwrapRequestId];
        require(to != address(0), InvalidUnwrapRequest(unwrapRequestId));

        euint64 unwrapAmount_ = unwrapAmount(unwrapRequestId);
        delete _vestedUnwrapRequests[unwrapRequestId];

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint64.unwrap(unwrapAmount_);
        bytes memory cleartexts = abi.encode(unwrapAmountCleartext);
        FHE.checkSignatures(handles, cleartexts, decryptionProof);

        uint256 underlyingAmount = uint256(unwrapAmountCleartext) * rate();
        vestingTotal[to] += underlyingAmount;

        emit UnwrapFinalized(to, unwrapRequestId, unwrapAmount_, unwrapAmountCleartext);
        _releaseVested(to);
    }

    function claimVested(address account) external returns (uint256 released) {
        return _releaseVested(account);
    }

    function _releaseVested(address account) private returns (uint256 releasable) {
        releasable = releasableAmount(account);
        if (releasable == 0) return 0;
        vestingReleased[account] += releasable;
        SafeERC20.safeTransfer(IERC20(underlying()), account, releasable);
        emit VestedTokensReleased(account, releasable, vestingReleased[account], vestingTotal[account]);
    }
}
