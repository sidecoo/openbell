// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {StdFhevmChains} from "@fhevm/forge/StdFhevmChains.sol";
import {TestFhevm, Plaintexts, EncryptedInput} from "@fhevm/forge/TestFhevm.sol";
import {LibEncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IOpenFourCore} from "oft/interfaces/IOpenFourCore.sol";
import {IOpenFourCurveModule} from "oft/interfaces/IOpenFourCurveModule.sol";
import {ITagDescriptor} from "oft/interfaces/ITagDescriptor.sol";
import {OpenFourTypes as OF, ModuleEncodeSchema} from "oft/libraries/OpenFourTypes.sol";
import {OpenFour} from "../src/OpenFour.sol";
import {Policy, Phase, IOpening} from "../src/Policy.sol";
import {OpeningAuction, OpeningBook, OpeningLauncher, ConfidentialWBNB, SealedOpenTradeModule} from "../src/OpeningAuction.sol";
import {Install, IRegistryAdmin} from "../script/Deploy.s.sol";

interface IOwnableAdmin {
    function owner() external view returns (address);
    function setSigner(address newSigner) external;
}

interface IToolsView {
    function getPresetEncodeSchemas(uint256 presetId)
        external
        view
        returns (
            ModuleEncodeSchema memory tokenSchema,
            ModuleEncodeSchema memory vaultSchema,
            ModuleEncodeSchema memory curveSchema,
            ModuleEncodeSchema memory tradeSchema,
            ModuleEncodeSchema memory migrateSchema,
            ModuleEncodeSchema memory customDataSchema
        );
    function encodePresetTags(uint256 presetId) external view returns (bytes memory);
}

interface IWbnbLike is IERC20 {
    function deposit() external payable;
}

contract MainnetOpeningView is IOpening {
    mapping(address => Phase) public phase;
    mapping(address => address) public book;

    function set(address token, Phase p, address b) external {
        phase[token] = p;
        book[token] = b;
    }
}

