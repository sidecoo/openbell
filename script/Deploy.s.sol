// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {Script, console2} from "forge-std/Script.sol";
import {Vm} from "forge-std/Vm.sol";
import {
    OpeningAuction,
    OpeningBook,
    ConfidentialWBNB,
    ConfidentialBNC4,
    IOpenFourCore,
    OF,
    Policy,
    SealedOpenTradeModule,
    SealedOpenStock4TradeModule
} from "../src/OpeningAuction.sol";
import {SealedOpenPresetValidator} from "../src/SealedOpenPresetValidator.sol";
import {SealedOpenStock4Validator} from "../src/SealedOpenStock4Validator.sol";

interface IRegistryAdmin {
    function upsertModule(bytes32, address, uint8, OF.ModuleMetadata calldata, bool) external;
    function upsertPreset(OF.Preset calldata) external;
}

library Install {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant BASE_BONDING_V1 = 1778027615722;
    uint256 internal constant BASE_STOCK4_V1 = 1778027615733;

    struct Deployed {
        OpeningAuction auction;
        OpeningBook bondingImpl;
        OpeningBook stock4Impl;
        ConfidentialWBNB currency;
        ConfidentialBNC4 stock4Currency;
        SealedOpenTradeModule tradeModule;
        SealedOpenPresetValidator validator;
        SealedOpenStock4TradeModule stock4TradeModule;
        SealedOpenStock4Validator stock4Validator;
        bool stock4Registered;
    }

    function deployCoreSet(IOpenFourCore core, address creator, uint64 startNonce)
        internal
        returns (
            OpeningAuction auction,
            OpeningBook bondingImpl,
            OpeningBook stock4Impl,
            ConfidentialWBNB wbnbCurrency,
            ConfidentialBNC4 bnc4Currency
        )
    {
        // CREATE order:
        // +0: ConfidentialWBNB
        // +1: ConfidentialBNC4
        // +2: OpeningBook (BondingV1 impl)
        // +3: OpeningBook (Stock4 impl)
        // +4: OpeningAuction (verifies impl.registry() == address(this))
        address predictedAuction = VM.computeCreateAddress(creator, startNonce + 4);
        wbnbCurrency = new ConfidentialWBNB();
        bnc4Currency = new ConfidentialBNC4();
        bondingImpl = new OpeningBook(
            predictedAuction, core, wbnbCurrency, Policy.LOT, Policy.CAP, Policy.PID, Policy.TIMEOUT
        );
        stock4Impl = new OpeningBook(
            predictedAuction, core, bnc4Currency, Policy.STOCK4_LOT, Policy.STOCK4_CAP, Policy.STOCK4_PID, Policy.TIMEOUT
        );
        auction = new OpeningAuction(core, wbnbCurrency, bnc4Currency, bondingImpl, stock4Impl);
        require(address(auction) == predictedAuction, "auction create nonce mismatch");
    }

    function deploy(IOpenFourCore core, address author, address creator, uint64 startNonce)
        internal
        returns (Deployed memory out)
    {
        (out.auction, out.bondingImpl, out.stock4Impl, out.currency, out.stock4Currency) =
            deployCoreSet(core, creator, startNonce);

        IRegistryAdmin registry = IRegistryAdmin(address(core.registry()));
        bytes32 bondingKey = keccak256("module.trade.sealed_open");
        out.tradeModule = new SealedOpenTradeModule();
        registry.upsertModule(
            bondingKey,
            address(out.tradeModule),
            3,
            OF.ModuleMetadata(bondingKey, "2.0.0", "SealedOpenTradeModule", "Encrypted opening call", author, 0),
            true
        );

        OF.Preset memory p = core.registry().getPreset(BASE_BONDING_V1);
        require(p.id == BASE_BONDING_V1 && p.customDataId == bytes32(0), "missing bondingV1");
        out.validator = new SealedOpenPresetValidator(address(out.auction));
        p.id = Policy.PID;
        p.name = "SealedOpen";
        p.description = "Encrypted opening call on bondingV1";
        p.version = "2.0.0";
        p.validator = address(out.validator);
        p.tradeModuleId = bondingKey;
        p.author = author;
        p.active = true;
        p.createEnabled = true;
        registry.upsertPreset(p);

        OF.Preset memory sp = core.registry().getPreset(BASE_STOCK4_V1);
        if (sp.id == BASE_STOCK4_V1) {
            bytes32 stock4Key = keccak256("module.trade.sealed_open_stock4");
            out.stock4TradeModule = new SealedOpenStock4TradeModule();
            registry.upsertModule(
                stock4Key,
                address(out.stock4TradeModule),
                3,
                OF.ModuleMetadata(
                    stock4Key,
                    "2.0.0",
                    "SealedOpenStock4TradeModule",
                    "Encrypted opening call on Stock4 Tax (0% buy tax, 1-10% sell tax)",
                    author,
                    0
                ),
                true
            );
            out.stock4Validator = new SealedOpenStock4Validator(address(out.auction), address(out.auction.launcher()));
            sp.id = Policy.STOCK4_PID;
            sp.name = "SealedOpenStock4";
            sp.description = "Encrypted opening call on Stock4 Tax (BNC4)";
            sp.version = "2.0.0";
            sp.validator = address(out.stock4Validator);
            sp.tradeModuleId = stock4Key;
            sp.author = author;
            sp.active = true;
            sp.createEnabled = true;
            registry.upsertPreset(sp);
            out.stock4Registered = true;
        }
    }
}

contract Deploy is Script {
    function run() external {
        require(block.chainid == 97);
        string memory metaPath = vm.envOr("DEPLOY_META", string(".local/testnet-v2.json"));
        string memory data = vm.readFile(metaPath);
        address owner = vm.parseJsonAddress(data, ".owner");
        IOpenFourCore core = IOpenFourCore(vm.parseJsonAddress(data, ".core"));
        require(address(core.registry()) == vm.parseJsonAddress(data, ".registry"));
        uint64 startNonce = vm.getNonce(owner);
        vm.startBroadcast(owner);
        Install.Deployed memory d = Install.deploy(core, owner, owner, startNonce);
        vm.stopBroadcast();
        console2.log("auction", address(d.auction));
        console2.log("launcher", address(d.auction.launcher()));
        console2.log("bondingImpl", address(d.bondingImpl));
        console2.log("stock4Impl", address(d.stock4Impl));
        console2.log("currency", address(d.currency));
        console2.log("stock4Currency", address(d.stock4Currency));
        console2.log("tradeModule", address(d.tradeModule));
        console2.log("validator", address(d.validator));
        console2.log("stock4TradeModule", address(d.stock4TradeModule));
        console2.log("stock4Validator", address(d.stock4Validator));
        console2.log("stock4Registered", d.stock4Registered);
    }
}
