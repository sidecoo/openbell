// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {Test,console2,Vm} from "forge-std/Test.sol";
import {ForkTools,IWBNB,IERC20,OpenFour,OF,IOpenFourCore,IOpenFourCurveModule,IOpenFourVault,Policy} from "./ForkTools.sol";
import {ITagDescriptor} from "oft/interfaces/ITagDescriptor.sol";

contract ForkProbe is Test {
    function test_exactOutputAndAverage() public {
        vm.createSelectFork(vm.envOr("FORK_RPC",string("http://127.0.0.1:8551")));
        assertEq(block.chainid,97);
        IOpenFourCore core=ForkTools.core();
        (bytes memory args,bytes memory sig)=ForkTools.signed(address(this),address(0),address(this),122334);
        address token=core.createToken(args,sig);
        OF.RuntimeConfig memory a=OpenFour.config(core,token);
        address[5] memory tags=[token,a.vault,a.curveModule,a.migrateModule,a.tokenModule];
        for(uint256 i;i<tags.length;++i){(,string memory tag,)=ITagDescriptor(tags[i]).descriptor();console2.log(tag);}
        IOpenFourCurveModule curve=IOpenFourCurveModule(a.curveModule);
        console2.log("initial",curve.getInitialPrice());
        OF.CurveResult memory q=curve.evaluate(OF.CurveContext(token,address(this),Policy.LOT,true,Policy.SALE,0,block.timestamp,""));
        console2.log("quote adjusted",q.quoteAmount,q.adjustedAmount);
        IWBNB w=IWBNB(Policy.WBNB);
        w.deposit{value:1 ether}();
        w.approve(address(core),type(uint256).max);
        uint256 last;
        for(uint64 t=1;t<=Policy.CAP;++t){
            uint256 cost=OpenFour.cost(core,token,a.curveModule,a.vault,a.presetId,a.createBlock,t,Policy.LOT);
            uint256 units=(cost+Policy.UNIT-1)/Policy.UNIT;
            assertGe(cost*(t-1),last*t);
            assertGe(units*(t-1),((last+Policy.UNIT-1)/Policy.UNIT)*t);
            last=cost;
            console2.log("C",t,cost,units);
            if(t==1||t==5||t==20||t==40||t==79){
                _buy(core,token,a.vault,t,cost);
            }
        }
    }
    function _buy(IOpenFourCore core,address token,address vault,uint64 t,uint256 cost) private {
        IWBNB w=IWBNB(Policy.WBNB);
        uint256 snap=vm.snapshotState();
                uint256 before=w.balanceOf(address(this));
                vm.recordLogs();
                core.buy(token,t*Policy.LOT,cost,0,"");
                _event(core,t,cost);
                assertEq(IERC20(token).balanceOf(address(this)),t*Policy.LOT);
                assertEq(before-w.balanceOf(address(this)),cost);
                assertEq(IOpenFourVault(vault).remainingForSale(),Policy.SALE-t*Policy.LOT);
                assertTrue(vm.revertToState(snap));
    }
    function _event(IOpenFourCore core,uint64 t,uint256 cost) private view {
        Vm.Log[] memory logs=vm.getRecordedLogs();
                bool found;
                for(uint256 i;i<logs.length;i++){
                    Vm.Log memory l=logs[i];
                    if(l.emitter!=address(core)||l.topics[0]!=IOpenFourCore.TradeExecuted.selector) continue;
                    (, , ,uint256 requested,uint256 executed,uint256 net,uint256 gross)=abi.decode(l.data,(bool,address,address,uint256,uint256,uint256,uint256));
                    assertEq(requested,t*Policy.LOT);
                    assertEq(executed,requested);
                    assertEq(gross,cost);
                    console2.log("trade",requested,executed,net);
                    found=true;
                }
                assertTrue(found);
    }
}