contract MainnetGateValidator {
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

/// @notice Dual-chain fork verification directly against OFFICIAL Four.meme OpenFour Core & Registry.
/// @dev Honestly scoped:
///      - Simulated governance owner (`vm.prank(registry.owner())`) is used only inside local fork state to test
///        permissionless compatibility with official OpenFour Core/Registry bytecode.
///      - Chain 97 (BSC Testnet): verifies full official Registry registration, OpenFourTools schemas/tags, and
///        real FHE opening lifecycle on official Testnet Core.
///      - Chain 56 (BSC Mainnet): BSC Mainnet has no Zama FHE coprocessor yet; verifies official Mainnet Registry
///        module registration, ITagDescriptor / ModuleEncodeSchema compatibility, and SealedOpenTradeModule
///        fail-closed trade gating on official Mainnet Core (NOT Mainnet FHE execution).
contract OfficialCoreForkTest is TestFhevm {
    using LibEncryptedInput for EncryptedInput;

    address constant OFFICIAL_CORE_97 = 0xd6DAC7815A3B007822E0829bcDB3f193041285Db;
    address constant OFFICIAL_REG_97 = 0xE5014c0616e528B0ABF7CC120A58032c1FbE7060;
    address constant OFFICIAL_TOOLS_97 = 0xdECbE01E91A3c0Abf841d3E32c1587a3b62E38c6;

    address constant OFFICIAL_CORE_56 = 0xebe7b6C1089D9F72aD07f34E36d898e44E5e27f3;
    address constant OFFICIAL_REG_56 = 0x912CEf0C3aE9Ab6eB3Ec87cab69371cFb317Ab94;
    uint256 constant OFFICIAL_BONDING_V1 = 1778027615722;

    uint256 constant TEST_SIGNER_PK = 0xA11CE5164E200000000000000000000000000000000000000000000000000001;

    function _signCreate(address caller, bytes memory data) private view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("createOpenFourToken", block.chainid, caller, keccak256(data)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(TEST_SIGNER_PK, MessageHashUtils.toEthSignedMessageHash(digest));
        return abi.encodePacked(r, s, v);
    }

    function _computeBondingTable(IOpenFourCore core) private returns (uint64[] memory tbl) {
        uint256 snap = fhevm.snapshotState();
        OF.CreateTokenArgs memory pa;
        pa.requestId = 700_001;
        pa.presetId = OFFICIAL_BONDING_V1;
        pa.validTimestamp = block.timestamp + 3600;
        pa.initParams.name = "Probe";
        pa.initParams.symbol = "PRB";
        pa.initParams.maxSupply = Policy.MAX_SUPPLY;
        pa.initParams.saleAmount = Policy.SALE;
        pa.initParams.raiseAmount = Policy.RAISE;
        pa.initParams.quoteAsset = Policy.WBNB;
        bytes memory probeData = abi.encode(pa);
        address probeTok = core.createToken(probeData, _signCreate(address(this), probeData));
        OF.RuntimeConfig memory cfg = OpenFour.config(core, probeTok);

        uint64[] memory grid = new uint64[](32);
        grid[0] = uint64(IOpenFourCurveModule(cfg.curveModule).getInitialPrice() * Policy.LOT / 1 ether / Policy.UNIT);
        for (uint256 i = 1; i < 32; ++i) grid[i] = (grid[i - 1] * 11 + 9) / 10;

        tbl = new uint64[](32);
        uint64 n = 0;
        for (uint256 k = 0; k < 32; ++k) {
            while (n < Policy.CAP) {
                uint256 nextGross =
                    OpenFour.cost(core, probeTok, cfg.curveModule, cfg.vault, Policy.PID, cfg.createBlock, n + 1, Policy.LOT);
                if ((nextGross + Policy.UNIT - 1) / Policy.UNIT <= uint256(n + 1) * grid[k]) n++;
                else break;
            }
            tbl[k] = n;
        }
        assertTrue(fhevm.revertToState(snap));
    }

    function _verifyOfficialSchemas() private view {
        IToolsView tools = IToolsView(OFFICIAL_TOOLS_97);
        (,,, ModuleEncodeSchema memory tradeSchema92,,) = tools.getPresetEncodeSchemas(Policy.PID);
        assertEq(tradeSchema92.kind, "trade");
        assertEq(tradeSchema92.version, 2);
        assertEq(tradeSchema92.params.length, 4);
        assertEq(tradeSchema92.params[3].name, "expectedPayer");

        (,,, ModuleEncodeSchema memory tradeSchema93,,) = tools.getPresetEncodeSchemas(Policy.STOCK4_PID);
        assertEq(tradeSchema93.version, 2);
        assertEq(tradeSchema93.params.length, 4);
        assertEq(tools.encodePresetTags(Policy.PID).length, 57);
        assertEq(tools.encodePresetTags(Policy.STOCK4_PID).length, 57);
    }

    function _runFheOpening(IOpenFourCore core, OpeningAuction auction, ConfidentialWBNB currency, uint64[] memory tbl)
        private
    {
        OpeningLauncher launcher = auction.launcher();
        OF.CreateTokenArgs memory la;
        la.requestId = 700_002;
        la.presetId = Policy.PID;
        la.validTimestamp = block.timestamp + 3600;
        la.initParams.name = "OfficialBell";
        la.initParams.symbol = "OBELL";
        la.initParams.maxSupply = Policy.MAX_SUPPLY;
        la.initParams.saleAmount = Policy.SALE;
        la.initParams.raiseAmount = Policy.RAISE;
        la.initParams.quoteAsset = Policy.WBNB;
        la.initParams.tradeParams = abi.encode(Policy.Params(60, 120, address(auction), address(this)));
        bytes memory launchData = abi.encode(la);
        (address tok, address bookAddr) =
            launcher.launch{value: 5e15}(launchData, _signCreate(address(launcher), launchData), tbl);
        OpeningBook book = OpeningBook(bookAddr);

        // Pre-open sniper blocked on official Chain-97 Core
        address sniper = address(0x5A19E2);
        vm.deal(sniper, 1 ether);
        vm.startPrank(sniper);
        IWbnbLike(Policy.WBNB).deposit{value: 0.2 ether}();
        IERC20(Policy.WBNB).approve(address(core), type(uint256).max);
        vm.expectRevert();
        core.buy(tok, Policy.LOT, 0.2 ether, 0, "");
        vm.stopPrank();

        // Full 3-bid encrypted clearing & execution on official Chain-97 Core
        vm.warp(book.opensAt());
        (,,, bytes32 ladder,,) = book.info(1);
        for (uint256 i; i < 3; ++i) {
            address u = address(uint160(0xBEEF00 + i));
            vm.deal(u, 2 ether);
            vm.startPrank(u);
            IWbnbLike(Policy.WBNB).deposit{value: 0.5 ether}();
            IERC20(Policy.WBNB).approve(address(currency), 0.5 ether);
            currency.wrap(u, 0.5 ether);
            currency.setOperator(bookAddr, type(uint48).max);
            vm.stopPrank();

            EncryptedInput memory e = encryptValues(tvUint64(2), tvUint8(3), bookAddr, u);
            vm.prank(u);
            book.submitBuy{value: 1e14}(ladder, 1, e.externalEuint64At(0), e.externalEuint8At(1), e.inputProof());
        }

        vm.warp(book.opensAt() + 121);
        for (uint256 j; j < 6; ++j) book.clearStep(1);
        (Plaintexts memory pt, bytes memory sig) = decryptPublicWithSignatures(book.handles(1));
        book.settle(1, pt.abiEncoded(), sig);
        book.requestUnwrap();
        bytes32[] memory h = new bytes32[](1);
        h[0] = book.requestId();
        (, bytes memory uSig) = decryptPublicWithSignatures(h);
        book.finalizeUnwrap(uSig);
        book.execute();
        assertEq(uint8(auction.phase(tok)), uint8(Phase.EXECUTED));

        // Post-open buy succeeds on official Chain-97 Core
        vm.prank(sniper);
        core.buy(tok, Policy.LOT, 0.2 ether, 0, "");
        assertEq(IERC20(tok).balanceOf(sniper), Policy.LOT);
    }

    function test_officialChain97RegistrySchemasAndFullFheOpening() public {
        StdFhevmChains.FhevmChain memory chain = getFhevmChain("bnb_smart_chain_testnet");
        chain.rpcUrl = vm.envOr("RPC97", string("https://bsc-testnet-rpc.publicnode.com"));
        fhevm.createSelectFork(chain);
        assertEq(block.chainid, 97);
        disableHCULimits();

        IOpenFourCore core = IOpenFourCore(OFFICIAL_CORE_97);
        assertEq(address(core.registry()), OFFICIAL_REG_97);

        address regOwner = IOwnableAdmin(OFFICIAL_REG_97).owner();
        address coreOwner = IOwnableAdmin(OFFICIAL_CORE_97).owner();
        vm.deal(regOwner, 10 ether);
        vm.prank(coreOwner);
        IOwnableAdmin(OFFICIAL_CORE_97).setSigner(vm.addr(TEST_SIGNER_PK));

        vm.startPrank(regOwner);
        Install.Deployed memory d = Install.deploy(core, regOwner, regOwner, vm.getNonce(regOwner));
        vm.stopPrank();
        assertTrue(d.stock4Registered, "official Chain 97 Registry should have stock4TaxV1 base preset");

        _verifyOfficialSchemas();
        uint64[] memory tbl = _computeBondingTable(core);
        _runFheOpening(core, d.auction, d.currency, tbl);
    }

    function _registerMainnetPreset(IOpenFourCore core) private returns (MainnetOpeningView mockAuction) {
        address regOwner = IOwnableAdmin(OFFICIAL_REG_56).owner();
        address coreOwner = IOwnableAdmin(OFFICIAL_CORE_56).owner();
        vm.deal(regOwner, 1 ether);
        vm.prank(coreOwner);
        IOwnableAdmin(OFFICIAL_CORE_56).setSigner(vm.addr(TEST_SIGNER_PK));

        mockAuction = new MainnetOpeningView();
        SealedOpenTradeModule tradeImpl = new SealedOpenTradeModule();
        bytes32 key = keccak256("module.trade.sealed_open");

        vm.startPrank(regOwner);
        IRegistryAdmin(OFFICIAL_REG_56).upsertModule(
            key,
            address(tradeImpl),
            3,
            OF.ModuleMetadata(key, "2.0.0", "SealedOpenTradeModule", "Encrypted opening call", regOwner, 0),
            true
        );
        OF.Preset memory p = core.registry().getPreset(OFFICIAL_BONDING_V1);
        assertEq(p.id, OFFICIAL_BONDING_V1);
        MainnetGateValidator mainVal = new MainnetGateValidator(address(mockAuction), core.wrappedNative());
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
    }

    function test_officialChain56MainnetOpenFourModuleAndGateCompatibility() public {
        // Honestly scoped: BSC Mainnet has no Zama FHE coprocessor yet.
        // Verifies SealedOpenTradeModule registration, ITagDescriptor, ModuleEncodeSchema, and fail-closed
        // pre-open gating directly on live BSC Mainnet OpenFourCore & OpenFourRegistry bytecode.
        vm.createSelectFork(vm.envOr("RPC56", string("https://bsc-rpc.publicnode.com")));
        assertEq(block.chainid, 56);

        IOpenFourCore core = IOpenFourCore(OFFICIAL_CORE_56);
        assertEq(address(core.registry()), OFFICIAL_REG_56);
        address mainnetWbnb = core.wrappedNative();
        MainnetOpeningView mockAuction = _registerMainnetPreset(core);

        OF.CreateTokenArgs memory a;
        a.requestId = 560_001;
        a.presetId = Policy.PID;
        a.validTimestamp = block.timestamp + 3600;
        a.initParams.name = "MainnetGateCheck";
        a.initParams.symbol = "MGATE";
        a.initParams.maxSupply = Policy.MAX_SUPPLY;
        a.initParams.saleAmount = Policy.SALE;
        a.initParams.raiseAmount = Policy.RAISE;
        a.initParams.quoteAsset = mainnetWbnb;
        a.initParams.tradeParams = abi.encode(Policy.Params(60, 120, address(mockAuction), address(this)));
        bytes memory data = abi.encode(a);
        address tok = core.createToken(data, _signCreate(address(this), data));

        {
            OF.RuntimeConfig memory cfg = OpenFour.config(core, tok);
            (, string memory tag, string memory ver) = ITagDescriptor(cfg.tradeModule).descriptor();
            assertEq(tag, "module.trade.sealed_open");
            assertEq(ver, "2.0.0");
        }

        address trader = address(0x56A1);
        vm.deal(trader, 2 ether);
        vm.startPrank(trader);
        IWbnbLike(mainnetWbnb).deposit{value: 0.5 ether}();
        IERC20(mainnetWbnb).approve(address(core), type(uint256).max);
        vm.expectRevert();
        core.buy(tok, Policy.LOT, 0.5 ether, 0, "");

        mockAuction.set(tok, Phase.OPEN, address(0xB00C));
        vm.expectRevert();
        core.buy(tok, Policy.LOT, 0.5 ether, 0, "");

        mockAuction.set(tok, Phase.EXECUTED, address(0xB00C));
        core.buy(tok, Policy.LOT, 0.5 ether, 0, "");
        assertEq(IERC20(tok).balanceOf(trader), Policy.LOT);
        IERC20(tok).approve(address(core), Policy.LOT);
        core.sell(tok, Policy.LOT / 2, 0, 0, "");
        assertEq(IERC20(tok).balanceOf(trader), Policy.LOT / 2);
        vm.stopPrank();
    }
}
