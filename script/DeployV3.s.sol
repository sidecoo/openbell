// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Script, console2} from "forge-std/Script.sol";
import {Vm} from "forge-std/Vm.sol";
import {IOpenFourCore, OF} from "../src/OpenFour.sol";
import {Policy} from "../src/Policy.sol";
import {ConfidentialQuoteWrapper} from "../src/LotWrapper.sol";
import {IRegistryAdmin} from "./Deploy.s.sol";
import {PolicyV3} from "../v3/PolicyV3.sol";
import {HonkVerifier, IVerifier} from "../v3/AllowlistHonkVerifier.sol";
import {BidPass} from "../v3/BidPass.sol";
import {OpeningBookV3} from "../v3/OpeningBookV3.sol";
import {OpeningAuctionV3} from "../v3/OpeningAuctionV3.sol";
import {SealedOpenV3TradeModule} from "../v3/SealedOpenV3TradeModule.sol";
import {SealedOpenV3PresetValidator} from "../v3/SealedOpenV3PresetValidator.sol";

library InstallV3 {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant BASE_BONDING_V1 = 1778027615722;

    struct DeployedV3 {
        HonkVerifier verifier;
        BidPass bidPass;
        OpeningBookV3 bookImpl;
        OpeningAuctionV3 auction;
        SealedOpenV3TradeModule tradeModule;
        SealedOpenV3PresetValidator validator;
    }

    function deploy(
        IOpenFourCore core,
        ConfidentialQuoteWrapper existingCurrency,
        address author,
        address creator,
        uint64 startNonce
    ) internal returns (DeployedV3 memory out) {
        // CREATE order:
        // +0: HonkVerifier
        // +1: BidPass(verifier, predictedAuction)
        // +2: OpeningBookV3(predictedAuction, core, currency, bidPass, ...)
        // +3: OpeningAuctionV3(core, currency, bidPass, bookImpl)
        address predictedAuction = VM.computeCreateAddress(creator, startNonce + 3);
        out.verifier = new HonkVerifier();
        out.bidPass = new BidPass(IVerifier(address(out.verifier)), predictedAuction);
        out.bookImpl = new OpeningBookV3(
            predictedAuction,
            core,
            existingCurrency,
            out.bidPass,
            Policy.LOT,
            Policy.CAP,
            PolicyV3.PID,
            Policy.TIMEOUT
        );
        out.auction = new OpeningAuctionV3(core, existingCurrency, out.bidPass, out.bookImpl);
        require(address(out.auction) == predictedAuction, "auctionV3 create nonce mismatch");

        IRegistryAdmin registry = IRegistryAdmin(address(core.registry()));
        bytes32 key = keccak256("module.trade.sealed_open_zk_vested");
        out.tradeModule = new SealedOpenV3TradeModule();
        registry.upsertModule(
            key,
            address(out.tradeModule),
            3,
            OF.ModuleMetadata(
                key,
                "3.0.0",
                "SealedOpenV3TradeModule",
                "ZK allowlist + encrypted opening call + linear vesting",
                author,
                0
            ),
            true
        );

        OF.Preset memory p = core.registry().getPreset(BASE_BONDING_V1);
        require(p.id == BASE_BONDING_V1 && p.customDataId == bytes32(0), "missing bondingV1");
        out.validator = new SealedOpenV3PresetValidator(address(out.auction));
        p.id = PolicyV3.PID;
        p.name = "SealedOpenZkVested";
        p.description = "Noir ZK allowlist + FHE uniform opening + linear vesting on bondingV1";
        p.version = "3.0.0";
        p.validator = address(out.validator);
        p.tradeModuleId = key;
        p.author = author;
        p.active = true;
        p.createEnabled = true;
        registry.upsertPreset(p);
    }
}

contract DeployV3 is Script {
    function run() external {
        require(block.chainid == 97);
        string memory v2Path = vm.envOr("V2_DEPLOY_JSON", string(".local/v2-deployment.json"));
        string memory data = vm.readFile(v2Path);
        address owner = vm.parseJsonAddress(data, ".openFour.owner");
        IOpenFourCore core = IOpenFourCore(vm.parseJsonAddress(data, ".openFour.core"));
        ConfidentialQuoteWrapper existingCurrency =
            ConfidentialQuoteWrapper(vm.parseJsonAddress(data, ".contracts.currency"));
        require(address(core.registry()) == vm.parseJsonAddress(data, ".openFour.registry"));

        uint64 startNonce = vm.getNonce(owner);
        vm.startBroadcast(owner);
        InstallV3.DeployedV3 memory d = InstallV3.deploy(core, existingCurrency, owner, owner, startNonce);
        vm.stopBroadcast();

        console2.log("verifier", address(d.verifier));
        console2.log("bidPass", address(d.bidPass));
        console2.log("bookV3Impl", address(d.bookImpl));
        console2.log("auctionV3", address(d.auction));
        console2.log("launcherV3", address(d.auction.launcher()));
        console2.log("tradeModuleV3", address(d.tradeModule));
        console2.log("validatorV3", address(d.validator));
    }
}
