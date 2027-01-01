// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Policy, Phase, IOpening} from "../src/Policy.sol";
import {ConfidentialQuoteWrapper} from "../src/LotWrapper.sol";
import {OpenFour, OF, IOpenFourCore, IOpenFourVault} from "../src/OpenFour.sol";
import {PolicyV3} from "./PolicyV3.sol";
import {BidPass} from "./BidPass.sol";
import {VestingLotWrapper} from "./VestingLotWrapper.sol";
import {OpeningBookV3} from "./OpeningBookV3.sol";
import {OpeningLauncherV3} from "./OpeningLauncherV3.sol";
import {SealedOpenV3TradeModule} from "./SealedOpenV3TradeModule.sol";

/// @title OpeningAuctionV3
/// @notice Admin-free registry for OpenBell Preset #9200004 (ZK Anonymous Allowlist + Linear Vesting).
///         Reuses deployed Sourcify-verified ConfidentialWBNB; deploys isolated OpeningBookV3 + VestingLotWrapper
///         and binds each token's allowlist Merkle root in BidPass atomically on registration.
contract OpeningAuctionV3 is IOpening, ReentrancyGuardTransient {
    bytes8 private constant SEALED_ZK_VESTED_TAG_ID = bytes8(keccak256("module.trade.sealed_open_zk_vested"));

    IOpenFourCore public immutable core;
    ConfidentialQuoteWrapper public immutable currency;
    BidPass public immutable bidPass;
    OpeningLauncherV3 public immutable launcher;
    OpeningBookV3 public immutable implementation;

    mapping(address => address) public book;
    mapping(address => address) public wrapperOf;

    event Registered(
        address indexed token,
        address indexed instance,
        address wrapper,
        address payer,
        bytes32 allowlistRoot,
        uint32 vestingDuration
    );

    constructor(
        IOpenFourCore core_,
        ConfidentialQuoteWrapper currency_,
        BidPass bidPass_,
        OpeningBookV3 implementation_
    ) {
        require(
            core_.wrappedNative() == Policy.WBNB && currency_.underlying() == Policy.WBNB
                && currency_.rate() == Policy.UNIT && bidPass_.auction() == address(this)
        );
        require(
            implementation_.registry() == address(this) && address(implementation_.core()) == address(core_)
                && address(implementation_.currency()) == address(currency_)
                && address(implementation_.bidPass()) == address(bidPass_) && implementation_.lotSize() == Policy.LOT
                && implementation_.cap() == Policy.CAP && implementation_.presetId() == PolicyV3.PID
        );
        core = core_;
        currency = currency_;
        bidPass = bidPass_;
        launcher = new OpeningLauncherV3(core_);
        implementation = implementation_;
    }

    function register(address token, uint64[] calldata table) external payable nonReentrant returns (address instance) {
        if (book[token] != address(0) || token == address(0)) revert Policy.InvalidParams();
        OF.RuntimeConfig memory c = OpenFour.config(core, token);
        if (
            !c.exists || c.paused || c.token != token || c.creator != msg.sender || c.antiSniperEnabled
                || c.customData != address(0) || c.presetId != PolicyV3.PID || c.quoteAsset != Policy.WBNB
                || c.maxSupply != Policy.MAX_SUPPLY || c.saleAmount != Policy.SALE || c.raiseAmount != Policy.RAISE
                || IOpenFourVault(c.vault).totalRaised() != 0
                || IOpenFourVault(c.vault).remainingForSale() != Policy.SALE
        ) revert Policy.InvalidParams();

        SealedOpenV3TradeModule gate = SealedOpenV3TradeModule(c.tradeModule);
        (bytes8 tradeTag,,) = gate.descriptor();
        if (tradeTag != SEALED_ZK_VESTED_TAG_ID || gate.boundToken() != token || gate.fourCore() != address(core)) {
            revert Policy.InvalidParams();
        }
        PolicyV3.Params memory p = PolicyV3.params(gate.getInitParams());
        if (p.auction != address(this)) revert Policy.InvalidParams();

        address payer = msg.sender == address(launcher) ? launcher.payer() : msg.sender;
        if (payer != p.expectedPayer) revert Policy.InvalidParams();

        instance = Clones.clone(address(implementation));
        VestingLotWrapper wrapper = new VestingLotWrapper(token, Policy.LOT, instance, p.vestingDuration);
        bidPass.registerLaunch(token, p.allowlistRoot);
        OpeningBookV3(instance).initialize{value: msg.value}(c, p, address(wrapper), payer, table);

        book[token] = instance;
        wrapperOf[token] = address(wrapper);
        emit Registered(token, instance, address(wrapper), payer, p.allowlistRoot, p.vestingDuration);
    }

    function phase(address token) external view returns (Phase) {
        address instance = book[token];
        return instance == address(0) ? Phase.UNREGISTERED : OpeningBookV3(instance).phase();
    }
}
