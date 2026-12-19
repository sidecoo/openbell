// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;
import {TestFhevm,Plaintexts,EncryptedInput} from "@fhevm/forge/TestFhevm.sol";
import {FhevmHCUMeter} from "@fhevm/forge/IFhevm.sol";
import {LibEncryptedInput} from "@fhevm/forge/LibEncryptedInput.sol";
import {console2} from "forge-std/console2.sol";
import {euint64} from "@fhevm/solidity/lib/FHE.sol";
import {State,Result} from "callbook/src/Clearing.sol";
import {Receipt as OrderReceipt} from "callbook/src/Orders.sol";
import {OpeningAuction,OpeningBook,OpeningLauncher,LotWrapper,ConfidentialWBNB,ConfidentialBNC4,Phase,Policy,IOpenFourCore,IOpenFourVault,OF} from "../src/OpeningAuction.sol";
import {IOpenFourFeeRouter} from "oft/interfaces/IOpenFourFeeRouter.sol";
import {IWBNB,IERC20} from "./ForkTools.sol";

abstract contract Flow is TestFhevm {
    using LibEncryptedInput for EncryptedInput;
    IWBNB constant w=IWBNB(Policy.WBNB);
    IOpenFourCore core;
    OpeningAuction auction;
    OpeningLauncher launcher;
    OpeningBook b;
    ConfidentialWBNB currency;
    uint64[] table;
    uint256 constant BOND=5e15;
    uint64 constant CASH=1_000_000;
    function _args(uint256 id) internal virtual returns(bytes memory,bytes memory);
    function _create(uint256 id) internal returns(OpeningBook instance) {
        (bytes memory data,bytes memory sig)=_args(id);
        resetHCU();
        uint256 g=gasleft();
        (address t,address a)=launcher.launch{value:BOND}(data,sig,table);
        console2.log("create + register",g-gasleft());
        assertEq(auction.book(t),a);
        assertEq(OpeningBook(a).sponsor(),address(this));
        assertEq(OpeningBook(a).deadline(),Policy.TIMEOUT);
        return OpeningBook(a);
    }
    function _state() internal view returns(State st){(st,,,,,)=b.info(1);}
    function _close() internal view returns(uint64 t){(,t,,,,)=b.info(1);}
    function _phase(Phase expected) internal view {assertEq(uint8(auction.phase(b.token())),uint8(expected));}
    function _user(uint256 i) internal pure returns(address){return address(uint160(uint256(keccak256(abi.encode("fresh-bidder",i)))));}
    function _money(uint256 i,uint64 amount) internal {
        address user=_user(i);
        vm.deal(user,3 ether);
        vm.startPrank(user);
        if(amount!=0){
            w.deposit{value:amount*Policy.UNIT}();
            w.approve(address(currency),amount*Policy.UNIT);
            currency.wrap(user,amount*Policy.UNIT);
        }
        currency.setOperator(address(b),type(uint48).max);
        vm.stopPrank();
    }
    function _submit(uint256 i,uint64 q,uint8 k,bool reject) internal {
        address u=_user(i);
        EncryptedInput memory e=encryptValues(tvUint64(q),tvUint8(k),address(b),u);
        (,,,bytes32 ladder,,)=b.info(1);
        resetHCU();
        if(reject) vm.expectRevert();
        vm.prank(u);
        b.submitBuy{value:1e14}(ladder,1,e.externalEuint64At(0),e.externalEuint8At(1),e.inputProof());
    }
    function _orders(uint256 n,uint64 q,uint8 k) internal {
        if(block.timestamp<b.opensAt()) vm.warp(b.opensAt());
        for(uint256 i;i<n;i++){
            resetHCU();
            _money(i,CASH);
            _submit(i,q,k,false);
        }
    }
    function _step() internal {resetHCU();b.clearStep(1);}
    function _clear() internal {
        vm.warp(_close()+1);
        for(uint256 j;j<6;j++) _step();
        _phase(Phase.DECRYPTING);
    }
    function _settle() internal {
        (Plaintexts memory p,bytes memory sig)=decryptPublicWithSignatures(b.handles(1));
        b.settle(1,p.abiEncoded(),sig);
    }
    function _meter(string memory stage) internal {
        FhevmHCUMeter memory m=lastHCU();
        console2.log(stage,m.transaction,m.maxHandle);
        assertLe(m.transaction,20_000_000);
        assertLe(m.maxHandle,4_000_000);
    }
    function _price() internal {
        _orders(5,20,8);
        _clear();
        _settle();
        _phase(Phase.PRICED);
    }
    function _burn() internal {
        resetHCU();
        b.requestUnwrap();
        _meter("request");
        _phase(Phase.UNWRAP_REQUESTED);
    }
    function _proof() internal returns(bytes memory sig){
        bytes32[] memory handles=new bytes32[](1);
        handles[0]=b.requestId();
        (,sig)=decryptPublicWithSignatures(handles);
    }
    function _finish() internal {
        bytes memory proof=_proof();
        resetHCU();
        b.finalizeUnwrap(proof);
        _meter("finalize");
    }
    function _unwrapped() internal {
        _price();_burn();_finish();
        _phase(Phase.UNWRAPPED);
        assertEq(w.balanceOf(address(b)),b.cost()*Policy.UNIT);
    }
    function _balance(euint64 h) internal returns(uint64){return euint64.unwrap(h)==0?0:plaintextOf(h);}
    function _refund() internal {
        assertEq(uint8(_state()),uint8(State.REFUNDING));
        _phase(Phase.REFUNDING);
        assertEq(w.balanceOf(address(b)),0);
        for(uint256 i;i<b.nOrders();i++){
            resetHCU();
            uint64 before=_balance(currency.confidentialBalanceOf(_user(i)));
            uint64 escrow=plaintextOf(b.receipt(i).escrow);
            b.claimRefund(i);
            assertEq(_balance(currency.confidentialBalanceOf(_user(i))),before+escrow);
            vm.expectRevert();b.claimRefund(i);
        }
        assertEq(_balance(currency.confidentialBalanceOf(address(b))),0);
        assertEq(b.bondLeft(),0);
    }
    function _deliver() internal {
        Result memory r=b.result(1);
        uint256 total;
        uint256 paid;
        LotWrapper lot=LotWrapper(address(b.base()));
        for(uint256 i=b.nOrders();i>0;){
            --i;
            uint256[] memory one=new uint256[](1);
            one[0]=i;
            uint256 before=_balance(currency.confidentialBalanceOf(_user(i)));
            resetHCU();b.prepareClaim(i);_meter("prepare");
            resetHCU();b.claim(one);_meter("claim");
            OrderReceipt memory o=b.receipt(i);
            uint256 fill=plaintextOf(o.fill);
            uint256 payment=plaintextOf(o.payment);
            assertEq(plaintextOf(o.baseDebt),0);
            assertEq(plaintextOf(o.quoteDebt),0);
            assertEq(_balance(lot.confidentialBalanceOf(_user(i))),fill);
            assertEq(_balance(currency.confidentialBalanceOf(_user(i))),before+plaintextOf(o.escrow)-payment);
            assertLe(fill,plaintextOf(o.q));
            assertLe(payment,fill*b.prices(1)[plaintextOf(o.limit)]);
            assertLt(absDiff(payment*r.volume,fill*b.cost()),r.volume);
            total+=fill;paid+=payment;
            vm.expectRevert();b.claim(one);
        }
        assertEq(total,r.volume);
        assertEq(paid,b.cost());
        assertEq(_balance(currency.confidentialBalanceOf(address(b))),0);
        assertEq(_balance(lot.confidentialBalanceOf(address(b))),0);
    }
    function absDiff(uint256 a,uint256 z) private pure returns(uint256){return a>z?a-z:z-a;}
    function _success() internal {
        Result memory r=b.result(1);
        uint256 full=b.quoteWei(r.volume);
        uint256 reserve=b.cost();
        uint256 before=_balance(currency.confidentialBalanceOf(address(b)));
        resetHCU();b.execute();_meter("execute");
        _phase(Phase.EXECUTED);
        assertEq(b.spentWei(),full);
        assertEq(b.cost(),(full+Policy.UNIT-1)/Policy.UNIT);
        assertEq(_balance(currency.confidentialBalanceOf(address(b))),before+reserve-b.cost());
        assertEq(w.balanceOf(address(b)),0);
        assertEq(IERC20(b.token()).balanceOf(address(b.base())),r.volume*Policy.LOT);
        assertEq(IOpenFourVault(b.vault()).remainingForSale(),Policy.SALE-r.volume*Policy.LOT);
        assertEq(b.bondLeft(),0);
        vm.expectRevert();b.execute();
        _deliver();
    }
    function test_fullOpening() public {
        _phase(Phase.PREPARING);
        _money(0,CASH);_submit(0,1,1,true);
        address t=b.token(); vm.expectRevert();core.buy(t,Policy.LOT,1 ether,0,"");
        _unwrapped();
        assertTrue(b.result(1).buyersRationed);
        _success();
    }
    function test_underfundedMasked() public {
        _orders(2,10,5);
        _money(2,1);_submit(2,10,5,false);
        _clear();_settle();
        assertEq(abi.encode(b.result(1)),abi.encode(Result(false,0,0,false,0,0)));
        _refund();
    }
    function test_zeroVolume() public {
        assertEq(table[0],0);
        _orders(3,1,0);_clear();_settle();
        assertFalse(b.result(1).ok);
        assertEq(b.result(1).volume,0);
        _refund();
    }
    function _expire() internal {
        uint256 expiry=uint256(_close())+b.deadline();
        vm.warp(expiry);
        vm.expectRevert();b.abort(1);
        assertTrue(auction.phase(b.token())!=Phase.REFUNDING);
        vm.warp(expiry+1);
        _phase(Phase.REFUNDING);
    }
    function test_timeoutOpen() public {_orders(1,3,5);_expire();b.abort(1);_refund();}
    function test_timeoutClearing() public {_orders(1,3,5);vm.warp(_close()+1);_step();_expire();b.abort(1);_refund();}
    function test_timeoutDecrypting() public {_orders(3,2,4);_clear();_expire();b.abort(1);_refund();}
    function test_timeoutPriced() public {_price();_expire();vm.expectRevert();b.requestUnwrap();b.abort(1);_refund();}
    function test_timeoutPending() public {
        _price();_burn();_expire();b.abort(1);
        assertEq(uint8(_state()),uint8(State.ABORTING));
        vm.expectRevert();b.claimRefund(0);
        _finish();_refund();
    }
    function test_externalFinalization() public {
        _price();_burn();
        currency.finalizeUnwrap(b.requestId(),b.cost(),_proof());
        _expire();
        b.finalizeUnwrap("");_refund();
    }
    function test_timeoutUnwrapped() public {
        _unwrapped();_expire();
        vm.expectRevert();b.execute();
        resetHCU();b.abort(1);_meter("rewrap");_refund();
    }
    function test_costRecheck() public {
        _unwrapped();
        vm.mockCall(address(core.feeRouter()),abi.encodeWithSelector(IOpenFourFeeRouter.previewDistribution.selector),abi.encode(1 ether,0,0));
        b.execute();
        vm.clearMockedCalls();
        _refund();
    }
    function test_quoteUnavailableBeforeBurn() public {
        _price();
        vm.mockCallRevert(address(core.feeRouter()),abi.encodeWithSelector(IOpenFourFeeRouter.previewDistribution.selector),hex"deadbeef");
        b.requestUnwrap();
        vm.clearMockedCalls();
        assertFalse(b.pending());_refund();
    }
    function test_safetyCap() public {
        _orders(5,25,31);_clear();_settle();
        assertEq(b.result(1).volume,Policy.CAP);
        _burn();_finish();_success();
        assertEq(IOpenFourVault(b.vault()).remainingForSale(),Policy.LOT);
    }
    function test_twoTokensIndependent() public {
        OpeningBook other=_create(888);
        _orders(5,20,8);
        OpeningBook original=b;
        b=other;_orders(2,3,2);
        uint256 held=_balance(currency.confidentialBalanceOf(address(original)));
        _clear();_settle();_refund();
        b=original;
        assertEq(_balance(currency.confidentialBalanceOf(address(b))),held);
        _clear();_settle();_burn();_finish();_success();
    }
    function test_validAtExactExpiry() public {
        _unwrapped();vm.warp(uint256(_close())+b.deadline());
        _phase(Phase.UNWRAPPED);_success();
    }
    function test_atomicBadTable() public {
        (bytes memory args,bytes memory sig)=_args(12348);
        uint64[] memory invalid=table;
        invalid[0]=1;
        vm.expectRevert();launcher.launch{value:BOND}(args,sig,invalid);
        launcher.launch{value:BOND}(args,sig,table);
    }
}

