// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Test, console2} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IOpenFourCore} from "oft/interfaces/IOpenFourCore.sol";
import {OpenFourTypes as OF} from "oft/libraries/OpenFourTypes.sol";
import {OpenFour} from "../src/OpenFour.sol";
import {Policy, Phase, IOpening} from "../src/Policy.sol";
import {SealedOpenTradeModule} from "../src/SealedOpenTradeModule.sol";
import {IRegistryAdmin} from "../script/Deploy.s.sol";

interface IOwnableAdmin56 {
    function owner() external view returns (address);
    function setSigner(address newSigner) external;
}

interface IWbnb56 is IERC20 {
    function deposit() external payable;
}

contract LabPhaseOracle is IOpening {
    mapping(address => Phase) public phase;
    mapping(address => address) public book;

    function set(address token, Phase p, address b) external {
        phase[token] = p;
        book[token] = b;
    }
}

contract LabGateValidator {
    address public immutable expectedAuction;
    address public immutable expectedQuote;

    constructor(address auction_, address quote_) {
        expectedAuction = auction_;
        expectedQuote = quote_;
    }

    function validate(uint256 presetId, OF.TokenInitParams calldata p) external view {
        require(
            presetId == Policy.PID && p.quoteAsset == expectedQuote && p.maxSupply == Policy.MAX_SUPPLY
                && p.saleAmount == Policy.SALE && p.raiseAmount == Policy.RAISE
                && Policy.params(p.tradeParams).auction == expectedAuction
        );
    }
}

