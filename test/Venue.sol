// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Policy, OF, SealedOpenTradeModule, SealedOpenStock4TradeModule} from "../src/OpeningAuction.sol";

contract Coin is ERC20 {
    constructor() ERC20("Asset", "A") {}
    function deposit() external payable {
        _mint(msg.sender, msg.value);
    }
    function mint(address to, uint256 n) external {
        _mint(to, n);
    }
}

contract MockStock4Coin is Coin {
    uint256 public buyFeeRate;
    uint256 public sellFeeRate;
    uint256 public rateHolder;
    bytes32 public taxVaultTypeId;
    address public founder;

    constructor(address founder_, uint256 buyBps_, uint256 sellBps_, uint256 rateHolder_, bytes32 tvTypeId_) {
        founder = founder_;
        buyFeeRate = buyBps_;
        sellFeeRate = sellBps_;
        rateHolder = rateHolder_;
        taxVaultTypeId = tvTypeId_;
    }
}

contract Venue {
    mapping(address => OF.RuntimeConfig) private configs;
    mapping(address => uint256) public sold;
    address public wrappedNative = Policy.WBNB;
    address public feeRouter = address(this);
    address public gateImpl = address(new SealedOpenTradeModule());
    address public stock4GateImpl = address(new SealedOpenStock4TradeModule());
    uint256 public faults;
    uint256 public refundWei;

    function fault(uint256 f) external {
        faults = f;
    }

    function setRefund(uint256 r) external {
        refundWei = r;
    }

    function createToken(bytes calldata data, bytes calldata) external payable returns (address token) {
        OF.CreateTokenArgs memory a = abi.decode(data, (OF.CreateTokenArgs));
        bool isStock4 = a.presetId == Policy.STOCK4_PID;
        if (isStock4) {
            Policy.TaxTokenUserParams memory tp = abi.decode(a.initParams.tokenParams, (Policy.TaxTokenUserParams));
            token = address(new MockStock4Coin(tp.founder, tp.buyFeeRate, tp.sellFeeRate, tp.rateHolder, tp.taxVaultTypeId));
        } else {
            token = address(new Coin());
        }
        OF.RuntimeConfig storage c = configs[token];
        c.token = token;
        c.creator = msg.sender;
        c.presetId = a.presetId;
        c.exists = true;
        c.saleAmount = isStock4 ? Policy.STOCK4_SALE : Policy.SALE;
        c.maxSupply = isStock4 ? Policy.STOCK4_MAX_SUPPLY : Policy.MAX_SUPPLY;
        c.raiseAmount = isStock4 ? Policy.STOCK4_RAISE : Policy.RAISE;
        c.quoteAsset = isStock4 ? Policy.BNC4 : Policy.WBNB;
        c.curveModule = address(this);
        c.vault = address(new Vault(this, token, isStock4));
        if (isStock4) {
            c.tradeModule = Clones.clone(stock4GateImpl);
            SealedOpenStock4TradeModule(c.tradeModule).init(token, address(this), a.initParams.tradeParams, "2.0.0");
        } else {
            c.tradeModule = Clones.clone(gateImpl);
            SealedOpenTradeModule(c.tradeModule).init(token, address(this), a.initParams.tradeParams, "2.0.0");
        }
        if (refundWei != 0) {
            uint256 r = refundWei;
            refundWei = 0;
            (bool ok,) = msg.sender.call{value: r}("");
            require(ok);
        }
    }

    function tokens(address token) external view {
        bytes memory result = abi.encode(configs[token]);
        assembly ("memory-safe") {
            return(add(result, 64), sub(mload(result), 32))
        }
    }

    function getInitialPrice() external pure returns (uint256) {
        return 2_000_000;
    }

    function price(uint256 t) public pure returns (uint256) {
        return t * (200 + 10 * t) * Policy.UNIT - 123;
    }

    function evaluate(OF.CurveContext calldata a) external view returns (OF.CurveResult memory) {
        uint256 lot = configs[a.token].presetId == Policy.STOCK4_PID ? Policy.STOCK4_LOT : Policy.LOT;
        return OF.CurveResult(true, price(a.amount / lot), a.amount, "");
    }

    function previewDistribution(uint256, uint256, OF.FeeTier[] calldata, bool, uint256)
        external
        pure
        returns (uint256, uint256, uint256)
    {
        return (0, 0, 0);
    }

    function buy(address token, uint256 amount, uint256 cap, uint256, bytes calldata) external payable {
        OF.RuntimeConfig storage c = configs[token];
        OF.TradeContext memory ctx;
        ctx.isBuy = true;
        ctx.token = token;
        ctx.trader = msg.sender;
        if (c.presetId == Policy.STOCK4_PID) {
            require(SealedOpenStock4TradeModule(c.tradeModule).evaluate(ctx).allowed);
        } else {
            require(SealedOpenTradeModule(c.tradeModule).evaluate(ctx).allowed);
        }
        uint256 lot = c.presetId == Policy.STOCK4_PID ? Policy.STOCK4_LOT : Policy.LOT;
        uint256 cost = price(amount / lot);
        require(cost <= cap);
        Coin(c.quoteAsset).transferFrom(msg.sender, address(this), cost - (faults == 1 ? 1 : 0));
        sold[token] += amount - (faults == 2 ? 1 : 0);
        Coin(token).mint(msg.sender, amount - (faults == 3 ? 1 : 0));
    }
}

contract Vault {
    Venue immutable venue;
    address immutable token;
    bool immutable isStock4;

    constructor(Venue v, address t, bool isStock4_) {
        venue = v;
        token = t;
        isStock4 = isStock4_;
    }

    function remainingForSale() external view returns (uint256) {
        return (isStock4 ? Policy.STOCK4_SALE : Policy.SALE) - venue.sold(token);
    }

    function totalRaised() external pure returns (uint256) {
        return 0;
    }

    function descriptor() external view returns (bytes8 tagId, string memory tag, string memory version) {
        tag = isStock4 ? "module.vault.tax_bonding" : "module.vault.standard";
        return (bytes8(keccak256(bytes(tag))), tag, "1.0.0");
    }
}
