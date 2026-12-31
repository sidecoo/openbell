// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {IOpenFourCustomDataModule} from "oft/interfaces/IOpenFourCustomDataModule.sol";
import {IOpenFourModuleSchema} from "oft/interfaces/IOpenFourModuleSchema.sol";
import {OpenFourTypes, ModuleEncodeSchema, ParamDescriptor} from "oft/libraries/OpenFourTypes.sol";
import {IOpening, Phase} from "../../src/Policy.sol";

/// @notice Pluggable verifier interface for Slot-5 private allowlists (Merkle, Groth16, Noir, ASP, or BABT proofs).
interface IZkEligibilityVerifier {
    function verifyEligibility(
        bytes32 root,
        bytes32 nullifierHash,
        address token,
        address recipient,
        bytes calldata proof
    ) external view returns (bool);
}

/// @notice Deterministic Merkle reference verifier for tests and local composition proofs.
/// @dev Leaf = keccak256(bytes.concat(keccak256(abi.encode(commitment)))).
///      Domain-separated nullifierHash = keccak256(abi.encode(block.chainid, token, commitment)),
///      allowing a fresh buyer wallet (`recipient`) to prove membership without exposing an older wallet address.
///      Production deployments can swap in a Groth16/Noir verifier implementing IZkEligibilityVerifier with zero composer edits.
contract MerkleEligibilityVerifier is IZkEligibilityVerifier {
    function verifyEligibility(
        bytes32 root,
        bytes32 nullifierHash,
        address token,
        address recipient,
        bytes calldata proof
    ) external view override returns (bool) {
        if (root == bytes32(0) || nullifierHash == bytes32(0) || token == address(0) || recipient == address(0)) {
            return false;
        }
        if (proof.length < 64) return false;
        (bytes32 commitment, bytes32[] memory merklePath) = abi.decode(proof, (bytes32, bytes32[]));
        if (commitment == bytes32(0)) return false;
        bytes32 expectedNullifier = keccak256(abi.encode(block.chainid, token, commitment));
        if (expectedNullifier != nullifierHash) return false;
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(commitment))));
        return MerkleProof.verify(merklePath, root, leaf);
    }
}

