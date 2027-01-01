// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IVerifier} from "./AllowlistHonkVerifier.sol";
import {PolicyV3} from "./PolicyV3.sol";

/// @title BidPass
/// @notice External Noir UltraHonk ZK entry gate for OpenBell Preset #9200004.
///         Verifies anonymous allowlist Merkle membership outside OpeningBookV3 (preserving EIP-170 headroom).
///         Public inputs bind (root, token, msg.sender, nullifier):
///           - `token` prevents cross-launch replay
///           - `msg.sender` prevents mempool front-running of proof calldata
///           - `nullifier` (independent of bidder wallet) enforces 1 BidPass per allowlist member per launch.
contract BidPass {
    error OnlyAuction();
    error InvalidConfig();
    error LaunchAlreadyRegistered();
    error LaunchNotRegistered();
    error InvalidNullifier();
    error NullifierAlreadyUsed();
    error PassAlreadyClaimed();
    error InvalidProof();

    event LaunchRegistered(address indexed token, bytes32 indexed allowlistRoot);
    event PassClaimed(address indexed token, address indexed bidder, bytes32 indexed nullifier);

    IVerifier public immutable verifier;
    address public immutable auction;

    mapping(address => bytes32) public launchRoot;
    mapping(address => mapping(bytes32 => bool)) public nullifierUsed;
    mapping(address => mapping(address => bool)) public hasPass;
    mapping(address => uint256) public passCount;

    constructor(IVerifier verifier_, address auction_) {
        if (address(verifier_).code.length == 0 || auction_ == address(0)) revert InvalidConfig();
        verifier = verifier_;
        auction = auction_;
    }

    function registerLaunch(address token, bytes32 allowlistRoot) external {
        if (msg.sender != auction) revert OnlyAuction();
        if (token == address(0) || allowlistRoot == bytes32(0) || uint256(allowlistRoot) >= PolicyV3.BN254_FR) {
            revert InvalidConfig();
        }
        if (launchRoot[token] != bytes32(0)) revert LaunchAlreadyRegistered();
        launchRoot[token] = allowlistRoot;
        emit LaunchRegistered(token, allowlistRoot);
    }

    function claimPass(address token, bytes32 nullifier, bytes calldata zkProof) external {
        bytes32 root = launchRoot[token];
        if (root == bytes32(0)) revert LaunchNotRegistered();
        if (nullifier == bytes32(0) || uint256(nullifier) >= PolicyV3.BN254_FR) revert InvalidNullifier();
        if (nullifierUsed[token][nullifier]) revert NullifierAlreadyUsed();
        if (hasPass[token][msg.sender]) revert PassAlreadyClaimed();

        bytes32[] memory publicInputs = new bytes32[](4);
        publicInputs[0] = root;
        publicInputs[1] = bytes32(uint256(uint160(token)));
        publicInputs[2] = bytes32(uint256(uint160(msg.sender)));
        publicInputs[3] = nullifier;

        bool ok = verifier.verify(zkProof, publicInputs);
        if (!ok) revert InvalidProof();

        nullifierUsed[token][nullifier] = true;
        hasPass[token][msg.sender] = true;
        passCount[token] += 1;
        emit PassClaimed(token, msg.sender, nullifier);
    }
}
