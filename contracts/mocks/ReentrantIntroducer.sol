// SPDX-License-Identifier: MIT
pragma solidity 0.8.27;

import {externalEuint128} from "@fhevm/solidity/lib/FHE.sol";
import {CutIn} from "../CutIn.sol";

/// Local tests only: an introducer that tries to collect its deposit twice from inside the refund.
contract ReentrantIntroducer {
    CutIn private immutable cutIn;
    bool public tried;
    bool public secondRefundWorked;

    constructor(CutIn cutIn_) {
        cutIn = cutIn_;
    }

    function introduce(externalEuint128 id, bytes calldata proof) external payable {
        cutIn.introduce{value: msg.value}(id, proof);
    }

    function refund(uint256 introduction) external {
        cutIn.refundDeposit(introduction);
    }

    receive() external payable {
        tried = true;
        (secondRefundWorked, ) = address(cutIn).call(abi.encodeCall(CutIn.refundDeposit, (0)));
    }
}