/// @notice Fork-only helper that records exact storage slots modified on live BSC Mainnet Official OpenFourCore
///         (0xebe7...7f3) when registering & creating a SealedOpen token, so browser & CLI `eth_call` state-override
///         labs execute 100% unmodified live Mainnet Core bytecode with zero mainnet spend.
contract ExportMainnetOverlayTest is Test {
    address constant OFFICIAL_CORE_56 = 0xebe7b6C1089D9F72aD07f34E36d898e44E5e27f3;
    address constant OFFICIAL_REG_56 = 0x912CEf0C3aE9Ab6eB3Ec87cab69371cFb317Ab94;
    uint256 constant OFFICIAL_BONDING_V1 = 1778027615722;
    uint256 constant TEST_SIGNER_PK = 0xA11CE5164E200000000000000000000000000000000000000000000000000001;

    address constant LAB_SNIPER = address(0x5a19);
    address constant LAB_CREATOR = address(0xc4ea);
    address constant LAB_BOOK = address(0xb00c);

    function _signCreate(address caller, bytes memory data) private view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("createOpenFourToken", block.chainid, caller, keccak256(data)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(TEST_SIGNER_PK, MessageHashUtils.toEthSignedMessageHash(digest));
        return abi.encodePacked(r, s, v);
    }

    function test_exportMainnetOverlay() public {
        vm.createSelectFork(vm.envOr("RPC56", string("https://bsc-rpc.publicnode.com")));
        assertEq(block.chainid, 56);

        IOpenFourCore core = IOpenFourCore(OFFICIAL_CORE_56);
        address mainnetWbnb = core.wrappedNative();
        address regOwner = IOwnableAdmin56(OFFICIAL_REG_56).owner();
        address coreOwner = IOwnableAdmin56(OFFICIAL_CORE_56).owner();

        vm.deal(regOwner, 2 ether);
        vm.prank(coreOwner);
        IOwnableAdmin56(OFFICIAL_CORE_56).setSigner(vm.addr(TEST_SIGNER_PK));

        LabPhaseOracle oracle = new LabPhaseOracle();
        SealedOpenTradeModule tradeImpl = new SealedOpenTradeModule();
        LabGateValidator mainVal = new LabGateValidator(address(oracle), mainnetWbnb);
        bytes32 key = keccak256("module.trade.sealed_open");

        // Shift CREATE nonces +50M above live mainnet activity so injected lab token/vault/curve/trade
        // addresses NEVER collide with real Four.meme mainnet launches over time.
        vm.setNonce(OFFICIAL_CORE_56, vm.getNonce(OFFICIAL_CORE_56) + 50_000_000);
        vm.setNonce(OFFICIAL_REG_56, vm.getNonce(OFFICIAL_REG_56) + 50_000_000);

        // Record Registry preset registration + createToken + trader WBNB funding state diff!
        vm.startStateDiffRecording();

        vm.startPrank(regOwner);
        IRegistryAdmin(OFFICIAL_REG_56).upsertModule(
            key,
            address(tradeImpl),
            3,
            OF.ModuleMetadata(key, "2.0.0", "SealedOpenTradeModule", "Encrypted opening call", regOwner, 0),
            true
        );
        OF.Preset memory p = core.registry().getPreset(OFFICIAL_BONDING_V1);
        p.id = Policy.PID;
        p.name = "SealedOpen";
        p.description = "Encrypted opening call on bondingV1";
        p.version = "2.0.0";
        p.validator = address(mainVal);
        p.tradeModuleId = key;
        p.author = regOwner;
        p.active = true;
        p.createEnabled = true;
        IRegistryAdmin(OFFICIAL_REG_56).upsertPreset(p);
        vm.stopPrank();

        OF.CreateTokenArgs memory a;
        a.requestId = 560_999;
        a.presetId = Policy.PID;
        a.validTimestamp = block.timestamp + 3600;
        a.initParams.name = "OpenBellMainnetLab";
        a.initParams.symbol = "OBLAB";
        a.initParams.maxSupply = Policy.MAX_SUPPLY;
        a.initParams.saleAmount = Policy.SALE;
        a.initParams.raiseAmount = Policy.RAISE;
        a.initParams.quoteAsset = mainnetWbnb;
        a.initParams.tokenSalt = keccak256("openbell.mainnet.lab.v7.collisionfree");
        a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, address(oracle), LAB_CREATOR));
        bytes memory data = abi.encode(a);

        vm.prank(LAB_CREATOR);
        address tok = core.createToken(data, _signCreate(LAB_CREATOR, data));

        // Fund LAB_SNIPER, LAB_CREATOR, and LAB_BOOK with WBNB & approve Core
        address[3] memory actors = [LAB_SNIPER, LAB_CREATOR, LAB_BOOK];
        for (uint256 i = 0; i < 3; ++i) {
            vm.deal(actors[i], 2 ether);
            vm.startPrank(actors[i]);
            IWbnb56(mainnetWbnb).deposit{value: 0.5 ether}();
            IERC20(mainnetWbnb).approve(OFFICIAL_CORE_56, type(uint256).max);
            vm.stopPrank();
        }

        Vm.AccountAccess[] memory accesses = vm.stopAndReturnStateDiff();
        OF.RuntimeConfig memory cfg = OpenFour.config(core, tok);

        console2.log("BLOCK_NUMBER", block.number);
        console2.log("LAB_TOKEN", tok);
        console2.log("LAB_ORACLE", address(oracle));
        console2.log("LAB_TRADE_CLONE", cfg.tradeModule);
        console2.log("LAB_VAULT", cfg.vault);
        console2.log("LAB_CURVE", cfg.curveModule);
        console2.log("LAB_TOKEN_MOD", cfg.tokenModule);
        console2.log("LAB_MIGRATE_MOD", cfg.migrateModule);
        console2.log("LAB_TRADE_IMPL", address(tradeImpl));
        console2.log("WBNB_56", mainnetWbnb);

        // Log unique written storage slots per touched account
        for (uint256 i = 0; i < accesses.length; ++i) {
            Vm.StorageAccess[] memory sa = accesses[i].storageAccesses;
            for (uint256 j = 0; j < sa.length; ++j) {
                if (sa[j].isWrite && !sa[j].reverted) {
                    console2.log(
                        string.concat(
                            "WRITE|",
                            vm.toString(sa[j].account),
                            "|",
                            vm.toString(sa[j].slot),
                            "|",
                            vm.toString(sa[j].newValue)
                        )
                    );
                }
            }
        }
        // Log deployed runtime codes for newly created addresses
        address[7] memory created = [
            tok,
            cfg.vault,
            cfg.curveModule,
            cfg.tradeModule,
            cfg.tokenModule,
            cfg.migrateModule,
            address(tradeImpl)
        ];
        for (uint256 i = 0; i < created.length; ++i) {
            console2.log(string.concat("CODE|", vm.toString(created[i]), "|", vm.toString(created[i].code)));
        }
    }
}
