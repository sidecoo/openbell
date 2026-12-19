// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ITagDescriptor} from "oft/interfaces/ITagDescriptor.sol";
import {Policy, Phase, IOpening} from "./Policy.sol";
import {LotWrapper, ConfidentialQuoteWrapper, ConfidentialWBNB, ConfidentialBNC4} from "./LotWrapper.sol";
import {OpenFour, OF, IOpenFourCore, IOpenFourVault} from "./OpenFour.sol";
import {OpeningLauncher} from "./OpeningLauncher.sol";
import {OpeningBook} from "./OpeningBook.sol";
import {SealedOpenTradeModule} from "./SealedOpenTradeModule.sol";
import {SealedOpenStock4TradeModule} from "./SealedOpenStock4TradeModule.sol";

interface IStock4TokenView {
    function buyFeeRate() external view returns (uint256);
    function sellFeeRate() external view returns (uint256);
    function rateHolder() external view returns (uint256);
    function taxVaultTypeId() external view returns (bytes32);
    function founder() external view returns (address);
}

/// Single public registry. Assets and permissions are isolated by (book(token), batch 1).
contract OpeningAuction is IOpening, ReentrancyGuardTransient {
    bytes8 private constant TAX_VAULT_TAG_ID = bytes8(keccak256("module.vault.tax_bonding"));
    bytes8 private constant SEALED_OPEN_TAG_ID = bytes8(keccak256("module.trade.sealed_open"));
    bytes8 private constant SEALED_STOCK4_TAG_ID = bytes8(keccak256("module.trade.sealed_open_stock4"));

    IOpenFourCore public immutable core;
    ConfidentialQuoteWrapper public immutable currency;
    ConfidentialQuoteWrapper public immutable stock4Currency;
    OpeningLauncher public immutable launcher;
    OpeningBook public immutable implementation;
    OpeningBook public immutable stock4Implementation;
    mapping(address => address) public book;
    event Registered(address indexed token, address indexed instance, address wrapper, address payer);

    constructor(
        IOpenFourCore core_,
        ConfidentialQuoteWrapper currency_,
        ConfidentialQuoteWrapper stock4Currency_,
        OpeningBook bondingImpl_,
        OpeningBook stock4Impl_
    ) {
        require(
            core_.wrappedNative() == Policy.WBNB && currency_.underlying() == Policy.WBNB
                && currency_.rate() == Policy.UNIT && stock4Currency_.underlying() == Policy.BNC4
                && stock4Currency_.rate() == Policy.UNIT
        );
        require(
            bondingImpl_.registry() == address(this) && address(bondingImpl_.core()) == address(core_)
                && address(bondingImpl_.currency()) == address(currency_) && bondingImpl_.lotSize() == Policy.LOT
                && bondingImpl_.cap() == Policy.CAP && bondingImpl_.presetId() == Policy.PID
        );
        require(
            stock4Impl_.registry() == address(this) && address(stock4Impl_.core()) == address(core_)
                && address(stock4Impl_.currency()) == address(stock4Currency_)
                && stock4Impl_.lotSize() == Policy.STOCK4_LOT && stock4Impl_.cap() == Policy.STOCK4_CAP
                && stock4Impl_.presetId() == Policy.STOCK4_PID
        );
        core = core_;
        currency = currency_;
        stock4Currency = stock4Currency_;
        launcher = new OpeningLauncher(core_);
        implementation = bondingImpl_;
        stock4Implementation = stock4Impl_;
    }

    function register(address token, uint64[] calldata table) external payable nonReentrant returns (address instance) {
        if (book[token] != address(0) || token == address(0)) revert Policy.InvalidParams();
        OF.RuntimeConfig memory c = OpenFour.config(core, token);
        if (
            !c.exists || c.paused || c.token != token || c.creator != msg.sender || c.antiSniperEnabled
                || c.customData != address(0) || IOpenFourVault(c.vault).totalRaised() != 0
        ) revert Policy.InvalidParams();

        address impl;
        uint256 lotRate;
        Policy.Params memory p;

        if (c.presetId == Policy.PID) {
            if (
                c.quoteAsset != Policy.WBNB || c.maxSupply != Policy.MAX_SUPPLY || c.saleAmount != Policy.SALE
                    || c.raiseAmount != Policy.RAISE || IOpenFourVault(c.vault).remainingForSale() != Policy.SALE
            ) revert Policy.InvalidParams();
            SealedOpenTradeModule gate = SealedOpenTradeModule(c.tradeModule);
            (bytes8 tradeTag,,) = gate.descriptor();
            if (tradeTag != SEALED_OPEN_TAG_ID || gate.boundToken() != token || gate.fourCore() != address(core)) {
                revert Policy.InvalidParams();
            }
            p = Policy.params(gate.getInitParams());
            impl = address(implementation);
            lotRate = Policy.LOT;
        } else if (c.presetId == Policy.STOCK4_PID) {
            if (
                c.quoteAsset != Policy.BNC4 || c.maxSupply != Policy.STOCK4_MAX_SUPPLY
                    || c.saleAmount != Policy.STOCK4_SALE || c.raiseAmount != Policy.STOCK4_RAISE
                    || IOpenFourVault(c.vault).remainingForSale() != Policy.STOCK4_SALE
            ) revert Policy.InvalidParams();
            (bytes8 vaultTag,,) = ITagDescriptor(c.vault).descriptor();
            if (vaultTag != TAX_VAULT_TAG_ID) revert Policy.InvalidParams();
            SealedOpenStock4TradeModule gate = SealedOpenStock4TradeModule(c.tradeModule);
            (bytes8 tradeTag,,) = gate.descriptor();
            if (tradeTag != SEALED_STOCK4_TAG_ID || gate.boundToken() != token || gate.fourCore() != address(core)) {
                revert Policy.InvalidParams();
            }
            p = Policy.params(gate.getInitParams());
            _verifyStock4Token(token);
            impl = address(stock4Implementation);
            lotRate = Policy.STOCK4_LOT;
        } else {
            revert Policy.InvalidParams();
        }

        if (p.auction != address(this)) revert Policy.InvalidParams();
        address payer = msg.sender == address(launcher) ? launcher.payer() : msg.sender;
        if (payer != p.expectedPayer) revert Policy.InvalidParams();

        instance = Clones.clone(impl);
        LotWrapper wrapper = new LotWrapper(token, lotRate);
        OpeningBook(instance).initialize{value: msg.value}(c, p, address(wrapper), payer, table);
        book[token] = instance;
        emit Registered(token, instance, address(wrapper), payer);
    }

    function _verifyStock4Token(address token) private view {
        IStock4TokenView st = IStock4TokenView(token);
        uint256 buyRate = st.buyFeeRate();
        uint256 sellRate = st.sellFeeRate();
        address f = st.founder();
        if (
            buyRate < 100 || buyRate > 1000 || sellRate < 100 || sellRate > 1000 || st.rateHolder() != 0
                || st.taxVaultTypeId() != bytes32(0) || f == address(0) || f == address(launcher) || f.code.length != 0
        ) revert Policy.InvalidParams();
    }

    function phase(address token) external view returns (Phase) {
        address instance = book[token];
        return instance == address(0) ? Phase.UNREGISTERED : OpeningBook(instance).phase();
    }
}
