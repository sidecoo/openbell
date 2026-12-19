// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {IOpenFourCore} from "oft/interfaces/IOpenFourCore.sol";
import {IOpenFourCurveModule} from "oft/interfaces/IOpenFourCurveModule.sol";
import {IOpenFourVault} from "oft/interfaces/IOpenFourVault.sol";
import {OpenFourTypes as OF} from "oft/libraries/OpenFourTypes.sol";
import {Policy} from "./Policy.sol";

interface IStock4BuyTaxRate {
    function buyFeeRate() external view returns (uint256);
}

library OpenFour {
    error BadQuote();
    function config(IOpenFourCore core, address token) internal view returns (OF.RuntimeConfig memory) {
        // tokens() returns the 20 fields inline. Supply the offset for a single dynamic tuple.
        (bool ok, bytes memory raw) = address(core).staticcall(abi.encodeCall(core.tokens, (token)));
        if (!ok) revert BadQuote();
        return abi.decode(bytes.concat(bytes32(uint256(32)), raw), (OF.RuntimeConfig));
    }

    function cost(
        IOpenFourCore core,
        address token,
        address curve,
        address vault,
        uint256 preset,
        uint256 created,
        uint64 lots,
        uint256 lotSize
    ) internal view returns (uint256 gross) {
        if (lots == 0) return 0;
        uint256 amount = uint256(lots) * lotSize;
        IOpenFourVault v = IOpenFourVault(vault);
        OF.CurveResult memory r = IOpenFourCurveModule(curve).evaluate(
            OF.CurveContext(token, address(this), amount, true, v.remainingForSale(), v.totalRaised(), block.timestamp, "")
        );
        if (!r.executable || (r.adjustedAmount != 0 && r.adjustedAmount != amount) || r.quoteAmount == 0) {
            revert BadQuote();
        }
        OF.FeeTier[] memory extra;
        if (preset == Policy.STOCK4_PID) {
            uint256 bps = IStock4BuyTaxRate(token).buyFeeRate();
            if (bps > 1000) revert BadQuote();
            extra = new OF.FeeTier[](1);
            extra[0] = OF.FeeTier({recipient: token, bps: uint16(bps)});
        } else {
            extra = new OF.FeeTier[](0);
        }
        (uint256 fees,,) = core.feeRouter().previewDistribution(preset, r.quoteAmount, extra, false, created);
        return r.quoteAmount + fees;
    }
}