/// @title SealedOpenAllowlistComposer
/// @notice Reference OpenFour Slot-5 (IOpenFourCustomDataModule) showing how a creator composes:
///         Layer 1 (Slot 3): OpenBell FHE uniform-price opening call auction (eliminates FCFS opening spread)
///         Layer 2 (Slot 5): Privacy-preserving ZK/Merkle allowlist & per-nullifier Sybil cap for post-open trading
///         Layer 3 (Unblocked): Public bonding curve & sells never gated; SIH/PCS migration recorded cleanly.
/// @dev Unaudited reference example stored outside src/ so frozen 10/10 Sourcify-verified v2 contracts remain untouched.
contract SealedOpenAllowlistComposer is Initializable, IOpenFourCustomDataModule, IOpenFourModuleSchema {
    error OnlyCore();
    error InvalidBinding();
    error InvalidParams();
    error InvalidToken();
    error InvalidEligibilityProof();
    error NullifierAlreadyUsed(bytes32 nullifierHash);
    error NullifierCapExceeded(bytes32 nullifierHash, uint256 attempted, uint256 cap);

    event OpeningBatchRecorded(
        address indexed token,
        address indexed openingBook,
        uint256 executedAmount,
        uint256 curveQuote,
        uint64 allowlistEndsAt
    );
    event AllowlistBuyVerified(
        address indexed token,
        bytes32 indexed nullifierHash,
        address indexed buyer,
        uint256 executedAmount,
        uint256 cumulativeForNullifier
    );
    event MigrationRecorded(address indexed token, uint256 totalRaised, uint256 remainingForSale);

    struct ComposerParams {
        address auction;
        address verifier;
        bytes32 eligibilityRoot;
        uint64 allowlistDuration;
        uint256 maxPerNullifier;
    }

    uint64 public constant MIN_ALLOWLIST_DURATION = 60;
    uint64 public constant MAX_ALLOWLIST_DURATION = 86_400;

    address public boundToken;
    address public fourCore;
    address public auction;
    address public verifier;
    bytes32 public eligibilityRoot;
    uint64 public allowlistDuration;
    uint256 public maxPerNullifier;

    bool public openingExecuted;
    uint64 public openingExecutedAt;
    uint64 public allowlistEndsAt;
    uint256 public openingExecutedAmount;
    uint256 public openingCurveQuote;
    uint256 public totalPostOpenBuyVolume;
    uint256 public totalSellVolume;
    bool public migrated;
    uint256 public migratedTotalRaised;

    mapping(bytes32 => bool) public nullifierUsed;
    mapping(bytes32 => uint256) public nullifierBought;

    bytes private _initParams;
    string private _version;

    constructor() {
        _disableInitializers();
    }

    modifier onlyCore() {
        if (msg.sender != fourCore) revert OnlyCore();
        _;
    }

    /// @inheritdoc IOpenFourCustomDataModule
    function init(address token_, address core_, bytes calldata raw, string calldata moduleVersion_)
        external
        override
        initializer
    {
        if (token_ == address(0) || core_ == address(0)) revert InvalidBinding();
        if (raw.length != 160) revert InvalidParams();
        ComposerParams memory p = abi.decode(raw, (ComposerParams));
        if (
            p.auction.code.length == 0 || p.verifier.code.length == 0 || p.eligibilityRoot == bytes32(0)
                || p.allowlistDuration < MIN_ALLOWLIST_DURATION || p.allowlistDuration > MAX_ALLOWLIST_DURATION
        ) revert InvalidParams();

        boundToken = token_;
        fourCore = core_;
        auction = p.auction;
        verifier = p.verifier;
        eligibilityRoot = p.eligibilityRoot;
        allowlistDuration = p.allowlistDuration;
        maxPerNullifier = p.maxPerNullifier;
        _initParams = raw;
        _version = moduleVersion_;
    }

    function getInitParams() external view returns (bytes memory) {
        return _initParams;
    }

    /// @notice Stable Slot-5 tag + version snapshot captured at init (ITagDescriptor).
    function descriptor() external view override returns (bytes8 tagId, string memory tag, string memory version) {
        tag = "module.data.sealed_open_zk_allowlist";
        return (bytes8(keccak256(bytes(tag))), tag, _version);
    }

    /// @inheritdoc IOpenFourModuleSchema
    function moduleEncodeSchema() external pure override returns (ModuleEncodeSchema memory) {
        ParamDescriptor[] memory fields = new ParamDescriptor[](5);
        fields[0] = ParamDescriptor("auction", "address", 0, false, "OpenBell OpeningAuction", "", "", "", "");
        fields[1] = ParamDescriptor("verifier", "address", 0, false, "ZK / Merkle eligibility verifier", "", "", "", "");
        fields[2] = ParamDescriptor("eligibilityRoot", "bytes32", 0, false, "Allowlist Merkle / ASP root", "", "", "", "");
        fields[3] = ParamDescriptor(
            "allowlistDuration",
            "uint64",
            0,
            false,
            "Post-open allowlist window (seconds)",
            "600",
            "Starts when OpenBell opening batch executes (or on REFUNDING fallback)",
            "60",
            "86400"
        );
        fields[4] = ParamDescriptor(
            "maxPerNullifier",
            "uint256",
            18,
            true,
            "Max token buy per nullifier (0 = one-time use)",
            "0",
            "Caps cumulative post-open allowlist buy volume per anonymous identity",
            "0",
            ""
        );
        return ModuleEncodeSchema("customData", 1, fields);
    }

    /// @notice Read-only helper for frontends/relayers to pre-check private eligibility and nullifier status.
    function canBuyInAllowlistWindow(
        address buyer,
        uint256 buyAmount,
        bytes32 nullifierHash,
        bytes calldata eligibilityProof
    ) external view returns (bool) {
        if (buyer == address(0) || nullifierHash == bytes32(0)) return false;
        if (allowlistEndsAt != 0 && block.timestamp > allowlistEndsAt) return true;
        if (!_verifyProof(nullifierHash, buyer, eligibilityProof)) return false;
        if (maxPerNullifier == 0) return !nullifierUsed[nullifierHash];
        return nullifierBought[nullifierHash] + buyAmount <= maxPerNullifier;
    }

    /// @notice Returns true while post-open allowlist enforcement is active.
    function isAllowlistWindowActive() external view returns (bool) {
        if (allowlistEndsAt == 0) return true;
        return block.timestamp <= allowlistEndsAt;
    }

    /// @inheritdoc IOpenFourCustomDataModule
    function afterHook(OpenFourTypes.TradeHookContext calldata ctx) external override onlyCore {
        if (ctx.token != boundToken) revert InvalidToken();

        // Sells are never gated (anti-honeypot invariant).
        if (!ctx.isBuy) {
            totalSellVolume += ctx.executedAmount;
            return;
        }

        // Recognize OpenBell's registered OpeningBook clone executing the uniform opening batch.
        if (!openingExecuted && ctx.trader != address(0)) {
            (bool okBook, bytes memory bookData) = auction.staticcall(abi.encodeCall(IOpening.book, (boundToken)));
            if (okBook && bookData.length == 32 && abi.decode(bookData, (uint256)) == uint160(ctx.trader)) {
                openingExecuted = true;
                openingExecutedAt = uint64(block.timestamp);
                allowlistEndsAt = uint64(block.timestamp) + allowlistDuration;
                openingExecutedAmount = ctx.executedAmount;
                openingCurveQuote = ctx.curveQuote;
                emit OpeningBatchRecorded(
                    boundToken, ctx.trader, ctx.executedAmount, ctx.curveQuote, allowlistEndsAt
                );
                return;
            }
        }

        // REFUNDING fallback: if auction aborted without executing a batch, start allowlist window on first post-open buy.
        if (allowlistEndsAt == 0) {
            (bool okPhase, bytes memory phaseData) = auction.staticcall(abi.encodeCall(IOpening.phase, (boundToken)));
            if (!okPhase || phaseData.length != 32) revert InvalidEligibilityProof();
            uint256 st = abi.decode(phaseData, (uint256));
            if (st != uint8(Phase.EXECUTED) && st != uint8(Phase.REFUNDING)) revert InvalidEligibilityProof();
            allowlistEndsAt = uint64(block.timestamp) + allowlistDuration;
        }

        totalPostOpenBuyVolume += ctx.executedAmount;

        // Public phase after allowlist window expires: no proof needed.
        if (block.timestamp > allowlistEndsAt) {
            return;
        }

        // Post-open allowlist window: verify ZK/Merkle proof and enforce per-nullifier Sybil bound.
        if (ctx.proof.length < 64) revert InvalidEligibilityProof();
        (bytes32 nullifierHash, bytes memory eligibilityProof) = abi.decode(ctx.proof, (bytes32, bytes));
        if (nullifierHash == bytes32(0) || !_verifyProof(nullifierHash, ctx.trader, eligibilityProof)) {
            revert InvalidEligibilityProof();
        }

        if (maxPerNullifier == 0) {
            if (nullifierUsed[nullifierHash]) revert NullifierAlreadyUsed(nullifierHash);
            nullifierUsed[nullifierHash] = true;
            nullifierBought[nullifierHash] = ctx.executedAmount;
        } else {
            uint256 nextTotal = nullifierBought[nullifierHash] + ctx.executedAmount;
            if (nextTotal > maxPerNullifier) {
                revert NullifierCapExceeded(nullifierHash, nextTotal, maxPerNullifier);
            }
            nullifierUsed[nullifierHash] = true;
            nullifierBought[nullifierHash] = nextTotal;
        }

        emit AllowlistBuyVerified(
            boundToken, nullifierHash, ctx.trader, ctx.executedAmount, nullifierBought[nullifierHash]
        );
    }

    /// @inheritdoc IOpenFourCustomDataModule
    function onMigrate(OpenFourTypes.MigrateHookContext calldata ctx) external override onlyCore {
        if (ctx.token != boundToken) revert InvalidToken();
        migrated = true;
        migratedTotalRaised = ctx.totalRaised;
        emit MigrationRecorded(boundToken, ctx.totalRaised, ctx.remainingForSale);
    }

    function _verifyProof(bytes32 nullifierHash, address recipient, bytes memory eligibilityProof)
        private
        view
        returns (bool)
    {
        (bool ok, bytes memory data) = verifier.staticcall(
            abi.encodeCall(
                IZkEligibilityVerifier.verifyEligibility,
                (eligibilityRoot, nullifierHash, boundToken, recipient, eligibilityProof)
            )
        );
        if (!ok || data.length != 32) return false;
        uint256 word = abi.decode(data, (uint256));
        return word == 1;
    }
}
